const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { TextDecoder } = require('node:util');

const root = path.resolve(__dirname, '..', '..');
const sourceFiles = [
  'src/logger.js',
  'src/utils.js',
  'src/domain/standard-statement.js',
  'src/parsers/pdf/pdf-text-extractor.js',
  'src/parsers/pdf/pdf-parser-utils.js',
  'src/parsers/pdf/pdf-bank-detector.js',
  'src/application/pdf-runtime.js',
  'src/parsers/pdf/itau-pdf-parser.js',
  'src/parsers/pdf/banco-brasil-pdf-parser.js',
  'src/parsers/pdf/caixa-pdf-parser.js',
  'src/parsers/pdf/sicoob-pdf-parser.js',
  'src/parsers/pdf/sicredi-ofx-pdf-parser.js',
  'src/application/pdf-ocr-service.js',
  'src/parsers/ofx-parser.js',
  'src/application/etl-orchestrator.js',
  'src/exporters.js'
];

function createETLContext() {
  const context = vm.createContext({
    TextDecoder,
    Uint8Array,
    console: { log() {} },
    window: { addEventListener() {} },
    performance: { now: () => 0 }
  });

  for (const relativePath of sourceFiles) {
    const filePath = path.join(root, relativePath);
    vm.runInContext(fs.readFileSync(filePath, 'utf8'), context, { filename: filePath });
  }

  return {
    context,
    evaluate: expression => vm.runInContext(expression, context)
  };
}

module.exports = { createETLContext };
