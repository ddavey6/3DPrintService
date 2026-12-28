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
    const els = Array.from(document.querySelectorAll('.panel, .panel-subtle, .quote-card, .ams-tray-card'));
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
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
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

    // 2. Open Printers & Sync and verify honest PoC banner
    await page.goto(`${BASE_URL}/admin/printers`, { waitUntil: 'networkidle' });
    const pocBanner = await page.textContent('#hardware-poc-banner');
    assert.ok(pocBanner?.includes('Awaiting First Live Test'), `Expected honest PoC banner, got: ${pocBanner}`);

    // 3. Bridge token create -> plaintext shown once -> revoke
    await page.fill('#bridge-token-label', 'E2E Test Bridge');
    await page.click('#create-bridge-token-btn');
    await page.waitForSelector('#new-bridge-token-box');
    const tokenBoxText = await page.textContent('#new-bridge-token-box');
    assert.ok(tokenBoxText?.includes('cv3dp_b_'), 'Expected cv3dp_b_ plaintext bridge token');
    const revokeBtn = page.locator('[id^="revoke-token-btn-"]').first();
    await revokeBtn.click();
    await page.locator('#bridge-sync-section').getByText('Revoked').first().waitFor();

    // 4. Simulate AMS Loaded -> Live health, auto-created Slot 1 spool (800 g), Slot 2 untagged picker, PoC banner still unverified
    await page.click('#sim-ams-loaded');
    await page.waitForSelector('#ams-trays-X2D');
    await page.waitForFunction(() => {
      const el = document.querySelector('#printer-sync-health-X2D');
      return el && el.textContent?.includes('Live');
    });
    const traysText = (await page.textContent('#ams-trays-X2D')) ?? '';
    assert.ok(traysText.includes('800 g'), `Expected Slot 1 auto-created 800 g spool, got: ${traysText}`);
    assert.ok(traysText.includes('Untagged spool'), `Expected Slot 2 untagged spool picker, got: ${traysText}`);
    const pocAfterSim = await page.textContent('#hardware-poc-banner');
    assert.ok(pocAfterSim?.includes('Awaiting First Live Test'), 'Simulator must NOT mark hardware verified');

    // Fetch created spool ID/code via authenticated request
    const spoolsBefore = (await (await context.request.get(`${BASE_URL}/api/admin/spools?status=active`)).json()) as {
      spools: Array<{ id: number; spoolCode: string; remainingG: number; location: string; rfidUid: string | null }>;
    };
    const simSpool = spoolsBefore.spools.find((s) => s.rfidUid === 'SIM-X2D-PLA-BLK');
    assert.ok(simSpool, 'Expected SIM-X2D-PLA-BLK spool created');

    // 5. Kitchen scale weigh on /admin/inventory: 700 - 250 tare = 450 g
    await page.goto(`${BASE_URL}/admin/inventory`, { waitUntil: 'networkidle' });
    const spoolCard = page.locator(`[data-spool-code="${simSpool.spoolCode}"]`);
    await spoolCard.locator('button:has-text("Adjust")').click();
    await page.click('.modal-sheet button:has-text("Scale")');
    await page.fill('#adj-gross-input', '700');
    await page.fill('#adj-tare-input', '250');
    await page.click('#save-adjust-btn');
    await page.locator('.modal-sheet').waitFor({ state: 'detached' });
    await spoolCard.getByText('450 g').first().waitFor();

    // 6. Re-run Simulate AMS Loaded -> MUST preserve 450 g kitchen scale weight
    await page.goto(`${BASE_URL}/admin/printers`, { waitUntil: 'networkidle' });
    await page.click('#sim-ams-loaded');
    await page.waitForSelector('#sim-result-msg');
    const simProtectMsg = (await page.textContent('#sim-result-msg')) ?? '';
    assert.ok(
      simProtectMsg.toLowerCase().includes('preserved'),
      `Expected preserved scale weight message, got: ${simProtectMsg}`,
    );
    const slot1Text = (await page.locator('#ams-trays-X2D .ams-tray-card').first().textContent()) ?? '';
    assert.ok(slot1Text.includes('450 g'), `Slot 1 must still show 450 g after AMS re-sync, got: ${slot1Text}`);
    assert.ok(
      slot1Text.includes('Kitchen scale (protected)'),
      `Expected Kitchen scale (protected) badge on Slot 1, got: ${slot1Text}`,
    );

    // 7. Simulate Spool Removed -> moved to storage_shelf preserving 450 g
    await page.click('#sim-spool-removed');
    await page.waitForFunction(() =>
      (document.querySelector('#sim-result-msg')?.textContent ?? '').includes('removed 1'),
    );
    const afterRemove = (await (await context.request.get(`${BASE_URL}/api/admin/spools/${simSpool.id}`)).json()) as {
      spool: { location: string; remainingG: number; status: string };
    };
    assert.equal(afterRemove.spool.status, 'active');
    assert.equal(afterRemove.spool.location, 'storage_shelf');
    assert.equal(afterRemove.spool.remainingG, 450);

    // 8. Reload spool, simulate print completed, reconcile as personal (35 g -> 415 g)
    await page.click('#sim-ams-loaded');
    await page.waitForFunction(() =>
      (document.querySelector('#ams-trays-X2D')?.textContent ?? '').includes('450 g'),
    );
    await page.click('#sim-print-completed');
    const personalJobCard = page.locator('#print-jobs-section .workbench-plate', {
      hasText: 'Sim_Organizer_Personal.gcode.3mf',
    });
    await personalJobCard.waitFor();
    await personalJobCard.locator('[id^="rec-class-"]').selectOption('personal');
    await personalJobCard.locator('[id^="rec-spool-"]').selectOption(String(simSpool.id));
    await personalJobCard.locator('[id^="rec-grams-"]').fill('35');
    await personalJobCard.locator('[id^="reconcile-job-btn-"]').click();
    await personalJobCard.getByText('Reconciled: personal').waitFor();

    const afterPersonal = (await (await context.request.get(`${BASE_URL}/api/admin/spools/${simSpool.id}`)).json()) as {
      spool: { remainingG: number };
    };
    assert.equal(afterPersonal.spool.remainingG, 415);

    // 9. Simulate print failed, reconcile as failed (12 g -> 403 g)
    await page.click('#sim-print-failed');
    const failedJobCard = page.locator('#print-jobs-section .workbench-plate', {
      hasText: 'Sim_Tall_Vase_Failed.gcode.3mf',
    });
    await failedJobCard.waitFor();
    await failedJobCard.locator('[id^="rec-class-"]').selectOption('failed');
    await failedJobCard.locator('[id^="rec-spool-"]').selectOption(String(simSpool.id));
    await failedJobCard.locator('[id^="rec-grams-"]').fill('12');
    await failedJobCard.locator('[id^="reconcile-job-btn-"]').click();
    await failedJobCard.getByText('Reconciled: failed').waitFor();

    const afterFailed = (await (await context.request.get(`${BASE_URL}/api/admin/spools/${simSpool.id}`)).json()) as {
      spool: { remainingG: number };
    };
    assert.equal(afterFailed.spool.remainingG, 403);
    const slot1AfterFailed = (await page.locator('#ams-trays-X2D .ams-tray-card').first().textContent()) ?? '';
    assert.ok(
      slot1AfterFailed.includes('403 g'),
      `Expected live 403 g on Slot 1 after failed print reconciliation, got: ${slot1AfterFailed}`,
    );

    // 10. Simulate stale reading -> ignored
    await page.click('#sim-stale-reading');
    await page.waitForFunction(() =>
      (document.querySelector('#sim-result-msg')?.textContent ?? '').includes('Stale reading ignored'),
    );

    // Desktop screenshot + strict overflow check
    await assertNoHorizontalOverflow(page, 'desktop /admin/printers');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'desktop-admin-printers.png'), fullPage: true });

    // 11. Admin Dashboard Printer Status Strip
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    const dashText = (await page.textContent('main')) ?? '';
    assert.ok(dashText.includes('Printers & Sync Status'), 'Dashboard should show Printers & Sync Status strip');
    assert.ok(dashText.includes('Bambu Lab X2D'), 'Dashboard strip should include Bambu Lab X2D');
    assert.ok(dashText.includes('Bambu Lab A1 Mini'), 'Dashboard strip should include Bambu Lab A1 Mini');
    await assertNoHorizontalOverflow(page, 'desktop /admin');

    // 12. Mobile 390x844 overflow checks + screenshot
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${BASE_URL}/admin`, { waitUntil: 'networkidle' });
    await assertNoHorizontalOverflow(page, 'mobile /admin');
    await page.goto(`${BASE_URL}/admin/printers`, { waitUntil: 'networkidle' });
    await page.waitForSelector('#ams-trays-X2D');
    await assertNoHorizontalOverflow(page, 'mobile /admin/printers');
    await page.screenshot({ path: join(SCREENSHOT_DIR, 'mobile-admin-printers.png'), fullPage: true });

    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    console.log('Stage 5 E2E passed (desktop 1280x800 + mobile 390x844, zero errors, zero overflow).');
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
