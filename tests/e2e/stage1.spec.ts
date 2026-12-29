import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8787';
const CHROME_PATH = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const SCREENSHOT_DIR = join(import.meta.dirname, '../../test-results');

function readDevVars(): Record<string, string> {
  const vars: Record<string, string> = {};
  try {
    const raw = readFileSync(join(import.meta.dirname, '../../apps/api/.dev.vars'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq > 0) {
        vars[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
      }
    }
  } catch {
    // Fallback to process.env only
  }
  return vars;
}

async function assertNoHorizontalOverflow(page: import('playwright-core').Page, label: string) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    dims.scrollWidth <= dims.innerWidth + 1,
    `Horizontal overflow on ${label}: scrollWidth=${dims.scrollWidth} > innerWidth=${dims.innerWidth}`,
  );
}

async function run() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const devVars = readDevVars();
  const adminEmail = process.env.ADMIN_BOOTSTRAP_EMAIL ?? devVars.ADMIN_BOOTSTRAP_EMAIL;
  const adminPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD ?? devVars.ADMIN_BOOTSTRAP_PASSWORD;
  assert.ok(adminEmail && adminPassword, 'ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD required for E2E');

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    // ---------- DESKTOP FLOW (1280x800) ----------
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await desktopCtx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore expected 401/403 during negative auth test if logged by browser
        if (!text.includes('401') && !text.includes('status of 401')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await page.waitForSelector('h1');
    assert.ok((await page.textContent('h1'))?.includes('Comox Valley'));
    await assertNoHorizontalOverflow(page, 'desktop /');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-home-light.png'), fullPage: true });

    // Theme toggle light <-> dark
    const beforeTheme = await page.getAttribute('html', 'data-theme');
    await page.click('#theme-toggle-btn');
    const afterTheme = await page.getAttribute('html', 'data-theme');
    assert.notEqual(beforeTheme, afterTheme, 'Theme toggle should switch data-theme');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-home-dark.png'), fullPage: true });
    await page.click('#theme-toggle-btn');

    // Estimate calculator: 100g + 4h = $20.00 / $5.00 deposit
    await page.goto(`${BASE_URL}/estimate`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'desktop /estimate');
    assert.equal((await page.textContent('#est-total-value'))?.trim(), '$20.00');
    assert.equal((await page.textContent('#est-deposit-value'))?.trim(), '$5.00');

    // Change to 500g + 15h = $90.00 / $22.50 deposit
    await page.fill('#plate-hours-1', '15');
    await page.fill('#fil-g-2', '500');
    assert.equal((await page.textContent('#est-total-value'))?.trim(), '$90.00');
    assert.equal((await page.textContent('#est-deposit-value'))?.trim(), '$22.50');

    // Auto server verify (debounced 400ms)
    await page.waitForSelector('[data-testid="server-verified-status"].callout-ok', { timeout: 10000 });
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-estimate.png'), fullPage: true });

    // Materials & Policies
    await page.goto(`${BASE_URL}/materials`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'desktop /materials');
    await page.goto(`${BASE_URL}/policies`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'desktop /policies');

    // Submit quote request with MakerWorld link + known 100g/4h
    await page.goto(`${BASE_URL}/quote`, { waitUntil: 'networkidle' });
    await page.fill('#quote-url', 'https://makerworld.com/en/models/987654-desk-hook');
    await page.fill('#q-col-1', 'Spruce Green');
    const optionalDetails = page.locator('#quote-optional-details');
    if ((await optionalDetails.getAttribute('open')) === null) {
      await optionalDetails.locator('summary').click();
    }
    await page.fill('#quote-grams', '100');
    await page.fill('#quote-hours', '4');
    await page.fill('#quote-name', 'Taylor E2E');
    await page.fill('#quote-email', 'taylor.e2e@example.com');
    await page.check('#quote-ip-rights');
    await page.check('#quote-policy-accept');
    await page.click('#quote-submit-btn');
    await page.waitForSelector('#submitted-quote-number');

    const quoteNumber = (await page.textContent('#submitted-quote-number'))?.trim() ?? '';
    assert.match(quoteNumber, /^CV-\d{4}-\d{4}/);
    const trackingUrl = await page.inputValue('#tracking-link-output');
    assert.ok(trackingUrl.includes('/track/'));

    // Open private tracking link
    await page.click('a:has-text("Open Tracking Page")');
    await page.waitForSelector('#tracked-quote-number');
    assert.equal((await page.textContent('#tracked-quote-number'))?.trim(), quoteNumber);
    assert.ok((await page.textContent('body'))?.includes('ta***@example.com'));
    await assertNoHorizontalOverflow(page, 'desktop /track/:token');
    await desktopCtx.close();

    // ---------- IPHONE MOBILE FLOW (390x844) ----------
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileCtx.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('401') && !text.includes('status of 401')) {
          consoleErrors.push(text);
        }
      }
    });
    mPage.on('pageerror', (err) => pageErrors.push(String(err)));

    await mPage.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(mPage, 'mobile /');
    await mPage.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-home.png'), fullPage: true });

    await mPage.goto(`${BASE_URL}/estimate`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(mPage, 'mobile /estimate');

    // Admin login negative test
    await mPage.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await mPage.waitForURL('**/admin/login');
    await mPage.fill('#admin-email', adminEmail);
    await mPage.fill('#admin-password', 'totally-wrong-password');
    await mPage.click('#admin-login-btn');
    await mPage.waitForSelector('#admin-login-error');

    // Admin login valid
    await mPage.fill('#admin-password', adminPassword);
    await mPage.click('#admin-login-btn');
    await mPage.waitForURL(`${BASE_URL}/admin`);
    await mPage.waitForSelector('.stat-value');
    await assertNoHorizontalOverflow(mPage, 'mobile /admin');
    await mPage.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-admin-dashboard.png'), fullPage: true });

    // Review quote on mobile & update status + admin note
    await mPage.goto(`${BASE_URL}/admin/quotes`, { waitUntil: 'networkidle' });
    await mPage.waitForSelector('.quote-card');
    await assertNoHorizontalOverflow(mPage, 'mobile /admin/quotes list');
    await mPage.locator('.quote-card').first().click();
    await mPage.waitForSelector('#admin-quote-status');
    await assertNoHorizontalOverflow(mPage, 'mobile /admin/quotes');
    await mPage.selectOption('#admin-quote-status', 'awaiting_review');
    await mPage.fill('#admin-quote-notes', 'Slice on X2D with Spruce Green');
    await mPage.click('#admin-quote-save-btn');
    await mPage.waitForSelector('.callout-ok');
    assert.equal((await mPage.textContent('#admin-detail-est-total'))?.trim(), '$20.00');

    // Update pricing to v2 (PLA Basic -> $24/100g)
    await mPage.goto(`${BASE_URL}/admin/pricing`, { waitUntil: 'networkidle' });
    await mPage.waitForSelector('#mat-rate-PLA_BASIC');
    await assertNoHorizontalOverflow(mPage, 'mobile /admin/pricing');
    await mPage.fill('#mat-rate-PLA_BASIC', '24.00');
    await mPage.fill('#pricing-version-notes', 'E2E v2 test bump');
    await mPage.click('#pricing-save-btn');
    await mPage.waitForSelector('#pricing-save-msg');
    assert.equal((await mPage.textContent('#active-pricing-version'))?.trim(), 'v2');

    // Confirm original quote snapshot stayed locked to v1 ($20.00)
    await mPage.goto(`${BASE_URL}/admin/quotes`, { waitUntil: 'networkidle' });
    await mPage.waitForSelector('.quote-card');
    await mPage.locator('.quote-card').first().click();
    await mPage.waitForSelector('#admin-detail-est-total');
    assert.equal((await mPage.textContent('#admin-detail-est-total'))?.trim(), '$20.00');
    assert.ok((await mPage.textContent('body'))?.includes('PRICING SNAPSHOT v1'));
    await mobileCtx.close();

    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
    console.log('Stage 1 Playwright E2E PASSED (desktop 1280x800 + iPhone 390x844).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
