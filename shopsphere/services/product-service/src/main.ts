import { loadShopConfig, requireInternalToken, runProcess } from '@shopsphere/shared/server';
import { createProductService } from './service.js';

const config = loadShopConfig();
requireInternalToken(config);
const svc = createProductService(config);

await runProcess({
  name: svc.name,
  logger: svc.logger,
  app: svc.app,
  port: config.ports.product,
  host: config.host,
  start: () => void svc.start(),
  stop: svc.stop,
});
