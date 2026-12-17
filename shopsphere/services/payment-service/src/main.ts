import { loadShopConfig, requireInternalToken, runProcess } from '@shopsphere/shared/server';
import { createPaymentService } from './service.js';

const config = loadShopConfig();
requireInternalToken(config);
const svc = createPaymentService(config);

await runProcess({
  name: svc.name,
  logger: svc.logger,
  app: svc.app,
  port: config.ports.payment,
  host: config.host,
  start: () => void svc.start(),
  stop: svc.stop,
});
