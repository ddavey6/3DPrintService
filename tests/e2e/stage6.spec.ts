import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';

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
      if (eq > 0) vars[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  } catch {
    // ignore
  }
  return vars;
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const dims = await page.evaluate(() => {
    const els = Array.from(document.querySelectorAll('.panel, .panel-subtle, .threshold-card, .workbench-plate'));
    const maxRight = els.reduce((m, el) => Math.max(m, el.getBoundingClientRect().right), 0);
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      maxRight: Math.round(maxRight),
    };
  });
  assert.ok(
    dims.scrollWidth <= dims.innerWidth + 2,
    `${label} horizontal overflow: scrollWidth=${dims.scrollWidth} innerWidth=${dims.innerWidth}`,
  );
  assert.ok(
    dims.maxRight <= dims.innerWidth + 2,
    `${label} card exceeds viewport right: maxRight=${dims.maxRight} innerWidth=${dims.innerWidth}`,
  );
}

async function run() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const vars = readDevVars();
  const adminEmail = vars.ADMIN_BOOTSTRAP_EMAIL ?? 'admin@example.local';
  const adminPassword = vars.ADMIN_BOOTSTRAP_PASSWORD ?? 'LocalDevPassword!2026';

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Admin login
    await page.goto(`${BASE_URL}/admin/login`, { waitUntil: 'networkidle' });
    await page.fill('#admin-email', adminEmail);
    await page.fill('#admin-password', adminPassword);
    await page.click('#admin-login-btn');
    await page.waitForURL('**/admin', { timeout: 10000 });
    await page.waitForLoadState('networkidle');

    // 2. Finance settings save + verify public config never leaks finance data
    await page.goto(`${BASE_URL}/admin/settings`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#finance-settings-panel');
    await page.fill('#fin-elec-rate', '16');
    await page.fill('#fin-labour-rate', '32.00');
    await page.click('#settings-save-btn');
    await page.getByText('Business settings saved.').waitFor();

    const pubConfigText = await (await context.request.get(`${BASE_URL}/api/public/config`)).text();
    assert.ok(!pubConfigText.includes('electricityRateCentsPerKwh'), 'Public config leaked electricityRate');
    assert.ok(!pubConfigText.includes('labourHourlyRateCents'), 'Public config leaked labourRate');

    // 3. Seed catalogue product, sale spool, completed order, active deposit-held order, and personal print
    const catRes = await context.request.post(`${BASE_URL}/api/admin/catalogue`, {
      data: {
        manufacturer: 'Bambu Lab',
        materialCode: 'PLA_BASIC',
        materialType: 'PLA',
        productName: 'PLA Basic',
        colourName: 'Coastal Teal',
        swatchHex: '#0d8a82',
        nominalWeightG: 1000,
        emptySpoolWeightG: 250,
        retailPriceCadCents: 2600,
        format: 'spool',
        amsCompatible: true,
        specialOrderable: true,
        isActive: true,
      },
    });
    assert.equal(catRes.status(), 201);
    const { id: productId } = (await catRes.json()) as { id: number };

    const spRes = await context.request.post(`${BASE_URL}/api/admin/spools`, {
      data: {
        productId,
        originalWeightG: 1000,
        remainingG: 1000,
        emptySpoolWeightG: 250,
        purchaseCostCadCents: 1800,
        retailReplacementCadCents: 2600,
        location: 'x2d_ams',
        status: 'active',
      },
    });
    assert.equal(spRes.status(), 201);
    const { id: spoolId } = (await spRes.json()) as { id: number };

    // Submit & complete one business order via API
    const q1Res = await context.request.post(`${BASE_URL}/api/public/quotes`, {
      data: {
        customerName: 'Jordan Lee',
        customerEmail: 'jordan@example.invalid',
        externalModelUrl: 'https://makerworld.com/en/models/33333',
        materials: [{ materialCode: 'PLA_BASIC', colourName: 'Coastal Teal', productId }],
        quantity: 1,
        knownGrams: 100,
        knownPrintMinutes: 240,
        ipRightsConfirmed: true,
        policyAccepted: true,
      },
    });
    assert.equal(q1Res.status(), 201);
    const { trackingToken: t1 } = (await q1Res.json()) as { trackingToken: string };
    const ordersRes1 = (await (await context.request.get(`${BASE_URL}/api/admin/quotes`)).json()) as {
      quotes: Array<{ id: number; customerName: string }>;
    };
    const q1Id = ordersRes1.quotes.find((q) => q.customerName === 'Jordan Lee')!.id;
    const approval = await context.request.post(`${BASE_URL}/api/admin/quotes/${q1Id}/approve`, {
      data: {
        input: {
          plates: [{ name: 'Plate 1', copies: 1, printTimeMinutes: 240, filaments: [{ materialCode: 'PLA_BASIC', totalGrams: 100 }] }],
          cadDesignHours: 0,
          finishingHours: 0,
          isRush: false,
          specialOrders: [],
          stockStatus: 'in_stock',
          classification: 'reviewed_quote',
        },
        assignedPrinterId: 1,
        filamentProductIds: [productId],
      },
    });
    await context.request.post(`${BASE_URL}/api/public/quotes/${t1}/accept`, { data: { acceptedTerms: true, approvedAt: (await approval.json()).approvedAt } });
    await context.request.post(`${BASE_URL}/api/admin/orders/${q1Id}/payments`, {
      data: { entryType: 'deposit', method: 'interac_etransfer', amountCents: 500, referenceCode: 'DEP-S6-1', autoConfirmDeposit: true, autoReserveFilament: false },
    });
    await context.request.post(`${BASE_URL}/api/admin/orders/${q1Id}/transition`, { data: { toStatus: 'ready_to_print' } });
    await context.request.post(`${BASE_URL}/api/admin/orders/${q1Id}/transition`, { data: { toStatus: 'printing' } });
    await context.request.post(`${BASE_URL}/api/admin/orders/${q1Id}/transition`, { data: { toStatus: 'quality_inspection' } });
    await context.request.post(`${BASE_URL}/api/admin/orders/${q1Id}/transition`, { data: { toStatus: 'ready_for_pickup' } });
    await context.request.post(`${BASE_URL}/api/admin/orders/${q1Id}/payments`, {
      data: { entryType: 'final_balance', method: 'interac_etransfer', amountCents: 1500, referenceCode: 'BAL-S6-1' },
    });
    await context.request.post(`${BASE_URL}/api/admin/orders/${q1Id}/transition`, { data: { toStatus: 'completed' } });

    // Record personal print (40 g) & failed waste (15 g)
    await context.request.post(`${BASE_URL}/api/admin/spools/${spoolId}/adjust`, {
      data: { method: 'business_print', deductGrams: 100, quoteId: q1Id, reason: 'Order print' },
    });
    await context.request.post(`${BASE_URL}/api/admin/spools/${spoolId}/adjust`, {
      data: { method: 'personal_print', deductGrams: 40, reason: 'Personal hook' },
    });
    await context.request.post(`${BASE_URL}/api/admin/spools/${spoolId}/adjust`, {
      data: { method: 'failed_print', deductGrams: 15, quoteId: q1Id, reason: 'First layer peel' },
    });

    // 4. Expenses & Labour page UI flows
    await page.goto(`${BASE_URL}/admin/expenses`, { waitUntil: 'networkidle' });
    await page.fill('#exp-vendor', 'Bambu Lab Store Canada');
    await page.fill('#exp-desc', 'PLA Basic Coastal Teal 1kg');
    await page.fill('#exp-amount', '22.99');
    await page.fill('#exp-tax', '2.76');
    await page.click('#exp-save-btn');
    await page.getByText('PLA Basic Coastal Teal 1kg').waitFor();

    // Switch to Maintenance tab and log auto-linked nozzle expense
    await page.click('#tab-maintenance');
    await page.fill('#maint-title', '0.4mm Hardened Nozzle');
    await page.fill('#maint-cost', '19.99');
    await page.click('#maint-save-btn');
    await page.getByText('In Expenses').waitFor();

    // Switch back to Expenses and confirm auto-linked maintenance entry appears
    await page.click('#tab-expenses');
    await page.getByText('0.4mm Hardened Nozzle').waitFor();

    // Switch to Labour tab and log 30 min business + 15 min personal
    await page.click('#tab-labour');
    await page.fill('#lab-minutes', '30');
    await page.fill('#lab-notes', 'Plate prep & slicing');
    await page.click('#lab-save-btn');
    await page.getByText('Plate prep & slicing').waitFor();

    await page.fill('#lab-minutes', '15');
    await page.check('#lab-personal');
    await page.fill('#lab-notes', 'Personal organizer test');
    await page.click('#lab-save-btn');
    await page.getByText('Personal').first().waitFor();

    await assertNoHorizontalOverflow(page, 'desktop /admin/expenses');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-admin-expenses.png'), fullPage: true });

    // 5. Check /admin/orders profitability card
    await page.goto(`${BASE_URL}/admin/orders?selected=${q1Id}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#order-profitability-card');
    await page.fill('#order-labour-minutes', '20');
    await page.click('#order-labour-log-btn');
    await page.getByText('Logged 20 min hands-on labour.').waitFor();

    // 6. Reports & Tax page + exports
    await page.goto(`${BASE_URL}/admin/reports`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#tax-thresholds-card');
    await page.waitForSelector('#profit-comparison-card');
    const repText = (await page.textContent('main')) ?? '';
    assert.ok(repText.includes('BC PST Small Seller'), 'Missing BC PST card');
    assert.ok(repText.includes('Federal GST Small Supplier'), 'Missing CRA GST card');
    assert.ok(repText.includes('No Double-Counting'), 'Missing no-double-count explanation');
    assert.ok(repText.includes('Personal Printing'), 'Missing personal printing isolation box');

    await page.click('#report-period-annual');
    await page.waitForSelector('#tax-thresholds-card');
    await page.click('#report-period-all_time');
    await page.waitForSelector('#profit-comparison-card');

    // Verify Excel multi-sheet workbook & CSV exports trigger downloads cleanly
    const [xlsxDl] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#export-bookkeeping-xlsx-btn'),
    ]);
    assert.ok(xlsxDl.suggestedFilename().endsWith('.xlsx'), `Expected .xlsx download, got ${xlsxDl.suggestedFilename()}`);

    const [csvDl] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#export-expenses-csv-btn'),
    ]);
    assert.ok(csvDl.suggestedFilename().endsWith('.csv'), `Expected .csv download, got ${csvDl.suggestedFilename()}`);

    await assertNoHorizontalOverflow(page, 'desktop /admin/reports');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-admin-reports.png'), fullPage: true });

    // 7. Mobile 390x844 checks via More bottom sheet
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await page.click('button:has-text("More")');
    await page.locator('.bottom-sheet-nav a:has-text("Expenses & Labour")').click();
    await page.waitForURL('**/admin/expenses');
    await page.waitForSelector('#tab-expenses');
    await assertNoHorizontalOverflow(page, 'mobile /admin/expenses');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-admin-expenses.png'), fullPage: true });

    await page.click('button:has-text("More")');
    await page.locator('.bottom-sheet-nav a:has-text("Reports & Tax")').click();
    await page.waitForURL('**/admin/reports');
    await page.waitForSelector('#tax-thresholds-card');
    await assertNoHorizontalOverflow(page, 'mobile /admin/reports');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-admin-reports.png'), fullPage: true });

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    console.log('Stage 6 E2E passed (desktop 1280x800 + mobile 390x844, XLSX & CSV exports, 0 errors, 0 overflow).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
