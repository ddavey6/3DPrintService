import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8787';
const CHROME_PATH = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const SCREENSHOT_DIR =
  process.env.AUDIT_SCREENSHOT_DIR ??
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/7aa0d0cc-22e7-4835-8500-5162e74ffec6/scratch';
const TMP_DIR = join(import.meta.dirname, '../../test-results');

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

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    dims.scrollWidth <= dims.innerWidth + 1,
    `Horizontal overflow on ${label}: scrollWidth=${dims.scrollWidth} > innerWidth=${dims.innerWidth}`,
  );
}

function attachStrictMonitors(
  page: Page,
  state: {
    allowNetworkFailure: boolean;
    consoleErrors: string[];
    pageErrors: string[];
    requestFailures: string[];
    badResponses: string[];
  },
) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (!state.allowNetworkFailure) {
        state.consoleErrors.push(text);
      }
    }
  });
  page.on('pageerror', (err) => state.pageErrors.push(String(err)));
  page.on('requestfailed', (req) => {
    const url = req.url();
    if (!state.allowNetworkFailure) {
      state.requestFailures.push(`${req.method()} ${url} (${req.failure()?.errorText ?? 'failed'}) [on ${page.url()}]`);
    }
  });
  page.on('response', (res) => {
    if (res.status() >= 400 && !state.allowNetworkFailure) {
      state.badResponses.push(`${res.status()} ${res.request().method()} ${res.url()}`);
    }
  });
}

async function run() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  mkdirSync(TMP_DIR, { recursive: true });

  const stlPath = join(TMP_DIR, 'audit-bracket.stl');
  writeFileSync(
    stlPath,
    'solid audit_bracket\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 20 0 0\nvertex 0 20 0\nendloop\nendfacet\nendsolid audit_bracket\n',
  );

  const devVars = readDevVars();
  const adminEmail = process.env.ADMIN_BOOTSTRAP_EMAIL ?? devVars.ADMIN_BOOTSTRAP_EMAIL;
  const adminPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD ?? devVars.ADMIN_BOOTSTRAP_PASSWORD;
  assert.ok(adminEmail && adminPassword, 'ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD required for audit E2E');

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const monitor = {
    allowNetworkFailure: false,
    consoleErrors: [] as string[],
    pageErrors: [] as string[],
    requestFailures: [] as string[],
    badResponses: [] as string[],
  };

  try {
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await desktopCtx.newPage();
    attachStrictMonitors(page, monitor);

    // Ensure zero external Google Fonts requests anywhere
    const externalFontUrls: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('fonts.googleapis.com') || req.url().includes('fonts.gstatic.com')) {
        externalFontUrls.push(req.url());
      }
    });

    // Sign in as admin using context.request (sets cookie cleanly without noisy 401 console error)
    const loginRes = await desktopCtx.request.post(`${BASE_URL}/api/admin/auth/login`, {
      data: { email: adminEmail, password: adminPassword },
    });
    assert.equal(loginRes.status(), 200, 'Expected admin login HTTP 200');

    // Seed two distinct PLA colours (stocked vs zero-stock substring pair) for P0-2 / P0-4
    const suffix = String(Date.now()).slice(-4);
    const baseColour = `AuditBase${suffix}`;
    const aeroColour = `Aero AuditBase${suffix}`;

    const prodBaseRes = await desktopCtx.request.post(`${BASE_URL}/api/admin/catalogue`, {
      data: {
        manufacturer: 'Bambu Lab',
        materialCode: 'PLA_BASIC',
        materialType: 'PLA',
        productName: 'PLA Basic',
        colourName: baseColour,
        colourCode: `A${suffix}1`,
        swatchHex: '#121212',
        nominalWeightG: 1000,
        emptySpoolWeightG: 250,
        retailPriceCadCents: 2299,
        format: 'spool',
        amsCompatible: true,
        specialOrderable: true,
        isActive: true,
      },
    });
    assert.equal(prodBaseRes.status(), 201, 'Create base stocked product');
    const baseProdId = ((await prodBaseRes.json()) as { id: number }).id;

    const spoolRes = await desktopCtx.request.post(`${BASE_URL}/api/admin/spools`, {
      data: {
        productId: baseProdId,
        originalWeightG: 1000,
        remainingG: 1000,
        emptySpoolWeightG: 250,
        purchaseCostCadCents: 1999,
        retailReplacementCadCents: 2299,
        location: 'x2d_ams',
        status: 'active',
      },
    });
    assert.equal(spoolRes.status(), 201, 'Create stocked spool');

    const prodAeroRes = await desktopCtx.request.post(`${BASE_URL}/api/admin/catalogue`, {
      data: {
        manufacturer: 'Bambu Lab',
        materialCode: 'PLA_BASIC',
        materialType: 'PLA',
        productName: 'PLA Basic',
        colourName: aeroColour,
        colourCode: `A${suffix}2`,
        swatchHex: '#25282D',
        nominalWeightG: 1000,
        emptySpoolWeightG: 250,
        retailPriceCadCents: 2299,
        format: 'spool',
        amsCompatible: true,
        specialOrderable: true,
        isActive: true,
      },
    });
    assert.equal(prodAeroRes.status(), 201, 'Create zero-stock Aero product');
    const aeroProdId = ((await prodAeroRes.json()) as { id: number }).id;

    // ---------- 1. P0-1 BROWSER FLOW: 50g PLA + 50g TPU, 4h = $26.50 ----------
    await page.goto(`${BASE_URL}/estimate`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'desktop /estimate (audit)');
    await page.fill('#fil-g-2', '50');
    await page.click('button:has-text("+ Add Another Material / Colour")');
    await page.locator('select[id^="fil-mat-"]').nth(1).selectOption('TPU');
    await page.locator('input[id^="fil-g-"]').nth(1).fill('50');
    await page.waitForSelector('[data-testid="server-verified-status"].callout-ok', { timeout: 10000 });
    assert.equal((await page.textContent('#est-total-value'))?.trim(), '$26.50', 'P0-1 estimate total');

    await page.click('a:has-text("Continue to Quote Request")');
    await page.waitForURL('**/quote*');
    await page.waitForSelector('#imported-estimate-card', { timeout: 10000 });
    const importedText = (await page.textContent('#imported-estimate-card')) ?? '';
    assert.ok(importedText.includes('$26.50'), `Expected $26.50 in imported card, got: ${importedText}`);

    await page.fill('#quote-desc', 'Mixed PLA + TPU audit bracket');
    await page.fill('#quote-name', 'Audit Mixed User');
    await page.fill('#quote-email', 'audit.mixed@example.invalid');
    await page.check('#quote-ip-rights');
    await page.check('#quote-policy-accept');
    await page.click('#quote-submit-btn');
    await page.waitForSelector('#submitted-quote-number', { timeout: 15000 });
    const p01QuoteNum = (await page.textContent('#submitted-quote-number'))?.trim() ?? '';

    await page.goto(`${BASE_URL}/admin/quotes`, { waitUntil: 'networkidle' });
    await page.locator(`.quote-card:has-text("${p01QuoteNum}")`).click();
    await page.waitForFunction(
      (qn) => document.querySelector('h2.mono')?.textContent?.trim() === qn,
      p01QuoteNum,
      { timeout: 10000 },
    );
    await page.waitForSelector('#wb-grand-total', { timeout: 10000 });
    assert.equal((await page.textContent('#wb-grand-total'))?.trim(), '$26.50', 'P0-1 admin workbench total');
    await page.waitForSelector('#wb-margin-preview', { timeout: 10000 });
    // Rush changes pricing without changing grams or minutes.
    await page.click('#wb-rush');
    assert.ok(await page.isDisabled('#wb-approve-btn'));
    assert.equal(await page.locator('#wb-grand-total').count(), 0);
    assert.equal(await page.locator('#wb-margin-preview').count(), 0);
    await page.click('#wb-rush');
    await page.click('#wb-approve-btn');
    await page.waitForSelector('#wb-message', { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector('#wb-approve-btn')?.hasAttribute('disabled'), null, {
      timeout: 10000,
    });
    await page.waitForLoadState('networkidle');
    assert.equal((await page.textContent('#wb-grand-total'))?.trim(), '$26.50', 'P0-1 approved total');

    // ---------- 2. P0-2 & P0-4 BROWSER FLOW: Aero zero-stock ($20 / $10 / 7–14 days) ----------
    await page.goto(`${BASE_URL}/quote?material=PLA_BASIC&productId=${aeroProdId}&colour=${encodeURIComponent(`Bambu Lab ${aeroColour}`)}&grams=100&minutes=240`, {
      waitUntil: 'networkidle',
    });
    await page.fill('#quote-desc', 'Zero-stock Aero housing');
    await page.fill('#quote-name', 'Audit Aero User');
    await page.fill('#quote-email', 'audit.aero@example.invalid');
    await page.check('#quote-ip-rights');
    await page.check('#quote-policy-accept');
    await page.click('#quote-submit-btn');
    await page.waitForSelector('#submitted-quote-number', { timeout: 15000 });
    const aeroQuoteNum = (await page.textContent('#submitted-quote-number'))?.trim() ?? '';
    const aeroTrackUrl = await page.inputValue('#tracking-link-output');

    // Also test P1-3 single-fetch count when selecting the Aero quote!
    let detailFetchCount = 0;
    const countListener = (req: import('playwright-core').Request) => {
      if (req.method() === 'GET' && /\/api\/admin\/quotes\/\d+$/.test(req.url())) {
        detailFetchCount += 1;
      }
    };

    await page.goto(`${BASE_URL}/admin/quotes`, { waitUntil: 'networkidle' });
    // First switch to the earlier quote so selecting aeroQuoteNum triggers a fresh transition
    await page.locator(`.quote-card:has-text("${p01QuoteNum}")`).click();
    await page.waitForFunction(
      (qn) => document.querySelector('h2.mono')?.textContent?.trim() === qn,
      p01QuoteNum,
      { timeout: 10000 },
    );

    page.on('request', countListener);
    detailFetchCount = 0;
    const detailRespPromise = page.waitForResponse(
      (res) => res.request().method() === 'GET' && /\/api\/admin\/quotes\/\d+$/.test(res.url()),
      { timeout: 10000 },
    );
    await page.locator(`.quote-card:has-text("${aeroQuoteNum}")`).click();
    await detailRespPromise;
    await page.waitForFunction(
      (qn) => document.querySelector('h2.mono')?.textContent?.trim() === qn,
      aeroQuoteNum,
      { timeout: 10000 },
    );
    await page.fill('#admin-quote-notes', 'Keep my unsaved draft note!');
    await page.waitForTimeout(1500);
    page.off('request', countListener);

    assert.equal(detailFetchCount, 1, `P1-3 expected 1 quote detail fetch, got ${detailFetchCount}`);
    assert.equal(
      await page.inputValue('#admin-quote-notes'),
      'Keep my unsaved draft note!',
      'P1-3 draft admin note must not be overwritten',
    );

    await page.click('#wb-recalc-btn');
    await page.waitForSelector('#wb-stock-checks', { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector('#wb-recalc-btn')?.hasAttribute('disabled'), null, {
      timeout: 10000,
    });
    await page.waitForLoadState('networkidle');
    const wbChecksText = (await page.textContent('#wb-stock-checks')) ?? '';
    assert.ok(wbChecksText.includes('Special Order'), `Expected Special Order for Aero, got: ${wbChecksText}`);

    await page.click('#wb-approve-btn');
    await page.waitForSelector('#wb-message', { timeout: 10000 });
    await page.waitForFunction(() => !document.querySelector('#wb-approve-btn')?.hasAttribute('disabled'), null, {
      timeout: 10000,
    });
    await page.waitForLoadState('networkidle');
    assert.equal((await page.textContent('#wb-grand-total'))?.trim(), '$20.00', 'P0-2 total');
    assert.equal((await page.textContent('#wb-deposit-total'))?.trim(), '$10.00', 'P0-2 50% special-order deposit');
    const summaryText = (await page.textContent('#wb-summary-card')) ?? '';
    assert.ok(summaryText.includes('7–14'), `Expected 7–14 business days turnaround, got: ${summaryText}`);

    // Verify private margin preview is ABSENT on customer tracking page
    await page.goto(aeroTrackUrl, { waitUntil: 'networkidle' });
    const marginCountOnPublic = await page.locator('#wb-margin-preview').count();
    assert.equal(marginCountOnPublic, 0, 'Private margin preview must never appear on public tracking page');
    const publicText = (await page.textContent('body')) ?? '';
    assert.ok(publicText.includes('7–14'), 'Public tracking page should show 7–14 business days');
    assert.ok(publicText.includes('$10.00'), 'Public tracking page should show $10.00 deposit');

    // ---------- 3. P1-2 CONFIG OUTAGE & RETRY RECOVERY ----------
    monitor.allowNetworkFailure = true;
    await page.route('**/api/public/config', (route) => route.abort('failed'));
    await page.goto(`${BASE_URL}/estimate`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#config-unavailable-banner', { timeout: 10000 });
    await page.unroute('**/api/public/config');
    monitor.allowNetworkFailure = false;

    await page.click('#config-retry-btn');
    await page.locator('#config-unavailable-banner').waitFor({ state: 'detached', timeout: 10000 });
    await page.waitForSelector('[data-testid="server-verified-status"].callout-ok', { timeout: 10000 });

    // ---------- 4. P1-1 UPLOAD FAILURE & RETRY (no duplicate quote) ----------
    const beforeQuotesCount = (
      (await (await desktopCtx.request.get(`${BASE_URL}/api/admin/quotes`)).json()) as {
        quotes: unknown[];
      }
    ).quotes.length;

    let failOnce = true;
    await page.route('**/api/public/quotes/*/files', async (route) => {
      if (failOnce) {
        failOnce = false;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Temporary storage hiccup' }),
        });
        return;
      }
      await route.continue();
    });

    monitor.allowNetworkFailure = true;
    await page.goto(`${BASE_URL}/quote`, { waitUntil: 'networkidle' });
    await page.setInputFiles('#quote-file-input', stlPath);
    await page.fill('#quote-name', 'Audit Retry User');
    await page.fill('#quote-email', 'audit.retry@example.invalid');
    await page.check('#quote-ip-rights');
    await page.check('#quote-policy-accept');
    await page.click('#quote-submit-btn');
    await page.waitForSelector('#upload-failure-recovery', { timeout: 15000 });
    assert.equal(await page.locator('#submitted-quote-number').count(), 0, 'Must NOT show success before retry');
    await page.unroute('**/api/public/quotes/*/files');
    monitor.allowNetworkFailure = false;

    await page.click('#retry-failed-uploads-btn');
    await page.waitForSelector('#submitted-quote-number', { timeout: 15000 });

    const afterQuotesCount = (
      (await (await desktopCtx.request.get(`${BASE_URL}/api/admin/quotes`)).json()) as {
        quotes: unknown[];
      }
    ).quotes.length;
    assert.equal(
      afterQuotesCount,
      beforeQuotesCount + 1,
      `P1-1 retry must NOT create duplicate quote (before=${beforeQuotesCount}, after=${afterQuotesCount})`,
    );

    // ---------- 5. P2 DESKTOP & MOBILE VISUAL + RESOURCE AUDIT ----------
    const routesToCheck = [
      { path: '/', name: 'home', readySelector: 'h1' },
      { path: '/estimate', name: 'estimate', readySelector: '#est-total-value' },
      { path: '/quote', name: 'quote', readySelector: '#quote-submit-btn' },
      { path: '/materials', name: 'materials', readySelector: 'h1' },
      { path: '/policies', name: 'policies', readySelector: 'h1' },
      { path: '/admin/quotes', name: 'admin-quotes', readySelector: '.quote-card' },
      { path: '/admin/orders', name: 'admin-orders', readySelector: 'h1' },
    ];

    for (const r of routesToCheck) {
      await page.goto(`${BASE_URL}${r.path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(r.readySelector, { timeout: 15000 });
      if (r.name === 'admin-quotes') {
        await page.waitForSelector('#admin-quote-status', { timeout: 15000 });
      } else if (r.name === 'admin-orders') {
        await page.waitForFunction(() => !document.body.innerText.includes('Loading orders...'), null, {
          timeout: 15000,
        });
      }
      await page.waitForLoadState('networkidle');
      await assertNoHorizontalOverflow(page, `desktop ${r.path}`);
      if (['home', 'estimate', 'quote', 'materials', 'admin-quotes'].includes(r.name)) {
        await page.screenshot({ path: join(SCREENSHOT_DIR, `audit-desktop-${r.name}.png`), fullPage: true });
      }
    }
    await desktopCtx.close();

    // Mobile 390x844 audit
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileCtx.newPage();
    attachStrictMonitors(mPage, monitor);
    mPage.on('request', (req) => {
      if (req.url().includes('fonts.googleapis.com') || req.url().includes('fonts.gstatic.com')) {
        externalFontUrls.push(req.url());
      }
    });
    const mLogin = await mobileCtx.request.post(`${BASE_URL}/api/admin/auth/login`, {
      data: { email: adminEmail, password: adminPassword },
    });
    assert.equal(mLogin.status(), 200);

    for (const r of routesToCheck) {
      await mPage.goto(`${BASE_URL}${r.path}`, { waitUntil: 'domcontentloaded' });
      await mPage.waitForSelector(r.readySelector, { timeout: 15000 });
      if (r.name === 'admin-quotes') {
        await mPage.waitForFunction(() => document.querySelectorAll('.quote-card').length > 0, null, { timeout: 15000 });
        await mPage.waitForSelector('#admin-quote-status', { state: 'attached', timeout: 15000 });
      } else if (r.name === 'admin-orders') {
        await mPage.waitForFunction(() => !document.body.innerText.includes('Loading orders...'), null, {
          timeout: 15000,
        });
      }
      await mPage.waitForLoadState('networkidle');
      await assertNoHorizontalOverflow(mPage, `mobile ${r.path}`);
      if (['home', 'estimate', 'quote', 'materials', 'admin-quotes', 'admin-orders'].includes(r.name)) {
        await mPage.screenshot({ path: join(SCREENSHOT_DIR, `audit-mobile-${r.name}.png`), fullPage: true });
      }
    }

    // Verify mobile list/detail toggle works on /admin/quotes
    await mPage.goto(`${BASE_URL}/admin/quotes`, { waitUntil: 'domcontentloaded' });
    await mPage.waitForSelector('.quote-card', { timeout: 15000 });
    await mPage.waitForSelector('#admin-quote-status', { state: 'attached', timeout: 15000 });
    await mPage.locator('.quote-card').first().click();
    await mPage.waitForSelector('.mobile-back-btn', { timeout: 10000 });
    await mPage.waitForSelector('#admin-quote-status', { timeout: 15000 });
    await mPage.waitForLoadState('networkidle');
    await mPage.screenshot({ path: join(SCREENSHOT_DIR, 'audit-mobile-admin-quote-detail.png'), fullPage: false });
    await mobileCtx.close();

    assert.equal(externalFontUrls.length, 0, `Unexpected external font requests: ${externalFontUrls.join(', ')}`);
    assert.equal(monitor.consoleErrors.length, 0, `Console errors: ${monitor.consoleErrors.join(' | ')}`);
    assert.equal(monitor.pageErrors.length, 0, `Page errors: ${monitor.pageErrors.join(' | ')}`);
    assert.equal(monitor.requestFailures.length, 0, `Request failures: ${monitor.requestFailures.join(' | ')}`);
    assert.equal(monitor.badResponses.length, 0, `Unexpected >=400 responses: ${monitor.badResponses.join(' | ')}`);

    console.log('Audit E2E PASSED (P0-1, P0-2, P0-4, P1-1, P1-2, P1-3, P2 desktop + mobile zero errors).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
