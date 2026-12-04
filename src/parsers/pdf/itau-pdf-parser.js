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

        const stmt = new StandardStatement();
        stmt.meta.format = 'PDF (Itaú)';
        stmt.meta.bankId = '341';

        let doc = preloadedPdf;
        if (!doc) {
            LOG.debug(cat, 'Nenhum PDF pré-carregado, abrindo do zero');
            const buf = await file.arrayBuffer();
            doc = await pdfjsLib.getDocument({ data: buf }).promise;
        } else {
            LOG.debug(cat, 'Reutilizando PDF já carregado pelo orquestrador', { pages: doc.numPages });
        }

        LOG.debug(cat, `PDF aberto com ${doc.numPages} página(s)`);

        let text = extractedText?.text || (await PDFTextExtractor.extract(doc)).text;
        LOG.debug(cat, 'Texto do PDF obtido', { chars: text.length, source: extractedText?.source || 'text' });
        const rawLen = text.length;
        text = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
        LOG.debug(cat, 'Limpeza textual concluída', { before: rawLen, after: text.length });

        // Metadados
        const acct = text.match(/Agência\s*(\d+)\s*Conta\s*([\d\-]+)/i);
        if (acct) {
            stmt.meta.acctId = acct[2];
            LOG.success(cat, 'Conta identificada', { agencia: acct[1], conta: acct[2] });
        } else {
            LOG.warn(cat, 'Padrão Agência/Conta não encontrado');
        }

        const bal = text.match(/Saldo total.*?R\$\s*([\d.]+,\d{2})/i);
        if (bal) {
            const amount = Num.parse(bal[1]);
            if (Number.isFinite(amount)) {
                stmt.balance.amount = amount;
                stmt.balance.isKnown = true;
            } else {
                stmt.addIssue('INVALID_BALANCE_AMOUNT', 'Saldo final ausente ou inválido');
            }
            LOG.success(cat, 'Saldo final extraído', { valor: stmt.balance.amount });
        } else {
            stmt.addIssue('MISSING_ENDING_BALANCE', 'Saldo final não encontrado no PDF Itaú');
        }

        // Transações — regex robusto (com lookahead ampliado)
        const regex = /(\d{2}\/\d{2}\/\d{4})\s+([\s\S]*?)\s+(-?\d{1,3}(?:\.\d{3})*,\d{2})(?=\s+\d{2}\/\d{2}\/\d{4}|\s+SALDO|\s+(?:SAC|OUVIDORIA|Central de Atendimento|Extrato gerado)|\s*$)/g;
        let m, count = 0, skipped = 0;
        while ((m = regex.exec(text)) !== null) {
            let [, d, desc, val] = m;
            desc = desc.trim();
            if (/SALDO TOTAL|SALDO ANTERIOR/i.test(desc)) { skipped++; continue; }

            const date = OFXDate.normalize(d);
            const amount = Num.parse(val);
            const type = amount >= 0 ? 'CREDIT' : 'DEBIT';

            let name = desc, checknum = '';
            const docMatch = desc.match(/(\d{2,3}\.\d{3}\.\d{3}\/\d{4}-\d{2}|\d{3}\.\d{3}\.\d{3}-\d{2})/);
            if (docMatch) { checknum = docMatch[1]; name = desc.replace(checknum, '').trim(); }

            LOG.inspect(cat, 'descrição', name);
            stmt.addTransaction(type, date, amount, name, '', checknum);
            count++;
        }
        LOG.success(cat, `Transações extraídas: ${count} (${skipped} linhas de saldo ignoradas)`);

        if (!count) LOG.warn(cat, 'Nenhuma transação extraída do PDF');
        if (stmt.transactions.length) {
            const dates = stmt.transactions.map(t => t.date).sort();
            stmt.balance.date = dates[dates.length - 1];
        }
        stmt.sanityCheck();
        return stmt;
    }
}
