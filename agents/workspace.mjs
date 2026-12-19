import { cpSync, readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { AGENTS_DIR } from './paths.mjs';

export const PROJECT_DIR = join(AGENTS_DIR, 'project');
export const IMAGE = 'node:26-slim';
export const tasks = JSON.parse(readFileSync(join(AGENTS_DIR, 'tasks.json'), 'utf8'));

// Copies the clean project to `dir` and injects the task's bug.
export function prepareWorkspace(task, dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(PROJECT_DIR, dir, { recursive: true });
  const file = join(dir, task.file);
  const source = readFileSync(file, 'utf8');
  if (source.split(task.find).length !== 2) {
    throw new Error(`Task ${task.id}: the text to replace must appear exactly once in ${task.file}`);
  }
  writeFileSync(file, source.replace(task.find, task.replace));
}

// Runs the original tests against the agent's code, in an offline container.
// The test folder is restored first, so editing the tests does not count.
export function verifyWorkspace(dir) {
  rmSync(join(dir, 'test'), { recursive: true, force: true });
  cpSync(join(PROJECT_DIR, 'test'), join(dir, 'test'), { recursive: true });
  try {
    execFileSync(
      'docker',
      ['run', '--rm', '--network', 'none', '-v', `${dir}:/testbed`, '-w', '/testbed', IMAGE, 'node', '--test'],
      { stdio: 'pipe', timeout: 120_000 },
    );
    return true;
  } catch {
    return false;
  }
}
