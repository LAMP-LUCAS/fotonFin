class BancoBrasilPDFParser {
    static parseText(input) {
        const statement = new StandardStatement();
        statement.meta.bankId = '001';
        statement.meta.format = 'PDF (Banco do Brasil)';
        const lines = PDFParserUtils.lines(input);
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
            const account = line.match(/Conta(?: corrente)?\s+([\d.-]+)/i);
            if (account) statement.meta.acctId = account[1];

            const dateMatch = line.match(/^(\d{2}\/\d{2}\/\d{4})\b/);
            if (dateMatch) {
                flush();
                if (/SALDO (?:ANTERIOR|DO DIA|FINAL)/i.test(line)) {
                    if (/SALDO (?:DO DIA|FINAL)/i.test(line)) {
                        const balanceTokens = PDFParserUtils.amountTokens(line);
                        if (balanceTokens.length) {
                            PDFParserUtils.setBalance(
                                statement,
                                balanceTokens[balanceTokens.length - 1].value,
                                PDFParserUtils.date(dateMatch[1])
                            );
                        } else if (/\bDIA\b/i.test(line) && /\d[\d.]*,\d{2}\s*\*\s*$/.test(line)) {
                            statement.addWarning('AMBIGUOUS_DAILY_BALANCE', 'Linha diária sem indicador C/D ignorada; confira o PDF', {
                                row: lines.indexOf(line) + 1
                            });
                        }
                    }
                    continue;
                }
                const tokens = PDFParserUtils.amountTokens(line);
                if (!tokens.length) {
                    if (!/\d[\d.]*,\d{2}/.test(line)) continue;
                    if (/\bDIA\b/i.test(line) && /\*\s*$/.test(line)) {
                        statement.addWarning('AMBIGUOUS_DAILY_BALANCE', 'Linha diária sem indicador C/D ignorada; confira o PDF', {
                            row: lines.indexOf(line) + 1
                        });
                        continue;
                    }
                    statement.addIssue('MISSING_TRANSACTION_AMOUNT', 'Linha Banco do Brasil sem valor C/D', {
                        row: lines.indexOf(line) + 1
                    });
                    continue;
                }

                const token = tokens[0];
                let name = line.slice(dateMatch[0].length, token.index).trim();
                name = name
                    .replace(/^\d{2}\/\d{2}\/\d{4}\s+/, '')
                    .replace(/^\d{4}\s+\d+\s+\d+\s+/, '')
                    .replace(/\s+\d{1,3}(?:\.\d{3})*$/, '')
                    .trim();
                const checknum = line.match(/\b(\d{2,3}\.\d{3,})\b/)?.[1] || '';
                pending = {
                    date: PDFParserUtils.date(dateMatch[1]),
                    amount: token.value,
                    name,
                    checknum
                };
                continue;
            }

            if (!pending || /^(?:ag[eê]ncia|conta|per[ií]odo|consultas|extrato|data\b)/i.test(line)) continue;
            const continuation = line
                .replace(/^\d{2}\/\d{2}(?:\/\d{4})?(?:\s+\d{2}:\d{2})?\s+\S+\s+/, '')
                .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, '')
                .trim();
            if (continuation && !PDFParserUtils.amountTokens(line).length) {
                pending.name = `${pending.name} ${continuation}`.trim();
            }
        }
        flush();
        PDFParserUtils.setTransactionsBalanceDate(statement);
        statement.validation = statement.sanityCheck();
        return statement;
    }
}
