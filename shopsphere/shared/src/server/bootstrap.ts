import { loadShopConfig, requireInternalToken } from './config.js';
import { SERVICE_NAMES, SHOP_VERSION, type ServiceKey } from '../constants.js';
import { observer } from './observability.js';
export function bootstrap(key: ServiceKey) {
  const config = loadShopConfig();
  requireInternalToken(config);
  const s = config.sentinel;
  observer.init(
    SERVICE_NAMES[key],
    SHOP_VERSION,
    s.environment ?? 'development',
    config.env !== 'test' && process.env.SHOP_OTEL_ENABLED !== 'false' && s.enabled,
    s.projectId,
  );
  return config;
}
