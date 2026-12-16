import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const FIXTURES_DIR = path.join(ROOT, 'fixtures');
export const TMP_DIR = path.join(ROOT, '.tmp');
export const RESULTS_DIR = path.join(ROOT, 'results');
export const BIN = (name) => path.join(ROOT, 'node_modules', '.bin', name);
