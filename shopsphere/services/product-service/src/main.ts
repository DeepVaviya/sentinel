import { bootstrap } from '@shopsphere/shared/bootstrap';
const config = bootstrap('product');
const { runProcess } = await import('@shopsphere/shared/server');
const { createProductService } = await import('./service.js');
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
