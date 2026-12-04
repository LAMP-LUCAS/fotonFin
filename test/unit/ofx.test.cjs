const test = require('node:test');
const assert = require('node:assert/strict');
const { createETLContext } = require('../support/load-etl.cjs');

test('[unit][critical] Num.parse distinguishes invalid input from an actual zero', () => {
  const { evaluate } = createETLContext();

  assert.equal(evaluate("Num.parse('0.00')"), 0);
  assert.ok(Number.isNaN(evaluate("Num.parse('')")));
  assert.ok(Number.isNaN(evaluate("Num.parse('not-an-amount')")));
  assert.ok(Number.isNaN(evaluate("Num.parse('1R2')")));
  assert.equal(evaluate("Num.parse('1.234,56')"), 1234.56);
  assert.equal(evaluate("Num.parse('-0.44')"), -0.44);
});

test('[unit][critical] StandardStatement rejects invalid amounts instead of inserting zero transactions', () => {
  const { evaluate } = createETLContext();

  const result = evaluate(`(() => {
    const stmt = new StandardStatement();
    stmt.addTransaction('DEBIT', '20260101120000', '', 'invalid');
    return stmt.transactions.length;
  })()`);

  assert.equal(result, 0);
});

test('[unit][critical] OFX regex fallback parses grouped balances and normalizes balance dates', () => {
  const { evaluate } = createETLContext();

  const result = evaluate(`(() => {
    const stmt = new StandardStatement();
    const text = '<BANKACCTFROM><BANKID>748<ACCTID>123<ACCTTYPE>CHECKING' +
      '<LEDGERBAL><BALAMT>1.234,56<DTASOF>20261201100000[-03:EST]</LEDGERBAL>' +
      '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261201100000[-03:EST]' +
      '<TRNAMT>-1234.56<FITID>original-id<NAME>Teste</STMTTRN>';
    OFXParser.parseWithRegex(text, stmt, 'TEST');
    return {
      balance: stmt.balance.amount,
      balanceDate: stmt.balance.date,
      transactionAmount: stmt.transactions[0].amount,
      transactionDate: stmt.transactions[0].date,
      fitid: stmt.transactions[0].fitid
    };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    balance: 1234.56,
    balanceDate: '20261201100000',
    transactionAmount: '-1234.56',
    transactionDate: '20261201100000',
    fitid: 'original-id'
  });
});

test('[unit][important] a zero net does not classify nonzero, offsetting transactions as all-zero data', () => {
  const { evaluate } = createETLContext();

  const result = evaluate(`(() => {
    const stmt = new StandardStatement();
    stmt.balance.amount = 0;
    stmt.addTransaction('CREDIT', '20260101120000', 250, 'Crédito');
    stmt.addTransaction('DEBIT', '20260101120000', -250, 'Débito');
    return { amounts: stmt.transactions.map(t => t.amount), check: stmt.sanityCheck() };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result.amounts)), ['250.00', '-250.00']);
  assert.equal(result.check.reason, undefined);
  assert.equal(result.check.ok, true);
});

test('[unit][important] OFX date normalization supports timezone suffixes and Brazilian PDF dates', () => {
  const { evaluate } = createETLContext();

  assert.equal(evaluate("OFXDate.normalize('20261201100000[-03:EST]')"), '20261201100000');
  assert.equal(evaluate("OFXDate.normalize('31/01/2026')"), '20260131120000');
  assert.equal(evaluate("OFXDate.normalize('2026-01-31 00:00:00')"), '20260131000000');
});

test('[unit][important] Conta Garantia zero net is valid when transactions offset and values are nonzero', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`(() => {
    const stmt = new StandardStatement();
    const text = '<BANKACCTFROM><BANKID>341<ACCTID>sample<ACCTTYPE>CHECKING' +
      '<LEDGERBAL><BALAMT>.00<DTASOF>20261201100000[-03:EST]</LEDGERBAL>' +
      '<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261103100000[-03:EST]' +
      '<TRNAMT>3379.62<FITID>credit-1<NAME>Credit</STMTTRN>' +
      '<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261103100000[-03:EST]' +
      '<TRNAMT>-3379.62<FITID>debit-1<NAME>Debit</STMTTRN>';
    OFXParser.parseWithRegex(text, stmt, 'TEST');
    const validation = stmt.sanityCheck();
    return {
      amounts: stmt.transactions.map(t => t.amount),
      endingBalance: stmt.balance.amount,
      validation: validation.status
    };
  })()`);

  assert.deepEqual(JSON.parse(JSON.stringify(result)), {
    amounts: ['3379.62', '-3379.62'],
    endingBalance: 0,
    validation: 'review'
  });
});


test('[unit][important] OFX bank id is normalized to three digits (0341 -> 341)', () => {
  const { evaluate } = createETLContext();
  const result = evaluate(`({
    a: OFXParser.normalizeBankId('0341'),
    b: OFXParser.normalizeBankId('001'),
    c: OFXParser.normalizeBankId('341'),
    d: OFXParser.normalizeBankId(''),
    e: OFXParser.normalizeBankId('1234'),
    f: OFXParser.normalizeBankId('12345')
  })`);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { a: '341', b: '001', c: '341', d: '', e: '1234', f: '' });
});
