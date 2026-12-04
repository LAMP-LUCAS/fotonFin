const test = require('node:test');
const assert = require('node:assert/strict');
const { createETLContext } = require('../support/load-etl.cjs');

function setupDom(context) {
  const appended = [];
  context.document = {
    createElement: () => {
      const el = { _listeners: {} };
      return el;
    },
    head: {
      appendChild: el => {
        appended.push(el);
        // simulate immediate load for tests that want it
        if (el._autoLoad) queueMicrotask(() => el.onload && el.onload());
      }
    }
  };
  context.window = context.window || context;
  context.window.document = context.document;
  context.localStorage = {
    _data: {},
    getItem(key) { return Object.prototype.hasOwnProperty.call(this._data, key) ? this._data[key] : null; },
    setItem(key, value) { this._data[key] = String(value); },
    removeItem(key) { delete this._data[key]; }
  };
  context.window.localStorage = context.localStorage;
  return appended;
}

test('[unit][critical] PDFOCRService reports local availability without downloading', async () => {
  const { context, evaluate } = createETLContext();
  setupDom(context);
  context.Tesseract = { createWorker: async () => ({}) };

  const available = evaluate('PDFOCRService.isAvailable()');
  assert.equal(available, true);
});

test('[unit][critical] PDFOCRService local mode does not download when engine is unavailable', async () => {
  const { context, evaluate } = createETLContext();
  const appended = setupDom(context);

  await assert.rejects(
    () => evaluate("PDFOCRService.ensureEngine({ mode: 'local' })"),
    /local|indispon[ií]vel|offline/i
  );
  assert.equal(appended.length, 0);
});

test('[unit][critical] PDFOCRService online mode requires explicit consent before downloading', async () => {
  const { context, evaluate } = createETLContext();
  const appended = setupDom(context);

  await assert.rejects(
    () => evaluate("PDFOCRService.ensureEngine({ mode: 'online', confirmDownload: async () => false })"),
    /consent|aceit|cancel|download/i
  );
  assert.equal(appended.length, 0);
});

test('[unit][critical] PDFOCRService does not inject OCR script twice when already loading', async () => {
  const { context, evaluate } = createETLContext();
  const appended = setupDom(context);
  context.Tesseract = undefined;

  // simulate a script that loads and defines Tesseract
  context.document.head.appendChild = el => {
    appended.push(el);
    queueMicrotask(() => {
      context.Tesseract = { createWorker: async () => ({ recognize: async () => ({ data: { text: '', confidence: 0, lines: [] } }), terminate: async () => {} }) };
      el.onload && el.onload();
    });
  };

  await evaluate(`Promise.all([
    PDFOCRService.ensureEngine({ mode: 'online', confirmDownload: async () => true }),
    PDFOCRService.ensureEngine({ mode: 'online', confirmDownload: async () => true })
  ])`);

  assert.equal(appended.length, 1);
});