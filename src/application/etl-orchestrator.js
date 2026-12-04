class ETLOrchestrator {
    static async processFile(file, onProgress = () => {}, options = {}) {
        const cat = 'ORCHESTRATOR';
        const t0 = performance.now();
        LOG.info(cat, 'Iniciando ETL', { file: file.name, size: file.size, type: file.type });
        const name = file.name.toLowerCase();

        if (name.endsWith('.ofx')) {
            const buffer = await file.arrayBuffer();
            const decoded = OFXEncoding.detectAndDecode(buffer);
            LOG.info(cat, 'OFX decodificado', { decoder: decoded.decoder });
            const statement = OFXParser.parse(decoded.text);
            if (decoded.ok === false) {
                statement.addWarning('OFX_DECODE_FALLBACK', `Decode não-fatal (${decoded.decoder}); caracteres podem estar corrompidos`);
            }
            return this.validate(statement, cat, t0);
        }

        if (!name.endsWith('.pdf')) {
            LOG.error(cat, 'Extensão não suportada', { name: file.name });
            throw new Error('Formato não suportado. Use .ofx ou .pdf.');
        }
        await this.ensurePdfJs();
        const buffer = await file.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
        const extracted = await PDFTextExtractor.extract(pdf);
        const pagesWithoutText = extracted.pages
            .filter(page => page.text.trim().length < 40)
            .map(page => page.page);
        let documentText = extracted;

        if (pagesWithoutText.length) {
            LOG.info(cat, 'Páginas com pouco texto extraível; iniciando OCR local', { pages: pagesWithoutText });
            const ocrMode = options.ocrMode || (typeof PDFOCRService !== 'undefined' && PDFOCRService.getMode ? PDFOCRService.getMode() : 'prompt');
            const ocr = await PDFOCRService.extract(pdf, onProgress, pagesWithoutText, {
                mode: ocrMode,
                confirmDownload: options.confirmOcrDownload
            });
            const ocrPages = new Map(ocr.pages.map(page => [page.page, page]));
            const pages = extracted.pages.map(page => ocrPages.get(page.page) || page);
            documentText = {
                numPages: extracted.numPages,
                pages,
                lines: pages.flatMap(page => page.lines),
                text: pages.map(page => page.text).join('\n'),
                source: extracted.pages.some(page => page.text.trim()) ? 'text+ocr' : 'ocr',
                confidence: ocr.confidence
            };
            if (ocr.confidence < 70) {
                throw new Error(`OCR com confiança baixa (${ocr.confidence.toFixed(1)}%). Revise o PDF ou use um arquivo pesquisável.`);
            }
            LOG.info(cat, 'OCR local concluído', {
                pages: ocr.pages.length,
                confidence: +ocr.confidence.toFixed(1)
            });
        }

        const bankId = PDFBankDetector.detect(documentText);
        LOG.info(cat, 'Banco detectado pelo conteúdo do PDF', {
            bankId,
            source: documentText.source,
            confidence: documentText.confidence ?? null
        });
        if (!bankId || bankId === 'IMAGE_ONLY') {
            throw new Error('PDF não reconhecido. Verifique se o documento contém texto e um layout bancário suportado.');
        }

        let statement;
        switch (bankId) {
            case '341':
                statement = await ItauPDFParser.parse(file, pdf, documentText);
                break;
            case '001':
                statement = BancoBrasilPDFParser.parseText(documentText);
                break;
            case '104':
                statement = CaixaPDFParser.parseText(documentText);
                break;
            case '756':
                statement = SicoobPDFParser.parseText(documentText);
                break;
            case '748':
                statement = SicrediOFXPDFParser.parseText(documentText);
                break;
            default:
                throw new Error(`Parser não disponível para o banco ${bankId}.`);
        }

        statement.meta.extractionSource = documentText.source;
        if (Number.isFinite(documentText.confidence)) {
            statement.meta.ocrConfidence = documentText.confidence;
        }
        return this.validate(statement, cat, t0);
    }

    static async ensurePdfJs() {
        if (typeof PDFRuntime !== 'undefined' && PDFRuntime.ensurePdfJs) {
            return PDFRuntime.ensurePdfJs();
        }
        if (typeof pdfjsLib === 'undefined' && window.__ETL_PDF_READY__) {
            await window.__ETL_PDF_READY__;
        }
        if (typeof pdfjsLib === 'undefined') {
            throw new Error('PDF.js indisponível. Verifique sua conexão ou use a versão offline.');
        }
        return pdfjsLib;
    }

    static validate(statement, category, startedAt) {
        statement.validation = statement.sanityCheck();
        if (statement.meta.extractionSource?.includes('ocr')) {
            const warning = {
                code: 'OCR_REQUIRES_REVIEW',
                message: 'Dados extraídos por OCR; confira datas, valores e descrições antes de exportar'
            };
            // Registrar também no statement: ferramentas e UI inspecionam
            // statement.warnings, não apenas validation.warnings.
            statement.addWarning(warning.code, warning.message);
            statement.validation.warnings.push(warning);
            statement.validation.status = 'review';
        }

        LOG.metric(category, 'ETL concluído', {
            duration_ms: +(performance.now() - startedAt).toFixed(2),
            transacoes: statement.transactions.length,
            validation: statement.validation.status
        });
        if (!statement.validation.ok) {
            const reasons = statement.validation.errors.map(issue => issue.message).join('; ');
            throw new Error(`Extrato rejeitado pela validação: ${reasons}`);
        }
        return statement;
    }
}
