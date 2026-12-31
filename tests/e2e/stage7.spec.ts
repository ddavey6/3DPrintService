import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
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

function makeBinaryStlCube(sizeMm = 40): Buffer {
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
    [[sizeMm, 0, 0], [sizeMm, sizeMm, sizeMm], [sizeMm, 0, sizeMm]],
  ];
  const buf = Buffer.alloc(84 + tris.length * 50);
  buf.write('CV3DP Stage7 Acceptance STL', 0, 'ascii');
  buf.writeUInt32LE(tris.length, 80);
  let off = 84;
  for (const [a, b, c] of tris) {
    off += 12;
    for (const v of [a, b, c]) {
      buf.writeFloatLE(v[0], off); off += 4;
      buf.writeFloatLE(v[1], off); off += 4;
      buf.writeFloatLE(v[2], off); off += 4;
    }
    buf.writeUInt16LE(0, off); off += 2;
  }
  return buf;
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
        <filament id="1" type="PLA" color="#0d8a82" used_g="100"/>
      </plate></config>`),
      'Metadata/project_settings.config': strToU8(
        JSON.stringify({
          printer_model: 'Bambu Lab X2D',
          filament_type: ['PLA'],
          filament_settings_id: ['Bambu PLA Basic'],
          filament_colour: ['#0D8A82FF'],
        }),
      ),
    }),
  );
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    dims.scrollWidth <= dims.innerWidth + 2,
    `${label} horizontal overflow: scrollWidth=${dims.scrollWidth} innerWidth=${dims.innerWidth}`,
  );
}

async function run() {
  mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const stlPath = join(SCREENSHOT_DIR, 's7-acceptance-cube.stl');
  const slicedPath = join(SCREENSHOT_DIR, 's7-acceptance-sliced.gcode.3mf');
  writeFileSync(stlPath, makeBinaryStlCube(40));
  writeFileSync(slicedPath, makeSliced3mf());

  const vars = readDevVars();
  const adminEmail = vars.ADMIN_BOOTSTRAP_EMAIL ?? 'admin@example.local';
  const adminPassword = vars.ADMIN_BOOTSTRAP_PASSWORD ?? 'LocalDevPassword!2026';
  const secretAddress = '888 Courtenay Privacy Lane, Courtenay, BC';

  const browser = await chromium.launch({
    executablePath: CHROME_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      acceptDownloads: true,
    });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!text.includes('401') && !text.includes('status of 401') && !text.includes('WebGL')) {
          consoleErrors.push(text);
        }
      }
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Seed initial studio stock & private pickup address via authenticated admin API
    await page.goto(`${BASE_URL}/admin/login`, { waitUntil: 'networkidle' });
    await page.fill('#admin-email', adminEmail);
    await page.fill('#admin-password', adminPassword);
    await page.click('#admin-login-btn');
    await page.waitForURL('**/admin', { timeout: 10000 });

    const setRes = await context.request.get(`${BASE_URL}/api/admin/settings`);
    const { settings } = (await setRes.json()) as { settings: Record<string, unknown> };
    assert.equal(
      (
        await context.request.put(`${BASE_URL}/api/admin/settings`, {
          data: { ...settings, privatePickupAddress: secretAddress, interacEmail: 'pay@cv3dp.invalid' },
        })
      ).status(),
      200,
    );

    const testColour = `Comox Ocean Teal ${Date.now()}`;
    const catRes = await context.request.post(`${BASE_URL}/api/admin/catalogue`, {
      data: {
        manufacturer: 'Bambu Lab',
        materialCode: 'PLA_BASIC',
        materialType: 'PLA',
        productName: 'PLA Basic',
        colourName: testColour,
        colourCode: '10699',
        swatchHex: '#0d8a82',
        nominalWeightG: 1000,
        emptySpoolWeightG: 250,
        retailPriceCadCents: 2299,
        format: 'spool',
        amsCompatible: true,
        specialOrderable: true,
        isActive: true,
      },
    });
    assert.equal(catRes.status(), 201);
    const { id: productId } = (await catRes.json()) as { id: number };

    const spoolRes = await context.request.post(`${BASE_URL}/api/admin/spools`, {
      data: {
        productId,
        originalWeightG: 1000,
        remainingG: 1000,
        emptySpoolWeightG: 250,
        purchaseCostCadCents: 1899,
        retailReplacementCadCents: 2299,
        location: 'x2d_ams',
        status: 'active',
      },
    });
    assert.equal(spoolRes.status(), 201);
    const { id: spoolId } = (await spoolRes.json()) as { id: number };

    // ---------- 1. Public Storefront, Estimate & Live Materials Polish QA ----------
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'desktop /');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-stage7-home.png'), fullPage: true });

    await page.goto(`${BASE_URL}/estimate`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'desktop /estimate');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-stage7-estimate.png'), fullPage: true });

    // ---------- 2. Full 24-Step Acceptance Workflow ----------
    // Customer browses live availability on /materials and clicks Quote This Colour
    await page.goto(`${BASE_URL}/materials`, { waitUntil: 'networkidle' });
    await page.getByText(testColour).waitFor({ timeout: 10000 });
    await page.locator('article', { hasText: testColour }).getByRole('link', { name: 'Quote This Colour' }).click();
    await page.waitForURL('**/quote*');

    // Customer uploads STL (verifying 3D preview) and submits free quote request
    await page.setInputFiles('#quote-file-input', stlPath);
    await page.waitForSelector('[data-testid="viewer-dimensions"]', { timeout: 15000 });
    await page.fill('#quote-name', 'Morgan Avery');
    await page.fill('#quote-email', 'morgan.s7@example.invalid');
    await page.check('#quote-ip-rights');
    await page.check('#quote-policy-accept');
    await page.click('#quote-submit-btn');
    await page.waitForSelector('#submitted-quote-number', { timeout: 30000 });
    const quoteNumber = (await page.textContent('#submitted-quote-number'))!.trim();
    const trackingUrl = await page.inputValue('#tracking-link-output');
    assert.ok(trackingUrl.includes('/track/'), 'Expected private tracking URL');

    // Owner opens /admin/quotes, imports sliced .gcode.3mf, checks live stock, approves quote
    await page.goto(`${BASE_URL}/admin/quotes`, { waitUntil: 'networkidle' });
    await page.locator('.quote-card').filter({ hasText: quoteNumber }).click();
    await page.waitForFunction(
      (qn) => document.querySelector('h2.mono')?.textContent?.trim() === qn,
      quoteNumber,
      { timeout: 10000 },
    );
    await page.waitForSelector('#wb-slicer-file', { timeout: 10000 });
    await page.setInputFiles('#wb-slicer-file', slicedPath);
    await page.waitForSelector('#wb-slicer-notice.callout-ok', { timeout: 10000 });
    await page.click('#wb-recalc-btn');
    await page.waitForSelector('#wb-stock-checks', { timeout: 10000 });
    await page.waitForSelector('#wb-grand-total', { timeout: 10000 });
    if (await page.locator('#wb-confirm-import').isVisible()) {
      await page.check('#wb-confirm-import');
    }
    await page.click('#wb-approve-btn');
    await page.waitForFunction(
      () => document.body.innerText.includes('Quote approved') || document.body.innerText.includes('Awaiting Acceptance'),
      null,
      { timeout: 10000 },
    );

    // Customer opens private tracking link — address hidden — accepts quote & views e-Transfer instructions
    await page.goto(trackingUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('#bc-disclosure-box', { timeout: 10000 });
    assert.ok(!(await page.content()).includes(secretAddress), 'Pickup address leaked before acceptance');
    await page.check('#accept-quote-terms');
    await page.click('#accept-quote-btn');
    await page.waitForSelector('#deposit-instructions-card', { timeout: 10000 });
    assert.ok(!(await page.content()).includes(secretAddress), 'Pickup address leaked at awaiting_deposit');

    // Owner records deposit ($5.00), verifies 115 g reservation, runs through production to Ready for Pickup
    await page.goto(`${BASE_URL}/admin/orders`, { waitUntil: 'networkidle' });
    await page.waitForSelector(`[data-order-number="${quoteNumber}"]`, { timeout: 10000 });
    await page.click(`[data-order-number="${quoteNumber}"]`);
    await page.waitForSelector('#admin-order-detail', { timeout: 10000 });
    await page.fill('#pay-amount', '5.00');
    await page.fill('#pay-ref', 'INT-S7-DEP');
    await page.click('#pay-submit-btn');
    await page.waitForFunction(
      () => document.querySelector('#order-deposit-status')?.textContent?.includes('Deposit Satisfied'),
      null,
      { timeout: 10000 },
    );

    const spHeld = (await (await context.request.get(`${BASE_URL}/api/admin/spools/${spoolId}`)).json()) as {
      spool: { reservedG: number; remainingG: number };
    };
    assert.equal(spHeld.spool.reservedG, 115, 'Expected 115 g reserved atomically');

    await page.click('#order-action-queue');
    await page.waitForSelector('#order-action-start-print', { timeout: 10000 });
    await page.click('#order-action-start-print');
    await page.waitForSelector('#order-action-inspect', { timeout: 10000 });
    await page.click('#order-action-inspect');
    await page.waitForSelector('#order-action-ready-pickup', { timeout: 10000 });
    await page.fill('#order-pickup-notes', 'Side porch bin in Courtenay.');
    await page.click('#order-action-ready-pickup');
    await page.waitForSelector('#order-action-complete', { timeout: 10000 });

    const spAfter = (await (await context.request.get(`${BASE_URL}/api/admin/spools/${spoolId}`)).json()) as {
      spool: { reservedG: number; remainingG: number };
    };
    assert.equal(spAfter.spool.reservedG, 0);
    assert.equal(spAfter.spool.remainingG, 900);

    // Customer reloads tracking link -> private pickup address NOW visible -> requests window
    await page.goto(trackingUrl, { waitUntil: 'networkidle' });
    await page.waitForSelector('#pickup-instructions-card', { timeout: 10000 });
    assert.ok((await page.textContent('#pickup-instructions-card'))?.includes(secretAddress));
    await page.fill('#pickup-window-input', 'Monday 5:00 PM – 6:30 PM');
    await page.click('#pickup-request-btn');
    await page.waitForFunction(
      () => document.body.innerText.includes('Preferred pickup window sent'),
      null,
      { timeout: 10000 },
    );

    // Owner records remaining balance ($15.00), completes order, logs labour, checks Reports revenue ($20.00)
    await page.goto(`${BASE_URL}/admin/orders`, { waitUntil: 'networkidle' });
    await page.click('button.chip:has-text("Ready for Pickup")');
    await page.waitForSelector(`[data-order-number="${quoteNumber}"]`, { timeout: 10000 });
    await page.click(`[data-order-number="${quoteNumber}"]`);
    await page.fill('#pay-amount', '15.00');
    await page.fill('#pay-ref', 'INT-S7-BAL');
    await page.click('#pay-submit-btn');
    await page.waitForFunction(
      () => document.body.innerText.includes('$0.00') || document.body.innerText.includes('Paid in Full'),
      null,
      { timeout: 10000 },
    );
    await page.click('#order-action-complete');
    await page.waitForFunction(
      () => document.body.innerText.includes('Completed'),
      null,
      { timeout: 10000 },
    );

    await page.fill('#order-labour-minutes', '20');
    await page.click('#order-labour-log-btn');
    await page.getByText('Logged 20 min hands-on labour.').waitFor({ timeout: 10000 });

    await page.goto(`${BASE_URL}/admin/reports`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#profit-comparison-card', { timeout: 10000 });
    const repText = (await page.textContent('main')) ?? '';
    assert.ok(repText.includes('$20.00'), 'Expected completed $20.00 revenue in Reports');

    // ---------- 3. Backup Export / Verify / Expired File Retention UI ----------
    await page.goto(`${BASE_URL}/admin/settings`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#backup-security-panel', { timeout: 10000 });
    const [backupDl] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#backup-export-btn'),
    ]);
    const backupFilename = backupDl.suggestedFilename();
    assert.ok(backupFilename.endsWith('.json'), `Expected .json backup download, got ${backupFilename}`);
    const backupPath = join(SCREENSHOT_DIR, backupFilename);
    await backupDl.saveAs(backupPath);
    const backupRaw = readFileSync(backupPath, 'utf8');
    assert.ok(!backupRaw.includes('password_hash'), 'Backup leaked password_hash');
    assert.ok(!backupRaw.includes('public_token_enc'), 'Backup leaked public_token_enc');

    await page.setInputFiles('#backup-verify-input', backupPath);
    await page.waitForSelector('#backup-verify-result', { timeout: 10000 });
    const verifyText = (await page.textContent('#backup-verify-result')) ?? '';
    assert.ok(verifyText.includes('Verified Match'), `Expected Verified Match, got ${verifyText}`);

    await page.click('#cleanup-expired-files-btn');
    await page.getByText('Expired file retention check complete').waitFor({ timeout: 10000 });

    await assertNoHorizontalOverflow(page, 'desktop /admin/settings backup panel');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-stage7-settings-backup.png'), fullPage: true });

    // ---------- 4. Mobile 390x844 QA Screenshots ----------
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'mobile /');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-stage7-home.png'), fullPage: true });

    await page.goto(`${BASE_URL}/admin/settings`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#backup-security-panel', { timeout: 10000 });
    await assertNoHorizontalOverflow(page, 'mobile /admin/settings backup panel');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-stage7-settings-backup.png'), fullPage: true });

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    console.log('Stage 7 E2E PASSED (24-step acceptance workflow, backup export/verify, mobile 390x844, 0 errors, 0 overflow).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
