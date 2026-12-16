import path from 'node:path';
import { existsSync, mkdirSync, createWriteStream, statSync } from 'node:fs';
import { once } from 'node:events';
import { FIXTURES_DIR } from '../../runner/paths.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const CSV = path.join(FIXTURES_DIR, 'streams', 'orders.csv');
// As big as possible while staying under V8's ~512 MB string limit, so the
// readFile variant can still load the whole file as one string.
const TARGET_MB = Number(process.env.STREAMS_CSV_MB ?? 450);

export default {
  name: 'streams',
  description: 'Sum a column of a large CSV: whole file in memory vs streaming line by line',
  fixtures: [CSV],
  async setup({ force }) {
    if (existsSync(CSV) && !force) return;
    mkdirSync(path.dirname(CSV), { recursive: true });
    await writeCsv(CSV, TARGET_MB * 1024 * 1024);
    console.log(`  ${CSV} (${(statSync(CSV).size / 1024 ** 2).toFixed(0)} MB)`);
  },
  variants: [
    { name: 'read-file', command: [process.execPath, path.join(here, 'read-file.mjs'), CSV] },
    { name: 'stream-readline', command: [process.execPath, path.join(here, 'stream-readline.mjs'), CSV] },
  ],
};

async function writeCsv(file, targetBytes) {
  const out = createWriteStream(file);
  const countries = ['ES', 'FR', 'DE', 'PT', 'IT', 'SE', 'IE', 'NL'];
  let seed = 42;
  const rand = () => {
    // Mulberry32: deterministic, so every machine gets the same file.
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  let written = 0;
  let id = 0;
  const header = 'id,user_id,amount,country,created_at\n';
  out.write(header);
  written += header.length;
  const start = Date.UTC(2026, 0, 1);

  while (written < targetBytes) {
    let chunk = '';
    for (let i = 0; i < 10_000; i++) {
      id++;
      const line =
        `${id},u${Math.floor(rand() * 1_000_000)},${(rand() * 500).toFixed(2)},` +
        `${countries[Math.floor(rand() * countries.length)]},` +
        `${new Date(start + Math.floor(rand() * 31_536_000_000)).toISOString()}\n`;
      chunk += line;
    }
    written += chunk.length;
    if (!out.write(chunk)) await once(out, 'drain');
  }
  out.end();
  await once(out, 'finish');
}
