import { spawnSync } from 'node:child_process';
import { checkArtifacts } from './verify-build.mjs';

if (!process.env.npm_execpath) throw new Error('Use npm run render:build from the repository root.');
for (const script of ['sdk:build', 'build']) {
  const result = spawnSync(process.execPath, [process.env.npm_execpath, 'run', script], {
    stdio: 'inherit',
    env: { ...process.env, SENTINEL_RENDER_PILOT: 'true' },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
await checkArtifacts();
console.log('Render build verified: API, model and dashboard assets present.');
