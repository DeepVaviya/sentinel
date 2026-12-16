import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';

const VALID_ID = /^[\w.-]{8,64}$/;

/** Assigns a request id (honouring a well-formed incoming X-Request-Id) and reports request duration. */
export const requestContext: RequestHandler = (req, res, next) => {
  const incoming = req.get('x-request-id');
  req.id = incoming && VALID_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', req.id);

  const started = process.hrtime.bigint();
  const writeHead = res.writeHead;
  res.writeHead = function patchedWriteHead(this: typeof res, ...args: Parameters<typeof writeHead>) {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    if (!this.headersSent) this.setHeader('Server-Timing', `app;dur=${ms.toFixed(1)}`);
    return writeHead.apply(this, args);
  } as typeof writeHead;
  next();
};
