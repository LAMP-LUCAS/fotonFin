class SicoobPDFParser {
    static parseText(input) {
        const statement = new StandardStatement();
        statement.meta.bankId = '756';
        statement.meta.format = 'PDF (Sicoob SISBR)';
        const lines = PDFParserUtils.lines(input);
        let year = '';
        let pending = null;

        const flush = () => {
            if (!pending) return;
            statement.addTransaction(
                pending.amount < 0 ? 'DEBIT' : 'CREDIT',
                pending.date,
                pending.amount,
                pending.name,
                '',
                pending.checknum
            );
            pending = null;
        };

        for (const line of lines) {
            const account = line.match(/Conta:\s*([\d.-]+)/i);
            if (account) statement.meta.acctId = account[1];
            const period = line.match(/(\d{2}\/\d{2}\/(\d{4}))\s*-\s*(\d{2}\/\d{2}\/(\d{4}))/);
            if (period) year = period[2] || period[4];

            if (/SALDO (?:DO DIA|ANTERIOR|BLOQUEADO|FINAL)/i.test(line)) {
                const tokens = PDFParserUtils.amountTokens(line);
                if (/SALDO DO DIA|SALDO FINAL/i.test(line) && tokens.length) {
                    PDFParserUtils.setBalance(statement, tokens[tokens.length - 1].value);
                }
                continue;
            }

            const dateMatch = line.match(/^(\d{2}\/\d{2})(?:\s|$)/);
            if (!dateMatch) {
                if (pending && !/^(?:plataforma|sicoob|sisbr|data\b|periodo\b|cooperativa\b)/i.test(line)) {
                    pending.name = `${pending.name} ${line}`.trim();
                }
                continue;
            }

            flush();
            const tokens = PDFParserUtils.amountTokens(line);
            if (!tokens.length) {
                statement.addIssue('MISSING_TRANSACTION_AMOUNT', 'Linha Sicoob sem valor C/D', {
                    row: lines.indexOf(line) + 1
                });
                continue;
            }
            const token = tokens[0];
            let name = line.slice(dateMatch[0].length, token.index).trim();
            name = name.replace(/^\S+\s+/, '').replace(/\s+R\$\s*$/, '').trim();
            const checknum = line.match(/^\d{2}\/\d{2}\s+(\S+)/)?.[1] || '';
            pending = {
                date: PDFParserUtils.date(dateMatch[1], year),
                amount: token.value,
                name,
                checknum
            };
        }
        flush();
        PDFParserUtils.setTransactionsBalanceDate(statement);
        statement.validation = statement.sanityCheck();
        return statement;
    }
}
