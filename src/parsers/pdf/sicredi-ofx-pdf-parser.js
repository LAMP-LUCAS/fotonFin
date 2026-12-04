class SicrediOFXPDFParser {
    static parseText(input) {
        const statement = new StandardStatement();
        statement.meta.bankId = '748';
        statement.meta.format = 'PDF (Relatório OFX Sicredi)';
        const lines = PDFParserUtils.lines(input);

        for (const line of lines) {
            const account = line.match(/^Conta:\s*(\S+)/i);
            if (account) statement.meta.acctId = account[1];

            const balance = line.match(/^Saldo cont[aá]bil:\s*R\$\s*([+-]?[\d.]+,\d{2})/i);
            if (balance) PDFParserUtils.setBalance(statement, PDFParserUtils.brlAmount(balance[1]));
            const balanceDate = line.match(/^Data do saldo:\s*(.+)$/i);
            if (balanceDate) statement.balance.date = OFXDate.normalize(balanceDate[1]);

            const transaction = line.match(
                /^(CREDIT|DEBIT|CHECK)\s+(\d{2}\/\d{2}\/\d{4})(?:\s+(\d{2}:\d{2}:\d{2}))?\s+R\$\s*([+-]?[\d.]+,\d{2})\s+(\S+)(?:\s+(\S+))?\s*(.*)$/i
            );
            if (!transaction) {
                if (/^(?:CREDIT|DEBIT|CHECK)\b/i.test(line)) {
                    statement.addIssue('MALFORMED_TRANSACTION_ROW', 'Linha de transação Sicredi/OFX inválida', {
                        row: lines.indexOf(line) + 1
                    });
                }
                continue;
            }

            const [, rawType, date, time = '', rawAmount, fitid, checknum = '', description = ''] = transaction;
            const parsedAmount = PDFParserUtils.brlAmount(rawAmount);
            // CHECK é um débito (cheque compensado); o OFX correspondente o classifica assim.
            const type = rawType.toUpperCase() === 'CREDIT' ? 'CREDIT' : 'DEBIT';
            const amount = type === 'DEBIT' ? -Math.abs(parsedAmount) : Math.abs(parsedAmount);
            const normalizedDate = OFXDate.normalize(time ? `${date} ${time}` : date);
            const [name = '', ...memoParts] = description.trim().split(/\s+/).filter(Boolean);
            statement.addTransaction(
                type,
                normalizedDate,
                amount,
                name,
                memoParts.join(' '),
                checknum,
                fitid
            );
        }

        PDFParserUtils.setTransactionsBalanceDate(statement);
        statement.validation = statement.sanityCheck();
        return statement;
    }
}
