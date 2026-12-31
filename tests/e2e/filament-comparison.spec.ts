import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8787';
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname), 'Run this test against local synthetic data only');
mkdirSync('test-results', { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));

  const config = await (await context.request.get(base + '/api/public/config')).json();
  const materials = config.pricing.rules.materials.filter((m: { active: boolean }) => m.active);
  assert.ok(materials.length >= 1);

  const created = await context.request.post(base + '/api/public/quotes', {
    data: {
      customerName: 'Filament comparison test',
      customerEmail: 'comparison@example.invalid',
      modelDescription: 'Synthetic test model',
      materials: [{ materialCode: 'PLA_BASIC' }],
      quantity: 1,
      ipRightsConfirmed: true,
      policyAccepted: true,
    },
  });
  assert.equal(created.status(), 201);
  const { trackingPath } = await created.json();
  assert.ok(trackingPath?.startsWith('/track/'));

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const route of ['/', '/materials', '/estimate', '/quote', trackingPath]) {
      await page.goto(base + route, { waitUntil: 'networkidle' });
      // More than one button can be present (e.g. Materials has catalogue and pricing).
      const button = page.getByRole('button', { name: 'Compare filaments', exact: true }).first();
      await button.waitFor();
      assert.equal(await page.getByRole('dialog').count(), 0, 'Guide is hidden initially');
      const fields = page.locator('input, select, textarea');
      const before = await fields.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value));
      await button.click();
      const dialog = page.getByRole('dialog', { name: 'Compare filaments' });
      await dialog.waitFor();
      assert.equal(await dialog.locator('tbody tr').count(), materials.length);
      for (const material of materials) {
        assert.equal(await dialog.getByRole('rowheader', { name: material.name, exact: true }).count(), 1);
      }
      const layout = await dialog.evaluate(el => {
        const box = el.getBoundingClientRect();
        const content = el.querySelector('.filament-compare-content')!;
        return { left: box.left, right: box.right, height: box.height, width: window.innerWidth, viewportHeight: window.innerHeight, scrollWidth: content.scrollWidth, clientWidth: content.clientWidth };
      });
      assert.ok(layout.left >= 0 && layout.right <= layout.width + 1 && layout.height <= layout.viewportHeight, JSON.stringify(layout));
      assert.ok(layout.scrollWidth <= layout.clientWidth + 1, 'Comparison must fit without horizontal scrolling');
      if (width === 390 && route === '/estimate') {
        await dialog.screenshot({ path: 'test-results/filament-comparison-mobile.png' });
      }
      if (width === 1280 && route === '/materials') {
        await dialog.screenshot({ path: 'test-results/filament-comparison-desktop.png' });
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert.ok(await button.evaluate(el => document.activeElement === el), 'Focus returns to the trigger after Escape');
      await button.click();
      await dialog.getByRole('button', { name: 'Close' }).click();
      await dialog.waitFor({ state: 'hidden' });
      assert.deepEqual(await fields.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).value)), before, 'Guide must not reset form values');
      assert.equal(new URL(page.url()).pathname, route, 'Guide must not navigate or submit');
      console.log('PASS', width, route.startsWith('/track/') ? '/track/:token' : route);
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
