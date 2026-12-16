import { spawn } from 'node:child_process';

// Samples the SoC power (CPU + GPU + ANE) with macOS `powermetrics` and
// integrates it over time to get energy in joules.
//
// powermetrics needs root. We call it through `sudo -n` so it never prompts:
// the user runs `sudo -v` once before the benchmark to cache their credentials.

const ELAPSED_RE = /\(([\d.]+)ms elapsed\)/;
const COMBINED_RE = /Combined Power \(CPU \+ GPU \+ ANE\):\s*([\d.]+)\s*mW/;

export async function canUsePowermetrics() {
  return new Promise((resolve) => {
    const child = spawn('sudo', ['-n', 'true'], { stdio: 'ignore' });
    child.on('close', (code) => resolve(code === 0));
    child.on('error', () => resolve(false));
  });
}

export function startPowermetrics({ intervalMs = 100 } = {}) {
  const child = spawn(
    'sudo',
    ['-n', 'powermetrics', '--samplers', 'cpu_power', '-i', String(intervalMs)],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let buffer = '';
  let lastElapsedMs = intervalMs;
  let energyJ = 0;
  let sampledMs = 0;
  let samples = 0;
  let stderr = '';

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
      }
    }
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  const closed = new Promise((resolve) => child.on('close', resolve));

  return {
    async stop() {
      child.kill('SIGINT');
      await closed;
      if (samples === 0) {
        throw new Error(`powermetrics returned no samples. stderr: ${stderr.trim() || '(empty)'}`);
      }
      const sampledS = sampledMs / 1000;
      return { energyJ, sampledS, samples, avgPowerW: energyJ / sampledS };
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
