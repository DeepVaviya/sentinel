import { loadShopConfig, requireInternalToken, runProcess } from '@shopsphere/shared/server';
import { createGateway } from './service.js';

const config = loadShopConfig();
requireInternalToken(config);
const gw = createGateway(config);

await runProcess({
  name: gw.name,
  logger: gw.logger,
  app: gw.app,
  port: config.ports.gateway,
  host: config.host,
  stop: gw.stop,
});
