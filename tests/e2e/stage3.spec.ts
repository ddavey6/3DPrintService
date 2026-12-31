import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { chromium } from 'playwright-core';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:8787';
const CHROME_PATH = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const SCREENSHOT_DIR = join(import.meta.dirname, '../../test-results');
const REAL_BAUBLE_PATH = '/home/antigravity/upload/499edc12-8c10-4d0e-beb0-20f6b10e4206/Knitted_Bauble_Daniel.3mf';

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

function makeBinaryStlCube(sizeMm = 40): Buffer {
  // 12 triangles forming a closed cube [0..sizeMm]^3
  const tris: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [
    [[0, 0, 0], [sizeMm, 0, 0], [sizeMm, sizeMm, 0]],
    [[0, 0, 0], [sizeMm, sizeMm, 0], [0, sizeMm, 0]],
    [[0, 0, sizeMm], [sizeMm, sizeMm, sizeMm], [sizeMm, 0, sizeMm]],
    [[0, 0, sizeMm], [0, sizeMm, sizeMm], [sizeMm, sizeMm, sizeMm]],
    [[0, 0, 0], [sizeMm, 0, sizeMm], [sizeMm, 0, 0]],
    [[0, 0, 0], [0, 0, sizeMm], [sizeMm, 0, sizeMm]],
    [[0, sizeMm, 0], [sizeMm, sizeMm, 0], [sizeMm, sizeMm, sizeMm]],
    [[0, sizeMm, 0], [sizeMm, sizeMm, sizeMm], [0, sizeMm, sizeMm]],
    [[0, 0, 0], [0, sizeMm, 0], [0, sizeMm, sizeMm]],
    [[0, 0, 0], [0, sizeMm, sizeMm], [0, 0, sizeMm]],
    [[sizeMm, 0, 0], [sizeMm, sizeMm, sizeMm], [sizeMm, sizeMm, 0]],
    [[sizeMm, 0, 0], [sizeMm, 0, sizeMm], [sizeMm, sizeMm, sizeMm]],
  ];
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('CV3DP E2E Cube STL', 0, 'ascii');
  buf.writeUInt32LE(tris.length, 80);
  let off = 84;
  for (const [a, b, c] of tris) {
    off += 12; // normal zeroed (Three.js recomputes normals)
    for (const v of [a, b, c]) {
      buf.writeFloatLE(v[0], off); off += 4;
      buf.writeFloatLE(v[1], off); off += 4;
      buf.writeFloatLE(v[2], off); off += 4;
    }
    buf.writeUInt16LE(0, off); off += 2;
  }
  return buf;
}

function makeUnsliced3mf(): Buffer {
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      '3D/3dmodel.model': strToU8('<model unit="millimeter"/>'),
      'Metadata/slice_info.config': strToU8('<config><header><header_item key="X-BBL-Client-Type" value="slicer"/></header></config>'),
      'Metadata/project_settings.config': strToU8(JSON.stringify({ printer_model: 'Bambu Lab X2D', filament_type: ['PLA'] })),
    }),
  );
}

function makeSliced3mf(): Buffer {
  return Buffer.from(
    zipSync({
      '[Content_Types].xml': strToU8('<Types/>'),
      '3D/3dmodel.model': strToU8('<model unit="millimeter"/>'),
      'Metadata/slice_info.config': strToU8(`<config><plate>
        <metadata key="index" value="1"/>
        <metadata key="prediction" value="14400"/>
        <metadata key="weight" value="100"/>
        <filament id="1" type="PLA" color="#161616" used_g="100"/>
      </plate></config>`),
      'Metadata/project_settings.config': strToU8(
        JSON.stringify({
          printer_model: 'Bambu Lab X2D',
          filament_type: ['PLA'],
          filament_settings_id: ['Bambu PLA Basic'],
          filament_colour: ['#161616FF'],
        }),
      ),
    }),
  );
}

async function assertNoHorizontalOverflow(page: import('playwright-core').Page, label: string) {
  const dims = await page.evaluate(() => {
    const panels = Array.from(document.querySelectorAll('.panel, .workbench-section, .workbench-plate'));
    const maxRight = panels.reduce((m, el) => Math.max(m, el.getBoundingClientRect().right), 0);
    return {
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      maxRight: Math.round(maxRight),
    };
  });
  assert.ok(
    dims.scrollWidth <= dims.innerWidth + 1 && dims.maxRight <= dims.innerWidth + 2,
    `Horizontal overflow on ${label}: scrollWidth=${dims.scrollWidth}, maxPanelRight=${dims.maxRight} > innerWidth=${dims.innerWidth}`,
  );
}

async function run() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const stlPath = join(SCREENSHOT_DIR, 'e2e-cube.stl');
  const unslicedPath = join(SCREENSHOT_DIR, 'e2e-unsliced.3mf');
  const slicedPath = join(SCREENSHOT_DIR, 'e2e-sliced.gcode.3mf');
  writeFileSync(stlPath, makeBinaryStlCube(40));
  writeFileSync(unslicedPath, makeUnsliced3mf());
  writeFileSync(slicedPath, makeSliced3mf());

  const devVars = readDevVars();
  const adminEmail = process.env.ADMIN_BOOTSTRAP_EMAIL ?? devVars.ADMIN_BOOTSTRAP_EMAIL;
  const adminPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD ?? devVars.ADMIN_BOOTSTRAP_PASSWORD;
  assert.ok(adminEmail && adminPassword, 'ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD required');

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=angle',
      '--use-angle=swiftshader-webgl',
      '--enable-unsafe-swiftshader',
    ],
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    // ---------- DESKTOP (1280x800): Public Upload + 3D Preview + Submit ----------
    const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await deskCtx.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('401') && !text.includes('status of 401') && !text.includes('WebGL')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(`${BASE_URL}/quote`, { waitUntil: 'networkidle' });
    const uploadFiles = existsSync(REAL_BAUBLE_PATH) ? [stlPath, REAL_BAUBLE_PATH] : [stlPath];
    await page.setInputFiles('#quote-file-input', uploadFiles);
    await page.waitForSelector('[data-testid="viewer-dimensions"]', { timeout: 15000 });
    const stlDims = await page.textContent('[data-testid="viewer-dimensions"]');
    assert.ok(stlDims?.includes('40'), `Expected 40mm cube dimensions, got: ${stlDims}`);
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-quote-3d.png'), fullPage: true });
    await assertNoHorizontalOverflow(page, 'desktop /quote with 3D preview');

    // Also test clicking Preview 3D on real Knitted_Bauble_Daniel.3mf if present!
    if (existsSync(REAL_BAUBLE_PATH)) {
      const baubleBtn = page.locator('[data-testid="pending-file-2"] button:has-text("Preview 3D")');
      await baubleBtn.click();
      await page.waitForTimeout(800);
      await page.waitForSelector('[data-testid="viewer-dimensions"]', { timeout: 30000 });
      const baubleDims = await page.textContent('[data-testid="viewer-dimensions"]');
      console.log('Real Knitted_Bauble_Daniel.3mf 3D preview dimensions:', baubleDims?.trim());
      assert.ok(baubleDims?.includes('mm'), `Expected mm dimensions on bauble 3D preview, got: ${baubleDims}`);
    }

    await page.fill('#q-col-1', 'Galaxy Purple');
    await page.fill('#quote-name', 'Taylor Morgan');
    await page.fill('#quote-email', 'taylor.e2e@example.invalid');
    await page.check('#quote-ip-rights');
    await page.check('#quote-policy-accept');
    await page.click('#quote-submit-btn');
    await page.waitForSelector('#submitted-quote-number', { timeout: 30000 });
    const trackingUrl = await page.inputValue('#tracking-link-output');
    assert.ok(trackingUrl.includes('/track/'), 'Expected tracking link after quote submission');

    // ---------- ADMIN WORKBENCH: File Download, 3D Modal, Unsliced/Sliced 3MF, Stock Check & Approve ----------
    await page.goto(`${BASE_URL}/admin/login`, { waitUntil: 'networkidle' });
    await page.fill('#admin-email', adminEmail);
    await page.fill('#admin-password', adminPassword);
    await page.click('#admin-login-btn');
    await page.waitForURL(`${BASE_URL}/admin`);

    await page.goto(`${BASE_URL}/admin/quotes`, { waitUntil: 'networkidle' });
    await page.waitForSelector('[data-testid^="admin-file-"]');
    const fileItemsCount = await page.locator('[data-testid^="admin-file-"]').count();
    assert.equal(fileItemsCount, uploadFiles.length, `Expected ${uploadFiles.length} uploaded files`);

    // Verify authenticated admin download returns 200
    const dlHref = await page.locator('[data-testid^="admin-file-"] a:has-text("Download")').first().getAttribute('href');
    assert.ok(dlHref, 'Expected download link');
    const dlStatus = await page.evaluate(async (url) => {
      const r = await fetch(url, { credentials: 'same-origin' });
      return r.status;
    }, dlHref);
    assert.equal(dlStatus, 200, 'Expected admin file download HTTP 200');

    // Open admin 3D Preview modal on the STL file
    await page.locator('[data-testid^="admin-file-"] button:has-text("Preview 3D")').first().click();
    await page.waitForSelector('.modal-sheet [data-testid="viewer-dimensions"]', { timeout: 15000 });
    await page.click('.modal-sheet button:has-text("Close")');

    // Drop unsliced .3mf → verify clear amber guidance
    await page.setInputFiles('#wb-slicer-file', unslicedPath);
    await page.waitForSelector('#wb-slicer-notice');
    const unslicedText = await page.textContent('#wb-slicer-notice');
    assert.ok(unslicedText?.toLowerCase().includes('unsliced'), `Expected unsliced guidance, got: ${unslicedText}`);

    // Drop sliced .gcode.3mf → verify 100g / 4h populated and recalculate
    await page.setInputFiles('#wb-slicer-file', slicedPath);
    await page.waitForSelector('#wb-slicer-notice.callout-ok');
    await page.click('#wb-recalc-btn');
    await page.waitForSelector('#wb-stock-checks');
    const stockText = await page.textContent('#wb-stock-checks');
    assert.ok(
      stockText?.includes('Special Order') || stockText?.includes('Insufficient'),
      `Expected shortfall detection with empty stock, got: ${stockText}`,
    );

    // Add special-order row from shortfall & recalculate + approve
    const addSoBtn = page.locator('#wb-stock-checks button:has-text("Add Special Order")').first();
    if (await addSoBtn.isVisible()) {
      await addSoBtn.click();
      const price = page.getByLabel('Price per spool (CAD)').first();
      if (!(await price.inputValue())) {
        assert.ok(await page.isDisabled('#wb-recalc-btn'));
        await price.fill('31.99');
      }
    }
    await page.click('#wb-recalc-btn');
    await page.waitForSelector('#wb-grand-total');
    await page.fill('#wb-public-note', 'Sliced in Bambu Studio on X2D.');
    if (await page.locator('#wb-confirm-import').isVisible()) {
      await page.check('#wb-confirm-import');
    }
    await page.click('#wb-approve-btn');
    await page.waitForSelector('#wb-message');
    await assertNoHorizontalOverflow(page, 'desktop /admin/quotes workbench');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-workbench.png'), fullPage: true });

    // ---------- CUSTOMER TRACKING: Reviewed Quote -> Accept -> e-Transfer Deposit Card ----------
    await page.goto(trackingUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('#reviewed-binding-quote-card');
    const trackTextBefore = await page.textContent('#reviewed-binding-quote-card');
    assert.ok(trackTextBefore?.includes('Reviewed Binding Quote'), 'Expected binding quote label');
    assert.ok(!trackTextBefore?.includes('adminNotes'), 'Must not expose internal notes');

    await page.check('#accept-quote-terms');
    await page.click('#accept-quote-btn');
    await page.waitForSelector('#deposit-instructions-card');
    const depText = await page.textContent('#deposit-instructions-card');
    assert.ok(depText?.includes('Interac e-Transfer'), 'Expected e-Transfer instructions');
    assert.ok(!depText?.includes('{{'), `Unreplaced template placeholder found in deposit card: ${depText}`);
    assert.ok(!depText?.includes('Exact address shared'), 'Must NOT leak private pickup address before ready_for_pickup');
    await assertNoHorizontalOverflow(page, 'desktop /track/:token accepted');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-track-approved.png'), fullPage: true });
    await deskCtx.close();

    // ---------- IPHONE (390x844): Workbench responsiveness ----------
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
    await mPage.goto(`${BASE_URL}/admin/quotes`, { waitUntil: 'networkidle' });
    await mPage.waitForSelector('.quote-card');
    await assertNoHorizontalOverflow(mPage, 'mobile /admin/quotes list');
    await mPage.locator('.quote-card').first().click();
    await mPage.waitForSelector('#wb-recalc-btn');
    await assertNoHorizontalOverflow(mPage, 'mobile /admin/quotes workbench');
    await mPage.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-workbench.png'), fullPage: true });
    await mobileCtx.close();

    assert.equal(pageErrors.length, 0, `Page errors detected:\n${pageErrors.join('\n')}`);
    assert.equal(consoleErrors.length, 0, `Console errors detected:\n${consoleErrors.join('\n')}`);
    console.log('Stage 3 Playwright E2E PASSED (desktop 1280x800 + iPhone 390x844).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error('Stage 3 Playwright E2E FAILED:', err);
  process.exit(1);
});
