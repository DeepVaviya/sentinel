import mongoose from 'mongoose';
import type { Logger } from './logger.js';

mongoose.set('strictQuery', true);
// Fail fast with a 503 instead of silently queueing queries while MongoDB is down.
mongoose.set('bufferCommands', false);

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === mongoose.ConnectionStates.connected;
}

function redactUri(uri: string): string {
  return uri.replace(/\/\/([^@/]+)@/, '//***@');
}

/** Connects once and ensures all model indexes exist (unique and TTL indexes are relied upon). */
export async function connectDatabase(uri: string, logger: Logger): Promise<void> {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000, maxPoolSize: 20 });
  await Promise.all(Object.values(mongoose.models).map((m) => m.createIndexes()));
  logger.info({ uri: redactUri(uri) }, 'MongoDB connected');
}

/**
 * Keeps retrying the initial connection so the API can start (and report /ready = 503)
 * while MongoDB is still starting or not yet installed.
 */
export function connectWithRetry(
  uri: string,
  logger: Logger,
  onConnected: () => void | Promise<void>,
  retryMs = 5000,
): { cancel: () => void } {
  let cancelled = false;
  let timer: NodeJS.Timeout | undefined;
  const attempt = async () => {
    try {
      await connectDatabase(uri, logger);
      if (!cancelled) await onConnected();
    } catch (err) {
      if (cancelled) return;
      logger.error(
        { err: (err as Error).message, uri: redactUri(uri) },
        `MongoDB unavailable. Retrying in ${retryMs / 1000}s. Start MongoDB or set MONGODB_URI (see README).`,
      );
      timer = setTimeout(attempt, retryMs);
    }
  };
  void attempt();
  return {
    cancel: () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    },
  };
}

export async function disconnectDatabase(): Promise<void> {
  await mongoose.disconnect();
}
