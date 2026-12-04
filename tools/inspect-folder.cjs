// Inspeção de todos os arquivos de uma pasta de amostras (PDFs e OFX), sem OCR.
// Uso: node tools/inspect-folder.cjs "2026 EXTRATOS"
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const samples = path.join(root, 'samples', 'raw');
const folder = process.argv[2];
if (!folder) { console.error('Uso: node tools/inspect-folder.cjs "<pasta relativa a samples/raw>"'); process.exit(2); }
const dir = path.resolve(samples, folder);
if (!fs.existsSync(dir)) { console.error(`Pasta não encontrada: ${dir}`); process.exit(2); }
const files = fs.readdirSync(dir, { withFileTypes: true })
  .filter(e => e.isFile() && /\.(pdf|ofx)$/i.test(e.name))
  .map(e => path.join(dir, e.name)).sort();

(async () => {
  const browser = await chromium.launch({ headless: true });
  const rows = [];
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await page.waitForFunction(() => typeof pdfjsLib !== 'undefined', null, { timeout: 45000 });
    await page.evaluate(() => { LOG.setEnabled(false); LOG.clear(); });
    for (const file of files) {
      await page.locator('#fileInput').setInputFiles(file);
      const result = await page.evaluate(async () => {
        const input = document.querySelector('#fileInput').files[0];
        const base = { name: input.name, bytes: input.size };
        try {
          if (/\.ofx$/i.test(input.name)) {
            const decoded = OFXEncoding.detectAndDecode(await input.arrayBuffer());
            const stmt = OFXParser.parse(decoded.text);
            const v = stmt.sanityCheck();
            return {
              ...base, kind: 'ofx', bank: stmt.meta.bankId || 'unresolved',
              status: v.status, tx: stmt.transactions.length,
              balance: stmt.balance.amount, opening: stmt.balance.openingAmount ?? null,
              reconciliation: v.reconciliation.status,
              issues: stmt.issues.map(i => i.code), warnings: stmt.warnings.map(w => w.code)
            };
          }
          if (typeof PDFRuntime !== 'undefined') await PDFRuntime.ensurePdfJs();
          const pdf = await pdfjsLib.getDocument({ data: await input.arrayBuffer() }).promise;
          const ex = await PDFTextExtractor.extract(pdf);
          base.pages = pdf.numPages;
          base.chars = ex.text.length;
          if (ex.pages.some(p => p.text.trim().length < 40)) {
            return { ...base, kind: 'pdf', bank: 'IMAGE_ONLY', status: 'ocr-required', tx: 0 };
          }
          const bank = PDFBankDetector.detect(ex);
          if (!bank) return { ...base, kind: 'pdf', bank: 'unrecognized', status: 'error', tx: 0 };
          let stmt;
          if (bank === '341') stmt = await ItauPDFParser.parse(input, pdf, ex);
          else if (bank === '001') stmt = BancoBrasilPDFParser.parseText(ex);
          else if (bank === '104') stmt = CaixaPDFParser.parseText(ex);
          else if (bank === '756') stmt = SicoobPDFParser.parseText(ex);
          else if (bank === '748') stmt = SicrediOFXPDFParser.parseText(ex);
          else return { ...base, kind: 'pdf', bank, status: 'unsupported', tx: 0 };
          const v = stmt.validation || stmt.sanityCheck();
          return {
            ...base, kind: 'pdf', bank, status: v.status, tx: stmt.transactions.length,
            balance: stmt.balance.amount, opening: stmt.balance.openingAmount ?? null,
            reconciliation: v.reconciliation.status,
            issues: stmt.issues.map(i => i.code), warnings: stmt.warnings.map(w => w.code)
          };
        } catch (e) {
          return { ...base, status: 'error', message: e && e.message ? e.message : String(e) };
        }
      });
      rows.push(result);
    }
  } finally { await browser.close(); }
  const counts = {};
  rows.forEach(r => counts[r.status] = (counts[r.status] || 0) + 1);
  console.log(`${folder}: ${rows.length} arquivos, estados=${JSON.stringify(counts)}`);
  for (const r of rows) {
    const detail = r.message || `banco=${r.bank} tx=${r.tx} saldo=${r.balance ?? '-'} abertura=${r.opening ?? '-'} recon=${r.reconciliation ?? '-'} ${[...(r.issues || []), ...(r.warnings || [])].join(',')}`;
    console.log(`[${r.status}] ${r.name} | ${detail}`);
  }
  fs.writeFileSync(path.join(require('node:os').tmpdir(), 'fotonfin-folder-inspection.json'), JSON.stringify(rows, null, 2));
})().catch(e => { console.error(e); process.exitCode = 1; });
