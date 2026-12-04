// Auditoria de todos os PDFs Itaú: compara contagem/valor pelo layout real com a saída do parser.
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const samples = path.join(root, 'samples', 'raw');
function walk(d) {
  return fs.readdirSync(d, { withFileTypes: true }).flatMap(e => {
    const p = path.join(d, e.name);
    return e.isDirectory() ? walk(p) : (e.isFile() && p.toLowerCase().endsWith('.pdf') ? [p] : []);
  });
}
function num(s) { return Number(s.replace(/\./g, '').replace(',', '.')); }
(async () => {
  const files = walk(samples);
  const browser = await chromium.launch({ headless: true });
  const rows = [];
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await page.waitForFunction(() => typeof pdfjsLib !== 'undefined', null, { timeout: 45000 });
    await page.evaluate(() => { LOG.setEnabled(false); LOG.clear(); });
    for (const f of files) {
      await page.locator('#fileInput').setInputFiles(f);
      const r = await page.evaluate(async () => {
        const file = document.querySelector('#fileInput').files[0];
        await PDFRuntime.ensurePdfJs();
        const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
        const ex = await PDFTextExtractor.extract(pdf);
        const bank = PDFBankDetector.detect(ex);
        if (bank !== '341' || ex.pages.some(p => p.text.trim().length < 40)) return { bank, skip: true };
        const lines = ex.lines.map(l => l.text);
        let statement = null, err = null;
        try { statement = await ItauPDFParser.parse(file, pdf, ex); } catch (e) { err = e.message; }
        return { bank, lines, err, statement: statement ? {
          tx: statement.transactions.map(t => ({ date: t.date, amount: +t.amount, name: t.name })),
          balance: { ...statement.balance }, validation: statement.sanityCheck()
        } : null };
      });
      if (r.skip) continue;
      const lines = r.lines;
      const txLines = lines.filter(l => /^\d{2}\/\d{2}\/\d{4}\b/.test(l) && !/SALDO TOTAL|SALDO ANTERIOR/i.test(l));
      const amounts = txLines.map(l => { const m = l.match(/(-?[\d.]+,\d{2})\s*$/); return m ? num(m[1]) : NaN; });
      const iso = s => { const m = s.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}${m[2]}${m[1]}` : ''; };
      const balRows = lines.filter(l => /^\d{2}\/\d{2}\/\d{4}\b.*SALDO TOTAL DISPONÍVEL DIA/i.test(l))
        .map(l => ({ date: iso(l), text: l, value: num(l.match(/(-?[\d.]+,\d{2})\s*$/)[1]) }))
        .sort((a, b) => a.date.localeCompare(b.date));
      const prev = lines.filter(l => /SALDO ANTERIOR/i.test(l))
        .map(l => ({ date: iso(l), text: l, value: num(l.match(/(-?[\d.]+,\d{2})\s*$/)[1]) }))
        .sort((a, b) => a.date.localeCompare(b.date));
      const lastBal = balRows.length ? balRows[balRows.length - 1].value : NaN;
      const opening = prev.length ? prev[0].value : NaN;
      const net = amounts.filter(Number.isFinite).reduce((a, b) => a + b, 0);
      const expected = lastBal - opening;
      rows.push({
        file: path.relative(samples, f),
        pages: lines.length,
        expectedRows: txLines.length, badRows: amounts.filter(a => !Number.isFinite(a)).length,
        expectedNet: +net.toFixed(2), opening, closing: lastBal, delta: +(net - expected).toFixed(2),
        parserRows: r.statement?.tx.length ?? 0,
        parserNet: +(r.statement?.tx.reduce((a, t) => a + t.amount, 0) || 0).toFixed(2),
        parserBalance: r.statement?.balance.amount ?? null,
        parserValidation: r.statement?.validation.status ?? r.err,
        balanceRows: balRows.map(b => `${b.date}=${b.value}`),
        openingRows: prev.map(p => `${p.date}=${p.value}`),
        sampleNames: r.statement?.tx.slice(0, 2).map(t => t.name.slice(0, 50)) || []
      });
    }
  } finally { await browser.close(); }
  console.log('arquivo | esperado(linhas/liquido) | aberto->fechado | delta | parser(linhas/liquido/saldo/status)');
  for (const r of rows) {
    console.log(`${r.file} | ${r.expectedRows}/${r.expectedNet} (bad=${r.badRows}) | ${r.opening}->${r.closing} | ${r.delta} | ${r.parserRows}/${r.parserNet}/${r.parserBalance}/${r.parserValidation}`);
  }
  fs.writeFileSync(path.join(require('node:os').tmpdir(), 'fotonfin-itau-audit.json'), JSON.stringify(rows, null, 2));
  console.log(`\n${rows.length} PDFs Itaú auditados -> ${path.join(require('node:os').tmpdir(), 'fotonfin-itau-audit.json')}`);
})().catch(e => { console.error(e); process.exitCode = 1; });
