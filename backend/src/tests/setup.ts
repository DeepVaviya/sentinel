// Runs before each test file is imported, so these values are what config/env.ts sees.
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = process.env.TEST_LOG_LEVEL ?? 'silent';
process.env.SESSION_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.BCRYPT_ROUNDS = '4';
process.env.AUTH_RATE_LIMIT_MAX = '1000';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.SIMULATION_TICK_MS = '1000';
