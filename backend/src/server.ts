import { createServer } from 'node:http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectWithRetry, disconnectDatabase } from './config/database.js';
import { createApp } from './app.js';
import { createServices } from './services/container.js';
import { createSocketServer } from './sockets/index.js';
import { installRedisAdapter } from './sockets/redis.js';

import { startWorker } from './services/recovery/engine.js';
async function main() {
  const services = createServices({ logger });
  await services.inference.load();

  const app = createApp(services);
  const httpServer = createServer(app);
  const io = createSocketServer(httpServer, services, logger);
  if (env.socketRedisUrl) {
    if (env.sessionSecretIsEphemeral) throw Error('Set a shared SESSION_SECRET for clustered sockets');
    await installRedisAdapter(io, env.socketRedisUrl, env.socketPrefix, logger);
    logger.info('Socket.IO Redis relay ready');
  }

  if (env.sessionSecretIsEphemeral) {
    logger.warn(
      'SESSION_SECRET is not set: using a random secret for this process. Copy .env.example to .env and set one.',
    );
  }

  let stopRecovery: (() => void) | undefined;
  const db = connectWithRetry(env.mongodbUri, logger, async () => {
    const interrupted = await services.simulations.markInterruptedSessions();
    if (interrupted)
      logger.info({ interrupted }, 'Marked simulations left running by a previous process as interrupted');
    services.live.start();
    stopRecovery?.();
    stopRecovery = startWorker(services.realtime, () =>
      logger.warn('Recovery worker could not commit. Rechecking durable state.'),
    );
  });

  httpServer.listen(env.port, env.host, () => {
    logger.info(`Sentinel API listening on http://${env.host}:${env.port}/api/v1 (${env.nodeEnv})`);
  });
  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      logger.fatal(`Port ${env.port} is already in use. Stop the other process or set PORT in .env.`);
    } else {
      logger.fatal({ err }, 'HTTP server error');
    }
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down gracefully');
    const force = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, 10_000);
    force.unref();
    try {
      stopRecovery?.();
      db.cancel();
      await services.simulations.shutdown();
      await services.live.stop();
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await disconnectDatabase();
      logger.info('Shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => logger.error({ reason }, 'Unhandled promise rejection'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start Sentinel API');
  process.exit(1);
});
