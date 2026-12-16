import path from 'node:path';
import { mkdirSync, rmSync } from 'node:fs';
import { TMP_DIR } from '../../runner/paths.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const OUT_DIR = path.join(TMP_DIR, 'logging');
const LOG = path.join(OUT_DIR, 'out.log');
const LINES = String(process.env.LOGGING_LINES ?? 1_000_000);

const node = (script, ...args) => [process.execPath, path.join(here, script), ...args];

export default {
  name: 'logging',
  description: 'Write many log lines to a file: console.log vs pino (sync and async)',
  beforeEach() {
    rmSync(OUT_DIR, { recursive: true, force: true });
    mkdirSync(OUT_DIR, { recursive: true });
  },
  variants: [
    // console.* writes to stdout; the runner redirects stdout to the log file.
    // When stdout is a file, Node writes to it synchronously.
    { name: 'console-object', command: node('console-object.mjs', LINES), stdoutFile: LOG },
    { name: 'console-json', command: node('console-json.mjs', LINES), stdoutFile: LOG },
    { name: 'pino-sync', command: node('pino.mjs', LINES, LOG, 'sync') },
    { name: 'pino-async', command: node('pino.mjs', LINES, LOG, 'async') },
  ],
};
