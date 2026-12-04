class OFXParser {
    /** Códigos bancários OFX chegam como "0341", "001" ou "341"; padroniza em 3 dígitos. */
    static normalizeBankId(raw) {
        const digits = String(raw == null ? '' : raw).replace(/\D/g, '');
        if (!digits) return '';
        return digits.length > 3 ? digits.replace(/^0+(?=\d{3})/, '').slice(-3) : digits.padStart(3, '0');
    }

    /** Remove cabeçalho SGML e fecha tags-folha para virar XML válido. */
    static sgmlToXml(text, cat) {
        const ofxStart = text.search(/<OFX>/i);
        if (ofxStart < 0) throw new Error('Arquivo não contém tag <OFX>');
        let xml = text.substring(ofxStart);
        xml = xml.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

        const leafTags = [
            'TRNTYPE','DTPOSTED','DTUSER','DTAVAIL','TRNAMT','FITID','CHECKNUM','NAME','MEMO',
            'CURSYM','CURDEF','BANKID','BRANCHID','ACCTID','ACCTTYPE','ACCTKEY','BALAMT',
            'DTASOF','DTSTART','DTEND','CODE','SEVERITY','TRNUID','DTSERVER','LANGUAGE','ORG','FID'
        ];

        let closed = 0;
        for (const tag of leafTags) {
            const esc = tag.replace(/\./g, '\\.');
            const re = new RegExp(`<${esc}>([^<]*?)(?=<(?!\\/${esc}>))`, 'g');
            xml = xml.replace(re, (_, inner) => { closed++; return `<${tag}>${inner.trim()}</${tag}>`; });
        }
        LOG.debug(cat, `SGML→XML: ${closed} tags-folha fechadas`);
        return xml;
    }

    static parse(text) {
        const cat = 'PARSE-OFX';
        LOG.info(cat, 'Iniciando parse OFX', { size: text.length, preview: text.substring(0, 120) });

        if (typeof DOMParser === 'undefined') throw new Error('DOMParser indisponível.');

        const isXml = /<\?xml/i.test(text);
        LOG.debug(cat, `Formato detectado: ${isXml ? 'XML (OFX 2.x)' : 'SGML (OFX 1.x)'}`);

        const stmt = new StandardStatement();
        stmt.meta.format = 'OFX (Padrão)';

        // Tentar via DOMParser com normalização
        let parseText = isXml ? text : this.sgmlToXml(text, cat);
        let doc = new DOMParser().parseFromString(parseText, 'text/xml');
        const err = doc.getElementsByTagName('parsererror').length > 0;
        if (err) {
            LOG.warn(cat, 'DOMParser falhou — usando fallback regex');
            return this.parseWithRegex(text, stmt, cat);
        }

        const getTag = (el, tag) => el.getElementsByTagName(tag)[0]?.textContent || '';

        // Conta
        const acctEl = doc.getElementsByTagName('BANKACCTFROM')[0];
        if (acctEl) {
            stmt.meta.bankId = this.normalizeBankId(getTag(acctEl, 'BANKID'));
            stmt.meta.acctId = getTag(acctEl, 'ACCTID');
            stmt.meta.acctType = getTag(acctEl, 'ACCTTYPE') || 'CHECKING';
            LOG.success(cat, 'Conta extraída', { banco: stmt.meta.bankId, conta: stmt.meta.acctId });
        } else {
            LOG.warn(cat, 'BANKACCTFROM ausente');
        }

        // Saldo
        const balEl = doc.getElementsByTagName('LEDGERBAL')[0];
        if (balEl) {
            const rawBalance = getTag(balEl, 'BALAMT');
            const balance = Num.parse(rawBalance);
            if (Number.isFinite(balance)) {
                stmt.balance.amount = balance;
                stmt.balance.isKnown = true;
            } else {
                stmt.addIssue('INVALID_BALANCE_AMOUNT', 'Saldo final ausente ou inválido');
            }
            const rawBalanceDate = getTag(balEl, 'DTASOF');
            if (rawBalanceDate) stmt.balance.date = OFXDate.normalize(rawBalanceDate);
            LOG.info(cat, 'Saldo processado', {
                saldoConhecido: stmt.balance.isKnown,
                dataConhecida: Boolean(stmt.balance.date)
            });
        } else {
            stmt.addIssue('MISSING_LEDGER_BALANCE', 'Bloco LEDGERBAL ausente');
        }

        // Transações
        const trns = doc.getElementsByTagName('STMTTRN');
        LOG.debug(cat, `Blocos STMTTRN: ${trns.length}`);
        let idx = 0;
        const samples = [];
        for (const trn of trns) {
            idx++;
            const rawAmount = getTag(trn, 'TRNAMT');
            const rawType = (getTag(trn, 'TRNTYPE') || 'DEBIT').toUpperCase();
            const rawDate = getTag(trn, 'DTPOSTED');

            if (idx <= 3) {
                samples.push({
                    idx,
                    TRNTYPE: rawType,
                    DTPOSTED_raw: rawDate,
                    TRNAMT_raw: rawAmount,
                    TRNAMT_parsed: Num.parse(rawAmount),
                    NAME: getTag(trn, 'NAME')?.substring(0, 40)
                });
            }

            const amt = Num.parse(rawAmount);
            const type = (rawType === 'CREDIT' || amt > 0) ? 'CREDIT' : 'DEBIT';

            const name = getTag(trn, 'NAME');
            LOG.inspect(cat, 'NAME', name);

            stmt.addTransaction(
                type, OFXDate.normalize(rawDate), amt,
                name,
                getTag(trn, 'MEMO'),
                getTag(trn, 'CHECKNUM'),
                getTag(trn, 'FITID') || null  // CORREÇÃO: preserva FITID original
            );
        }
        if (samples.length) LOG.trace(cat, 'Amostra de transações parseadas', samples);
        LOG.success(cat, `Transações extraídas: ${stmt.transactions.length}`);
        return stmt;
    }

    static parseWithRegex(text, stmt, cat) {
        const getTag = (tag, block = text) => {
            const m = block.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i'));
            return m ? m[1].trim() : '';
        };

        stmt.meta.bankId = this.normalizeBankId(getTag('BANKID'));
        stmt.meta.acctId = getTag('ACCTID');
        stmt.meta.acctType = getTag('ACCTTYPE') || 'CHECKING';

        const ledger = text.match(/<LEDGERBAL>([\s\S]*?)<\/LEDGERBAL>/i);
        if (ledger) {
            const b = ledger[1];
            const amt = b.match(/<BALAMT>([^<\r\n]+)/i);
            const dt = b.match(/<DTASOF>([^<\r\n]+)/i);
            if (amt) {
                const balance = Num.parse(amt[1]);
                if (Number.isFinite(balance)) {
                    stmt.balance.amount = balance;
                    stmt.balance.isKnown = true;
                } else {
                    stmt.addIssue('INVALID_BALANCE_AMOUNT', 'Saldo final ausente ou inválido');
                }
            } else {
                stmt.addIssue('INVALID_BALANCE_AMOUNT', 'Saldo final ausente ou inválido');
            }
            if (dt) stmt.balance.date = OFXDate.normalize(dt[1]);
            else stmt.addIssue('MISSING_BALANCE_DATE', 'Data do saldo final ausente');
        } else {
            stmt.addIssue('MISSING_LEDGER_BALANCE', 'Bloco LEDGERBAL ausente');
        }

        const blocks = text.split(/<STMTTRN>/i).slice(1);
        LOG.debug(cat, `Fallback regex: ${blocks.length} blocos STMTTRN`);
        let idx = 0;
        const samples = [];
        for (const block of blocks) {
            idx++;
            const rawAmount = getTag('TRNAMT', block);
            const rawType = (getTag('TRNTYPE', block) || 'DEBIT').toUpperCase();
            const rawDate = getTag('DTPOSTED', block);

            if (idx <= 3) {
                samples.push({
                    idx,
                    TRNTYPE: rawType,
                    DTPOSTED_raw: rawDate,
                    TRNAMT_raw: rawAmount,
                    TRNAMT_parsed: Num.parse(rawAmount),
                    NAME: getTag('NAME', block)?.substring(0, 40)
                });
            }

            const amt = Num.parse(rawAmount);
            const type = (rawType === 'CREDIT' || amt > 0) ? 'CREDIT' : 'DEBIT';
            stmt.addTransaction(
                type, OFXDate.normalize(rawDate), amt,
                getTag('NAME', block), getTag('MEMO', block),
                getTag('CHECKNUM', block), getTag('FITID', block) || null
            );
        }
        if (samples.length) LOG.trace(cat, 'Amostra de transações parseadas (fallback)', samples);
        LOG.success(cat, `Transações extraídas (fallback): ${stmt.transactions.length}`);
        return stmt;
    }
}
