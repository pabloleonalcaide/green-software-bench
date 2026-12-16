import { parseArgs } from 'node:util';
import { allCases } from './cases.mjs';

const { values: opts } = parseArgs({
  options: {
    cases: { type: 'string', default: allCases.map((c) => c.name).join(',') },
    force: { type: 'boolean', default: false },
  },
});

for (const name of opts.cases.split(',')) {
  const c = allCases.find((x) => x.name === name);
  if (!c) throw new Error(`Unknown case "${name}"`);
  if (!c.setup) continue;
  console.log(`Setting up ${c.name}…`);
  await c.setup({ force: opts.force });
}
console.log('Fixtures ready.');
