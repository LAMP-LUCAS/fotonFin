class CaixaPDFParser {
    static parseText(input) {
        const statement = new StandardStatement();
        statement.meta.bankId = '104';
        statement.meta.format = 'PDF (Caixa Econômica Federal)';
        const lines = PDFParserUtils.lines(input);

        for (const line of lines) {
            const account = line.match(/Conta:\s*([\d|.\-\s]+)/i);
            if (account) statement.meta.acctId = account[1].replace(/\s+/g, '').replace(/\|/g, '-');

            const dateMatch = line.match(/^(\d{2}\/\d{2}\/\d{4})\b/);
            if (!dateMatch) continue;

            if (/SALDO (?:DIA|ANTERIOR|FINAL)/i.test(line)) {
                const tokens = PDFParserUtils.amountTokens(line);
                if (tokens.length) {
                    PDFParserUtils.setBalance(
                        statement,
                        tokens[tokens.length - 1].value,
                        PDFParserUtils.date(dateMatch[1])
                    );
                }
                continue;
            }

            const tokens = PDFParserUtils.amountTokens(line);
            if (!tokens.length) {
                statement.addIssue('MISSING_TRANSACTION_AMOUNT', 'Linha Caixa sem valor C/D', {
                    row: lines.indexOf(line) + 1
                });
                continue;
            }
            const token = tokens[0];
            let name = line.slice(dateMatch[0].length, token.index).trim();
            name = name.replace(/^\S+\s+/, '').trim();
            const checknum = line.match(/^\d{2}\/\d{2}\/\d{4}\s+(\S+)/)?.[1] || '';
            statement.addTransaction(
                token.value < 0 ? 'DEBIT' : 'CREDIT',
                PDFParserUtils.date(dateMatch[1]),
                token.value,
                name,
                '',
                checknum
            );
        }

        PDFParserUtils.setTransactionsBalanceDate(statement);
        statement.validation = statement.sanityCheck();
        return statement;
    }
}
