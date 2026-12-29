import { renderConfig } from './config.mjs';
import { checkArtifacts } from './verify-build.mjs';

try {
  Object.assign(process.env, renderConfig(process.env));
  await checkArtifacts();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

// Import only after setting the origin. Application modules read configuration at import time.
await import('../../backend/dist/server.js');
