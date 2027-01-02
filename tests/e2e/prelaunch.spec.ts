import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const BASE_URL = 'http://127.0.0.1:8787'; // Deliberately never run against staging.
const email = process.env.ADMIN_BOOTSTRAP_EMAIL;
const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
assert.ok(email && password, 'Local test credentials required.');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? '/usr/bin/chromium',
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
try {
  const context = await browser.newContext();
  const api = context.request;
  const health = await api.get(BASE_URL + '/api/health');
  assert.equal((await health.json()).environment, 'local');
  const login = await api.post(BASE_URL + '/api/admin/auth/login', { data: { email, password } });
  assert.equal(login.status(), 200);
  const config = await api.get(BASE_URL + '/api/public/config');
  const { business } = await config.json();
  assert.equal(business.contactEmail, 'ddavey6@icloud.com');
  const page = await context.newPage();
  await page.goto(BASE_URL);
  const footer = page.locator('footer');
  await footer.locator('a[href="mailto:ddavey6@icloud.com"]').waitFor();
  assert.ok(!(await footer.innerText()).includes('quotes@example.invalid'));
  await page.goto(BASE_URL + '/policies');
  await page.getByText('Special-order filament orders require 50%', { exact: false }).waitFor();
  assert.ok(!(await page.locator('body').innerText()).includes('Custom CAD design requires 50%'));

  const colour = 'Prelaunch QA ' + Date.now();
  const product = await api.post(BASE_URL + '/api/admin/catalogue', { data: {
    manufacturer: 'Bambu Lab', materialCode: 'PLA_BASIC', materialType: 'PLA',
    productName: 'PLA Basic', colourName: colour, colourCode: 'QA' + String(Date.now()).slice(-6),
    swatchHex: '#121212', nominalWeightG: 1000, emptySpoolWeightG: 250,
    retailPriceCadCents: 2299, format: 'spool', amsCompatible: true, specialOrderable: true, isActive: true,
  }});
  assert.equal(product.status(), 201);
  const { id: productId } = await product.json();
  const spool = await api.post(BASE_URL + '/api/admin/spools', { data: {
    productId, originalWeightG: 1000, remainingG: 1000, emptySpoolWeightG: 250,
    location: 'x2d_ams', status: 'active',
  }});
  assert.equal(spool.status(), 201);
  for (const verified of [false, true]) {
    const request = await api.post(BASE_URL + '/api/public/quotes', { data: {
      customerName: 'Prelaunch QA', customerEmail: 'test@example.invalid',
      modelDescription: 'Local regression fixture', externalModelUrl: 'https://makerworld.com/en/models/12345',
      materials: [{ materialCode: 'PLA_BASIC', colourName: colour, productId }],
      quantity: 1, knownGrams: 100, knownPrintMinutes: 240, ipRightsConfirmed: true, policyAccepted: true,
    }});
    assert.equal(request.status(), 201);
    const { quoteNumber, trackingToken } = await request.json();
    await page.goto(BASE_URL + '/admin/quotes');
    await page.locator('.quote-card').filter({ hasText: quoteNumber }).click();
    await page.locator('#wb-bambu-reviewed-checkbox').waitFor();
    assert.equal(await page.locator('#wb-bambu-reviewed-checkbox').isChecked(), false);
    assert.equal(await page.locator('#wb-cad').count(), 0);
    await page.locator('#wb-recalc-btn').click();
    await page.waitForFunction(() => !document.querySelector('#wb-approve-btn')?.hasAttribute('disabled'));
    if (verified) {
      // Editing pricing inputs clears the existing attestation.
      await page.check('#wb-bambu-reviewed-checkbox');
      await page.click('#wb-rush');
      assert.equal(await page.locator('#wb-bambu-reviewed-checkbox').isChecked(), false);
      await page.click('#wb-rush');
      await page.check('#wb-bambu-reviewed-checkbox');
    }
    const approvalResponse = page.waitForResponse(res => res.url().endsWith('/approve') && res.request().method() === 'POST');
    await page.click('#wb-approve-btn');
    assert.equal((await approvalResponse).status(), 200);
    await page.goto(BASE_URL + '/track/' + trackingToken);
    await page.locator('#reviewed-binding-quote-card').waitFor();
    const card = await page.locator('#reviewed-binding-quote-card').innerText();
    assert.equal(card.includes('Reviewed in Bambu Studio'), verified);
    if (!verified) assert.ok(card.includes('Reviewed quote'));
    assert.ok((await page.locator('#bc-disclosure-box').innerText()).includes('ddavey6@icloud.com'));
    assert.ok(!(await page.locator('#bc-disclosure-box').innerText()).includes('quotes@example.invalid'));
    await page.check('#accept-quote-terms');
    await page.click('#accept-quote-btn');
    await page.locator('#deposit-instructions-card').waitFor();
    const data = await (await api.get(BASE_URL + '/api/public/quotes/' + trackingToken)).json();
    assert.equal(data.status, 'awaiting_deposit');
    assert.equal(data.approvedQuote.bambuStudioReviewed, verified);
    assert.equal(data.paymentHistory.length, 0);
    console.log(verified ? 'Explicitly verified review path passed' : 'Manual approval path passed');
  }
  console.log('Footer, terms, supplier disclosure, both approval paths and unpaid acceptance passed.');
} finally {
  await browser.close();
}
