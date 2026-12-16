import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Locates the repository root (the folder holding ml/models/model.json) by walking up from this
 * module. Works for both `src/config/paths.ts` (tsx) and the bundled `dist/server.js`.
 */
function findRepoRoot(start: string): string {
  let dir = start;
  for (let i = 0; i < 8; i += 1) {
    if (existsSync(join(dir, 'ml', 'models', 'model.json')) && existsSync(join(dir, 'package.json')))
      return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolve(start, '../../..');
}

export const REPO_ROOT = findRepoRoot(dirname(fileURLToPath(import.meta.url)));
export const DEFAULT_MODEL_PATH = join(REPO_ROOT, 'ml', 'models', 'model.json');
export const FRONTEND_DIST = join(REPO_ROOT, 'frontend', 'dist');
