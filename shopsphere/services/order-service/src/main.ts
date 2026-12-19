import { bootstrap } from '@shopsphere/shared/bootstrap';
const config = bootstrap('order');
const { runProcess } = await import('@shopsphere/shared/server');
const { createOrderService } = await import('./service.js');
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
