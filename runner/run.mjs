import { parseArgs } from 'node:util';
import { mkdirSync, existsSync, writeFileSync, appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { allCases } from './cases.mjs';
import { timedRun } from './time.mjs';
import { canUsePowermetrics, startPowermetrics, measureIdle } from './powermetrics.mjs';
import { ROOT, RESULTS_DIR } from './paths.mjs';

const { values: opts } = parseArgs({
  options: {
    cases: { type: 'string', default: allCases.map((c) => c.name).join(',') },
    runs: { type: 'string', default: '10' },
    warmup: { type: 'string', default: '1' },
    cooldown: { type: 'string', default: '5' },
    idle: { type: 'string', default: '30' },
    interval: { type: 'string', default: '100' },
    'no-energy': { type: 'boolean', default: false },
  },
});

const runs = Number(opts.runs);
const warmup = Number(opts.warmup);
const cooldownS = Number(opts.cooldown);
const idleS = Number(opts.idle);
const intervalMs = Number(opts.interval);
const measureEnergy = !opts['no-energy'];

const selected = opts.cases.split(',').map((name) => {
  const found = allCases.find((c) => c.name === name);
  if (!found) throw new Error(`Unknown case "${name}". Available: ${allCases.map((c) => c.name).join(', ')}`);
  return found;
});

for (const c of selected) {
  for (const fixture of c.fixtures ?? []) {
    if (!existsSync(fixture)) {
      console.error(`Missing fixture ${fixture}. Run \`npm run setup\` first.`);
      process.exit(1);
    }
  }
}

if (measureEnergy) {
  if (process.platform !== 'darwin') {
    console.error('Energy is measured with macOS powermetrics. Use --no-energy on other platforms.');
    process.exit(1);
  }
  if (!(await canUsePowermetrics())) {
    console.error('powermetrics needs sudo. Run `sudo -v` in this terminal first, then run the benchmark again.');
    process.exit(1);
  }
}

// ---------------------------------------------------------------- metadata

const id = new Date().toISOString().replace(/[:.]/g, '-');
mkdirSync(RESULTS_DIR, { recursive: true });
const rawFile = `${RESULTS_DIR}/raw-${id}.csv`;
const metaFile = `${RESULTS_DIR}/meta-${id}.json`;

const meta = {
  id,
  startedAt: new Date().toISOString(),
  machine: {
    model: sysctl('hw.model'),
    cpu: sysctl('machdep.cpu.brand_string'),
    cores: os.cpus().length,
    memoryGB: Math.round(os.totalmem() / 1024 ** 3),
    os: `${os.type()} ${os.release()}`,
    macos: safeExec('sw_vers', ['-productVersion']),
  },
  node: process.version,
  params: { runs, warmup, cooldownS, idleS, intervalMs, measureEnergy },
  cases: selected.map((c) => ({ name: c.name, variants: c.variants.map((v) => v.name) })),
  idle: {},
};

writeFileSync(
  rawFile,
  'case,variant,run,wall_s,user_s,sys_s,max_rss_bytes,energy_j,idle_power_w,net_energy_j,samples\n',
);

// ---------------------------------------------------------------- run

if (measureEnergy) {
  console.log(`Measuring idle power for ${idleS}s. Don't touch the machine…`);
  const idle = await measureIdle({ seconds: idleS, intervalMs });
  meta.idle.before = idle;
  console.log(`Idle power: ${idle.avgPowerW.toFixed(2)} W`);
}
const idlePowerW = () => meta.idle.before?.avgPowerW ?? 0;

const pairs = selected.flatMap((c) => c.variants.map((v) => ({ c, v })));

if (warmup > 0) {
  console.log(`Warm-up: ${warmup} run(s) per variant`);
  for (let i = 0; i < warmup; i++) {
    for (const { c, v } of pairs) {
      c.beforeEach?.(v);
      await timedRun({ command: v.command, stdoutFile: v.stdoutFile, cwd: ROOT });
    }
  }
}

for (let run = 1; run <= runs; run++) {
  // Shuffle the order every round so thermal drift and background noise
  // don't always hit the same variant.
  for (const { c, v } of shuffle(pairs)) {
    c.beforeEach?.(v);
    if (cooldownS > 0) await sleep(cooldownS * 1000);

    const meter = measureEnergy ? startPowermetrics({ intervalMs }) : null;
    // Start the workload only once powermetrics is sampling, and stop the meter
    // only after a sample that ends after the workload (see powermetrics.mjs).
    if (meter) await meter.ready;
    const t = await timedRun({ command: v.command, stdoutFile: v.stdoutFile, cwd: ROOT });
    if (meter) await meter.coverUntil(Date.now());
    const e = meter ? await meter.stop() : null;

    // The window must be at least as long as the run. If it isn't, the energy
    // is underestimated: warn instead of silently recording it.
    if (e && e.sampledS < t.wallS) {
      console.warn(
        `  warning: sampled ${e.sampledS.toFixed(2)}s but the run took ${t.wallS.toFixed(2)}s; energy is underestimated`,
      );
    }

    const energyJ = e?.energyJ ?? '';
    // The sampling window is a bit longer than the run (up to one sample at
    // each end); subtract idle over that whole window so the margin doesn't
    // count as workload energy.
    const netEnergyJ = e ? Math.max(0, e.energyJ - idlePowerW() * e.sampledS) : '';
    appendFileSync(
      rawFile,
      [c.name, v.name, run, t.wallS, t.userS, t.sysS, t.maxRssBytes,
        fmt(energyJ), fmt(e ? idlePowerW() : ''), fmt(netEnergyJ), e?.samples ?? ''].join(',') + '\n',
    );
    console.log(
      `[${run}/${runs}] ${c.name}/${v.name}: ${t.wallS.toFixed(2)}s wall` +
        (e ? `, ${e.energyJ.toFixed(1)} J (${Number(netEnergyJ).toFixed(1)} J net)` : ''),
    );
  }
}

if (measureEnergy) {
  if (cooldownS > 0) await sleep(cooldownS * 1000);
  console.log(`Measuring idle power again for ${idleS}s…`);
  meta.idle.after = await measureIdle({ seconds: idleS, intervalMs });
  const drift = meta.idle.after.avgPowerW - meta.idle.before.avgPowerW;
  console.log(`Idle power after: ${meta.idle.after.avgPowerW.toFixed(2)} W (drift ${drift >= 0 ? '+' : ''}${drift.toFixed(2)} W)`);
}

meta.finishedAt = new Date().toISOString();
writeFileSync(metaFile, JSON.stringify(meta, null, 2));
console.log(`\nRaw results: ${rawFile}\nRun \`npm run summary\` to see the table.`);

// ---------------------------------------------------------------- helpers

function shuffle(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function fmt(value) {
  return typeof value === 'number' ? value.toFixed(3) : value;
}

function sysctl(key) {
  return safeExec('sysctl', ['-n', key]);
}

function safeExec(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
}
