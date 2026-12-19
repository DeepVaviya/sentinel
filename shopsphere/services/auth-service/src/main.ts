import { bootstrap } from '@shopsphere/shared/bootstrap';
const config = bootstrap('auth');
const { runProcess } = await import('@shopsphere/shared/server');
const { createAuthService } = await import('./service.js');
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
