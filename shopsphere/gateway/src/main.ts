import { bootstrap } from '@shopsphere/shared/bootstrap';
const config = bootstrap('gateway');
const { runProcess } = await import('@shopsphere/shared/server');
const { createGateway } = await import('./service.js');
const gw = createGateway(config);

await runProcess({
  name: gw.name,
  logger: gw.logger,
  app: gw.app,
  port: config.ports.gateway,
  host: config.host,
  stop: gw.stop,
});
