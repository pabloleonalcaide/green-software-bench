// Sanity check: every task's bug must make the tests fail, and the clean
// project must pass. Run: node agents/check-tasks.mjs
import { join } from 'node:path';
import { cpSync, rmSync } from 'node:fs';
import { tasks, prepareWorkspace, verifyWorkspace, PROJECT_DIR } from './workspace.mjs';
import { TMP_DIR } from './paths.mjs';

let ok = true;
const clean = join(TMP_DIR, 'check-clean');
rmSync(clean, { recursive: true, force: true });
cpSync(PROJECT_DIR, clean, { recursive: true });
const cleanPasses = verifyWorkspace(clean);
console.log(`clean project: ${cleanPasses ? 'pass' : 'FAIL'}`);
ok &&= cleanPasses;

for (const task of tasks) {
  const dir = join(TMP_DIR, `check-${task.id}`);
  prepareWorkspace(task, dir);
  const passes = verifyWorkspace(dir);
  console.log(`${task.id}: ${passes ? 'PASSES (bug not caught)' : 'fails as expected'}`);
  ok &&= !passes;
}
process.exit(ok ? 0 : 1);
