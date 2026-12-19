import { bootstrap } from '@shopsphere/shared/bootstrap';
const config = bootstrap('workers');
const { runProcess } = await import('@shopsphere/shared/server');
const { createWorkersService } = await import('./service.js');
const svc = createWorkersService(config);

await runProcess({
  name: svc.name,
  logger: svc.logger,
  app: svc.app,
  port: config.ports.workers,
  host: config.host,
  // Start consuming once MongoDB is reachable; the HTTP probes answer meanwhile.
  start: () => void svc.start(),
  stop: svc.stop,
});
