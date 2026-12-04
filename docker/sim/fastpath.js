'use strict';
/**
 * Exact-behaviour speedups for Pokémon Showdown's event dispatch, applied once
 * at load (engine.js and policies.js require this module). Battles, damage
 * calcs and AI decisions come out identical; only the work to get there drops.
 *
 * Showdown dispatches every event (~20 per damage calc, hundreds per turn)
 * through Battle#findEventHandlers, which probes each effect in play (status,
 * volatiles, ability, item, species, side / slot / field conditions) for
 * `on<E>`, `onAlly<E>`, `onFoe<E>`, `onAny<E>`, `onSource<E>` callbacks. A VGC
 * battle with the heuristic AI makes ~360k such probes, and the profile put
 * that dispatch first, for two reasons fixed here:
 *
 *  1. Every probe builds its callback name afresh (`on${eventName}`), and a
 *     fresh string must be hashed / internalized before it can be looked up.
 *     The five names per event are built once here, interned, and reused.
 *  2. Most callback names are defined by no effect at all in the dex (no
 *     ability, item or condition has `onAnyType` or `onFoeModifyBoost`, for
 *     instance). The set of names that *are* defined is computed once per dex
 *     from every effect the finders can reach; for any other name the finder
 *     is not called, since probing every effect would find nothing.
 *
 * findEventHandlers below is Showdown's own (sim/battle.ts, pinned
 * SHOWDOWN_SHA), line for line, plus those two changes. Kept as is:
 *   - `onSwitchIn` (getCallback falls back to `onStart` for it) is never skipped;
 *   - battle / format handlers are always collected (`battle.events` holds
 *     runtime-registered ones);
 *   - the other callers of the per-holder finders (fieldEvent's Residual /
 *     SwitchIn, with a `getKey` that also matches on effect state) go to
 *     Showdown's code, behind the same skip when there is no `getKey`.
 *
 * Dex effects are deep-frozen and cached by the Dex, so the set can't go stale.
 *
 * SIM_FASTPATH=0 leaves Showdown untouched. The self-test plays the same
 * battles both ways and requires identical results, so a SHOWDOWN_SHA bump
 * that changes the code these replace fails the image build; re-diff
 * findEventHandlers against sim/battle.ts then.
 */
const path = require('path');
const PS = process.env.PS_SIM || '/ps/dist/sim';
const { Battle, Dex } = require(PS);
const { Pokemon } = require(path.join(PS, 'pokemon'));
const { Side } = require(path.join(PS, 'side'));

const ENABLED = process.env.SIM_FASTPATH !== '0';

const definedByDex = new Map(); // dex -> Set of callback names defined somewhere

function addNames(names, obj) {
  if (!obj || typeof obj !== 'object') return;
  // Own and inherited, enumerable or not: anything `effect[name]` could find.
  for (let o = obj; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const k of Object.getOwnPropertyNames(o)) if (k.startsWith('on')) names.add(k);
  }
}

/** Every callback name defined by any effect the handler finders can reach, for `dex`. */
function definedNames(dex) {
  let names = definedByDex.get(dex);
  if (names) return names;
  names = new Set();
  dex.includeData();
  const data = dex.data;
  for (const a of dex.abilities.all()) addNames(names, a);
  for (const i of dex.items.all()) addNames(names, i);
  for (const s of dex.species.all()) addNames(names, s);
  // Conditions as dex.conditions.getByID builds them (statuses, volatiles,
  // side / slot / field conditions, weathers, terrains), from every source.
  const condIds = new Set(Object.keys(data.Conditions || {}));
  for (const table of [data.Moves, data.Abilities, data.Items]) {
    for (const id in table || {}) if (table[id] && table[id].condition) condIds.add(id);
  }
  for (const id of condIds) addNames(names, dex.conditions.getByID(id));
  for (const id in data.Rulesets || {}) addNames(names, dex.conditions.getByID(id));
  // Raw data too, in case a constructor ever drops or renames a field.
  for (const table of [data.Abilities, data.Items, data.Conditions, data.Pokedex, data.FormatsData, data.Rulesets]) {
    for (const id in table || {}) addNames(names, table[id]);
  }
  for (const id in data.Moves || {}) addNames(names, data.Moves[id] && data.Moves[id].condition);
  definedByDex.set(dex, names);
  return names;
}

/** `s` as an internalized string (hash cached; property lookups take the fast path). */
const intern = s => Object.keys({ [s]: 0 })[0];

const eventNames = new Map(); // eventName -> {dex, on, ally, foe, any, source, has*}

/** The five callback names for an event, interned, and which of them exist in `dex`. */
function namesFor(dex, eventName) {
  let n = eventNames.get(eventName);
  if (n === undefined) {
    n = {
      dex: null, on: intern(`on${eventName}`), ally: intern(`onAlly${eventName}`), foe: intern(`onFoe${eventName}`),
      any: intern(`onAny${eventName}`), source: intern(`onSource${eventName}`),
      // (as in Showdown's findEventHandlers)
      prefixed: !['BeforeTurn', 'Update', 'Weather', 'WeatherChange', 'TerrainChange'].includes(eventName),
    };
    eventNames.set(intern(eventName), n);
  }
  if (n.dex !== dex) {
    const d = definedNames(dex);
    n.hasOn = d.has(n.on) || n.on === 'onSwitchIn';
    n.hasAlly = d.has(n.ally); n.hasFoe = d.has(n.foe); n.hasAny = d.has(n.any); n.hasSource = d.has(n.source);
    n.dex = dex;
  }
  return n;
}

const proto = Battle.prototype;
if (ENABLED && !proto.findEventHandlers.championsFast) {
  const findPokemon = proto.findPokemonEventHandlers;
  const findSide = proto.findSideEventHandlers;
  const findField = proto.findFieldEventHandlers;

  proto.findEventHandlers = function findEventHandlers(target, eventName, source) {
    let handlers = [];
    if (Array.isArray(target)) {
      for (const [i, pokemon] of target.entries()) {
        const curHandlers = this.findEventHandlers(pokemon, eventName, source);
        for (const handler of curHandlers) {
          handler.target = pokemon;
          handler.index = i;
        }
        handlers = handlers.concat(curHandlers);
      }
      return handlers;
    }
    const N = namesFor(this.dex, eventName);
    const shouldBubbleDown = target instanceof Side;
    const prefixedHandlers = N.prefixed;
    if (target instanceof Pokemon && (target.isActive || source?.isActive)) {
      handlers = N.hasOn ? findPokemon.call(this, target, N.on) : [];
      if (prefixedHandlers) {
        if (N.hasAlly || N.hasAny) {
          for (const allyActive of target.alliesAndSelf()) {
            if (N.hasAlly) handlers.push(...findPokemon.call(this, allyActive, N.ally));
            if (N.hasAny) handlers.push(...findPokemon.call(this, allyActive, N.any));
          }
        }
        if (N.hasFoe || N.hasAny) {
          for (const foeActive of target.foes()) {
            if (N.hasFoe) handlers.push(...findPokemon.call(this, foeActive, N.foe));
            if (N.hasAny) handlers.push(...findPokemon.call(this, foeActive, N.any));
          }
        }
      }
      target = target.side;
    }
    if (source && prefixedHandlers && N.hasSource) {
      handlers.push(...findPokemon.call(this, source, N.source));
    }
    if (target instanceof Side) {
      for (const side of this.sides) {
        if (shouldBubbleDown) {
          for (const active of side.active) {
            if (side === target || side === target.allySide) {
              if (N.hasOn) handlers = handlers.concat(findPokemon.call(this, active, N.on));
            } else if (prefixedHandlers) {
              if (N.hasFoe) handlers = handlers.concat(findPokemon.call(this, active, N.foe));
            }
            if (prefixedHandlers && N.hasAny) handlers = handlers.concat(findPokemon.call(this, active, N.any));
          }
        }
        if (side.n < 2 || !side.allySide) {
          if (side === target || side === target.allySide) {
            if (N.hasOn) handlers.push(...findSide.call(this, side, N.on));
          } else if (prefixedHandlers) {
            if (N.hasFoe) handlers.push(...findSide.call(this, side, N.foe));
          }
          if (prefixedHandlers && N.hasAny) handlers.push(...findSide.call(this, side, N.any));
        }
      }
    }
    if (N.hasOn) handlers.push(...findField.call(this, this.field, N.on));
    handlers.push(...this.findBattleEventHandlers(N.on));
    return handlers;
  };
  proto.findEventHandlers.championsFast = true;

  // Other callers (fieldEvent, eachEvent paths): same skip, Showdown's code otherwise.
  let lastDex = null, lastNames = null;
  const skip = (battle, callbackName, getKey) => {
    if (getKey || callbackName === 'onSwitchIn') return false;
    if (battle.dex !== lastDex) { lastNames = definedNames(battle.dex); lastDex = battle.dex; }
    return !lastNames.has(callbackName);
  };
  // (A fresh array every time: callers push into the one they get back.)
  proto.findPokemonEventHandlers = function (pokemon, callbackName, getKey) {
    if (skip(this, callbackName, getKey)) return [];
    return findPokemon.call(this, pokemon, callbackName, getKey);
  };
  proto.findSideEventHandlers = function (side, callbackName, getKey, customHolder) {
    if (skip(this, callbackName, getKey)) return [];
    return findSide.call(this, side, callbackName, getKey, customHolder);
  };
  proto.findFieldEventHandlers = function (field, callbackName, getKey, customHolder) {
    if (skip(this, callbackName, getKey)) return [];
    return findField.call(this, field, callbackName, getKey, customHolder);
  };
}

// One Format object per (dex, name). DexFormats#get builds a new Format on
// every call, and every `new Battle` (so every lookahead copy too, which
// Battle.fromJSON builds the same way) calls it for the format and then once
// per rule of its rule table (~40 for the Champions formats), and recomputes
// the format's rule table, which Showdown caches on the Format object itself:
// ~3,700 Formats built per BSS battle. Formats are only read once built (the
// rule-table cache aside), so the same object is handed out again. Custom-rule
// names (`@@@`) and non-string arguments go to Showdown's code.
const formatsProto = Object.getPrototypeOf(Dex.formats);
if (ENABLED && !formatsProto.get.championsFast) {
  const formatsGet = formatsProto.get;
  const byDex = new WeakMap(); // DexFormats -> Map(name -> Format)
  formatsProto.get = function (name, isTrusted) {
    if (typeof name !== 'string' || name.includes('@@@')) return formatsGet.call(this, name, isTrusted);
    let cache = byDex.get(this);
    if (cache === undefined) byDex.set(this, cache = new Map());
    let f = cache.get(name);
    if (f === undefined) {
      f = formatsGet.call(this, name, isTrusted);
      // (names that don't exist aren't kept: format names arrive from requests)
      if (f.exists) cache.set(name, f);
    }
    return f;
  };
  formatsProto.get.championsFast = true;
}

// Dex#getActiveMove: the mutable copy of a move every action (and every AI
// damage estimate) works on, made by Utils.deepClone: Object.create(the
// move's prototype), then each own enumerable key in order, objects and
// arrays deep-copied, everything else (functions included) as is. That
// generic walk over ~48 keys was ~7% of all time. Moves are deep-frozen, so
// each one's key list is fixed: it is compiled once into a constructor that
// builds the same object (same prototype, same keys in the same order, same
// values, nested objects still deep-copied by Utils.deepClone) with
// monomorphic stores. A move that isn't frozen takes Showdown's path.
const { Utils } = require(path.join(PS, '..', 'lib', 'utils'));
const IDENT = /^[A-Za-z_$][\w$]*$/;

function compileMoveCopier(move) {
  const keys = Object.keys(move);
  if (!keys.every(k => IDENT.test(k)) || keys.includes('__proto__')) return null;
  const vals = keys.map(k => move[k]);
  const body = keys.map((k, i) => {
    const v = vals[i];
    return `this.${k} = ${v !== null && typeof v === 'object' ? `deepClone(vals[${i}])` : `vals[${i}]`};`;
  }).join('\n');
  // eslint-disable-next-line no-new-func
  const Copy = new Function('vals', 'deepClone', `return function MoveCopy() {\n${body}\n};`)(vals, Utils.deepClone);
  Copy.prototype = Object.getPrototypeOf(move);
  return Copy;
}

const dexProto = Object.getPrototypeOf(Dex);
if (ENABLED && !dexProto.getActiveMove.championsFast) {
  const getActiveMove = dexProto.getActiveMove;
  const copiers = new WeakMap(); // frozen Move -> constructor (null: not compilable)
  dexProto.getActiveMove = function (move) {
    if (move && typeof move.hit === 'number') return move;
    const m = this.moves.get(move);
    let Copy = copiers.get(m);
    if (Copy === undefined) {
      Copy = Object.isFrozen(m) ? compileMoveCopier(m) : null;
      if (Object.isFrozen(m)) copiers.set(m, Copy);
    }
    if (!Copy) return getActiveMove.call(this, m);
    const moveCopy = new Copy();
    moveCopy.hit = 0;
    return moveCopy;
  };
  dexProto.getActiveMove.championsFast = true;
}

/** Build `formatid`'s rule table and callback-name table now (off the first battle). */
function prime(formatid) {
  const format = Dex.formats.get(formatid);
  if (!format.exists) return;
  Dex.forFormat(format).formats.getRuleTable(format);
  definedNames(Dex.forFormat(format));
}

module.exports = { prime, definedNames, ENABLED };
