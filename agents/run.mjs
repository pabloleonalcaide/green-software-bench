// Measures the energy of a local coding agent (mini-swe-agent + Ollama) fixing
// small bugs. For each run: a fresh workspace with one injected bug, the agent
// in an offline container, powermetrics around the whole run, then the
// original tests decide whether the bug was fixed.
//
//   node agents/run.mjs --models qwen3:8b,qwen3:14b --contexts full,truncate --reps 2
//   node agents/run.mjs --no-energy --reps 1          # dry run, no sudo needed
import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { canUsePowermetrics, startPowermetrics, measureIdle } from '../runner/powermetrics.mjs';
import { tasks, prepareWorkspace, verifyWorkspace } from './workspace.mjs';
import { AGENTS_DIR, ROOT, TMP_DIR, RESULTS_DIR } from './paths.mjs';

const { values: opts } = parseArgs({
  options: {
    models: { type: 'string', default: 'qwen3:8b,qwen3:14b' },
    contexts: { type: 'string', default: 'full,truncate' },
    tasks: { type: 'string', default: tasks.map((t) => t.id).join(',') },
    reps: { type: 'string', default: '2' },
    cooldown: { type: 'string', default: '10' },
    idle: { type: 'string', default: '30' },
    interval: { type: 'string', default: '100' },
    seed: { type: 'string', default: '1' },
    'no-energy': { type: 'boolean', default: false },
  },
});

const OLLAMA_URL = 'http://localhost:11434';
const PYTHON = join(AGENTS_DIR, '.venv', 'bin', 'python');
const models = opts.models.split(',');
const contexts = opts.contexts.split(',');
const reps = Number(opts.reps);
const cooldownS = Number(opts.cooldown);
const idleS = Number(opts.idle);
const intervalMs = Number(opts.interval);
const measureEnergy = !opts['no-energy'];
const selectedTasks = opts.tasks.split(',').map((id) => {
  const task = tasks.find((t) => t.id === id);
  if (!task) throw new Error(`Unknown task "${id}"`);
  return task;
});

if (measureEnergy && !(await canUsePowermetrics())) {
  console.error('powermetrics needs sudo. Run `sudo -v` in this terminal first (or see agents/README.md).');
  process.exit(1);
}

// Deterministic shuffle, so a run order can be reproduced from its seed.
function shuffled(items, seed) {
  const out = items.slice();
  let state = seed >>> 0 || 1;
  const rand = () => ((state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

async function ollama(path, body) {
  const res = await fetch(`${OLLAMA_URL}${path}`, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`Ollama ${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

// Loads the model and keeps it in memory, so no run pays for loading it.
// num_ctx must match agents/agent.py: a different value would reload the model.
async function warmUp(model) {
  await ollama('/api/chat', {
    model,
    messages: [{ role: 'user', content: 'Reply with: ok' }],
    stream: false,
    think: false,
    keep_alive: '2h',
    options: { num_ctx: 16384, temperature: 0 },
  });
}

function runAgent({ workspace, issue, model, context, out }) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      PYTHON,
      [join(AGENTS_DIR, 'agent.py'), '--workspace', workspace, '--issue', issue, '--model', model, '--context', context, '--out', out],
      { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => (stdout += c));
    child.stderr.on('data', (c) => (stderr += c));
    child.on('close', (code) => {
      const last = stdout.trim().split('\n').pop();
      try {
        resolve(JSON.parse(last));
      } catch {
        reject(new Error(`agent.py exited with ${code}\n${stderr.slice(-2000)}`));
      }
    });
  });
}

// Energy (J) of the samples overlapping [startMs, endMs], each sample counted
// in proportion to its overlap. A sample covers [endedAt - ms, endedAt].
function energyBetween(timeline, startMs, endMs) {
  let joules = 0;
  for (const s of timeline) {
    const from = Math.max(startMs, s.endedAt - s.ms);
    const to = Math.min(endMs, s.endedAt);
    if (to > from) joules += s.powerW * ((to - from) / 1000);
  }
  return joules;
}

// ---------------------------------------------------------------- setup

const id = new Date().toISOString().replace(/[:.]/g, '-');
mkdirSync(RESULTS_DIR, { recursive: true });
const trajDir = join(RESULTS_DIR, `trajectories-${id}`);
mkdirSync(trajDir, { recursive: true });
const rawFile = join(RESULTS_DIR, `raw-${id}.jsonl`);

const ollamaVersion = await fetch(`${OLLAMA_URL}/api/version`).then((r) => r.json()).then((v) => v.version);
const meta = {
  id,
  startedAt: new Date().toISOString(),
  machine: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, memGB: Math.round(os.totalmem() / 2 ** 30), os: `${os.type()} ${os.release()}` },
  ollamaVersion,
  models,
  contexts,
  tasks: selectedTasks.map((t) => t.id),
  reps,
  cooldownS,
  intervalMs,
  seed: Number(opts.seed),
  measureEnergy,
};

let idleBefore = null;
if (measureEnergy) {
  console.log(`Measuring idle power for ${idleS} s...`);
  idleBefore = await measureIdle({ seconds: idleS, intervalMs });
  console.log(`  idle: ${idleBefore.avgPowerW.toFixed(2)} W`);
}
meta.idleBefore = idleBefore && { avgPowerW: idleBefore.avgPowerW, sampledS: idleBefore.sampledS };

// ---------------------------------------------------------------- runs

let n = 0;
const total = models.length * contexts.length * selectedTasks.length * reps;
for (const model of models) {
  // All runs of a model go together, in shuffled order, after one warm-up.
  console.log(`\nWarming up ${model}...`);
  await warmUp(model);
  const plan = [];
  for (const task of selectedTasks) for (const context of contexts) for (let rep = 1; rep <= reps; rep++) plan.push({ task, context, rep });

  for (const { task, context, rep } of shuffled(plan, Number(opts.seed) + models.indexOf(model))) {
    n += 1;
    const label = `${model} ${context} ${task.id} #${rep}`;
    const workspace = join(TMP_DIR, 'ws');
    prepareWorkspace(task, workspace);
    const out = join(trajDir, `${model.replace(':', '-')}_${context}_${task.id}_${rep}.json`);

    const meter = measureEnergy ? startPowermetrics({ intervalMs }) : null;
    if (meter) await meter.ready;
    const windowStart = Date.now();
    let summary;
    let error = null;
    try {
      summary = await runAgent({ workspace, issue: task.issue, model, context, out });
    } catch (e) {
      error = e.message;
    }
    const windowEnd = Date.now();
    if (meter) await meter.coverUntil(windowEnd);
    const energy = meter ? await meter.stop() : null;
    const solved = error ? false : verifyWorkspace(workspace);

    const row = { run: n, model, context, task: task.id, rep, solved, error, wallS: (windowEnd - windowStart) / 1000, ...summary };
    if (energy) {
      const idleW = idleBefore.avgPowerW;
      const detail = error ? { timings: [] } : JSON.parse(readFileSync(out, 'utf8'));
      const steps = detail.timings.map((t) => {
        const startMs = t.start * 1000;
        const endMs = t.end * 1000;
        const joules = energyBetween(energy.timeline, startMs, endMs);
        return { kind: t.kind, s: (endMs - startMs) / 1000, energyJ: joules, netEnergyJ: joules - idleW * ((endMs - startMs) / 1000), promptTokens: t.prompt_tokens ?? null, completionTokens: t.completion_tokens ?? null };
      });
      const sum = (kind, key) => steps.filter((s) => s.kind === kind).reduce((a, s) => a + s[key], 0);
      Object.assign(row, {
        energyJ: energy.energyJ,
        sampledS: energy.sampledS,
        netEnergyJ: energy.energyJ - idleW * energy.sampledS,
        avgPowerW: energy.avgPowerW,
        modelS: sum('model', 's'),
        modelEnergyJ: sum('model', 'energyJ'),
        toolsS: sum('tools', 's'),
        toolsEnergyJ: sum('tools', 'energyJ'),
        steps,
      });
      if (energy.sampledS < row.wallS) console.warn(`  warning: sampled ${energy.sampledS.toFixed(2)} s < wall ${row.wallS.toFixed(2)} s`);
    }
    appendFileSync(rawFile, JSON.stringify(row) + '\n');
    const e = row.netEnergyJ !== undefined ? `${row.netEnergyJ.toFixed(0)} J net` : 'no energy';
    console.log(`[${n}/${total}] ${label}: ${solved ? 'solved' : 'NOT solved'} (${row.exit_status ?? 'error'}), ${row.model_calls ?? '-'} calls, ${row.wallS.toFixed(1)} s, ${e}`);
    if (error) console.log(`  error: ${error.split('\n')[0]}`);
    if (cooldownS > 0 && n < total) await sleep(cooldownS * 1000);
  }
}

let idleAfter = null;
if (measureEnergy) {
  console.log(`\nMeasuring idle power for ${idleS} s...`);
  idleAfter = await measureIdle({ seconds: idleS, intervalMs });
  console.log(`  idle: ${idleAfter.avgPowerW.toFixed(2)} W`);
}
meta.idleAfter = idleAfter && { avgPowerW: idleAfter.avgPowerW, sampledS: idleAfter.sampledS };
meta.finishedAt = new Date().toISOString();
writeFileSync(join(RESULTS_DIR, `meta-${id}.json`), JSON.stringify(meta, null, 2));
console.log(`\nRaw results: ${rawFile}`);
