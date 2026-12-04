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
    warnings: ['OPENING_BALANCE_UNKNOWN']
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

test('[unit][critical] Itaú parser reads one transaction per dated line and reconciles opening/closing balances', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = ItauPDFParser.parseText([
      'LIMA FERRAMENTAS CNPJ 21.168.690/0001-62 Agência 9053 Conta 0099557-8',
      'Saldo total Limite da conta Utilizado Disponível',
      'R$ 135,00 R$ 25.000,00 R$ 0,00 R$ 25.000,00',
      'Lançamentos do período: 01/09/2026 até 30/09/2026',
      'Data Lançamentos Razão Social CNPJ/CPF Valor (R$) Saldo (R$)',
      '30/09/2026 SALDO TOTAL DISPONÍVEL DIA 135,00',
      'RECEBIMENTO REDE VISA REDECARD',
      '30/09/2026 01.425.787/0001-04 50,00',
      'DB0052909735 PAGAMENTO S.A.',
      '29/09/2026 SALDO TOTAL DISPONÍVEL DIA 85,00',
      'BOLETO PAGO FORNECEDOR',
      '29/09/2026 17.244.285/0001-09 -20,00',
      '29/09/2026 PIX RECEBIDO 898.497.441-20 5,00',
      '31/08/2026 SALDO ANTERIOR 100,00',
      'aviso: Os saldos acima são baseados nas informações disponíveis até esse instante'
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
      opening: stmt.balance.openingAmount,
      status: stmt.validation.status,
      reconciliation: stmt.validation.reconciliation.status,
      issues: stmt.issues.map(i => i.code),
      warnings: stmt.warnings.map(w => w.code)
    };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    bankId: '341',
    acctId: '0099557-8',
    count: 3,
    dates: ['20260930120000', '20260929120000', '20260929120000'],
    amounts: ['50.00', '-20.00', '5.00'],
    names: ['RECEBIMENTO REDE VISA REDECARD', 'BOLETO PAGO FORNECEDOR', 'PIX RECEBIDO'],
    balance: 135,
    balanceDate: '20260930120000',
    opening: 100,
    status: 'valid',
    reconciliation: 'matched',
    issues: [],
    warnings: []
  });
});

test('[unit][alert] Itaú parser rejects a dated line without an amount instead of merging it with the next row', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = ItauPDFParser.parseText([
      'Agência 9053 Conta 0099557-8',
      '30/09/2026 SALDO TOTAL DISPONÍVEL DIA 60,00',
      '30/09/2026 PIX ENVIADO SEM VALOR',
      '30/09/2026 PIX RECEBIDO 60,00',
      '31/08/2026 SALDO ANTERIOR 0,00'
    ]);
    return {
      count: stmt.transactions.length,
      issues: stmt.issues.map(i => i.code),
      status: stmt.validation.status,
      reconciliation: stmt.validation.reconciliation.status
    };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    count: 1,
    issues: ['MISSING_TRANSACTION_AMOUNT'],
    status: 'rejected',
    reconciliation: 'incomplete'
  });
});

test('[unit][critical] detector recognizes OCR variants of Caixa statement', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`PDFBankDetector.detect('Extrato por período Cliente LIMA Conta 6346 / 1292 Data 18/08/2026 mês Janeiro Lançamentos Nr.Doc — Histórico Valor Saldo SALDO ANTERIOR R$ 17,00 C SAC CAIXA 0800 726 0101')`);
  assert.equal(result, '104');
});

test('[unit][critical] Caixa parser uses latest dated balance and reads opening balance', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = CaixaPDFParser.parseText([
      'Extrato por período',
      'Conta 6346 / 1292.000578109101-3',
      'SALDO ANTERIOR R$ 261,04 C 0,00 C',
      '02/02/2026 - 00:00:00 000000 SALDO DIA 0,00 C 180,52 C',
      '31/01/2026 - 05:30:39 000000 TARIFA 80,52 D 180,52 C',
      '30/01/2026 - 00:00:00 000000 SALDO DIA 0,00 C 261,04 C'
    ]);
    return {
      acct: stmt.meta.acctId,
      tx: stmt.transactions.length,
      amount: stmt.transactions[0].amount,
      balance: stmt.balance.amount,
      balanceDate: stmt.balance.date,
      opening: stmt.balance.openingAmount,
      status: stmt.validation.status,
      reconciliation: stmt.validation.reconciliation.status
    };
  })()`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    acct: '6346/1292.000578109101-3',
    tx: 1,
    amount: '-80.52',
    balance: 180.52,
    balanceDate: '20260202120000',
    opening: 261.04,
    status: 'valid',
    reconciliation: 'matched'
  });
});

test('[unit][important] one-cent rounding is disclosed, not rejected; larger mismatch is rejected with the real delta', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const build = (net, opening, final) => {
      const s = new StandardStatement();
      s.balance.openingAmount = opening;
      s.balance.amount = final;
      s.balance.isKnown = true;
      for (let i = 0; i < 10; i++) s.addTransaction('CREDIT', '20260101120000', net / 10, 'Teste ' + i);
      const v = s.sanityCheck();
      return { status: v.status, recon: v.reconciliation.status,
               warnings: v.warnings.map(w => w.code),
               errors: v.errors.map(e => ({ code: e.code, message: e.message })) };
    };
    return { oneCent: build(20.00, 529.66, 549.67), twoCents: build(20.00, 529.66, 549.68) };
  })()`);
  const value = JSON.parse(JSON.stringify(result));
  assert.equal(value.oneCent.status, 'review');
  assert.equal(value.oneCent.recon, 'matched-with-tolerance');
  assert.deepEqual(value.oneCent.warnings, ['ROUNDING_TOLERANCE_APPLIED']);
  assert.equal(value.twoCents.status, 'rejected');
  assert.equal(value.twoCents.recon, 'mismatch');
  assert.match(value.twoCents.errors[0].message, /-0\.02/);
});

test('[unit][important] Sicredi PDF keeps CHECK rows as debits', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = SicrediOFXPDFParser.parseText([
      'Extrato OFX',
      'Banco: 748',
      'Conta: 39500000000509949',
      'Saldo contábil: R$ -490,00',
      'Data do saldo: 14/01/2026 00:00:00',
      'Tipo Data Valor (R$) FITID Cheque Nome Memo',
      'CHECK 14/01/2026 00:00:00 R$ -490,00 20796736485 AHQ000121 CHEQUE COMPE SICREDI'
    ]);
    return {
      count: stmt.transactions.length,
      type: stmt.transactions[0].type,
      amount: stmt.transactions[0].amount,
      fitid: stmt.transactions[0].fitid,
      issues: stmt.issues.map(i => i.code),
      status: stmt.validation.status
    };
  })()`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    count: 1, type: 'DEBIT', amount: '-490.00', fitid: '20796736485', issues: [], status: 'review'
  });
});

test('[unit][important] OFX balance rows exported as STMTTRN are not transactions', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const ofx = [
      'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'ENCODING:UTF-8', 'CHARSET:UTF-8', '<OFX>',
      '<BANKMSGSRSV1><STMTTRNRS><STMTRS>', '<BANKACCTFROM><BANKID>341<ACCTID>x<ACCTTYPE>CHECKING</BANKACCTFROM>',
      '<BANKTRANLIST>',
      '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260102120000<TRNAMT>100.00<FITID>real-1<NAME>Pagamento<MEMO>Recebido</STMTTRN>',
      '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260102120000<TRNAMT>529.66<FITID>20260102001<NAME></STMTTRN>',
      '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20260103120000<TRNAMT>60.00<FITID>real-2<NAME>Venda<MEMO>SALDO TOTAL DISPONÍVEL DIA</MEMO></STMTTRN>',
      '</BANKTRANLIST>',
      '<LEDGERBAL><BALAMT>160.00<DTASOF>20260103120000</LEDGERBAL>',
      '</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>'
    ].join('\\n');
    const stmt = OFXParser.parse(ofx);
    const v = stmt.sanityCheck();
    return { count: stmt.transactions.length, fitids: stmt.transactions.map(t => t.fitid), net: v.soma_transacoes };
  })()`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { count: 1, fitids: ['real-1'], net: '100.00' });
});
