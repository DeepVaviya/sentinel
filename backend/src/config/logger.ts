import { createRequire } from 'node:module';
import pino from 'pino';
import { env } from './env.js';

function prettyTransport() {
  if (env.isProduction || env.isTest) return undefined;
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'HH:MM:ss',
        ignore: 'pid,hostname,service',
        singleLine: true,
      },
    };
  } catch {
    return undefined;
  }
}

export const logger = pino({
  level: env.logLevel,
  base: { service: 'sentinel-api' },
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      'req.headers["x-csrf-token"]',
      'res.headers["set-cookie"]',
      '*.password',
      '*.passwordHash',
      '*.token',
    ],
    censor: '[redacted]',
  },
  transport: prettyTransport(),
});

export type Logger = typeof logger;
