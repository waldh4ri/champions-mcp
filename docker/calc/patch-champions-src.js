'use strict';
// Pre-compilation patch: give @smogon/calc's Champions mechanics
// (calc/src/mechanics/champions.ts) the held items Reg M-D made legal whose
// effect is a damage modifier — Choice Band / Choice Specs (×1.5 attacking
// stat) and Assault Vest (×1.5 Special Defense) — exactly as the gen 7-9
// mechanics apply them. Upstream's Champions mechanics predate these items,
// so without this they are accepted and silently ignored.
//
// Skipped once upstream handles them; fails the build if an anchor moved.
//
// Usage: node patch-champions-src.js <path-to-calc/src/mechanics/champions.ts>

const fs = require('fs');
const file = process.argv[2];
if (!file) { console.error('Usage: node patch-champions-src.js <champions.ts>'); process.exit(1); }
let src = fs.readFileSync(file, 'utf8');

function patch(name, done, anchor, replacement) {
  if (done.test(src)) { console.log(`${name}: upstream already handles it, skipped`); return; }
  const n = src.split(anchor).length - 1;
  if (n !== 1) throw new Error(`patch-champions-src: ${name} anchor found ${n} times`);
  src = src.replace(anchor, replacement);
  console.log(`${name}: patched`);
}

patch('Choice Band / Choice Specs', /hasItem\('Choice (Band|Specs)'\)/,
  `  if (attacker.hasItem('Light Ball') && attacker.name.includes('Pikachu')) {
    atMods.push(8192);
    desc.attackerItem = attacker.item;
  }

  return atMods;`,
  `  if (attacker.hasItem('Light Ball') && attacker.name.includes('Pikachu')) {
    atMods.push(8192);
    desc.attackerItem = attacker.item;
  } else if (
    (attacker.hasItem('Choice Band') && move.category === 'Physical') ||
    (attacker.hasItem('Choice Specs') && move.category === 'Special')
  ) {
    atMods.push(6144);
    desc.attackerItem = attacker.item;
  }

  return atMods;`);

patch('Assault Vest', /hasItem\('Assault Vest'\)/,
  `  } else if (defender.hasAbility('Fur Coat') && hitsPhysical) {
    dfMods.push(8192);
    desc.defenderAbility = defender.ability;
  }

  return dfMods;`,
  `  } else if (defender.hasAbility('Fur Coat') && hitsPhysical) {
    dfMods.push(8192);
    desc.defenderAbility = defender.ability;
  }

  if (!hitsPhysical && defender.hasItem('Assault Vest')) {
    dfMods.push(6144);
    desc.defenderItem = defender.item;
  }

  return dfMods;`);

fs.writeFileSync(file, src, 'utf8');
