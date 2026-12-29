import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, type Browser } from 'playwright-core';
import { beforeAll, afterAll, expect, it } from 'vitest';
import { env } from '../config/env.js';
import { FRONTEND_DIST } from '../config/paths.js';
import { startTestApp, type TestContext } from '../tests/helpers.js';

let browser: Browser | undefined;
let app: TestContext | undefined;
beforeAll(async () => {
  if (!existsSync(join(FRONTEND_DIST, 'index.html')) || !env.serveFrontend)
    throw Error('Build the frontend before running browser tests');
  if (
    process.env.MONGODB_URI_TEST &&
    !/^mongodb:\/\/(127\.0\.0\.1|localhost):27018\/?$/.test(process.env.MONGODB_URI_TEST)
  )
    throw Error('Browser tests require local test MongoDB on 27018');
  browser = await chromium.launch({
    headless: true,
    channel: process.platform === 'win32' ? 'chrome' : undefined,
    timeout: 15000,
  });
  app = await startTestApp();
  env.clientOrigins.push(app.baseUrl);
});
afterAll(async () => {
  try {
    await browser?.close();
  } finally {
    await app?.close();
  }
});

for (const [device, width, height] of [
  ['desktop', 1440, 900],
  ['tablet', 820, 1180],
  ['mobile', 390, 844],
] as const) {
  it(
    device + ' registers, creates a project, controls its simulator and checks recovery safeguards',
    async () => {
      const baseURL = app!.baseUrl;
      const context = await browser!.newContext({
        baseURL,
        viewport: { width, height },
        hasTouch: device !== 'desktop',
        isMobile: device === 'mobile',
        reducedMotion: 'reduce',
      });
      try {
        const page = await context.newPage();
        const crashes: string[] = [];
        page.on('pageerror', (e) => crashes.push(e.message));
        const responses: string[] = [];
        page.on('response', (response) => {
          const { pathname } = new URL(response.url());
          if (pathname.startsWith('/api/') || response.status() >= 400) {
            responses.push(`${response.request().method()} ${pathname} ${response.status()}`);
          }
        });
        page.setDefaultTimeout(10000);
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const heading = (name: string) => page.getByRole('heading', { name, exact: true }).first().waitFor();
        const fits = async () =>
          expect(await page.evaluate<number>('document.documentElement.scrollWidth')).toBeLessThanOrEqual(
            width + 1,
          );
        await page.goto('/projects');
        await page.waitForURL(/\/login/);
        await page.goto('/register');
        const email = randomUUID() + '@example.test';
        const password = 'Test1-' + randomUUID();
        await page.getByLabel('Full name').fill('Browser Test');
        await page.getByLabel('Work email').fill(email);
        await page.locator('#password').fill(password);
        await page.getByLabel('Organization name').fill('Browser ' + device);
        await button('Create account').click();
        try {
          await page.waitForURL('**/projects');
          await heading('No projects yet');
          expect(new URL(page.url()).pathname).toBe('/projects');
        } catch (cause) {
          const state = {
            route: new URL(page.url()).pathname,
            headings: await page.getByRole('heading').allTextContents(),
            dialogs: await page.getByRole('dialog').count(),
            titleInDOM: await page.getByText('No projects yet', { exact: true }).count(),
            responses: responses.slice(-12),
            crashes,
          };
          throw new Error(`Projects did not reach the empty state: ${JSON.stringify(state)}`, { cause });
        }
        await button('New project').first().click();
        const name = 'Checkout ' + device;
        await page.locator('#project-name').fill(name);
        await button('Create project').click();
        await heading(name);
        await fits();
        await page.goto('/reports');
        await heading('Reports');
        await heading('No simulated incidents in this period');
        await button('7 days').click();
        expect(await button('7 days').getAttribute('aria-pressed')).toBe('true');
        const [exported] = await Promise.all([page.waitForEvent('download'), button('Export JSON').click()]);
        const stream = await exported.createReadStream();
        const chunks: Buffer[] = [];
        for await (const chunk of stream) chunks.push(Buffer.from(chunk));
        const report = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        expect(report).toMatchObject({ source: 'simulation', total: 0, included: 0, partial: false });
        expect(Date.parse(report.to) - Date.parse(report.from)).toBe(7 * 86_400_000);
        await fits();
        await page.goto('/simulation');
        await heading('Simulation Laboratory');
        await button('Start monitoring').first().click();
        await button('Stop simulation').waitFor();
        await fits();
        await button('Stop simulation').click();
        await button('Stop simulation').waitFor({ state: 'detached' });
        await page.goto('/live/recovery');
        await heading('Recovery Center');
        await page.getByText('Read only', { exact: true }).first().waitFor();
        await page.getByText('Execution is off.', { exact: false }).waitFor();
        await fits();
        if (device === 'desktop') {
          // A signed-in revisit goes home. A fresh sign-in restores the protected URL.
          await page.goto('/register');
          await heading('Overview');
          expect(new URL(page.url()).pathname).toBe('/');
          await context.clearCookies();
          const destination = '/projects?source=return';
          await page.goto(destination);
          await page.waitForURL('**/login');
          await page.locator('#email').fill(email);
          await page.locator('#password').fill(password);
          await button('Sign in').click();
          await heading(name);
          expect(page.url()).toBe(new URL(destination, baseURL).href);
        }
        expect(crashes).toEqual([]);
      } finally {
        await context.close();
      }
    },
  );
}
