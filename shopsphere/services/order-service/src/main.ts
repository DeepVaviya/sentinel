import { loadShopConfig, requireInternalToken, runProcess } from '@shopsphere/shared/server';
import { createOrderService } from './service.js';

const config = loadShopConfig();
requireInternalToken(config);
const svc = createOrderService(config);

await runProcess({
  name: svc.name,
  logger: svc.logger,
  app: svc.app,
  port: config.ports.order,
  host: config.host,
  start: () => void svc.start(),
  stop: svc.stop,
});
