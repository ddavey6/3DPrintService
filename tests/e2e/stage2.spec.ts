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
      if (eq > 0) vars[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  } catch {
    // ignore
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
  assert.ok(adminEmail && adminPassword, 'ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD required');

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    // ---------- DESKTOP: Catalogue, Spools & Public Live Colours ----------
    const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await deskCtx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('401') && !text.includes('status of 401') && !text.includes('409')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(`${BASE_URL}/admin/login`, { waitUntil: 'networkidle' });
    await page.fill('#admin-email', adminEmail);
    await page.fill('#admin-password', adminPassword);
    await page.click('#admin-login-btn');
    await page.waitForURL(`${BASE_URL}/admin`);

    // Verify seeded Bambu Lab catalogue & add custom Polymaker product
    await page.goto(`${BASE_URL}/admin/catalogue`, { waitUntil: 'networkidle' });
    await page.waitForSelector('table.data-table tbody tr');
    const bodyText = await page.textContent('body');
    assert.ok(bodyText?.includes('Bambu Lab'), 'Expected seeded Bambu Lab products');
    await assertNoHorizontalOverflow(page, 'desktop /admin/catalogue');

    await page.click('#add-catalogue-btn');
    await page.fill('#cat-mfr', 'Polymaker');
    await page.selectOption('#cat-mat', 'PLA_BASIC');
    await page.fill('#cat-colour', 'Pacific Teal');
    await page.fill('#cat-hex', '#0E6B5B');
    await page.fill('#cat-retail', '29.99');
    await page.click('#save-catalogue-btn');
    await page.waitForSelector('.callout-ok');
    await page.fill('#catalogue-search', 'Pacific Teal');
    await page.waitForSelector('text=Pacific Teal');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-catalogue.png'), fullPage: true });

    // Create 2 physical spools of Bambu Lab PLA Basic Black on /admin/inventory
    await page.goto(`${BASE_URL}/admin/inventory`, { waitUntil: 'networkidle' });
    await page.click('#add-spool-open-btn');
    await page.fill('#add-prod-search', 'PLA Basic Black');
    await page.fill('#add-code', 'SP-E2E-1');
    await page.fill('#add-orig-g', '1000');
    await page.fill('#add-rem-g', '1000');
    await page.fill('#add-tare-g', '250');
    await page.selectOption('#add-loc', 'x2d_ams');
    await page.fill('#add-slot', '1');
    await page.click('#save-new-spool-btn');
    await page.waitForSelector('#inventory-notice');
    const createdCard1Text = await page.locator('[data-spool-code="SP-E2E-1"]').textContent();
    assert.ok(
      createdCard1Text?.includes('Black') && createdCard1Text?.includes('PLA BASIC'),
      `Expected SP-E2E-1 to be PLA BASIC Black, got: ${createdCard1Text}`,
    );

    // Add second spool of same product
    await page.click('#add-spool-open-btn');
    await page.fill('#add-prod-search', 'PLA Basic Black');
    await page.fill('#add-code', 'SP-E2E-2');
    await page.fill('#add-orig-g', '1000');
    await page.fill('#add-rem-g', '600');
    await page.selectOption('#add-loc', 'storage_shelf');
    await page.click('#save-new-spool-btn');
    await page.waitForSelector('[data-spool-code="SP-E2E-2"]');

    // Quick adjust on SP-E2E-1: Scale weighing (950g - 250g tare = 700g)
    const card1 = page.locator('[data-spool-code="SP-E2E-1"]');
    await card1.locator('button:has-text("Adjust")').click();
    await page.click('.modal-sheet button:has-text("Scale")');
    await page.fill('#adj-gross-input', '950');
    await page.fill('#adj-tare-input', '250');
    await page.click('#save-adjust-btn');
    await page.locator('.modal-sheet').waitFor({ state: 'detached' });
    await card1.getByText('700 g').first().waitFor();

    // Personal print deduction (-50g -> 650g)
    await card1.locator('button:has-text("Adjust")').click();
    await page.click('.modal-sheet button:has-text("Print / Waste")');
    await page.selectOption('#adj-deduct-type', 'personal_print');
    await page.fill('#adj-deduct-g', '50');
    await page.click('#save-adjust-btn');
    await page.locator('.modal-sheet').waitFor({ state: 'detached' });
    await card1.getByText('650 g').first().waitFor();

    // Check History modal shows Personal badge
    await card1.locator('button:has-text("History")').click();
    await page.waitForSelector('.modal-sheet .badge:has-text("Personal")');
    await page.click('.modal-sheet button:has-text("Close")');

    // Bulk CSV Import preview (catching duplicate SP-E2E-1) & commit
    await page.click('#tab-import');
    await page.fill(
      '#manual-bulk-textarea',
      'Bambu Lab,PLA_BASIC,Black,500,storage_shelf\nPolymaker,PLA_BASIC,Pacific Teal,1000,unopened_stock',
    );
    await page.click('button:has-text("Preview Pasted Rows")');
    await page.waitForSelector('#commit-spool-import-btn');
    await page.click('#commit-spool-import-btn');
    await page.waitForSelector('#inventory-notice');

    // Reservations planner: 200g + 15% = 230g atomic reserve + release
    await page.click('#tab-reservations');
    await page.fill('#plan-ref', 'CV-E2E-RES');
    await page.fill('#plan-grams', '200');
    await page.click('#plan-allocation-btn');
    await page.waitForSelector('#plan-required-g');
    assert.equal((await page.textContent('#plan-required-g'))?.trim(), '230 g');
    await page.click('#commit-reservation-btn');
    await page.waitForSelector('#inventory-notice');
    await page.waitForSelector('button:has-text("Release")');
    await page.click('button:has-text("Release")');
    await page.waitForSelector('text=released');

    // Public Materials page: verify live In Stock colours & Quote This Colour prefill
    await page.goto(`${BASE_URL}/materials`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.swatch-grid');
    await assertNoHorizontalOverflow(page, 'desktop /materials live');
    await page.click('button.chip:has-text("In Stock")');
    await page.waitForSelector('.swatch-grid article');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-materials-live.png'), fullPage: true });

    await page.locator('.swatch-grid a:has-text("Quote This Colour")').first().click();
    await page.waitForURL('**/quote?**');
    const prefilledColour = await page.inputValue('#q-col-1');
    assert.ok(prefilledColour.length > 0, 'Expected Quote This Colour to prefill colour input');
    await deskCtx.close();

    // ---------- IPHONE (390x844): Inventory ergonomics & overflow check ----------
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mPage = await mobileCtx.newPage();
    mPage.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('401') && !text.includes('status of 401')) consoleErrors.push(text);
      }
    });
    mPage.on('pageerror', (err) => pageErrors.push(String(err)));

    await mPage.goto(`${BASE_URL}/admin/login`, { waitUntil: 'networkidle' });
    await mPage.fill('#admin-email', adminEmail);
    await mPage.fill('#admin-password', adminPassword);
    await mPage.click('#admin-login-btn');
    await mPage.waitForURL(`${BASE_URL}/admin`);

    await mPage.goto(`${BASE_URL}/admin/inventory`, { waitUntil: 'networkidle' });
    await mPage.waitForSelector('.spool-card');
    await assertNoHorizontalOverflow(mPage, 'mobile /admin/inventory');
    await mPage.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-inventory.png'), fullPage: true });

    // Open More bottom sheet on mobile and navigate to Catalogue
    await mPage.click('.admin-bottom-btn:has-text("More")');
    await mPage.waitForSelector('a:has-text("Filament Catalogue")');
    await mPage.click('a:has-text("Filament Catalogue")');
    await mPage.waitForURL('**/admin/catalogue');
    await assertNoHorizontalOverflow(mPage, 'mobile /admin/catalogue');
    await mobileCtx.close();

    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
    console.log('Stage 2 Playwright E2E PASSED (desktop 1280x800 + iPhone 390x844).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('Stage 2 E2E FAILED:', err);
  process.exit(1);
});
