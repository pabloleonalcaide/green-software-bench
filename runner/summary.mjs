import { parseArgs } from 'node:util';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { allCases } from './cases.mjs';
import { RESULTS_DIR } from './paths.mjs';

// Turns a raw-*.csv into a per-variant table (median and interquartile range)
// and an SCI estimate per run, following the Green Software Foundation spec:
//   SCI = (E × I + M) per R
// E: energy of one run (kWh). We use the gross energy measured during the run,
//    not the idle-subtracted one: the SCI counts all the energy of the
//    hardware reserved for the software, and the machine is reserved for it.
// I: grid carbon intensity (gCO2eq/kWh). Default: Spain 2025 mean, Electricity Maps.
// M: embodied emissions of the machine, amortised over its lifetime and
//    allocated by the time the run takes. Default: MacBook Pro 14" M4 Pro,
//    ~175 kg CO2e (Apple PER, Oct 2024, without the use phase) over 4 years.
// R: one run of the case (one file processed, one batch of logs, one build).

const { values: opts, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    intensity: { type: 'string', default: '132' },
    'embodied-kg': { type: 'string', default: '175' },
    'lifetime-years': { type: 'string', default: '4' },
  },
});

const intensity = Number(opts.intensity);
const embodiedG = Number(opts['embodied-kg']) * 1000;
const lifetimeS = Number(opts['lifetime-years']) * 365 * 24 * 3600;

const rawFile = positionals[0] ?? latestRaw();
const rows = parseCsv(readFileSync(rawFile, 'utf8'));
const hasEnergy = rows.some((r) => r.energy_j !== '');

const groups = new Map();
for (const r of rows) {
  const key = `${r.case}/${r.variant}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(r);
}

const lines = [
  `# Results ${path.basename(rawFile, '.csv').replace('raw-', '')}`,
  '',
  `Median (p25–p75) of ${Math.max(...[...groups.values()].map((g) => g.length))} runs per variant.`,
  hasEnergy
    ? `SCI with I = ${intensity} gCO2eq/kWh and M = ${opts['embodied-kg']} kg over ${opts['lifetime-years']} years.`
    : 'No energy data (run without --no-energy to measure it).',
  '',
];

for (const c of allCases) {
  const variants = c.variants.map((v) => ({ v, runs: groups.get(`${c.name}/${v.name}`) })).filter((x) => x.runs);
  if (!variants.length) continue;

  lines.push(`## ${c.name}`, '', c.description, '');
  const header = ['variant', 'wall (s)', 'CPU (s)', 'peak RSS (MB)'];
  if (hasEnergy) header.push('net energy (J)', 'vs baseline', 'SCI (mg CO2e/run)', 'of which M');
  lines.push(`| ${header.join(' | ')} |`, `|${header.map(() => '---').join('|')}|`);

  let baselineEnergy;
  for (const { v, runs } of variants) {
    const wall = runs.map((r) => Number(r.wall_s));
    const cpu = runs.map((r) => Number(r.user_s) + Number(r.sys_s));
    const rss = runs.map((r) => Number(r.max_rss_bytes) / 1024 ** 2);
    const cells = [v.name, stat(wall, 2), stat(cpu, 2), stat(rss, 0)];

    if (hasEnergy) {
      const net = runs.map((r) => Number(r.net_energy_j));
      const sci = runs.map((r) => sciMg(Number(r.energy_j), Number(r.wall_s)));
      const embodied = runs.map((r) => embodiedMg(Number(r.wall_s)));
      const medNet = median(net);
      baselineEnergy ??= medNet;
      const ratio = medNet / baselineEnergy;
      cells.push(
        stat(net, 1),
        v === variants[0].v ? 'baseline' : `${ratio < 1 ? '−' : '+'}${Math.abs((ratio - 1) * 100).toFixed(0)}%`,
        stat(sci, 1),
        `${((median(embodied) / median(sci)) * 100).toFixed(0)}%`,
      );
    }
    lines.push(`| ${cells.join(' | ')} |`);
  }
  lines.push('');
}

const output = lines.join('\n');
console.log(output);
const summaryFile = rawFile.replace('raw-', 'summary-').replace(/\.csv$/, '.md');
writeFileSync(summaryFile, output + '\n');
console.log(`Saved to ${summaryFile}`);

// ---------------------------------------------------------------- helpers

function sciMg(energyJ, wallS) {
  const operationalG = (energyJ / 3_600_000) * intensity;
  return (operationalG + embodiedMg(wallS) / 1000) * 1000;
}

function embodiedMg(wallS) {
  return embodiedG * (wallS / lifetimeS) * 1000;
}

function stat(values, decimals) {
  const f = (x) => x.toFixed(decimals);
  return `${f(median(values))} (${f(quantile(values, 0.25))}–${f(quantile(values, 0.75))})`;
}

function median(values) {
  return quantile(values, 0.5);
}

function quantile(values, q) {
  const sorted = [...values].sort((a, b) => a - b);
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

function parseCsv(text) {
  const [head, ...body] = text.trim().split('\n');
  const keys = head.split(',');
  return body.map((line) => Object.fromEntries(line.split(',').map((v, i) => [keys[i], v])));
}

function latestRaw() {
  if (!existsSync(RESULTS_DIR)) throw new Error('No results yet. Run `npm run bench` first.');
  const files = readdirSync(RESULTS_DIR).filter((f) => f.startsWith('raw-')).sort();
  if (!files.length) throw new Error('No results yet. Run `npm run bench` first.');
  return path.join(RESULTS_DIR, files.at(-1));
}
