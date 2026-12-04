const test = require('node:test');
const assert = require('node:assert/strict');
const { createETLContext } = require('../support/load-etl.cjs');

test('[integration][critical] Caixa PDF flows through extraction, routing, and review validation', async () => {
  const { context, evaluate } = createETLContext();
  const rows = [
    'Extrato por período',
    'Conta: 123 | 456 | 789-0',
    'Data Mov. Nr. Doc. Histórico Valor Saldo',
    '01/02/2026 000341 CRED TED 1.000,00 C 1.000,00 C',
    '01/02/2026 000000 SALDO DIA 0,00 C 1.000,00 C'
  ];
  const items = rows.map((str, index) => ({
    str,
    transform: [1, 0, 0, 1, 0, 100 - index * 10]
  }));
  context.pdfjsLib = {
    GlobalWorkerOptions: {},
    getDocument: () => ({
      promise: Promise.resolve({
        numPages: 1,
        getPage: async () => ({ getTextContent: async () => ({ items }) })
      })
    })
  };

  const result = await evaluate(`ETLOrchestrator.processFile({
    name: 'caixa.pdf',
    size: 10,
    arrayBuffer: async () => new ArrayBuffer(10)
  })`);

  assert.equal(result.meta.bankId, '104');
  assert.equal(result.meta.extractionSource, 'text');
  assert.equal(result.transactions.length, 1);
  assert.equal(result.transactions[0].amount, '1000.00');
  assert.equal(result.validation.status, 'review');
  assert.equal(result.validation.ok, true);
});

test('[integration][critical] exports require review confirmation and preserve the original FITID', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = new StandardStatement();
    stmt.meta.bankId = '748';
    stmt.meta.acctId = '123';
    stmt.balance.amount = 10;
    stmt.balance.isKnown = true;
    stmt.addTransaction('CREDIT', '20260101120000', 10, 'Teste', '', '', 'original-fitid');
    stmt.validation = stmt.sanityCheck();
    let blocked = false;
    try { OFXExporter.generate(stmt); } catch (error) {
      blocked = /revise e confirme/.test(error.message);
    }
    stmt.reviewConfirmed = true;
    const exported = OFXExporter.generate(stmt);
    return { blocked, preservesFitid: exported.includes('<FITID>original-fitid</FITID>') };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), { blocked: true, preservesFitid: true });
});

test('[integration][critical] OFX export refuses to invent an unknown ending balance', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = new StandardStatement();
    stmt.reviewConfirmed = true;
    let message = '';
    try { OFXExporter.generate(stmt); } catch (error) { message = error.message; }
    return message;
  })()`);

  assert.match(result, /saldo final não identificado/i);
});

test('[integration][alert] Banco do Brasil flags a daily balance row without a C/D indicator', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = BancoBrasilPDFParser.parseText([
      'Consultas - Extrato de conta corrente',
      'Período do extrato 02 / 2026',
      '04/02/2026 04/02/2026 0000 00000 Saldo do Dia 1.100,00*'
    ]);
    return {
      transactions: stmt.transactions.length,
      warnings: stmt.warnings.map(warning => warning.code)
    };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    transactions: 0,
    warnings: ['AMBIGUOUS_DAILY_BALANCE', 'ENDING_BALANCE_UNKNOWN', 'NO_TRANSACTIONS']
  });
});
