const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const samplesRoot = path.join(root, 'samples', 'raw');
const appUrl = pathToFileURL(path.join(root, 'index.html')).href;

function filesWithExtension(directory, extension) {
  return fs.readdirSync(directory)
    .flatMap(name => {
      const currentPath = path.join(directory, name);
      if (fs.statSync(currentPath).isDirectory()) return filesWithExtension(currentPath, extension);
      return path.extname(name).toLowerCase() === extension ? [currentPath] : [];
    });
}

function addResult(aggregate, key, result) {
  const entry = aggregate.get(key) || { files: 0, transactions: 0, states: {}, issues: {}, warnings: {} };
  entry.files++;
  entry.transactions += result.transactions;
  entry.states[result.state] = (entry.states[result.state] || 0) + 1;
  for (const code of result.issues) entry.issues[code] = (entry.issues[code] || 0) + 1;
  for (const code of result.warnings) entry.warnings[code] = (entry.warnings[code] || 0) + 1;
  aggregate.set(key, entry);
}

function showAggregate(label, aggregate) {
  console.log(label);
  for (const [key, entry] of [...aggregate.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    console.log(`  ${key}: arquivos=${entry.files}, transações=${entry.transactions}, estados=${JSON.stringify(entry.states)}`);
    if (Object.keys(entry.issues).length) console.log(`    issues=${JSON.stringify(entry.issues)}`);
    if (Object.keys(entry.warnings).length) console.log(`    avisos=${JSON.stringify(entry.warnings)}`);
  }
}

if (!fs.existsSync(samplesRoot)) {
  console.error('Pasta samples/raw não encontrada; nenhum documento foi alterado.');
  process.exit(2);
}

(async () => {
  const pdfFiles = filesWithExtension(samplesRoot, '.pdf');
  const ofxFiles = filesWithExtension(samplesRoot, '.ofx');
  const pdfAggregate = new Map();
  const ofxAggregate = new Map();
  let errors = 0;
  let rejected = 0;
  let ocrRequired = 0;
  let approved = 0;
  const problems = [];
  const browser = await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage();
    await page.goto(appUrl);
    await page.waitForFunction(
      () => typeof pdfjsLib !== 'undefined' && typeof DOMParser !== 'undefined',
      null,
      { timeout: 45000 }
    );
    await page.evaluate(() => {
      LOG.setEnabled(false);
      LOG.clear();
    });

    for (const filename of pdfFiles) {
      await page.locator('#fileInput').setInputFiles(filename);
      const result = await page.evaluate(async () => {
        const file = document.querySelector('#fileInput').files[0];
        try {
          const bytes = await file.arrayBuffer();
          // Sem isto o pdf.js falha com "No GlobalWorkerOptions.workerSrc specified"
          // e TODOS os PDFs são classificados como erro (regressão silenciosa).
          if (typeof PDFRuntime !== 'undefined' && PDFRuntime.ensurePdfJs) await PDFRuntime.ensurePdfJs();
          const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
          const extracted = await PDFTextExtractor.extract(pdf);
          const pagesNeedingOCR = extracted.pages.some(page => page.text.trim().length < 40);
          const bankId = PDFBankDetector.detect(extracted);
          if (pagesNeedingOCR) {
            LOG.clear();
            return { bankId, state: 'ocr-required', transactions: 0, issues: [], warnings: [] };
          }
          if (!bankId) {
            LOG.clear();
            return { bankId: 'unrecognized', state: 'unrecognized', transactions: 0, issues: [], warnings: [] };
          }

          let statement;
          switch (bankId) {
            case '341':
              statement = await ItauPDFParser.parse(file, pdf, extracted);
              break;
            case '001':
              statement = BancoBrasilPDFParser.parseText(extracted);
              break;
            case '104':
              statement = CaixaPDFParser.parseText(extracted);
              break;
            case '756':
              statement = SicoobPDFParser.parseText(extracted);
              break;
            case '748':
              statement = SicrediOFXPDFParser.parseText(extracted);
              break;
            default:
              LOG.clear();
              return { bankId: 'unsupported', state: 'unsupported', transactions: 0, issues: [], warnings: [] };
          }

          const validation = statement.sanityCheck();
          const summary = {
            bankId,
            state: validation.status,
            transactions: statement.transactions.length,
            issues: statement.issues.map(issue => issue.code),
            warnings: statement.warnings.map(warning => warning.code),
            reconciliation: validation.reconciliation
          };
          LOG.clear();
          return summary;
        } catch (error) {
          LOG.clear();
          return {
            bankId: 'unresolved', state: 'error', transactions: 0, issues: [], warnings: [],
            error: error && error.message ? error.message : String(error)
          };
        }
      });
      result.file = path.relative(samplesRoot, filename);
      addResult(pdfAggregate, result.bankId, result);
      if (result.state === 'error' || result.state === 'unrecognized' || result.state === 'unsupported') errors++;
      if (result.state === 'rejected') rejected++;
      if (result.state === 'ocr-required') ocrRequired++;
      if (result.state === 'valid') approved++;
      if (result.state !== 'valid') {
        problems.push({
          file: result.file, bank: result.bankId, state: result.state,
          transactions: result.transactions, error: result.error || null,
          issues: result.issues, warnings: result.warnings,
          reconciliation: result.reconciliation || null
        });
      }
    }

    for (const filename of ofxFiles) {
      await page.locator('#fileInput').setInputFiles(filename);
      const result = await page.evaluate(async () => {
        try {
          const file = document.querySelector('#fileInput').files[0];
          const decoded = OFXEncoding.detectAndDecode(await file.arrayBuffer());
          const statement = OFXParser.parse(decoded.text);
          const validation = statement.sanityCheck();
          const summary = {
            bankId: statement.meta.bankId || 'unresolved',
            state: validation.status,
            transactions: statement.transactions.length,
            issues: statement.issues.map(issue => issue.code),
            warnings: statement.warnings.map(warning => warning.code)
          };
          LOG.clear();
          return summary;
        } catch (error) {
          LOG.clear();
          return {
            bankId: 'unresolved', state: 'error', transactions: 0, issues: [], warnings: [],
            error: error && error.message ? error.message : String(error)
          };
        }
      });
      result.file = path.relative(samplesRoot, filename);
      addResult(ofxAggregate, result.bankId, result);
      if (result.state === 'error') errors++;
      if (result.state === 'rejected') rejected++;
    }

    console.log(`Amostras locais: PDFs=${pdfFiles.length}, OFX=${ofxFiles.length}`);
    showAggregate('PDFs (extração PDF.js real; OCR não executado):', pdfAggregate);
    showAggregate('OFX (decodificação e parser DOM/SGML da aplicação):', ofxAggregate);
    console.log(`Qualidade PDF: aprovados(valid)=${approved}, revisão=${pdfFiles.length - approved - errors - rejected - ocrRequired}, rejeitados=${rejected}, erros=${errors}, exigem OCR=${ocrRequired}`);
    if (problems.length) {
      console.log('\nPDFs que NÃO foram aprovados (diagnóstico):');
      for (const p of problems) {
        const detail = p.error || [...(p.issues || []), ...(p.warnings || [])].join(',') || '-';
        console.log(`  [${p.state}] ${p.file} | banco=${p.bank} | tx=${p.transactions} | ${detail} | recon=${p.reconciliation?.status ?? '-'}`);
      }
    }
    console.log('Estados valid/review/rejected descrevem a saída do parser. "valid" exige reconciliação exata entre saldo inicial, transações e saldo final; "review" indica dado incompleto, não aprovação.');
    if (errors || rejected || ocrRequired) {
      console.error(`Pendências: falhas/layouts não reconhecidos=${errors}, extratos rejeitados=${rejected}, PDFs que exigem OCR=${ocrRequired}. Nenhum dado de transação foi impresso.`);
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(`Falha no smoke check local: ${error.message}`);
  process.exitCode = 1;
});
