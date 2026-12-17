import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newAdmin, newShopper, Shopper, startStack, uniqueEmail, type Stack } from './harness.js';

let stack: Stack;
beforeAll(async () => {
  stack = await startStack({ workers: false });
});
afterAll(async () => stack?.close());

describe('registration and sessions', () => {
  it('registers a customer with an HttpOnly session cookie that persists', async () => {
    const s = await new Shopper(stack.gatewayUrl).init();
    const email = uniqueEmail();
    const r = await s.post('/api/auth/register', { name: 'Asha Nair', email: email.toUpperCase(), password: 'secret123' });
    expect(r.status).toBe(201);
    expect(r.body.user).toMatchObject({ email, role: 'customer', name: 'Asha Nair' });
    expect(r.body.session).toBeUndefined();
    const cookie = String(r.headers['set-cookie']);
    expect(cookie).toMatch(/shopsphere_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);

    expect((await s.get('/api/auth/session')).body.user.email).toBe(email);
    expect((await s.get('/api/auth/me')).body.user.email).toBe(email);
    const stored = await stack.services.auth.models.User.findOne({ email }).select('+passwordHash').lean();
    expect(stored!.passwordHash).toMatch(/^\$2[aby]\$/);
    expect(stored!.passwordHash).not.toContain('secret123');
  });

  it('rejects duplicate emails, invalid input and wrong passwords', async () => {
    const s = await newShopper(stack);
    const other = await new Shopper(stack.gatewayUrl).init();
    const dup = await other.post('/api/auth/register', { name: 'Dup', email: s.user!.email, password: 'secret123' });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('EMAIL_TAKEN');

    const bad = await other.post('/api/auth/register', { name: 'x', email: 'nope', password: 'short' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    expect([...new Set(bad.body.error.details.map((d: { path: string }) => d.path))].sort()).toEqual(['email', 'name', 'password']);

    const wrong = await other.post('/api/auth/login', { email: s.user!.email, password: 'wrong-pass1' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    const unknown = await other.post('/api/auth/login', { email: uniqueEmail(), password: 'wrong-pass1' });
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
  });

  it('logs out and invalidates the session server-side', async () => {
    const s = await newShopper(stack);
    expect((await s.post('/api/auth/logout')).status).toBe(204);
    expect((await s.get('/api/auth/session')).body.user).toBeNull();
    expect((await s.get('/api/auth/me')).status).toBe(401);
    expect(await stack.services.auth.models.Session.countDocuments({ userId: s.user!.id })).toBe(0);
  });

  it('requires a valid CSRF token on state-changing requests', async () => {
    const s = await newShopper(stack);
    const noToken = await s.agent.post('/api/cart/items').send({ productId: '0'.repeat(24), quantity: 1 });
    expect(noToken.status).toBe(403);
    expect(noToken.body.error.code).toBe('CSRF_INVALID');
    const forged = await s.agent.post('/api/cart/items').set('x-csrf-token', 'forged.value').send({});
    expect(forged.status).toBe(403);
  });

  it('updates the profile and changes the password, signing out other devices', async () => {
    const email = uniqueEmail();
    const a = await new Shopper(stack.gatewayUrl).init();
    await a.register('First Name', email, 'secret123');
    const b = await (await new Shopper(stack.gatewayUrl).init()).login(email, 'secret123');

    const p = await a.patch('/api/auth/profile', { name: 'Updated Name', phone: '9123456789' });
    expect(p.status).toBe(200);
    expect(p.body.user).toMatchObject({ name: 'Updated Name', phone: '9123456789' });

    const wrong = await a.post('/api/auth/password', { currentPassword: 'nope', newPassword: 'newpass123' });
    expect(wrong.body.error.code).toBe('WRONG_PASSWORD');
    const ok = await a.post('/api/auth/password', { currentPassword: 'secret123', newPassword: 'newpass123' });
    expect(ok.body).toMatchObject({ ok: true, revokedSessions: 1 });

    expect((await a.get('/api/auth/me')).status).toBe(200);
    expect((await b.get('/api/auth/me')).status).toBe(401);
    await (await new Shopper(stack.gatewayUrl).init()).login(email, 'newpass123');
  });
});

describe('authorization', () => {
  it('keeps anonymous users out of protected routes', async () => {
    const anon = await new Shopper(stack.gatewayUrl).init();
    for (const path of ['/api/cart', '/api/orders', '/api/addresses', '/api/wishlist', '/api/notifications', '/api/auth/me']) {
      expect((await anon.get(path)).status, path).toBe(401);
    }
    expect((await anon.get('/api/products')).status).toBe(200);
  });

  it('keeps customers out of admin routes and lets admins in', async () => {
    const customer = await newShopper(stack);
    const admin = await newAdmin(stack);
    for (const path of ['/api/admin/orders', '/api/admin/products', '/api/admin/customers', '/api/admin/payments', '/api/admin/inventory/summary']) {
      expect((await customer.get(path)).status, path).toBe(403);
      expect((await admin.get(path)).status, path).toBe(200);
    }
    const counts = await admin.get('/api/admin/customers/stats');
    expect(counts.body.total).toBeGreaterThan(0);
    expect(counts.body.signupsByDay).toHaveLength(30);
  });

  it('services enforce roles even if a request bypasses the gateway', async () => {
    const r = await fetch(`http://127.0.0.1:${stack.ports.order}/admin/orders`, {
      headers: { 'x-internal-token': stack.config.internalToken!, 'x-user-id': 'a'.repeat(24), 'x-user-role': 'customer' },
    });
    expect(r.status).toBe(403);
  });
});
