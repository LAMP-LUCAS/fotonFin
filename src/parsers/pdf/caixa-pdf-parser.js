class CaixaPDFParser {
    static parseText(input) {
        const statement = new StandardStatement();
        statement.meta.bankId = '104';
        statement.meta.format = 'PDF (Caixa Econômica Federal)';
        const lines = PDFParserUtils.lines(input);
        let bestBalance = null;

        for (const line of lines) {
            const account = line.match(/Conta\s*:?\s*([\d|./\-\s]+)/i);
            if (account) statement.meta.acctId = account[1].replace(/\s+/g, '').replace(/\|/g, '-');

            // "SALDO ANTERIOR R$ 17,00 C" pode vir sem data (linha de abertura).
            if (/SALDO ANTERIOR/i.test(line) && !/^\d{2}\/\d{2}\/\d{4}/.test(line)) {
                const openingTokens = PDFParserUtils.amountTokens(line);
                // Na Caixa a linha é "SALDO ANTERIOR <saldo> <valor da linha>";
                // o primeiro token é o saldo real. Usar o último gravaria 0,00.
                if (openingTokens.length) statement.balance.openingAmount = openingTokens[0].value;
            }

            const dateMatch = line.match(/^(\d{2}\/\d{2}\/\d{4})\b/);
            if (!dateMatch) continue;

            if (/SALDO (?:DIA|ANTERIOR|FINAL)/i.test(line)) {
                const tokens = PDFParserUtils.amountTokens(line);
                if (tokens.length && !/SALDO ANTERIOR/i.test(line)) {
                    const amount = tokens[tokens.length - 1].value;
                    const date = PDFParserUtils.date(dateMatch[1]);
                    // Em PDFs de imagem o OCR devolve as linhas em ordem decrescente;
                    // usar a última linha como saldo final escolheria o saldo ANTIGO.
                    if (!bestBalance || date >= bestBalance.date) bestBalance = { amount, date };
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

        if (bestBalance) PDFParserUtils.setBalance(statement, bestBalance.amount, bestBalance.date);
        PDFParserUtils.setTransactionsBalanceDate(statement);
        statement.validation = statement.sanityCheck();
        return statement;
    }
}
