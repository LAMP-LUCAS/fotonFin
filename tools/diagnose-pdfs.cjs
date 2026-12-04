// Diagnóstico REAL de importação de PDFs: captura erros, extrai texto, roda detectors/parsers.
// Uso: node tools/diagnose-pdfs.cjs [filtro] [--limit N] [--json]
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const samplesRoot = path.join(root, 'samples', 'raw');
const appUrl = pathToFileURL(path.join(root, 'index.html')).href;
const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
const limitIdx = args.indexOf('--limit');
const limit = limitIdx >= 0 ? Number(args[limitIdx + 1]) : Infinity;
const filter = args.find(a => !a.startsWith('--') && a !== (limitIdx >= 0 ? args[limitIdx + 1] : undefined));

function pdfFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? pdfFiles(p) : (e.isFile() && path.extname(e.name).toLowerCase() === '.pdf' ? [p] : []);
  }).sort();
}

function retry(fn, times = 2) {
  return fn().catch(e => times > 0 ? retry(fn, times - 1) : Promise.reject(e));
}

(async () => {
  const all = pdfFiles(samplesRoot).filter(f => !filter || f.toLowerCase().includes(filter.toLowerCase()));
  const files = all.slice(0, limit);
  const browser = await chromium.launch({ headless: true });
  const report = [];
  const consoleErrors = [];
  try {
    const page = await browser.newPage();
    page.on('pageerror', e => consoleErrors.push(e.message));
    await page.goto(appUrl);
    await retry(() => page.waitForFunction(
      () => typeof pdfjsLib !== 'undefined' && typeof DOMParser !== 'undefined', null, { timeout: 45000 }
    ));
    await page.evaluate(() => { LOG.setEnabled(false); LOG.clear(); });

    for (const filename of files) {
      let result;
      const started = Date.now();
      try {
        await page.locator('#fileInput').setInputFiles(filename);
        result = await page.evaluate(async () => {
          const file = document.querySelector('#fileInput').files[0];
          const out = { name: file.name, bytes: file.size };
          try {
            const bytes = await file.arrayBuffer();
            if (typeof PDFRuntime !== 'undefined' && PDFRuntime.ensurePdfJs) await PDFRuntime.ensurePdfJs();
            out.worker = (typeof pdfjsLib !== 'undefined' && pdfjsLib.GlobalWorkerOptions.workerSrc) || null;
            const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
            out.numPages = pdf.numPages;
            const extracted = await PDFTextExtractor.extract(pdf);
            out.pageChars = extracted.pages.map(p => p.text.trim().length);
            out.totalChars = extracted.text.length;
            out.firstLines = extracted.lines.slice(0, 8).map(l => l.text);
            out.bankId = PDFBankDetector.detect(extracted);
            const needsOcr = extracted.pages.some(p => p.text.trim().length < 40);
            out.state = 'ok';
            if (needsOcr) { out.state = 'ocr-required'; return out; }
            if (!out.bankId) { out.state = 'unrecognized'; return out; }
            try {
              let statement;
              if (out.bankId === '341') statement = await ItauPDFParser.parse(file, pdf, extracted);
              else if (out.bankId === '001') statement = BancoBrasilPDFParser.parseText(extracted);
              else if (out.bankId === '104') statement = CaixaPDFParser.parseText(extracted);
              else if (out.bankId === '756') statement = SicoobPDFParser.parseText(extracted);
              else if (out.bankId === '748') statement = SicrediOFXPDFParser.parseText(extracted);
              else { out.state = 'unsupported'; return out; }
              const v = statement.sanityCheck();
              out.transactions = statement.transactions.length;
              out.balance = statement.balance.amount;
              out.validation = v.status;
              out.issues = statement.issues.map(i => i.code);
              out.warnings = statement.warnings.map(w => w.code);
            } catch (e) {
              out.state = 'parser-error';
              out.error = (e && e.stack) || String(e);
            }
          } catch (e) {
            out.state = 'error';
            out.error = (e && e.stack) || String(e);
          }
          LOG.clear();
          return out;
        });
      } catch (e) {
        result = { name: path.basename(filename), state: 'harness-error', error: (e && e.stack) || String(e) };
      }
      result.file = path.relative(samplesRoot, filename);
      result.durationMs = Date.now() - started;
      result.throughput = result.transactions ? +(result.transactions / (result.durationMs / 1000)).toFixed(1) : null;
      report.push(result);
    }
  } finally {
    await browser.close();
  }

  if (jsonMode) {
    console.log(JSON.stringify({ consoleErrors, report }, null, 2));
  } else {
    const counts = {};
    for (const r of report) counts[r.state] = (counts[r.state] || 0) + 1;
    const durations = report.map(r => r.durationMs).sort((a, b) => a - b);
    const pct = p => durations[Math.min(durations.length - 1, Math.floor(durations.length * p))];
    console.log(`PDFs=${report.length} estados=${JSON.stringify(counts)}`);
    console.log(`Tempo total=${(durations.reduce((a, b) => a + b, 0) / 1000).toFixed(1)}s | mediana=${pct(0.5)}ms | p95=${pct(0.95)}ms | max=${durations[durations.length - 1]}ms`);
    const validations = {};
    for (const r of report) validations[r.validation || r.state] = (validations[r.validation || r.state] || 0) + 1;
    console.log(`Validação=${JSON.stringify(validations)} transações=${report.reduce((a, r) => a + (r.transactions || 0), 0)}`);
    const errs = report.filter(r => r.error);
    if (errs.length) {
      const first = errs[0];
      console.log(`\nPrimeiro erro (${first.file}):\n${first.error}`);
      const uniq = [...new Set(errs.map(r => (r.error || '').split('\n')[0]))];
      console.log('\nMensagens de erro distintas:');
      uniq.slice(0, 20).forEach(m => console.log(' - ' + m));
    }
    console.log('\nResumo por arquivo:');
    for (const r of report) {
      console.log(`[${r.state}] ${r.file} pages=${r.numPages || '?'} chars=${r.totalChars ?? '?'} bank=${r.bankId || '-'} tx=${r.transactions ?? '-'} val=${r.validation || '-'}`);
    }
    if (consoleErrors.length) console.log('\nConsole/page errors: ' + JSON.stringify(consoleErrors.slice(0, 10)));
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
