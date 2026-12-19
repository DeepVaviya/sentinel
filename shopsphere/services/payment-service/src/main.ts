import { bootstrap } from '@shopsphere/shared/bootstrap';
const config = bootstrap('payment');
const { runProcess } = await import('@shopsphere/shared/server');
const { createPaymentService } = await import('./service.js');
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
