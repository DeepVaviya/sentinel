import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Signed double-submit token: random value plus an HMAC, so a forged cookie without the secret is rejected. */
export function createCsrf(secret: string) {
  const sign = (value: string) => createHmac('sha256', secret).update(value).digest('base64url');
  return {
    issue(): string {
      const value = randomBytes(18).toString('base64url');
      return `${value}.${sign(value)}`;
    },
    isValid(token: string | undefined): boolean {
      if (!token) return false;
      const [value, mac] = token.split('.');
      if (!value || !mac) return false;
      const expected = Buffer.from(sign(value));
      const given = Buffer.from(mac);
      return expected.length === given.length && timingSafeEqual(expected, given);
    },
    matches(cookie: string | undefined, header: string | undefined): boolean {
      if (!cookie || !header || cookie.length !== header.length) return false;
      return timingSafeEqual(Buffer.from(cookie), Buffer.from(header)) && this.isValid(cookie);
    },
  };
}
