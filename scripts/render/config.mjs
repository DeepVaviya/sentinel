// Pure validation. Never print raw URLs, parser errors, secrets or the environment.
export function renderConfig(input) {
  const invalid = (name) => { throw new Error('Invalid Render setting: ' + name); };
  if (input.NODE_ENV !== 'production') invalid('NODE_ENV');
  if (input.SENTINEL_RENDER_PILOT !== 'true') invalid('SENTINEL_RENDER_PILOT');
  if (!/^[1-9]\d{0,4}$/.test(input.PORT ?? '') || Number(input.PORT) > 65535) invalid('PORT');
  if ((input.SESSION_SECRET?.trim().length ?? 0) < 32) invalid('SESSION_SECRET');
  const origin = (value, name) => {
    let url;
    try {
      url = new URL(value);
    } catch {
      return invalid(name);
    }
    if (url.protocol !== 'https:' || !url.hostname.includes('.') ||
        (value !== url.origin && value !== url.origin + '/')) invalid(name);
    return url.origin;
  };
  const external = origin(input.RENDER_EXTERNAL_URL, 'RENDER_EXTERNAL_URL');
  const allowed = new Set([external]);
  if (input.CLIENT_ORIGIN) allowed.add(origin(input.CLIENT_ORIGIN, 'CLIENT_ORIGIN'));

  let mongo;
  try {
    mongo = new URL(input.MONGODB_URI);
  } catch {
    return invalid('MONGODB_URI');
  }
  if (mongo.protocol !== 'mongodb+srv:' || !/^[a-z0-9.-]+\.mongodb\.net$/i.test(mongo.hostname) ||
      !mongo.username || !mongo.password || mongo.port || mongo.hash ||
      !/^\/[a-zA-Z0-9_-]{1,63}$/.test(mongo.pathname) ||
      /^\/(admin|local|config)$/i.test(mongo.pathname)) invalid('MONGODB_URI');
  for (const [key, value] of mongo.searchParams) {
    if (/^(ssl|tls)$/i.test(key) && value.toLowerCase() !== 'true') invalid('MONGODB_URI');
    if (/^(tlsInsecure|tlsAllowInvalidCertificates|tlsAllowInvalidHostnames)$/i.test(key) &&
        value.toLowerCase() !== 'false') invalid('MONGODB_URI');
  }
  const registration = input.SENTINEL_REGISTRATION_OPEN ?? 'false';
  if (!['true', 'false'].includes(registration)) invalid('SENTINEL_REGISTRATION_OPEN');
  for (const key of ['SENTINEL_RECOVERY_ENABLED', 'OBS_ENABLED', 'SENTINEL_COPILOT']) {
    if (input[key] && input[key] !== 'false') invalid(key);
  }
  return {
    HOST: '0.0.0.0',
    CLIENT_ORIGIN: [...allowed].join(','),
    COOKIE_SECURE: 'true',
    TRUST_PROXY: 'true',
    SERVE_FRONTEND: 'true',
    SENTINEL_REGISTRATION_OPEN: registration,
    SENTINEL_RECOVERY_ENABLED: 'false',
    OBS_ENABLED: 'false',
    SENTINEL_COPILOT: 'false',
  };
}
