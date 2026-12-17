import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Express } from 'express';
import type { Logger } from './logger.js';

export interface RunningServer {
  server: Server;
  port: number;
  close: () => Promise<void>;
}

/** Starts an HTTP server. Port 0 picks a free port (tests). */
export function listen(app: Express, port: number, host = '127.0.0.1'): Promise<RunningServer> {
  return new Promise((resolve, reject) => {
    const server = createServer(app);
    server.keepAliveTimeout = 5000;
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const actual = (server.address() as AddressInfo).port;
      resolve({
        server,
        port: actual,
        close: () =>
          new Promise<void>((res) => {
            server.close(() => res());
            server.closeIdleConnections();
          }),
      });
    });
  });
}

/**
 * Runs a service process: listens, logs a clear message when the port is taken, and shuts down
 * gracefully (stop accepting requests, finish in-flight work, close connections) on SIGINT/SIGTERM.
 */
export async function runProcess(opts: {
  name: string;
  logger: Logger;
  app?: Express;
  port?: number;
  host?: string;
  start?: () => void | Promise<void>;
  stop: () => Promise<void>;
}): Promise<void> {
  const { logger } = opts;
  let http: RunningServer | undefined;
  if (opts.app && opts.port !== undefined) {
    try {
      http = await listen(opts.app, opts.port, opts.host);
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      logger.fatal(
        e.code === 'EADDRINUSE'
          ? `Port ${opts.port} is already in use. Stop the other process or change the port in shopsphere/.env.`
          : `Could not start: ${e.message}`,
      );
      process.exit(1);
    }
    logger.info(`${opts.name} listening on http://${opts.host ?? '127.0.0.1'}:${http.port}`);
  }
  await opts.start?.();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down gracefully');
    const force = setTimeout(() => {
      logger.error('Graceful shutdown timed out; forcing exit');
      process.exit(1);
    }, 15_000);
    force.unref();
    try {
      await http?.close();
      await opts.stop();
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
