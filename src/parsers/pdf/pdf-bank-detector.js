const PDFBankDetector = {
    normalize(text) {
        return String(text || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/\s+/g, ' ')
            .trim();
    },

    detect(input) {
        const text = this.normalize(typeof input === 'string' ? input : input?.text);
        if (!text) return 'IMAGE_ONLY';

        if (/SICOOB/.test(text) && (/SISBR/.test(text) || /HISTORICO DE MOVIMENTACAO/.test(text))) return '756';
        if (/EXTRATO OFX/.test(text) && /\b748\b/.test(text)) return '748';
        // OCR pode trocar "Data Mov." por "Lançamentos" e "Nr. Doc." por "Nr.Doc".
        // Exige o cabeçalho do extrato e pelo menos um sinal peculiar da Caixa.
        if (/EXTRATO POR PERIODO/.test(text) && (
            /DATA MOV\./.test(text) || /NR\.?\s*DOC\.?/.test(text) || /HISTORICO/.test(text)
            || /\bCAIXA\b/.test(text) || /SAC CAIXA/.test(text) || /ALO CAIXA/.test(text)
        )) return '104';
        if (/CONSULTAS\s*-\s*EXTRATO DE CONTA CORRENTE/.test(text) && /DT\. BALANCETE/.test(text) && /VALOR R\$/.test(text)) return '001';

        const itauSignals = [
            /ITAU UNIBANCO|ITA[UÚ]/.test(text),
            /03\.805\.880\/0001-61/.test(text),
            /SALDO TOTAL DISPONIVEL DIA/.test(text),
            /LANCAMENTOS DO PERIODO/.test(text),
            /SALDO TOTAL.{0,200}?R\$\s*[\d.,]+/.test(text)
        ].filter(Boolean).length;
        return itauSignals >= 2 ? '341' : null;
    }
};
