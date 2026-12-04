class ItauPDFParser {
    static async parse(file, preloadedPdf = null, extractedText = null) {
        const cat = 'PARSE-ITAU';
        LOG.info(cat, 'Iniciando parse do PDF Itaú', { file: file.name, size: file.size });

        if (typeof PDFRuntime !== 'undefined' && PDFRuntime.ensurePdfJs) {
            await PDFRuntime.ensurePdfJs();
        } else {
            if (typeof pdfjsLib === 'undefined') throw new Error('PDF.js não carregado.');
            pdfjsLib.GlobalWorkerOptions.workerSrc = window.__ETL_PDF_WORKER_SRC__
                || 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.worker.min.mjs';
        }

        let doc = preloadedPdf;
        if (!doc) {
            LOG.debug(cat, 'Nenhum PDF pré-carregado, abrindo do zero');
            const buf = await file.arrayBuffer();
            doc = await pdfjsLib.getDocument({ data: buf }).promise;
        } else {
            LOG.debug(cat, 'Reutilizando PDF já carregado pelo orquestrador', { pages: doc.numPages });
        }

        if (!extractedText) extractedText = await PDFTextExtractor.extract(doc);
        LOG.debug(cat, `PDF aberto com ${doc.numPages} página(s)`);

        // O layout do Itaú é orientado a linhas: cada lançamento ocupa uma linha
        // iniciada pela data e terminada pelo valor. Usar as linhas agrupadas pelo
        // extrator (em vez de um regex sobre o texto achatado) evita associar a data
        // de uma linha ao valor da linha seguinte — bug que gerava transações
        // "fundidas", com valores e descrições errados.
        const lines = extractedText.lines && extractedText.lines.length
            ? extractedText.lines.map(line => typeof line === 'string' ? line : line.text)
            : String(extractedText.text || '').split('\n');
        LOG.debug(cat, 'Linhas disponíveis para parsing', { lines: lines.length, source: extractedText.source || 'text' });

        const stmt = this.parseText(lines);
        stmt.meta.extractionSource = extractedText.source || 'text';
        if (Number.isFinite(extractedText.confidence)) stmt.meta.ocrConfidence = extractedText.confidence;
        return stmt;
    }

    /**
     * Parser puro (sem PDF.js), útil para testes e auditoria linha a linha.
     * @param {string[]} lines linhas já agrupadas por PDFTextExtractor
     */
    static parseText(lines) {
        const cat = 'PARSE-ITAU';
        const stmt = new StandardStatement();
        stmt.meta.format = 'PDF (Itaú)';
        stmt.meta.bankId = '341';

        const clean = (lines || [])
            .map(line => String(line == null ? '' : (line.text ?? line)).replace(/\s+/g, ' ').trim())
            .filter(Boolean);
        if (!clean.length) {
            stmt.addIssue('EMPTY_PDF_TEXT', 'Nenhum texto extraível do PDF Itaú');
            stmt.validation = stmt.sanityCheck();
            return stmt;
        }

        const acct = clean.join(' ').match(/Agência\s*(\d+)\s*Conta\s*([\d\-]+)/i);
        if (acct) {
            stmt.meta.acctId = acct[2];
            LOG.success(cat, 'Conta identificada', { agencia: acct[1], conta: acct[2] });
        } else {
            LOG.warn(cat, 'Padrão Agência/Conta não encontrado');
        }

        const DATE_RE = /^(\d{2}\/\d{2}\/\d{4})\b(.*)$/;
        const VALUE_AT_END_RE = /(-?[\d.]+,\d{2})\s*$/;
        const isoDate = raw => { const m = raw.match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}${m[2]}${m[1]}` : ''; };
        const endValue = text => { const m = text.match(VALUE_AT_END_RE); return m ? Num.parse(m[1]) : NaN; };
        // Apenas os rótulos conhecidos de saldo são linhas de saldo. Um texto
        // genérico como "PIX SALDO CREDITADO" é descrição de lançamento e não
        // pode ser descartado em silêncio.
        const isBalanceRow = text => /(?:^|\b)SALDO (?:TOTAL DISPON[IÍ]VEL DIA|EM CONTA CORRENTE|ANTERIOR)\b/i.test(text);
        const isNoise = text => /^(R\$|Saldo total\b|Limite da conta\b|Utilizado\b|Disponível\b|Lançamentos do período\b|Data Lançamentos\b|aviso:|atualizado em\b|Em caso de dúvidas\b|Reclamações\b)/i.test(text)
            || /\bCNPJ\b.*\bAgência\b.*\bConta\b/i.test(text)
            || /Central no \d|SAC \d|Ouvidoria/i.test(text);

        // Saldos: "SALDO ANTERIOR" (abertura) e a última data com saldo (fechamento).
        // Existem duas variações reais no layout Itaú:
        //   "SALDO TOTAL DISPONÍVEL DIA" e "SALDO EM CONTA CORRENTE".
        const balanceRows = clean
            .filter(line => DATE_RE.test(line) && isBalanceRow(line))
            .map(line => ({ date: isoDate(line), text: line, amount: endValue(line) }))
            .filter(row => Number.isFinite(row.amount));
        balanceRows.sort((a, b) => a.date.localeCompare(b.date));

        const openingRow = balanceRows.find(row => /SALDO ANTERIOR/i.test(row.text));
        const closingRow = balanceRows[balanceRows.length - 1];
        if (closingRow && !/SALDO ANTERIOR/i.test(closingRow.text)) {
            stmt.balance.amount = closingRow.amount;
            stmt.balance.date = OFXDate.normalize(closingRow.date);
            stmt.balance.isKnown = true;
            if (openingRow) {
                stmt.balance.openingAmount = openingRow.amount;
            } else {
                stmt.addIssue('MISSING_OPENING_BALANCE', 'Saldo anterior não encontrado; reconciliação indisponível');
            }
            LOG.success(cat, 'Saldos extraídos', { abertura: stmt.balance.openingAmount, fechamento: stmt.balance.amount, data: stmt.balance.date });
        } else {
            stmt.addIssue('MISSING_ENDING_BALANCE', 'Saldo final não encontrado no PDF Itaú');
        }

        // Lançamentos: uma linha com data = um lançamento. Linhas sem data que
        // antecedem o lançamento são continuations da descrição (quebras do PDF).
        let pendingDescription = [];
        let parsed = 0;
        for (const line of clean) {
            const match = line.match(DATE_RE);
            if (!match) {
                if (!isNoise(line) && !isBalanceRow(line)) pendingDescription.push(line);
                continue;
            }
            const [, rawDate, rest] = match;
            if (isBalanceRow(line)) { pendingDescription = []; continue; }

            const amount = endValue(rest);
            if (!Number.isFinite(amount)) {
                stmt.addIssue('MISSING_TRANSACTION_AMOUNT', 'Linha de lançamento sem valor reconhecível', {
                    date: isoDate(rawDate), preview: rest.substring(0, 80)
                });
                LOG.warn(cat, 'Lançamento sem valor descartado', { date: rawDate, preview: rest.substring(0, 80) });
                pendingDescription = [];
                continue;
            }

            const date = OFXDate.normalize(rawDate);
            let description = [...pendingDescription, rest.replace(VALUE_AT_END_RE, '')]
                .join(' ')
                // remove fragmentos de data da quebra de linha ("XAVIE28/09", "JOH 27/02")
                .replace(/\s+[A-Za-zÀ-ÿ]{0,6}\s*\d{2}\/\d{2}\b/g, ' ')
                .replace(/\s+/g, ' ')
                .trim();
            pendingDescription = [];

            let checknum = '';
            const docMatch = description.match(/(\d{2,3}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2})/);
            if (docMatch) {
                checknum = docMatch[1];
                description = description.replace(checknum, '').trim();
            }

            stmt.addTransaction(amount >= 0 ? 'CREDIT' : 'DEBIT', date, amount, description, '', checknum);
            parsed++;
        }
        LOG.success(cat, `Transações extraídas: ${parsed}`);

        if (stmt.transactions.length) {
            const dates = stmt.transactions.map(t => t.date).sort();
            if (!stmt.balance.date) stmt.balance.date = dates[dates.length - 1];
        }
        stmt.validation = stmt.sanityCheck();
        return stmt;
    }
}
