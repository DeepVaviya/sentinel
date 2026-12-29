import { defineConfig } from 'vitest/config';
import base from './vitest.config.js';

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: ['src/browser/*.test.ts'],
    env: {
      SERVE_FRONTEND: 'true',
      SENTINEL_RECOVERY_ENABLED: 'false',
      OBS_ENABLED: 'false',
      COOKIE_SECURE: 'false',
    },
    testTimeout: 60000,
  },
});
