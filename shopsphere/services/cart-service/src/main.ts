import { bootstrap } from '@shopsphere/shared/bootstrap';
const config = bootstrap('cart');
const { runProcess } = await import('@shopsphere/shared/server');
const { createCartService } = await import('./service.js');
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
