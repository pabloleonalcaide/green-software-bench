import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const AGENTS_DIR = dirname(fileURLToPath(import.meta.url));
export const ROOT = dirname(AGENTS_DIR);
export const TMP_DIR = join(ROOT, '.tmp', 'agents');
export const RESULTS_DIR = join(ROOT, 'results', 'agents');
