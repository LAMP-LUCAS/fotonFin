const test = require('node:test');
const assert = require('node:assert/strict');
const { createETLContext } = require('../support/load-etl.cjs');

test('[unit][critical] PDF detector uses bank-specific signatures and identifies image-only PDFs', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => ({
    bb: PDFBankDetector.detect('Consultas - Extrato de conta corrente Dt. balancete Valor R$'),
    caixa: PDFBankDetector.detect('Extrato por período Data Mov. Nr. Doc. Histórico'),
    sicoob: PDFBankDetector.detect('SISBR SICOOB HISTÓRICO DE MOVIMENTAÇÃO'),
    sicredi: PDFBankDetector.detect('Extrato OFX Banco: 748 FITID'),
    unknown: PDFBankDetector.detect('Agência 123 Conta 456'),
    image: PDFBankDetector.detect('')
  }))()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    bb: '001',
    caixa: '104',
    sicoob: '756',
    sicredi: '748',
    unknown: null,
    image: 'IMAGE_ONLY'
  });
});

test('[unit][important] PDF text extractor preserves page and reading order', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`PDFTextExtractor.groupItems([
    { str: 'Extrato', transform: [1, 0, 0, 1, 20, 100] },
    { str: 'Banco', transform: [1, 0, 0, 1, 5, 100] },
    { str: 'Conta 123', transform: [1, 0, 0, 1, 5, 90] }
  ], 2).map(line => ({ page: line.page, text: line.text }))`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), [
    { page: 2, text: 'Banco Extrato' },
    { page: 2, text: 'Conta 123' }
  ]);
});

test('[unit][noncritical] PDF text extractor returns no rows for an empty page', () => {
  const { evaluate } = createETLContext();

  assert.deepEqual(JSON.parse(JSON.stringify(evaluate('PDFTextExtractor.groupItems([], 1)'))), []);
});

test('[unit][alert] OCR renders only requested pages and returns confidence without exposing document data', async () => {
  const { context, evaluate } = createETLContext();
  const recognized = [];
  let terminated = false;
  context.document = {
    createElement: () => ({ getContext: () => ({}), width: 0, height: 0 })
  };
  context.Tesseract = {
    createWorker: async (language, _mode, options) => {
      assert.equal(language, 'por');
      options.logger({ status: 'recognizing text', progress: 0.5 });
      return {
        recognize: async () => {
          recognized.push(true);
          return { data: { text: 'OCR local', confidence: 88, lines: [{ text: 'OCR local', confidence: 84 }] } };
        },
        terminate: async () => { terminated = true; }
      };
    }
  };
  const result = await evaluate(`PDFOCRService.extract({
    numPages: 2,
    getPage: async pageNumber => ({
      getViewport: () => ({ width: 100, height: 100 }),
      render: () => ({ promise: Promise.resolve() }),
      pageNumber
    })
  }, () => {}, [2])`);

  assert.equal(result.pages.length, 1);
  assert.equal(result.pages[0].page, 2);
  assert.equal(result.confidence, 88);
  assert.equal(recognized.length, 1);
  assert.equal(terminated, true);
});

test('[unit][critical] Banco do Brasil parser signs C/D values and excludes balance rows', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = BancoBrasilPDFParser.parseText([
      'Consultas - Extrato de conta corrente',
      'Agência 123-4',
      'Conta corrente 98765-4',
      'Período do extrato 02 / 2026',
      '31/01/2026 0000 00000 000 Saldo Anterior 100,00 C',
      '02/02/2026 02/02/2026 0000 14397 821 Pix - Recebido 21.001 1.234,56 C',
      '02/02 10:15 12345678901 Cliente Exemplo',
      '03/02/2026 03/02/2026 0000 13105 109 Pagamento de Boleto 22.001 234,56 D 1.100,00 C',
      '03/02/2026 03/02/2026 0000 00000 Saldo do Dia 1.100,00 C',
      '04/02/2026 16:53:57'
    ]);
    return {
      bankId: stmt.meta.bankId,
      acctId: stmt.meta.acctId,
      count: stmt.transactions.length,
      dates: stmt.transactions.map(t => t.date),
      amounts: stmt.transactions.map(t => t.amount),
      names: stmt.transactions.map(t => t.name),
      balance: stmt.balance.amount,
      balanceDate: stmt.balance.date,
      issues: stmt.issues.map(issue => issue.code),
      warnings: stmt.warnings.map(warning => warning.code)
    };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    bankId: '001',
    acctId: '98765-4',
    count: 2,
    dates: ['20260202120000', '20260203120000'],
    amounts: ['1234.56', '-234.56'],
    names: ['Pix - Recebido Cliente Exemplo', 'Pagamento de Boleto'],
    balance: 1100,
    balanceDate: '20260203120000',
    issues: [],
    warnings: []
  });
});

test('[unit][critical] Caixa parser excludes SALDO DIA and uses transaction value, not running balance', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = CaixaPDFParser.parseText([
      'Extrato por período',
      'Cliente: Empresa Exemplo',
      'Conta: 123 | 456 | 789-0',
      'Período: 1 - 31',
      'Data Mov. Nr. Doc. Histórico Valor Saldo',
      '01/02/2026 000341 CRED TED 1.000,00 C 1.000,00 C',
      '01/02/2026 000000 SALDO DIA 0,00 C 1.000,00 C'
    ]);
    return {
      bankId: stmt.meta.bankId,
      count: stmt.transactions.length,
      date: stmt.transactions[0].date,
      amount: stmt.transactions[0].amount,
      balance: stmt.balance.amount
    };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    bankId: '104',
    count: 1,
    date: '20260201120000',
    amount: '1000.00',
    balance: 1000
  });
});

test('[unit][critical] Sicoob parser infers year, handles wrapped descriptions, and excludes daily balances', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = SicoobPDFParser.parseText([
      'PLATAFORMA DE SERVIÇOS FINANCEIROS DO SICOOB - SISBR',
      'Cooperativa: 5004-0 / SICOOB',
      'Conta: 1.111.017-1 / Empresa Exemplo',
      'Periodo: 01/01/2026 - 31/01/2026',
      'Data Documento Histórico Valor',
      '02/01 Pix PIX RECEBIDO - OUTRA IF R$ 1.234,56C',
      'Recebimento Pix Cliente Exemplo',
      '02/01 Pix PIX EMITIDO OUTRA IF R$ 24,50D',
      'SALDO DO DIA R$ 1.210,06C'
    ]);
    return {
      bankId: stmt.meta.bankId,
      count: stmt.transactions.length,
      dates: stmt.transactions.map(t => t.date),
      amounts: stmt.transactions.map(t => t.amount),
      names: stmt.transactions.map(t => t.name),
      balance: stmt.balance.amount
    };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    bankId: '756',
    count: 2,
    dates: ['20260102120000', '20260102120000'],
    amounts: ['1234.56', '-24.50'],
    names: ['PIX RECEBIDO - OUTRA IF Recebimento Pix Cliente Exemplo', 'PIX EMITIDO OUTRA IF'],
    balance: 1210.06
  });
});

test('[unit][critical] Sicoob rejects transaction rows without an explicit C/D amount marker', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = SicoobPDFParser.parseText([
      'PLATAFORMA DE SERVIÇOS FINANCEIROS DO SICOOB - SISBR',
      'Periodo: 01/01/2026 - 31/01/2026',
      '02/01 Pix PAGAMENTO R$ 125,00*'
    ]);
    return {
      count: stmt.transactions.length,
      status: stmt.validation.status,
      issues: stmt.issues.map(issue => issue.code)
    };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    count: 0,
    status: 'rejected',
    issues: ['MISSING_TRANSACTION_AMOUNT']
  });
});

test('[unit][critical] Sicredi OFX-rendered PDF preserves FITID and separates transaction metadata', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = SicrediOFXPDFParser.parseText([
      'Extrato OFX',
      'Banco: 748',
      'Conta: 123456',
      'Tipo: CHECKING',
      'Período: 01/01/2026 a 31/01/2026',
      'Saldo contábil: R$ 1.234,56',
      'Data do saldo: 31/01/2026 00:00:00',
      'Tipo Data Valor (R$) FITID Cheque Nome Memo',
      'CREDIT 30/01/2026 00:00:00 R$ 60,00 fit-1 doc-1 Cliente Pix recebido',
      'DEBIT 31/01/2026 00:00:00 R$ -50,00 fit-2 doc-2 Loja Compra'
    ]);
    return {
      bankId: stmt.meta.bankId,
      acctId: stmt.meta.acctId,
      balance: stmt.balance.amount,
      balanceDate: stmt.balance.date,
      transactions: stmt.transactions.map(t => ({
        type: t.type, date: t.date, amount: t.amount, fitid: t.fitid,
        checknum: t.checknum, name: t.name, memo: t.memo
      }))
    };
  })()`);

  const value = JSON.parse(JSON.stringify(result));
  assert.equal(value.bankId, '748');
  assert.equal(value.acctId, '123456');
  assert.equal(value.balance, 1234.56);
  assert.equal(value.balanceDate, '20260131000000');
  assert.equal(value.transactions.length, 2);
  assert.equal(value.transactions[0].date, '20260130000000');
  assert.equal(value.transactions[0].fitid, 'fit-1');
  assert.equal(value.transactions[0].amount, '60.00');
  assert.equal(value.transactions[1].type, 'DEBIT');
  assert.equal(value.transactions[1].amount, '-50.00');
});
