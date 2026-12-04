const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..', '..');
const onlineBundle = path.join(root, 'dist', 'etl-bancario.online.html');
const offlineBundle = path.join(root, 'dist', 'etl-bancario.offline.html');

function ensureBundles() {
  execFileSync(process.execPath, [path.join(root, 'tools', 'build.cjs')], { cwd: root, stdio: 'inherit' });
}

async function makeImageOnlyPdfBuffer(page) {
  return page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    ctx.font = 'bold 72px Arial';
    ctx.fillText('EXTRATO OCR TESTE', 40, 180);
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'px', format: [canvas.width, canvas.height] });
    doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, canvas.width, canvas.height);
    return Array.from(new Uint8Array(doc.output('arraybuffer')));
  }).then(bytes => Buffer.from(bytes));
}

test('[e2e][critical] online build exposes OCR mode selector and persists choice', async t => {
  ensureBundles();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  t.after(() => browser.close());

  await page.goto(pathToFileURL(onlineBundle).href);
  await page.waitForTimeout(1000);

  const select = page.locator('#ocrMode');
  await select.waitFor({ state: 'visible' });
  assert.equal(await select.inputValue(), 'prompt');

  await select.selectOption('local');
  await page.waitForTimeout(200);
  const stored = await page.evaluate(() => localStorage.getItem('etl:ocr-mode'));
  assert.equal(stored, 'local');

  await page.reload();
  await page.waitForTimeout(800);
  assert.equal(await page.locator('#ocrMode').inputValue(), 'local');
});

test('[e2e][critical] online build does not download OCR without explicit consent', async t => {
  ensureBundles();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  const pageErrors = [];
  const requests = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  page.on('request', r => { if (/^https?:/i.test(r.url())) requests.push(r.url()); });
  page.on('dialog', async dialog => { await dialog.dismiss(); });
  t.after(() => browser.close());

  await page.goto(pathToFileURL(onlineBundle).href);
  await page.waitForTimeout(1200);

  // Force prompt mode
  await page.evaluate(() => localStorage.setItem('etl:ocr-mode', 'prompt'));
  await page.reload();
  await page.waitForTimeout(1200);

  // Simulate image-only PDF by making ETL see pages without text through a small fake route:
  // Easier: set input to a fake PDF and mock process - but we need real flow.
  // Instead, create a real image-only PDF in page using jsPDF (may be unavailable offline in online build).
  // Fallback: directly invoke OCR service to verify consent gate.
  const result = await page.evaluate(async () => {
    try {
      await PDFOCRService.ensureEngine({ mode: 'prompt', confirmDownload: async () => false });
      return { ok: true };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  });

  assert.equal(result.ok, false);
  assert.match(result.message, /não autoriz|cancel/i);
  const ocrDownloads = requests.filter(u => /tesseract|ocr|traineddata/i.test(u));
  assert.deepEqual(ocrDownloads, []);
  assert.deepEqual(pageErrors.filter(e => !/Failed to fetch dynamically imported module/.test(e)), []);
});

test('[e2e][critical] local OCR mode never triggers CDN download when engine unavailable', async t => {
  ensureBundles();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  const requests = [];
  page.on('request', r => { if (/^https?:/i.test(r.url())) requests.push(r.url()); });
  page.on('dialog', async dialog => { await dialog.dismiss(); });
  t.after(() => browser.close());

  await page.goto(pathToFileURL(onlineBundle).href);
  await page.waitForTimeout(1200);

  const result = await page.evaluate(async () => {
    try {
      await PDFOCRService.ensureEngine({ mode: 'local', confirmDownload: async () => true });
      return { ok: true };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  });

  assert.equal(result.ok, false);
  assert.match(result.message, /local|indispon[ií]vel|offline/i);
  const ocrDownloads = requests.filter(u => /tesseract|ocr|traineddata/i.test(u));
  assert.deepEqual(ocrDownloads, []);
});

test('[e2e][critical] offline build OCR works without network and without consent prompt', async t => {
  ensureBundles();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ offline: true });
  const page = await context.newPage();
  const requests = [];
  const dialogs = [];
  page.on('request', r => { if (/^https?:/i.test(r.url())) requests.push(r.url()); });
  page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss(); });
  t.after(() => browser.close());

  await page.goto(pathToFileURL(offlineBundle).href);
  await page.waitForTimeout(1500);

  const result = await page.evaluate(async () => {
    pdfjsLib.GlobalWorkerOptions.workerSrc = window.__ETL_PDF_WORKER_SRC__;
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 300;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000'; ctx.font = 'bold 84px Arial'; ctx.fillText('TESTE OCR LOCAL', 40, 190);
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ orientation: 'landscape', unit: 'px', format: [canvas.width, canvas.height] });
    doc.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, canvas.width, canvas.height);
    const pdf = await pdfjsLib.getDocument({ data: doc.output('arraybuffer') }).promise;
    return PDFOCRService.extract(pdf, () => {}, null, { mode: 'local' });
  });

  assert.match(result.text, /TESTE OCR LOCAL/i);
  assert.deepEqual(requests, []);
  assert.deepEqual(dialogs, []);
});