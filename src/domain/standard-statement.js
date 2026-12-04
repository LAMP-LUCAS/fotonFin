/* ============================================================================
 * 2. MODELO PADRONIZADO
 * ==========================================================================*/
class StandardStatement {
    constructor() {
        this.meta = { bankId: '', acctId: '', acctType: 'CHECKING', format: 'Desconhecido' };
        this.balance = { amount: 0, date: '', isKnown: false, openingAmount: null };
        this.transactions = [];
        this.issues = [];
        this.warnings = [];
        this.validation = null;
    }

    addIssue(code, message, details = {}) {
        this.issues.push({ code, message, ...details });
        LOG.warn('TRANSFORM', message, { code, ...details });
    }

    addWarning(code, message, details = {}) {
        this.warnings.push({ code, message, ...details });
        LOG.warn('TRANSFORM', message, { code, ...details });
    }

    _stableHash(str) {
        let h = 0;
        for (let i = 0; i < str.length; i++) {
            h = ((h << 5) - h + str.charCodeAt(i)) | 0;
        }
        return Math.abs(h).toString(36).toUpperCase().padStart(7, '0').substring(0, 7);
    }

    /**
     * @param {string} type CREDIT|DEBIT (normalizado)
     * @param {string} date YYYYMMDDHHMMSS
     * @param {number|string} amount
     * @param {string} name
     * @param {string} memo
     * @param {string} checknum
     * @param {string|null} fitid FITID original (preservado em roundtrip OFX)
     */
    addTransaction(type, date, amount, name, memo = '', checknum = '', fitid = null) {
        const amt = Num.parse(amount);
        if (!Number.isFinite(amt)) {
            this.addIssue('INVALID_AMOUNT', 'Transação descartada: valor ausente ou inválido', {
                row: this.transactions.length + 1
            });
            return;
        }
        const normalizedDate = String(date || '').trim();
        if (!/^\d{8}(?:\d{6})?$/.test(normalizedDate)) {
            this.addIssue('INVALID_DATE', 'Transação descartada: data ausente ou inválida', {
                row: this.transactions.length + 1
            });
            return;
        }
        const finalFitid = fitid || `TRF-${this._stableHash(
            `${this.meta.bankId}|${this.meta.acctId}|${normalizedDate}|${amt.toFixed(2)}|${name}|${checknum}`
        )}`;

        this.transactions.push({
            type: (type === 'CREDIT' || type === 'DEBIT') ? type : (amt >= 0 ? 'CREDIT' : 'DEBIT'),
            date: normalizedDate,
            amount: amt.toFixed(2),
            fitid: finalFitid,
            name: String(name || '').trim(),
            memo: String(memo || '').trim(),
            checknum: String(checknum || '').trim()
        });
    }

    /** Validação de sanidade: soma das transações deve reconciliar com o saldo. */
    sanityCheck() {
        const n   = this.transactions.length;
        const sum = this.transactions.reduce((s, t) => s + parseFloat(t.amount), 0);
        const finalBalance = this.balance.amount;
        const opening = finalBalance - sum;   // saldo inicial implícito
        const errors = [...this.issues];
        const warnings = [...this.warnings];

        const diag = {
            transacoes: n,
            soma_transacoes: sum.toFixed(2),
            saldo_final: finalBalance.toFixed(2),
            saldo_inicial_calculado: opening.toFixed(2)
        };

        // (a) Todas as transações com valor zero = bug de parse, não dado real
        const allZero = n > 0 && this.transactions.every(t => parseFloat(t.amount) === 0);
        if (allZero) {
            const issue = {
                code: 'ALL_TRANSACTIONS_ZERO',
                message: 'Todas as transações têm valor zero'
            };
            errors.push(issue);
            LOG.error('TRANSFORM', issue.message, diag);
        }

        if (!this.balance.isKnown) {
            warnings.push({
                code: 'ENDING_BALANCE_UNKNOWN',
                message: 'Saldo final não foi extraído; reconciliação indisponível'
            });
        }

        let reconciled = null;
        if (this.balance.isKnown && Number.isFinite(this.balance.openingAmount)) {
            const cents = value => Math.round(value * 100);
            reconciled = cents(this.balance.openingAmount) + cents(sum) === cents(finalBalance);
            if (!reconciled) {
                errors.push({
                    code: 'BALANCE_MISMATCH',
                    message: 'Saldo inicial, transações e saldo final não reconciliam'
                });
            }
        } else if (this.balance.isKnown) {
            warnings.push({
                code: 'OPENING_BALANCE_UNKNOWN',
                message: 'Saldo inicial não disponível; somente o líquido pôde ser calculado'
            });
        }

        if (!n) {
            warnings.push({
                code: 'NO_TRANSACTIONS',
                message: 'Nenhuma transação foi extraída'
            });
        }

        const fitids = this.transactions.map(transaction => transaction.fitid);
        if (new Set(fitids).size !== fitids.length) {
            warnings.push({
                code: 'DUPLICATE_FITID',
                message: 'FITIDs duplicados; registros precisam de revisão'
            });
        }

        const result = {
            ok: errors.length === 0,
            status: errors.length ? 'rejected' : warnings.length ? 'review' : 'valid',
            errors,
            warnings,
            reconciliation: {
                status: reconciled === null ? 'unverified' : reconciled ? 'matched' : 'mismatch',
                openingBalance: this.balance.openingAmount,
                transactionNet: sum,
                endingBalance: this.balance.isKnown ? finalBalance : null
            },
            ...diag
        };
        if (result.ok) LOG.success('TRANSFORM', 'Validação do extrato concluída', result);
        else LOG.error('TRANSFORM', 'Extrato rejeitado pela validação', result);
        return result;
    }
}
