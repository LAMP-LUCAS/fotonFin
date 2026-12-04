const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..', '..');
const sourceUrl = pathToFileURL(path.join(root, 'index.html')).href;
const onlineBundle = path.join(root, 'dist', 'fotonfin.online.html');
const offlineBundle = path.join(root, 'dist', 'fotonfin.offline.html');
const dependencyStubs = {
  'jspdf.umd.min.js': 'window.jspdf = { jsPDF: function () {} };',
  'jspdf.plugin.autotable.min.js': '',
  'pdf.min.js': 'window.pdfjsLib = { GlobalWorkerOptions: {}, getDocument: function () { throw new Error("PDF.js stub not used in OFX E2E"); } };',
  'chart.umd.min.js': 'window.Chart = class Chart { destroy() {} resize() {} };'
};

async function openApp(t, url = sourceUrl, bundleMode = 'source') {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  t.after(() => browser.close());

  if (bundleMode !== 'offline') await page.route('https://**/*', route => {
    if (bundleMode === 'online' && route.request().url().endsWith('/pdf.min.mjs')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: 'export const GlobalWorkerOptions={};export function getDocument(){throw new Error("PDF.js stub not used in OFX E2E")}'
      });
    }
    const script = Object.entries(dependencyStubs)
      .find(([name]) => route.request().url().endsWith(name))?.[1];
    return route.fulfill({
      status: script === undefined ? 404 : 200,
      contentType: 'application/javascript',
      body: script || ''
    });
  });
  await page.goto(url);
  return page;
}

function makeOfx({ bank = '341', amount = '100.00' } = {}) {
  return [
    'OFXHEADER:100',
    'DATA:OFXSGML',
    'VERSION:102',
    'ENCODING:UTF-8',
    'CHARSET:UTF-8',
    '<OFX>',
    '<BANKMSGSRSV1><STMTTRNRS><STMTRS>',
    '<CURDEF>BRL',
    `<BANKACCTFROM><BANKID>${bank}<ACCTID>sample-account<ACCTTYPE>CHECKING</BANKACCTFROM>`,
    '<BANKTRANLIST><STMTTRN>',
    '<TRNTYPE>CREDIT',
    '<DTPOSTED>20260102120000',
    `<TRNAMT>${amount}`,
    '<FITID>e2e-fixture-1',
    '<NAME>Entrada de teste',
    '</STMTTRN></BANKTRANLIST>',
    '<LEDGERBAL><BALAMT>100.00<DTASOF>20260102120000</LEDGERBAL>',
    '</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>'
  ].join('\n');
}

test('[e2e][critical] OFX import renders transactions and gates exports until review', async t => {
  const page = await openApp(t, pathToFileURL(offlineBundle).href, 'offline');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.locator('#fileInput').setInputFiles({
    name: 'synthetic-statement.ofx',
    mimeType: 'application/x-ofx',
    buffer: Buffer.from(makeOfx())
  });
  await page.waitForFunction(() => document.querySelector('#fileName')?.textContent === 'synthetic-statement.ofx', null, { timeout: 5000 });
  await page.locator('#btnProcess').click();

  await page.locator('#dataPanel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#lblBank').textContent(), '341');
  assert.equal(await page.locator('#lblCount').textContent(), '1');
  assert.match(await page.locator('#tableBody').innerText(), /Entrada de teste/);
  assert.equal(await page.locator('#btnExportCsv').isDisabled(), true);
  assert.equal(await page.locator('#btnExportOfx').isDisabled(), true);

  await page.locator('#btnConfirmReview').click();
  assert.equal(await page.locator('#btnExportCsv').isDisabled(), false);
  assert.equal(await page.locator('#btnExportOfx').isDisabled(), false);
  assert.deepEqual(errors, []);
});

test('[e2e][critical] online single-file build initializes and imports OFX', async t => {

  const page = await openApp(t, pathToFileURL(onlineBundle).href, 'online');
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  await page.locator('#fileInput').setInputFiles({
    name: 'online-build.ofx',
    mimeType: 'application/x-ofx',
    buffer: Buffer.from(makeOfx())
  });
  await page.waitForFunction(() => document.querySelector('#fileName')?.textContent === 'online-build.ofx', null, { timeout: 5000 });
  await page.locator('#btnProcess').click();
  await page.locator('#dataPanel').waitFor({ state: 'visible' });

  assert.equal(await page.locator('#lblCount').textContent(), '1');
  assert.deepEqual(errors, []);
});

test('[e2e][critical] offline single-file build imports OFX without network requests', async t => {

  const page = await openApp(t, pathToFileURL(offlineBundle).href, 'offline');
  const errors = [];
  const networkRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (/^https?:/i.test(request.url())) networkRequests.push(request.url());
  });

  await page.locator('#fileInput').setInputFiles({
    name: 'offline-build.ofx',
    mimeType: 'application/x-ofx',
    buffer: Buffer.from(makeOfx())
  });
  await page.waitForFunction(() => document.querySelector('#fileName')?.textContent === 'offline-build.ofx', null, { timeout: 5000 });
  await page.locator('#btnProcess').click();
  await page.locator('#dataPanel').waitFor({ state: 'visible' });

  assert.equal(await page.locator('#lblCount').textContent(), '1');
  assert.deepEqual(networkRequests, []);
  assert.deepEqual(errors, []);
});

test('[e2e][critical] offline build performs Portuguese OCR without network access', async t => {

  const page = await openApp(t, pathToFileURL(offlineBundle).href, 'offline');
  const errors = [];
  const networkRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (/^https?:/i.test(request.url())) networkRequests.push(request.url());
  });

  const result = await page.evaluate(async () => {
    pdfjsLib.GlobalWorkerOptions.workerSrc = window.__ETL_PDF_WORKER_SRC__;
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 300;
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#000';
    context.font = 'bold 84px Arial';
    context.fillText('TESTE OCR LOCAL', 40, 190);

    const { jsPDF } = window.jspdf;
    const documentPdf = new jsPDF({ orientation: 'landscape', unit: 'px', format: [canvas.width, canvas.height] });
    documentPdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, canvas.width, canvas.height);
    const pdf = await pdfjsLib.getDocument({ data: documentPdf.output('arraybuffer') }).promise;
    return PDFOCRService.extract(pdf);
  });

  assert.match(result.text, /TESTE OCR LOCAL/i);
  assert.deepEqual(networkRequests, []);
  assert.deepEqual(errors, []);
});
