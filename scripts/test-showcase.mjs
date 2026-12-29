import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = new URL('../showcase/', import.meta.url);
const files = ['index.html', 'replay.js', 'screen.css'];
const entries = await readdir(root, { withFileTypes: true });
assert.deepEqual(entries.map((entry) => entry.name).sort(), files, 'Unexpected public files');
assert.ok(entries.every((entry) => entry.isFile()), 'Only regular files may be published');
const allowed = files.map((name) => new URL(name, root).href);
const record = process.argv.includes('--record');
const browser = await chromium.launch({ channel: process.platform === 'win32' ? 'chrome' : undefined });
try {
  for (const width of record ? [1440] : [390, 820, 1366]) {
    const viewport = { width, height: width === 1366 ? 620 : 900 };
    const context = await browser.newContext({
      viewport,
      serviceWorkers: 'block',
      ...(record ? { recordVideo: { dir: fileURLToPath(new URL('../artifacts/showcase/', import.meta.url)), size: viewport } } : {}),
    });
    const errors = [];
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (event) => { if (event.type() === 'error') errors.push(event.text()); });
    page.on('websocket', () => errors.push('Unexpected socket'));
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (allowed.includes(url)) return route.continue();
      errors.push('Unexpected request: ' + url.split('?')[0]);
      return route.abort();
    });
    page.setDefaultTimeout(5000);
    const pauseForVideo = async () => {
      if (record) await new Promise((resolve) => setTimeout(resolve, 3500));
    };
    const fits = async () => {
      const widthFits = await page.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      );
      assert.ok(widthFits, 'Showcase must fit within the browser viewport');
    };
    const click = (name) => page.getByRole('button', { name, exact: true }).click();
    const visible = (name, section = '#replay') =>
      page.locator(section).getByText(name, { exact: true }).waitFor({ state: 'visible' });
    await page.goto(allowed[0]);
    await visible('Isolate the bottleneck');
    await fits();
    await pauseForVideo();
    await click('Restart replay');
    await visible('Normal checkout');
    await pauseForVideo();
    await click('Inject slowdown');
    await visible('Open');
    await pauseForVideo();
    for (const [step, count] of [0, 0, 0, 1, 2, 3, 4].entries()) {
      await click('Next sample');
      await visible('T + ' + (step + 2) * 15 + ' s');
      await visible(count + '/4');
      await visible(count === 4 ? 'Resolved' : count ? 'Recovering' : 'Open');
      if (step === 1) await visible('No sample arrived');
      await pauseForVideo();
    }
    assert.equal(await page.locator('#points circle').count(), 8);
    assert.equal((await page.locator('#line').getAttribute('d')).split('M').length, 3);
    await page.getByText('View samples').click();
    await visible('Missing');
    await fits();
    await page.getByText('View samples').click();
    await click('Read report');
    // The replay table also contains a 105 s timestamp. Check the report's duration field.
    await visible('Incident report', '#report');
    const duration = page.locator('#report #summary dt').filter({ hasText: /^Incident duration$/ });
    const value = duration.locator('xpath=following-sibling::*[1][self::dd]');
    await value.waitFor({ state: 'visible' });
    assert.equal(await value.innerText(), '105 s');
    await fits();
    await pauseForVideo();
    const [download] = await Promise.all([page.waitForEvent('download'), click('Save report')]);
    const text = await readFile(await download.path(), 'utf8');
    assert.match(text, /Simulated checkout/);
    assert.match(text, /Status — Resolved/);
    assert.match(text, /^Incident duration — 105 s$/m);
    await page.getByRole('link', { name: 'Architecture' }).click();
    await visible('How Sentinel works', '#architecture');
    await fits();
    await pauseForVideo();
    await page.getByRole('link', { name: 'Incident replay' }).click();
    await click('Back');
    await visible('3/4');
    await click('Restart replay');
    await visible('Normal checkout');
    assert.equal(await page.locator('#status').innerText(), 'Healthy');
    assert.deepEqual(errors, []);
    await context.close();
    if (record) console.log('Local video', await page.video().path());
    console.log('Showcase passed at', width);
  }
} finally {
  await browser.close();
}
