import { traceFields } from './observability.js';
import { createRequire } from 'node:module';
import pino, { type DestinationStream, type Logger } from 'pino';

export type { Logger };

/** Keys that must never reach a log line, wherever they appear (one level deep). */
const REDACT = [
  'req.headers.cookie',
  'req.headers.authorization',
  'headers.cookie',
  'headers.authorization',
  'headers["x-internal-token"]',
  'headers["x-csrf-token"]',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.passwordHash',
  '*.token',
  '*.tokenHash',
  '*.internalToken',
  '*.email',
  '*.phone',
  'password',
  'token',
  'email',
];

function prettyTransport(enabled: boolean) {
  if (!enabled) return undefined;
  try {
    createRequire(import.meta.url).resolve('pino-pretty');
    return {
      target: 'pino-pretty',
      options: {
        colorize: true,
        translateTime: 'HH:MM:ss',
        ignore: 'pid,hostname,service,version',
        singleLine: true,
      },
    };
  } catch {
    return undefined;
  }
}

/** Structured JSON logger. Every line carries the service name and version. */
export function createLogger(opts: {
  service: string;
  version: string;
  level: string;
  pretty?: boolean;
  destination?: DestinationStream;
}): Logger {
  const options = {
    level: opts.level,
    mixin: () => traceFields(),
    base: { service: opts.service, version: opts.version },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label: string) => ({ level: label }) },
    redact: { paths: REDACT, censor: '[redacted]' },
    transport: opts.destination ? undefined : prettyTransport(opts.pretty ?? false),
  };
  return opts.destination ? pino(options, opts.destination) : pino(options);
}

/** Masks an email for the few log lines that need to identify a recipient. */
export function maskEmail(email: string): string {
  const [user = '', domain = ''] = email.split('@');
  return `${user.slice(0, 2)}***@${domain}`;
}
