const PDFParserUtils = {
    lines(input) {
        const values = Array.isArray(input) ? input : input?.lines || String(input || '').split(/\r?\n/);
        return values.map(value => typeof value === 'string' ? value : value?.text || '')
            .map(line => line.replace(/\s+/g, ' ').trim())
            .filter(Boolean);
    },

    amountTokens(line) {
        const tokens = [];
        const regex = /(-?(?:\d{1,3}(?:\.\d{3})+|\d+)?(?:,\d{1,2}))\s*([CD])\b/gi;
        let match;
        while ((match = regex.exec(line)) !== null) {
            const raw = `${match[1]}${match[2]}`;
            const value = BankAmount.parse(raw);
            if (Number.isFinite(value)) tokens.push({ raw, value, index: match.index, end: regex.lastIndex });
        }
        return tokens;
    },

    brlAmount(raw) {
        return Num.parse(String(raw || '').replace(/^R\$\s*/i, '').trim());
    },

    date(raw, year) {
        const value = String(raw || '').trim();
        if (/^\d{2}\/\d{2}\/\d{4}$/.test(value)) return OFXDate.normalize(value);
        if (/^\d{2}\/\d{2}$/.test(value) && year) return OFXDate.normalize(`${value}/${year}`);
        return '';
    },

    setBalance(statement, amount, date = '') {
        const value = typeof amount === 'number' ? amount : Num.parse(amount);
        if (!Number.isFinite(value)) {
            statement.addIssue('INVALID_BALANCE_AMOUNT', 'Saldo final ausente ou inválido');
            return;
        }
        statement.balance.amount = value;
        statement.balance.isKnown = true;
        if (date) statement.balance.date = date;
    },

    setTransactionsBalanceDate(statement) {
        if (!statement.balance.date && statement.transactions.length) {
            statement.balance.date = statement.transactions.map(t => t.date).sort().at(-1);
        }
    }
};
