// Valida o fluxo REAL da aplicação (ETLOrchestrator.processFile), não apenas o parser.
// Uso: node tools/check-orchestrator.cjs [filtro]
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const samples = path.join(root, 'samples', 'raw');
const filter = process.argv[2] || '';
function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap(e => {
    const p = path.join(d, e.name);
    return e.isDirectory() ? walk(p) : (e.isFile() && p.toLowerCase().endsWith('.pdf') ? [p] : []);
  });
}
(async () => {
  const files = walk(samples).filter(f => f.toLowerCase().includes(filter.toLowerCase()));
  const browser = await chromium.launch({ headless: true });
  const rows = [];
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await page.waitForFunction(() => typeof ETLOrchestrator !== 'undefined', null, { timeout: 45000 });
    await page.evaluate(() => { LOG.setEnabled(false); LOG.clear(); });
    for (const file of files) {
      await page.locator('#fileInput').setInputFiles(file);
      const started = Date.now();
      const result = await page.evaluate(async () => {
        const input = document.querySelector('#fileInput').files[0];
        try {
          const statement = await ETLOrchestrator.processFile(input, () => {});
          return {
            status: statement.validation.status,
            transactions: statement.transactions.length,
            balance: statement.balance.amount,
            opening: statement.balance.openingAmount,
            bank: statement.meta.bankId,
            reconciliation: statement.validation.reconciliation.status,
            warnings: statement.warnings.map(w => w.code)
          };
        } catch (error) {
          return { status: 'error', message: error && error.message ? error.message : String(error) };
        }
      });
      rows.push({ file: path.relative(samples, file), ms: Date.now() - started, ...result });
    }
  } finally { await browser.close(); }
  for (const r of rows) console.log(`${r.status} | ${r.ms}ms | ${r.file} | tx=${r.transactions ?? '-'} | ${r.message || `${r.bank} saldo=${r.balance} recon=${r.reconciliation} warnings=${r.warnings?.join(',') || '-'}`}`);
  fs.writeFileSync(path.join(require('node:os').tmpdir(), 'fotonfin-orchestrator-check.json'), JSON.stringify(rows, null, 2));
})().catch(e => { console.error(e); process.exitCode = 1; });
