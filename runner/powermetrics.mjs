import { spawn } from 'node:child_process';

// Samples the SoC power (CPU + GPU + ANE) with macOS `powermetrics` and
// integrates it over time to get energy in joules.
//
// powermetrics needs root. We call it through `sudo -n` so it never prompts:
// either the user runs `sudo -v` first to cache their credentials (enough for
// short runs), or a sudoers rule lets them run only powermetrics without a
// password (needed for runs longer than the sudo cache, see agents/README.md).

const ELAPSED_RE = /\(([\d.]+)ms elapsed\)/;
const COMBINED_RE = /Combined Power \(CPU \+ GPU \+ ANE\):\s*([\d.]+)\s*mW/;

// Checks with powermetrics itself, so a rule that allows only powermetrics passes.
export async function canUsePowermetrics() {
  return new Promise((resolve) => {
    const child = spawn('sudo', ['-n', 'powermetrics', '-h'], { stdio: 'ignore' });
    child.on('close', (code) => resolve(code === 0));
    child.on('error', () => resolve(false));
  });
}

// Measurement window. Samples are contiguous, and each one is reported when
// it ends. To be sure the window covers the whole workload:
//   1. `await meter.ready` before starting the workload: the first sample has
//      ended, so sampling is already running when the workload starts.
//   2. `await meter.coverUntil(Date.now())` when the workload ends: waits for
//      the first sample that ends after that moment, so the tail is covered too.
// `-b 1` makes powermetrics write line by line; without it, output to a pipe
// is block-buffered and samples arrive late.
// The few extra milliseconds at both ends are mostly idle, and run.mjs
// subtracts idle power over the whole sampled time.
export function startPowermetrics({ intervalMs = 100 } = {}) {
  const child = spawn(
    'sudo',
    ['-n', 'powermetrics', '--samplers', 'cpu_power', '-i', String(intervalMs), '-b', '1'],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let buffer = '';
  let lastElapsedMs = intervalMs;
  let energyJ = 0;
  let sampledMs = 0;
  let samples = 0;
  // One entry per sample: when it ended (ms since epoch), its length and average power.
  const timeline = [];
  let stderr = '';
  let exited = false;
  const sampleListeners = new Set();

  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  // Avoid an unhandled rejection if the caller never awaits `ready`.
  ready.catch(() => {});

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const elapsed = ELAPSED_RE.exec(line);
      if (elapsed) {
        lastElapsedMs = Number(elapsed[1]);
        continue;
      }
      const combined = COMBINED_RE.exec(line);
      if (combined) {
        const powerW = Number(combined[1]) / 1000;
        energyJ += powerW * (lastElapsedMs / 1000);
        sampledMs += lastElapsedMs;
        samples += 1;
        const endedAt = Date.now();
        timeline.push({ endedAt, ms: lastElapsedMs, powerW });
        if (samples === 1) resolveReady();
        for (const listener of sampleListeners) listener(endedAt);
      }
    }
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  const closed = new Promise((resolve) => {
    child.on('close', () => {
      exited = true;
      rejectReady(new Error(`powermetrics exited before its first sample. stderr: ${stderr.trim() || '(empty)'}`));
      for (const listener of sampleListeners) listener(null);
      resolve();
    });
  });

  return {
    ready,

    // Resolves once a sample that ends after `timeMs` has been read.
    coverUntil(timeMs, { timeoutMs = intervalMs * 10 + 2000 } = {}) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          sampleListeners.delete(listener);
          reject(new Error(`no powermetrics sample arrived within ${timeoutMs} ms after the workload ended`));
        }, timeoutMs);
        const listener = (endedAt) => {
          if (endedAt !== null && endedAt <= timeMs) return;
          clearTimeout(timer);
          sampleListeners.delete(listener);
          if (endedAt === null) reject(new Error('powermetrics exited before covering the workload'));
          else resolve();
        };
        if (exited) listener(null);
        else sampleListeners.add(listener);
      });
    },

    async stop() {
      // Counters are read before SIGINT: the partial sample powermetrics may
      // print on exit is not part of the window.
      const result = { energyJ, sampledMs, samples, timeline: timeline.slice() };
      child.kill('SIGINT');
      // sudo does not always relay SIGINT to powermetrics (seen with a sudoers
      // NOPASSWD rule), and powermetrics runs as root, so we cannot signal it.
      // Closing its stdout makes its next write fail, and it exits.
      child.stdout.destroy();
      await closed;
      if (result.samples === 0) {
        throw new Error(`powermetrics returned no samples. stderr: ${stderr.trim() || '(empty)'}`);
      }
      const sampledS = result.sampledMs / 1000;
      return {
        energyJ: result.energyJ,
        sampledS,
        samples: result.samples,
        avgPowerW: result.energyJ / sampledS,
        timeline: result.timeline,
      };
    },
  };
}

// Average power of the machine doing nothing, used to subtract the idle draw
// from each run.
export async function measureIdle({ seconds, intervalMs }) {
  const meter = startPowermetrics({ intervalMs });
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  return meter.stop();
}
