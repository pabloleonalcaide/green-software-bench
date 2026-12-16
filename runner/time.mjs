import { spawn } from 'node:child_process';
import { openSync, closeSync } from 'node:fs';

// Runs a command under `/usr/bin/time -l` (BSD time on macOS) to get wall
// time, CPU time and peak memory of the child process tree root.

const REAL_RE = /([\d.]+)\s+real\s+([\d.]+)\s+user\s+([\d.]+)\s+sys/;
const RSS_RE = /(\d+)\s+maximum resident set size/;

export function timedRun({ command, stdoutFile, cwd }) {
  return new Promise((resolve, reject) => {
    const stdoutFd = stdoutFile ? openSync(stdoutFile, 'w') : 'ignore';
    const child = spawn('/usr/bin/time', ['-l', ...command], {
      cwd,
      stdio: ['ignore', stdoutFd, 'pipe'],
    });

    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('error', reject);
    child.on('close', (code) => {
      if (typeof stdoutFd === 'number') closeSync(stdoutFd);
      if (code !== 0) {
        reject(new Error(`"${command.join(' ')}" exited with ${code}:\n${stderr.slice(-2000)}`));
        return;
      }
      const real = REAL_RE.exec(stderr);
      const rss = RSS_RE.exec(stderr);
      if (!real || !rss) {
        reject(new Error(`Could not parse /usr/bin/time output:\n${stderr.slice(-2000)}`));
        return;
      }
      resolve({
        wallS: Number(real[1]),
        userS: Number(real[2]),
        sysS: Number(real[3]),
        maxRssBytes: Number(rss[1]),
      });
    });
  });
}
