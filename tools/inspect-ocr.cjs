// Inspeciona o texto produzido pelo OCR em um PDF de imagem.
// Uso: node tools/inspect-ocr.cjs <pdf> [pagina]
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const target = process.argv[2];
const pageNo = Number(process.argv[3] || 1);
if (!target) { console.error('Uso: node tools/inspect-ocr.cjs <pdf> [pagina]'); process.exit(2); }
const abs = path.resolve(process.cwd(), target);

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(root, 'dist', 'fotonfin.offline.html')).href);
    await page.waitForFunction(() => typeof pdfjsLib !== 'undefined' && typeof PDFOCRService !== 'undefined', null, { timeout: 60000 });
    await page.evaluate(() => { LOG.setEnabled(false); LOG.clear(); });
    await page.locator('#fileInput').setInputFiles(abs);
    const result = await page.evaluate(async pageNumber => {
      const file = document.querySelector('#fileInput').files[0];
      if (typeof PDFRuntime !== 'undefined') await PDFRuntime.ensurePdfJs();
      const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const started = performance.now();
      const ocr = await PDFOCRService.extract(pdf, () => {}, [pageNumber], { mode: 'local' });
      const text = ocr.pages[0].text;
      const parsers = {
        '104': () => CaixaPDFParser.parseText(ocr),
        '001': () => BancoBrasilPDFParser.parseText(ocr),
        '756': () => SicoobPDFParser.parseText(ocr),
        '748': () => SicrediOFXPDFParser.parseText(ocr),
        '341': () => ItauPDFParser.parseText(ocr.lines.map(l => l.text))
      };
      const parsed = {};
      for (const [id, run] of Object.entries(parsers)) {
        try {
          const stmt = run();
          parsed[id] = {
            tx: stmt.transactions.length,
            balance: stmt.balance.amount,
            status: stmt.validation?.status,
            issues: stmt.issues.map(i => i.code),
            warnings: stmt.warnings.map(w => w.code),
            firstNames: stmt.transactions.slice(0, 3).map(t => t.name)
          };
        } catch (e) { parsed[id] = { error: e.message }; }
      }
      return {
        ms: +(performance.now() - started).toFixed(0),
        confidence: ocr.confidence,
        bank: PDFBankDetector.detect(ocr),
        parsed,
        chars: text.length,
        lines: text.split(/\r?\n/).filter(l => l.trim()).slice(0, 80),
        signatures: {
          bb: /Consultas - Extrato de conta corrente|Dt\. balancete/i.test(text),
          caixa: /Extrato por período|Histórico|Caixa Econômica/i.test(text),
          sicoob: /SISBR|Sicoob/i.test(text),
          sicredi: /Sicredi|Extrato OFX/i.test(text),
          itau: /Itaú|Agência|Lançamentos/i.test(text)
        }
      };
    }, pageNo);
    console.log(JSON.stringify(result, null, 2));
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
