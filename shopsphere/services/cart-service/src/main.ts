import { loadShopConfig, requireInternalToken, runProcess } from '@shopsphere/shared/server';
import { createCartService } from './service.js';

const config = loadShopConfig();
requireInternalToken(config);
const svc = createCartService(config);

await runProcess({
  name: svc.name,
  logger: svc.logger,
  app: svc.app,
  port: config.ports.cart,
  host: config.host,
  start: () => void svc.start(),
  stop: svc.stop,
});
