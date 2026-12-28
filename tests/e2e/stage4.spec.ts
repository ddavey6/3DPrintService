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
    const panels = Array.from(document.querySelectorAll('.panel, .panel-subtle, .quote-card'));
    const maxRight = panels.reduce((m, el) => Math.max(m, el.getBoundingClientRect().right), 0);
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
    `${label} panel exceeds viewport right: maxRight=${dims.maxRight} innerWidth=${dims.innerWidth}`,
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
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Admin sign-in via UI
    await page.goto(`${BASE_URL}/admin/login`, { waitUntil: 'networkidle' });
    await page.fill('#admin-email', adminEmail);
    await page.fill('#admin-password', adminPassword);
    await page.click('#admin-login-btn');
    await page.waitForURL('**/admin', { timeout: 10000 });
    await page.waitForLoadState('networkidle');

    // Seed product + spool + private pickup address via authenticated context request API
    const catRes = await context.request.post(`${BASE_URL}/api/admin/catalogue`, {
      data: {
        manufacturer: 'Bambu Lab',
        materialCode: 'PLA_BASIC',
        materialType: 'PLA',
        productName: 'PLA Basic',
        colourName: 'Ocean Teal',
        colourCode: '10602',
        swatchHex: '#0d8a82',
        nominalWeightG: 1000,
        emptySpoolWeightG: 250,
        retailPriceCadCents: 2599,
        format: 'spool',
        amsCompatible: true,
        specialOrderable: true,
        isActive: true,
      },
    });
    assert.equal(catRes.status(), 201, `Create catalogue failed: ${await catRes.text()}`);
    const { id: productId } = (await catRes.json()) as { id: number };

    const spoolRes = await context.request.post(`${BASE_URL}/api/admin/spools`, {
      data: {
        productId,
        originalWeightG: 1000,
        remainingG: 1000,
        emptySpoolWeightG: 250,
        location: 'x2d_ams',
        status: 'active',
      },
    });
    assert.equal(spoolRes.status(), 201);
    const { id: spoolId } = (await spoolRes.json()) as { id: number };

    const setRes = await context.request.get(`${BASE_URL}/api/admin/settings`);
    const { settings } = (await setRes.json()) as { settings: Record<string, unknown> };
    const secretAddress = '777 Privacy Pines Way, Courtenay, BC';
    await context.request.put(`${BASE_URL}/api/admin/settings`, {
      data: { ...settings, privatePickupAddress: secretAddress, interacEmail: 'pay@example.invalid' },
    });

    // 2. Customer submits quote request -> admin approves -> customer views BC disclosure & accepts
    const submitRes = await context.request.post(`${BASE_URL}/api/public/quotes`, {
      data: {
        customerName: 'Sam Rivera',
        customerEmail: 'sam@example.invalid',
        externalModelUrl: 'https://makerworld.com/en/models/99999',
        materials: [{ materialCode: 'PLA_BASIC', colourName: 'Ocean Teal', productId }],
        quantity: 1,
        ipRightsConfirmed: true,
        policyAccepted: true,
      },
    });
    assert.equal(submitRes.status(), 201);
    const { trackingToken, quoteNumber } = (await submitRes.json()) as {
      trackingToken: string;
      quoteNumber: string;
    };

    const qList = await context.request.get(`${BASE_URL}/api/admin/quotes`);
    const { quotes } = (await qList.json()) as { quotes: Array<{ id: number; quoteNumber: string }> };
    const quoteId = quotes.find((q) => q.quoteNumber === quoteNumber)!.id;

    const calcInput = {
      plates: [
        {
          name: 'Main Plate',
          copies: 1,
          quantitiesAlreadyMultiplied: false,
          printTimeMinutes: 240,
          filaments: [{ materialCode: 'PLA_BASIC', colourName: 'Ocean Teal', totalGrams: 100 }],
        },
      ],
      isRush: false,
      classification: 'reviewed_quote',
    };
    assert.equal(
      (
        await context.request.post(`${BASE_URL}/api/admin/quotes/${quoteId}/recalculate`, {
          data: { input: calcInput, filamentProductIds: [productId], saveAsPrepared: true },
        })
      ).status(),
      200,
    );
    assert.equal(
      (
        await context.request.post(`${BASE_URL}/api/admin/quotes/${quoteId}/approve`, {
          data: { input: calcInput, filamentProductIds: [productId], expiryDays: 14 },
        })
      ).status(),
      200,
    );

    // Visit customer tracking page BEFORE acceptance -> verify BC disclosure & NO secret address
    await page.goto(`${BASE_URL}/track/${trackingToken}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#bc-disclosure-box', { timeout: 10000 });
    assert.ok(!(await page.content()).includes(secretAddress), 'Address leaked before acceptance');
    assert.equal(await page.locator('#pickup-instructions-card').count(), 0);

    await page.check('#accept-quote-terms');
    await page.click('#accept-quote-btn');
    await page.waitForSelector('#deposit-instructions-card', { timeout: 10000 });
    assert.ok(!(await page.content()).includes(secretAddress), 'Address leaked at awaiting_deposit');
    assert.equal(await page.locator('#pickup-instructions-card').count(), 0);

    // 3. Admin Orders page: confirm deposit ($5.00), auto-reserve spool filament, progress to ready_for_pickup
    await page.goto(`${BASE_URL}/admin/orders`, { waitUntil: 'networkidle' });
    await page.waitForSelector(`[data-order-number="${quoteNumber}"]`, { timeout: 10000 });
    await page.click(`[data-order-number="${quoteNumber}"]`);
    await page.waitForSelector('#admin-order-detail', { timeout: 10000 });
    await assertNoHorizontalOverflow(page, 'desktop-admin-orders');

    await page.fill('#pay-amount', '5.00');
    await page.fill('#pay-ref', 'INT-E2E-001');
    await page.click('#pay-submit-btn');
    await page.waitForFunction(
      () => document.querySelector('#order-deposit-status')?.textContent?.includes('Deposit Satisfied'),
      null,
      { timeout: 10000 },
    );

    // Verify spool reserved 115 g
    const spoolAfterDep = await (await context.request.get(`${BASE_URL}/api/admin/spools/${spoolId}`)).json() as {
      spool: { reservedG: number; remainingG: number };
    };
    assert.equal(spoolAfterDep.spool.reservedG, 115);

    // Capture desktop Admin Orders screenshot (while active & deposit confirmed + reserved)
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-admin-orders.png'), fullPage: true });

    // Mobile 390x844 Admin Orders overflow check + screenshot
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await assertNoHorizontalOverflow(page, 'mobile-admin-orders');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-admin-orders.png'), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 800 });

    // Advance workflow: queue -> start print -> quality inspection -> ready_for_pickup (consumes filament)
    await page.click('#order-action-queue');
    await page.waitForSelector('#order-action-start-print', { timeout: 10000 });
    await page.click('#order-action-start-print');
    await page.waitForSelector('#order-action-inspect', { timeout: 10000 });
    await page.click('#order-action-inspect');
    await page.waitForSelector('#order-action-ready-pickup', { timeout: 10000 });
    await page.fill('#order-pickup-notes', 'Pickup shelf beside front porch.');
    await page.click('#order-action-ready-pickup');
    await page.waitForSelector('#order-action-complete', { timeout: 10000 });

    const spoolAfterReady = await (await context.request.get(`${BASE_URL}/api/admin/spools/${spoolId}`)).json() as {
      spool: { reservedG: number; remainingG: number };
    };
    assert.equal(spoolAfterReady.spool.reservedG, 0, 'Reservation should release on consume');
    assert.equal(spoolAfterReady.spool.remainingG, 900, 'Remaining should decrease by 100 g');

    // 4. Customer tracking page NOW reveals #pickup-instructions-card + submits pickup window
    await page.goto(`${BASE_URL}/track/${trackingToken}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#pickup-instructions-card', { timeout: 10000 });
    const shownAddr = await page.locator('#pickup-address-value').textContent();
    assert.equal(shownAddr?.trim(), secretAddress);
    await page.fill('#pickup-window-input', 'Sunday 10:00 AM – 12:00 PM');
    await page.click('#pickup-request-btn');
    await page.waitForSelector('#pickup-request-msg', { timeout: 10000 });
    await assertNoHorizontalOverflow(page, 'desktop-track-pickup');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-track-pickup.png'), fullPage: true });

    // 5. Admin records final balance ($15.00) and completes order
    await page.goto(`${BASE_URL}/admin/orders?selected=${quoteId}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#pay-amount', { timeout: 10000 });
    await page.fill('#pay-amount', '15.00');
    await page.fill('#pay-ref', 'INT-E2E-BAL');
    await page.click('#pay-submit-btn');
    await page.waitForFunction(
      () => document.querySelector('#order-balance-due')?.textContent?.includes('$0.00'),
      null,
      { timeout: 10000 },
    );
    await page.click('#order-action-complete');
    await page.waitForFunction(
      () => document.querySelector('#admin-order-detail')?.textContent?.includes('Completed'),
      null,
      { timeout: 10000 },
    );

    // Confirm pickup address is hidden again after completion
    await page.goto(`${BASE_URL}/track/${trackingToken}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#tracked-status-label', { timeout: 10000 });
    assert.ok(!(await page.content()).includes(secretAddress), 'Address leaked after completed');

    // 6. Admin Notifications page shows logged events & provider status
    await page.goto(`${BASE_URL}/admin/notifications`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#test-notif-btn', { timeout: 10000 });
    await assertNoHorizontalOverflow(page, 'desktop-admin-notifications');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-admin-notifications.png'), fullPage: true });

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join(' | ')}`);
    console.log('Stage 4 E2E PASSED (desktop + iPhone 390px, privacy gates, ledger, reservations, notifications).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
