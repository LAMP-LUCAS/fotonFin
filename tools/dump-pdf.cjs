// Dump de texto extraído + transações parseadas de um PDF (para auditoria linha a linha).
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const target = process.argv[2];
if (!target) { console.error('Uso: node tools/dump-pdf.cjs <arquivo.pdf>'); process.exit(2); }
const abs = path.resolve(process.cwd(), target);

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await page.waitForFunction(() => typeof pdfjsLib !== 'undefined', null, { timeout: 45000 });
    await page.evaluate(() => { LOG.setEnabled(false); LOG.clear(); });
    await page.locator('#fileInput').setInputFiles(abs);
    const result = await page.evaluate(async () => {
      const file = document.querySelector('#fileInput').files[0];
      await PDFRuntime.ensurePdfJs();
      const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const extracted = await PDFTextExtractor.extract(pdf);
      const bankId = PDFBankDetector.detect(extracted);
      let statement = null;
      try {
        if (bankId === '341') statement = await ItauPDFParser.parse(file, pdf, extracted);
        else if (bankId === '001') statement = BancoBrasilPDFParser.parseText(extracted);
        else if (bankId === '104') statement = CaixaPDFParser.parseText(extracted);
        else if (bankId === '756') statement = SicoobPDFParser.parseText(extracted);
        else if (bankId === '748') statement = SicrediOFXPDFParser.parseText(extracted);
      } catch (e) { return { bankId, error: e.stack || String(e), lines: extracted.lines.map(l => l.text) }; }
      return {
        bankId,
        lines: extracted.lines.map(l => l.text),
        transactions: statement.transactions.map(t => ({ type: t.type, date: t.date, amount: t.amount, name: t.name })),
        balance: statement.balance,
        validation: statement.sanityCheck(),
        issues: statement.issues,
        warnings: statement.warnings
      };
    });
    if (result.error) console.error(result.error);
    fs.writeFileSync(path.join(require('node:os').tmpdir(), 'fotonfin-pdf-dump.json'), JSON.stringify(result, null, 2));
    console.log(`bank=${result.bankId} linhas=${result.lines?.length} tx=${result.transactions?.length} saldo=${JSON.stringify(result.balance)}`);
    console.log(`Arquivo: ${path.join(require('node:os').tmpdir(), 'fotonfin-pdf-dump.json')}`);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
