// Baseline: load the whole file into memory, then split it into lines.
import { readFile } from 'node:fs/promises';

const text = await readFile(process.argv[2], 'utf8');
const lines = text.split('\n');

let rows = 0;
let total = 0;
for (let i = 1; i < lines.length; i++) {
  const line = lines[i];
  if (!line) continue;
  total += Number(line.split(',')[2]);
  rows++;
}

console.log(JSON.stringify({ rows, total: Math.round(total * 100) / 100 }));
