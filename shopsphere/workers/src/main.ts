import { loadShopConfig, requireInternalToken, runProcess } from '@shopsphere/shared/server';
import { createWorkersService } from './service.js';

const config = loadShopConfig();
requireInternalToken(config);
const svc = createWorkersService(config);

await runProcess({
  name: svc.name,
  logger: svc.logger,
  app: svc.app,
  port: config.ports.workers,
  host: config.host,
  // Start consuming once MongoDB is reachable; the HTTP probes answer meanwhile.
  start: () => void svc.start(),
  stop: svc.stop,
});
