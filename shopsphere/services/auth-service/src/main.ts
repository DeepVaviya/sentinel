import { loadShopConfig, requireInternalToken, runProcess } from '@shopsphere/shared/server';
import { createAuthService } from './service.js';

const config = loadShopConfig();
requireInternalToken(config);
const svc = createAuthService(config);

await runProcess({
  name: svc.name,
  logger: svc.logger,
  app: svc.app,
  port: config.ports.auth,
  host: config.host,
  start: () => void svc.start(),
  stop: svc.stop,
});
