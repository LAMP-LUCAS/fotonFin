const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const { ensureBundles, bundles, waitForApp } = require('../support/bundles.cjs');

const onlineBundle = bundles[0];
const offlineBundle = bundles[1];

async function waitForFileName(page, name) {
  await page.waitForFunction(
    expected => document.querySelector('#fileName')?.textContent === expected,
    name,
    { timeout: 5000 }
  );
}

function makeOfx({ amount = '100.00', fitid = 'resilience-1' } = {}) {
  return [
    'OFXHEADER:100',
    'DATA:OFXSGML',
    'VERSION:102',
    'ENCODING:UTF-8',
    'CHARSET:UTF-8',
    '<OFX>',
    '<BANKMSGSRSV1><STMTTRNRS><STMTRS>',
    '<CURDEF>BRL',
    '<BANKACCTFROM><BANKID>341<ACCTID>sample-account<ACCTTYPE>CHECKING</BANKACCTFROM>',
    '<BANKTRANLIST><STMTTRN>',
    '<TRNTYPE>CREDIT',
    '<DTPOSTED>20260102120000',
    `<TRNAMT>${amount}`,
    `<FITID>${fitid}`,
    '<NAME>Entrada de teste',
    '</STMTTRN></BANKTRANLIST>',
    '<LEDGERBAL><BALAMT>100.00<DTASOF>20260102120000</LEDGERBAL>',
    '</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>'
  ].join('\n');
}

async function openBlockedOnlineBuild(t) {

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  t.after(() => browser.close());
  await page.goto(pathToFileURL(onlineBundle).href);
  await waitForApp(page);
  return { page, pageErrors };
}

test('[e2e][critical] online build keeps file selection responsive when CDN is unavailable', async t => {
  const { page, pageErrors } = await openBlockedOnlineBuild(t);

  await page.locator('#fileInput').setInputFiles({
    name: 'blocked.ofx',
    mimeType: 'application/x-ofx',
    buffer: Buffer.from(makeOfx())
  });
  await waitForFileName(page, 'blocked.ofx');

  assert.equal(await page.locator('#fileName').textContent(), 'blocked.ofx');
  assert.equal(await page.locator('#btnProcess').isDisabled(), false);
  assert.match(await page.locator('#cdnBanner').textContent(), /indispon[ií]veis|utiliz[áa]vel|carregar/i);
  assert.deepEqual(pageErrors, []);
});

test('[e2e][critical] online build can process OFX when PDF/chart dependencies are unavailable', async t => {
  const { page, pageErrors } = await openBlockedOnlineBuild(t);

  await page.locator('#fileInput').setInputFiles({
    name: 'blocked.ofx',
    mimeType: 'application/x-ofx',
    buffer: Buffer.from(makeOfx())
  });
  await page.locator('#btnProcess').click();
  await page.locator('#dataPanel').waitFor({ state: 'visible', timeout: 5000 });

  assert.equal(await page.locator('#lblBank').textContent(), '341');
  assert.equal(await page.locator('#lblCount').textContent(), '1');
  assert.match(await page.locator('#tableBody').innerText(), /Entrada de teste/);
  assert.deepEqual(pageErrors, []);
});

test('[e2e][critical] offline build keeps inputs responsive without network', async t => {

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  const pageErrors = [];
  const requests = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('request', request => { if (/^https?:/i.test(request.url())) requests.push(request.url()); });
  t.after(() => browser.close());

  await page.goto(pathToFileURL(offlineBundle).href);
  await waitForApp(page);
  await page.locator('#fileInput').setInputFiles({
    name: 'offline.ofx',
    mimeType: 'application/x-ofx',
    buffer: Buffer.from(makeOfx({ fitid: 'offline-1' }))
  });

  assert.equal(await page.locator('#fileName').textContent(), 'offline.ofx');
  assert.equal(await page.locator('#btnProcess').isDisabled(), false);
  assert.deepEqual(requests, []);
  assert.deepEqual(pageErrors, []);
});

test('[e2e][critical] online build rejects unsupported file types with clear feedback', async t => {
  const { page, pageErrors } = await openBlockedOnlineBuild(t);
  await page.locator('#fileInput').setInputFiles({
    name: 'not-supported.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hello')
  });
  await waitForFileName(page, 'not-supported.txt');
  assert.equal(await page.locator('#fileName').textContent(), 'not-supported.txt');
  assert.equal(await page.locator('#btnProcess').isDisabled(), true);
  assert.match(await page.locator('#statusText').textContent(), /Formato n[aã]o suportado/i);
  assert.deepEqual(pageErrors, []);
});

test('[e2e][critical] online build shows clear error when processing PDF without PDF.js', async t => {
  const { page, pageErrors } = await openBlockedOnlineBuild(t);
  await page.locator('#fileInput').setInputFiles({
    name: 'statement.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4 fake')
  });
  await page.locator('#btnProcess').click();
  await page.waitForFunction(
    () => /PDF\.js indispon[ií]vel|Erro/i.test(document.querySelector('#statusText')?.textContent || ''),
    null,
    { timeout: 8000 }
  );
  assert.match(await page.locator('#statusText').textContent(), /PDF.js indispon[ií]vel|Erro/i);
  assert.equal(await page.locator('#btnProcess').isDisabled(), false);
  const fatal = pageErrors.filter(e => !/Failed to fetch dynamically imported module|Promise rejeitada/i.test(e));
  assert.deepEqual(fatal, []);
});


test('[e2e][critical] offline build renders dashboard view when Chart is available', async t => {

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  t.after(() => browser.close());

  await page.goto(pathToFileURL(offlineBundle).href);
  await waitForApp(page);

  const hasDashboardView = await page.evaluate(() => typeof DashboardView !== 'undefined');
  assert.equal(hasDashboardView, true);

  await page.locator('#fileInput').setInputFiles({
    name: 'dash.ofx',
    mimeType: 'application/x-ofx',
    buffer: Buffer.from(makeOfx({ fitid: 'dash-1' }))
  });
  await page.locator('#btnProcess').click();
  await page.locator('#dataPanel').waitFor({ state: 'visible', timeout: 5000 });
  await page.locator('#btnConfirmReview').click();
  await page.locator('#btnToggleDashboard').click();
  await page.waitForFunction(
    () => /R\$/.test(document.querySelector('#kpiCredit')?.textContent || ''),
    null,
    { timeout: 5000 }
  );
  assert.match(await page.locator('#kpiCredit').textContent(), /R\$/);
  assert.deepEqual(pageErrors, []);
});
