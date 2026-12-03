'use strict';
// Post-compilation patch: add the species, Mega forms, held items and moves
// each Champions regulation made legal to @smogon/calc's Champions (gen 0)
// dataset, in the compiled dist/data/{species,items,moves}.js.
//
// Upstream (smogon/damage-calc) is cloned at build time and may lag behind
// Champions regulation updates; until it catches up, a species or move it
// lacks fails the calc and an item it lacks is silently ignored (Choice Band
// / Assault Vest calced as no item; their damage effect itself comes from
// patch-champions-src.js). Each patch appends a self-contained IIFE that runs
// in module scope, where the module-local *_BY_ID maps and the Specie / Item
// / Move constructors are in scope. Entries upstream already has are left
// untouched, and the build fails if anything listed here is still missing or
// without effect afterwards.
//
// Usage: node patch-champions.js <path-to-calc/dist>

const fs = require('fs');
const path = require('path');
const dist = process.argv[2];
if (!dist) { console.error('Usage: node patch-champions.js <calc/dist>'); process.exit(1); }

// New base species per regulation (stats come from the SV dataset, which
// Champions shares).
const BASE = [
  // M-B
  'Vileplume', 'Qwilfish', 'Overqwil',
  'Sceptile', 'Blaziken', 'Swampert',
  'Mawile', 'Metagross', 'Staraptor',
  'Musharna', 'Scolipede', 'Scrafty',
  'Eelektross', 'Pyroar', 'Malamar',
  'Barbaracle', 'Dragalge', 'Grimmsnarl',
  'Falinks', 'Houndstone', 'Annihilape', 'Gholdengo',
  // M-D
  'Grumpig', 'Flygon', 'Zangoose', 'Seviper', 'Kecleon',
  'Regirock', 'Regice', 'Registeel', 'Latias', 'Latios',
  'Porygon-Z', 'Heatran', 'Regigigas', 'Cryogonal',
  'Cobalion', 'Terrakion', 'Virizion', 'Greninja-Bond',
  'Regieleki', 'Regidrago', 'Grafaiai', 'Flamigo', 'Dondozo',
  'Tatsugiri', 'Tatsugiri-Droopy', 'Tatsugiri-Stretchy',
];

// Mega forms: name -> ability override (null = the SV ability is already
// Champions'). Stats always come from SV data.
const MEGAS = {
  // M-B
  'Blaziken-Mega':  null,                      // Speed Boost
  'Sceptile-Mega':  null,                      // Lightning Rod
  'Swampert-Mega':  null,                      // Swift Swim
  'Mawile-Mega':    null,                      // Huge Power
  'Metagross-Mega': null,                      // Tough Claws
  'Staraptor-Mega': { 0: 'Contrary' },         // Champions: Contrary (SV: Intimidate)
  'Scolipede-Mega': { 0: 'Shell Armor' },      // Champions: Shell Armor (SV: Poison Point)
  'Scrafty-Mega':   { 0: 'Intimidate' },       // Champions: Intimidate (SV: Shed Skin)
  'Eelektross-Mega':{ 0: 'Levitate' },         // Champions: Eelevate (≈ Levitate; calc fallback)
  'Pyroar-Mega':    { 0: 'Fire Mane' },        // Champions: Fire Mane (new ability; no calc effect)
  'Malamar-Mega':   null,                      // Contrary
  'Barbaracle-Mega':null,                      // Tough Claws
  'Dragalge-Mega':  { 0: 'Regenerator' },      // Champions: Regenerator (SV: Poison Point)
  'Falinks-Mega':   { 0: 'Defiant' },          // Champions: Defiant (SV: Battle Armor)
  // M-D
  'Latias-Mega':    null,                      // Levitate
  'Latios-Mega':    null,                      // Levitate
  'Heatran-Mega':   null,                      // Water Compaction
  'Tatsugiri-Curly-Mega':    { 0: 'Special Order' },  // Champions (SV: Commander; no calc effect)
  'Tatsugiri-Droopy-Mega':   { 0: 'Special Order' },
  'Tatsugiri-Stretchy-Mega': { 0: 'Special Order' },
};

// Held items per regulation. Mega Stones find their Mega through the calc's
// own MEGA_STONES table, keyed by name.
const ITEMS = [
  // M-D
  'Choice Band', 'Choice Specs', 'Assault Vest', 'Weakness Policy',
  'Toxic Orb', 'Flame Orb', 'Adrenaline Orb', 'Mirror Herb',
  'Latiasite', 'Latiosite', 'Heatranite', 'Tatsugirinite',
];

// Damaging moves per regulation that the Champions move list lacks (the new
// species' signature moves). Showdown's Champions mod leaves them as in SV.
const MOVES = [
  // M-D
  'Crush Grip', 'Dragon Energy', 'Luster Purge', 'Magma Storm', 'Mist Ball',
  'Order Up', 'Thunder Cage',
];

const MARK = 'Champions regulation patch (patch-champions.js)';

const speciesPatch = `
// --- ${MARK} ---
(function () {
  var BASE = ${JSON.stringify(BASE)};
  var MEGAS = ${JSON.stringify(MEGAS)};
  var SV = exports.SPECIES[9];
  var CHAMPS = SPECIES_BY_ID[0];
  var missing = [];
  BASE.forEach(function (name) {
    var id = util_1.toID(name);
    if (CHAMPS[id]) return;
    if (!SV[name]) { missing.push(name); return; }
    CHAMPS[id] = new Specie(name, SV[name]);
  });
  Object.keys(MEGAS).forEach(function (name) {
    var id = util_1.toID(name);
    if (CHAMPS[id]) return;
    if (!SV[name]) { missing.push(name); return; }
    var ab = MEGAS[name];
    CHAMPS[id] = new Specie(name, ab ? Object.assign({}, SV[name], { abilities: ab }) : SV[name]);
  });
  if (missing.length) throw new Error('patch-champions: not in SV data: ' + missing.join(', '));
})();
// --- end ${MARK} ---
`;

const itemsPatch = `
// --- ${MARK} ---
(function () {
  var ITEMS = ${JSON.stringify(ITEMS)};
  var CHAMPS = ITEMS_BY_ID[0];
  ITEMS.forEach(function (name) {
    var it = new Item(name, 0);
    if (!CHAMPS[it.id]) CHAMPS[it.id] = it;
  });
})();
// --- end ${MARK} ---
`;

const movesPatch = `
// --- ${MARK} ---
(function () {
  var MOVES = ${JSON.stringify(MOVES)};
  var SV = exports.MOVES[9];
  var CHAMPS = MOVES_BY_ID[0];
  MOVES.forEach(function (name) {
    if (!SV[name]) throw new Error('patch-champions: move not in SV data: ' + name);
    var m = new Move(name, SV[name], 0);
    if (!CHAMPS[m.id]) CHAMPS[m.id] = m;
  });
})();
// --- end ${MARK} ---
`;

function apply(file, patch) {
  const p = path.join(dist, 'data', file);
  let content = fs.readFileSync(p, 'utf8');
  if (content.includes(MARK)) { console.log('already patched:', p); return; }
  const MAP = `//# sourceMappingURL=${file}.map`;
  content = content.includes(MAP) ? content.replace(MAP, patch + '\n' + MAP) : content + '\n' + patch;
  fs.writeFileSync(p, content, 'utf8');
  console.log('patched', p);
}

apply('species.js', speciesPatch);
apply('items.js', itemsPatch);
apply('moves.js', movesPatch);

// Fail the build if the patch did not take (e.g. renamed upstream internals).
const calc = require(path.resolve(dist));
const gen = calc.Generations.get(0);
const id = (n) => n.toLowerCase().replace(/[^a-z0-9]/g, '');
const lost = [
  ...[...BASE, ...Object.keys(MEGAS)].filter((n) => !gen.species.get(id(n))),
  ...ITEMS.filter((n) => !gen.items.get(id(n))),
  ...MOVES.filter((n) => !gen.moves.get(id(n))),
];
if (lost.length) throw new Error('patch-champions: still missing after patch: ' + lost.join(', '));

// ...and the damage-modifying items must change damage (patch-champions-src.js).
const dmg = (attItem, defItem, move) => {
  const r = calc.calculate(gen,
    new calc.Pokemon(gen, 'Latios', { item: attItem, nature: 'Modest' }),
    new calc.Pokemon(gen, 'Garchomp', { item: defItem }),
    new calc.Move(gen, move));
  return Math.max(...[].concat(r.damage));
};
for (const [label, a, b] of [
  ['Choice Specs', dmg(undefined, undefined, 'Psychic'), dmg('Choice Specs', undefined, 'Psychic')],
  ['Choice Band', dmg(undefined, undefined, 'Dragon Claw'), dmg('Choice Band', undefined, 'Dragon Claw')],
  ['Assault Vest', dmg(undefined, undefined, 'Psychic'), dmg(undefined, 'Assault Vest', 'Psychic')],
]) {
  if (a === b) throw new Error(`patch-champions: ${label} does not change damage (${a})`);
}
console.log('Champions patch verified:', BASE.length, 'species,',
  Object.keys(MEGAS).length, 'Megas,', ITEMS.length, 'items,', MOVES.length, 'moves');
