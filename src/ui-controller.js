(function () {
    const cat = 'UI';
    let currentFile = null, currentStatement = null;
    let filteredData = [];
    let sortState = { column: 'date', direction: 'desc' };

    const $ = id => document.getElementById(id);
    const appContainer = $('appContainer');
    const tableBody = $('tableBody');

    // --- Verificação de dependências/capacidades ---
    function refreshCapabilities() {
        const deps = {
            pdfjsLib: typeof pdfjsLib !== 'undefined',
            Chart: typeof Chart !== 'undefined',
            jspdf: typeof window.jspdf !== 'undefined',
            Tesseract: typeof Tesseract !== 'undefined' || !!window.__ETL_TESSERACT_OPTIONS__
        };
        const missing = Object.entries(deps).filter(([, ok]) => !ok).map(([name]) => name);
        const pdfPending = !deps.pdfjsLib && !!window.__ETL_PDF_READY__ && !window.__ETL_PDF_LOAD_ERROR__;
        LOG.info('INIT', 'Verificação de capacidades', { ...deps, missing, pdfPending, cdnErrors: window.__cdnErrors || [] });

        const banner = $('cdnBanner');
        if (!missing.length) {
            banner.style.display = 'none';
            return deps;
        }

        const actionable = missing.filter(name => name !== 'Tesseract');
        if (pdfPending && actionable.length === 1 && actionable[0] === 'pdfjsLib') {
            banner.style.display = 'block';
            banner.textContent = '⏳ Carregando PDF.js... Importação de OFX já está disponível.';
            return deps;
        }

        banner.style.display = 'block';
        const labels = {
            pdfjsLib: 'PDF',
            Chart: 'dashboard/gráficos',
            jspdf: 'exportação PDF',
            Tesseract: 'OCR'
        };
        const human = missing.map(name => labels[name] || name).join(', ');
        banner.textContent = `⚠️ Alguns recursos estão indisponíveis: ${human}. A interface continua utilizável; funções afetadas serão desabilitadas ou avisadas.`;
        return deps;
    }
    refreshCapabilities();
    window.addEventListener('etl:deps-ready', () => refreshCapabilities());

    // --- OCR mode / consent ---
    const ocrModeSelect = $('ocrMode');
    function getOcrMode() {
        const mode = ocrModeSelect ? ocrModeSelect.value : 'prompt';
        return ['local', 'online', 'prompt'].includes(mode) ? mode : 'prompt';
    }
    function syncOcrModeUi() {
        if (!ocrModeSelect) return;
        const stored = (typeof PDFOCRService !== 'undefined' && PDFOCRService.getMode) ? PDFOCRService.getMode() : 'prompt';
        ocrModeSelect.value = stored;
    }
    syncOcrModeUi();
    if (ocrModeSelect) {
        ocrModeSelect.addEventListener('change', () => {
            if (typeof PDFOCRService !== 'undefined' && PDFOCRService.setMode) {
                PDFOCRService.setMode(getOcrMode());
            }
            LOG.info('OCR', 'Modo de OCR atualizado', { mode: getOcrMode() });
        });
    }
    async function confirmOcrDownload({ mode, source }) {
        const effectiveMode = mode || getOcrMode();
        const msg = effectiveMode === 'local'
            ? 'OCR local/embutido não está disponível neste build. Nenhum download será feito automaticamente. Deseja cancelar? (OK = cancelar, Cancelar = voltar)'
            : 'Este PDF precisa de OCR. O mecanismo/modelo de OCR será baixado da CDN apenas com sua autorização. Deseja autorizar o download agora?';
        // For local mode unavailable, we should not download. Return false.
        if (effectiveMode === 'local') {
            window.alert('OCR local/embutido não está disponível. Selecione modo Online para autorizar download da CDN, ou use o build offline.');
            LOG.warn('OCR', 'OCR local indisponível; download não autorizado', { mode: effectiveMode, source });
            return false;
        }
        const ok = window.confirm(msg + '\n\nOrigem: ' + (source || 'cdn') + '\nModo: ' + effectiveMode);
        LOG.warn('OCR', 'Confirmação de download de OCR', { accepted: ok, mode: effectiveMode, source });
        return ok;
    }

    // --- Drag & drop ---
    $('dropZone').addEventListener('dragover', e => { e.preventDefault(); $('dropZone').classList.add('drag-over'); });
    $('dropZone').addEventListener('dragleave', () => $('dropZone').classList.remove('drag-over'));
    $('dropZone').addEventListener('drop', e => {
        e.preventDefault(); $('dropZone').classList.remove('drag-over');
        if (e.dataTransfer.files.length) {
            LOG.debug('EVENT', 'Arquivo arrastado', { name: e.dataTransfer.files[0].name });
            selectFile(e.dataTransfer.files[0]);
        }
    });
    $('fileInput').addEventListener('change', e => {
        if (e.target.files.length) { LOG.debug('EVENT', 'Arquivo via input', { name: e.target.files[0].name }); selectFile(e.target.files[0]); }
    });

    // CORREÇÃO: reset completo em selectFile
    function isSupportedFile(file) {
        return /\.(ofx|pdf)$/i.test(file?.name || '');
    }

    function selectFile(file) {
        if (!file) return;
        LOG.info(cat, 'Arquivo selecionado', { name: file.name, size: file.size, type: file.type });
        currentFile = file;
        currentStatement = null;
        $('btnConfirmReview').style.display = 'none';
        $('btnExportOfx').title = '';
        $('btnToggleDashboard').title = '';
        filteredData = [];
        $('fileName').textContent = file.name;
        $('dataPanel').style.display = 'none';
        $('filtersBar').style.display = 'none';
        ['fSearch','fType','fDateFrom','fDateTo','fName','fDoc'].forEach(id => $(id).value = '');
        ['btnExportCsv','btnExportPdf','btnExportOfx','btnToggleDashboard'].forEach(id => $(id).disabled = true);

        if (!isSupportedFile(file)) {
            $('btnProcess').disabled = true;
            $('statusText').textContent = '❌ Formato não suportado. Use .ofx ou .pdf.';
            tableBody.innerHTML = `<tr><td colspan="5" class="empty-state" style="color:var(--danger);">❌ Formato não suportado. Use .ofx ou .pdf.</td></tr>`;
            LOG.warn(cat, 'Arquivo com extensão não suportada', { name: file.name });
            return;
        }

        $('btnProcess').disabled = false;
        tableBody.innerHTML = `<tr><td colspan="5" class="empty-state"><span class="icon">⏳</span>Clique em Executar ETL para processar</td></tr>`;
        $('statusText').textContent = 'Arquivo carregado. Pronto para processar.';
        $('statusCount').textContent = '0 transações';
    }

    // --- Processar ---
    $('btnProcess').addEventListener('click', async () => {
        if (!currentFile) { LOG.warn(cat, 'Processar clicado sem arquivo'); return; }
        const original = $('btnProcess').innerHTML;
        $('btnProcess').disabled = true;
        $('btnProcess').innerHTML = '⏳ Processando...';
        $('statusText').textContent = 'Executando ETL...';
        LOG.info(cat, 'Iniciando processamento');

        try {
            currentStatement = await ETLOrchestrator.processFile(currentFile, event => {
                if (event.status === 'recognizing text') {
                    $('statusText').textContent = `Executando OCR (${Math.round((event.progress || 0) * 100)}%)...`;
                }
            }, {
                ocrMode: getOcrMode(),
                confirmOcrDownload
            });

            // Popular UI
            $('lblFormat').textContent = currentStatement.meta.format;
            $('lblBank').textContent = currentStatement.meta.bankId;
            $('lblAcct').textContent = currentStatement.meta.acctId || '—';
            $('lblBalance').textContent = currentStatement.balance.isKnown
                ? Utils.formatBR(currentStatement.balance.amount)
                : 'Não identificado';
            $('lblCount').textContent = currentStatement.transactions.length;

            $('dataPanel').style.display = 'block';
            $('filtersBar').style.display = 'flex';
            filteredData = [...currentStatement.transactions];

            applyFiltersAndRender();
            const needsReview = currentStatement.validation?.status === 'review';
            $('statusText').textContent = needsReview
                ? `⚠️ Revise os dados antes de exportar: ${currentStatement.validation.warnings.map(warning => warning.message).join('; ')}`
                : '✅ Processamento concluído com sucesso!';
            $('btnConfirmReview').style.display = needsReview ? 'inline-flex' : 'none';
            ['btnExportCsv','btnExportPdf','btnExportOfx','btnToggleDashboard'].forEach(id => {
                const requiresBalance = id === 'btnExportOfx' || id === 'btnToggleDashboard';
                $(id).disabled = needsReview || (requiresBalance && !currentStatement.balance.isKnown);
            });
            $('btnExportOfx').title = currentStatement.balance.isKnown
                ? ''
                : 'OFX indisponível: saldo final não identificado.';
            $('btnToggleDashboard').title = currentStatement.balance.isKnown
                ? ''
                : 'Dashboard indisponível: saldo final não identificado.';
            const logResult = {
                transacoes: currentStatement.transactions.length,
                formato: currentStatement.meta.format,
                validacao: currentStatement.validation?.status
            };
            if (needsReview) LOG.warn(cat, 'Processamento concluído aguardando revisão', logResult);
            else LOG.success(cat, 'Processamento finalizado', logResult);
        } catch (err) {
            LOG.error(cat, `Falha no ETL: ${err.message}`, { stack: err.stack });
            $('statusText').textContent = `❌ Erro: ${err.message}`;
            $('dataPanel').style.display = 'none';
            $('filtersBar').style.display = 'none';
            tableBody.innerHTML = `<tr><td colspan="5" class="empty-state" style="color:var(--danger);">❌ ${Utils.escapeHtml(err.message)}</td></tr>`;
        } finally {
            $('btnProcess').disabled = false;
            $('btnProcess').innerHTML = original;
        }
    });

    $('btnConfirmReview').addEventListener('click', () => {
        if (!currentStatement || currentStatement.validation?.status !== 'review') return;
        currentStatement.reviewConfirmed = true;
        $('btnConfirmReview').style.display = 'none';
        ['btnExportCsv','btnExportPdf','btnExportOfx','btnToggleDashboard'].forEach(id => {
            const requiresBalance = id === 'btnExportOfx' || id === 'btnToggleDashboard';
            $(id).disabled = requiresBalance && !currentStatement.balance.isKnown;
        });
        $('statusText').textContent = currentStatement.balance.isKnown
            ? '✅ Revisão confirmada. Exportações liberadas.'
            : '✅ Revisão confirmada. CSV/PDF liberados; OFX e dashboard exigem saldo final identificado.';
        LOG.warn(cat, 'Usuário confirmou revisão manual do extrato', {
            transacoes: currentStatement.transactions.length,
            origem: currentStatement.meta.extractionSource || currentStatement.meta.format
        });
    });

    // --- Filtros (com debounce) ---
    const debouncedApply = Utils.debounce(applyFiltersAndRender, 200);
    ['fSearch','fDateFrom','fDateTo','fName','fDoc'].forEach(id => {
        $(id).addEventListener('input', () => {
            LOG.trace('FILTER', `Alterado ${id} = "${$(id).value}"`);
            debouncedApply();
        });
    });
    // CORREÇÃO: select usa 'change'
    $('fType').addEventListener('change', () => {
        LOG.trace('FILTER', `Tipo = "${$('fType').value}"`);
        applyFiltersAndRender();
    });

    $('btnClearFilters').addEventListener('click', () => {
        LOG.info('FILTER', 'Limpando todos os filtros');
        ['fSearch','fType','fDateFrom','fDateTo','fName','fDoc'].forEach(id => $(id).value = '');
        applyFiltersAndRender();
    });

    function applyFiltersAndRender() {
        if (!currentStatement) return;
        const t0 = performance.now();

        const s = $('fSearch').value.toLowerCase().trim();
        const type = $('fType').value;
        const from = $('fDateFrom').value;
        const to = $('fDateTo').value;
        const name = $('fName').value.toLowerCase().trim();
        const doc = $('fDoc').value.toLowerCase().trim();

        filteredData = currentStatement.transactions.filter(t => {
            const tDate = `${t.date.substring(0,4)}-${t.date.substring(4,6)}-${t.date.substring(6,8)}`;
            if (type && t.type !== type) return false;
            if (from && tDate < from) return false;
            if (to && tDate > to) return false;
            if (name && !t.name.toLowerCase().includes(name)) return false;
            if (doc && !(t.checknum || '').toLowerCase().includes(doc)) return false;
            if (s) {
                const hay = `${t.type} ${t.date} ${t.name} ${t.memo} ${t.checknum} ${t.amount}`.toLowerCase();
                if (!hay.includes(s)) return false;
            }
            return true;
        });

        LOG.debug('FILTER', 'Filtros aplicados', {
            total: currentStatement.transactions.length,
            filtrado: filteredData.length,
            filtros_ativos: [s && 'search', type && 'type', from && 'from', to && 'to', name && 'name', doc && 'doc'].filter(Boolean)
        });

        sortData();
        renderTable();
        updateSortUI(); // CORREÇÃO: aplica indicador já no primeiro render
        renderDashboard();
        $('statusCount').textContent = `${filteredData.length} de ${currentStatement.transactions.length}`;
        LOG.metric('FILTER', 'Render concluído', { duration_ms: +(performance.now() - t0).toFixed(2) });
    }

    // --- Ordenação ---
    document.querySelectorAll('th[data-sort]').forEach(th => {
        th.addEventListener('click', () => {
            const col = th.dataset.sort;
            if (sortState.column === col) sortState.direction = sortState.direction === 'asc' ? 'desc' : 'asc';
            else sortState = { column: col, direction: 'asc' };
            LOG.debug('SORT', `Coluna=${col} direção=${sortState.direction}`);
            sortData(); renderTable(); updateSortUI();
        });
    });

    function updateSortUI() {
        document.querySelectorAll('th[data-sort]').forEach(th => {
            th.classList.remove('sort-asc', 'sort-desc');
            if (th.dataset.sort === sortState.column) th.classList.add(sortState.direction === 'asc' ? 'sort-asc' : 'sort-desc');
        });
    }

    function sortData() {
        // CORREÇÃO: opera em nova cópia para não corromper filteredData
        const arr = [...filteredData];
        arr.sort((a, b) => {
            let va = a[sortState.column], vb = b[sortState.column];
            if (sortState.column === 'amount') { va = parseFloat(va); vb = parseFloat(vb); }
            if (va < vb) return sortState.direction === 'asc' ? -1 : 1;
            if (va > vb) return sortState.direction === 'asc' ? 1 : -1;
            return 0;
        });
        filteredData.length = 0;
        filteredData.push(...arr);
    }

    // --- Tabela (XSS-safe) ---
    function renderTable() {
        if (!filteredData.length) {
            tableBody.innerHTML = `<tr><td colspan="5" class="empty-state"><span class="icon">🔍</span>Nenhuma transação corresponde aos filtros.</td></tr>`;
            return;
        }
        let html = '';
        filteredData.forEach(t => {
            // Inspeção de segurança
            LOG.inspect('RENDER', 'name', t.name);
            LOG.inspect('RENDER', 'memo', t.memo);
            LOG.inspect('RENDER', 'checknum', t.checknum);

            const cls = parseFloat(t.amount) >= 0 ? 'positive' : 'negative';
            const typeLabel = t.type === 'CREDIT' ? 'Entrada' : 'Saída';
            const typeClass = t.type === 'CREDIT' ? 'type-CREDIT' : 'type-DEBIT';

            html += `<tr>
                <td><span class="type-badge ${typeClass}">${typeLabel}</span></td>
                <td>${Utils.escapeHtml(Utils.dateBR(t.date))}</td>
                <td>${Utils.escapeHtml(t.name)}${t.memo ? ` <small style="color:var(--text-muted);">(${Utils.escapeHtml(t.memo)})</small>` : ''}</td>
                <td>${Utils.escapeHtml(t.checknum || '—')}</td>
                <td class="amount ${cls}">${Utils.formatBR(t.amount)}</td>
            </tr>`;
        });
        tableBody.innerHTML = html;
        LOG.debug('RENDER', `Tabela renderizada com ${filteredData.length} linhas`);
    }

    // --- Dashboard ---
    function renderDashboard() {
        if (!currentStatement) return;
        if (typeof DashboardView !== 'undefined' && DashboardView.render) {
            DashboardView.render({ appContainer, filteredData, currentStatement });
            return;
        }
        LOG.warn('DASHBOARD', 'DashboardView indisponível');
    }

    $('btnToggleDashboard').addEventListener('click', () => {
        appContainer.classList.toggle('dashboard-open');
        const open = appContainer.classList.contains('dashboard-open');
        LOG.info('DASHBOARD', `Dashboard ${open ? 'aberto' : 'fechado'}`);
        if (open) renderDashboard();
        setTimeout(() => { if (typeof DashboardView !== 'undefined') DashboardView.resizeAll(); }, 400);
    });
    $('btnCloseDashboard').addEventListener('click', () => {
        appContainer.classList.remove('dashboard-open');
        LOG.info('DASHBOARD', 'Dashboard fechado');
        setTimeout(() => { if (typeof DashboardView !== 'undefined') DashboardView.resizeAll(); }, 400);
    });

    // --- Exports ---
    function setStatus(msg) { $('statusText').textContent = msg; }

    $('btnExportCsv').addEventListener('click', () => {
        if (!filteredData.length) { LOG.warn('EXPORT-CSV', 'Sem dados'); setStatus('⚠️ Não há dados para exportar.'); return; }
        try {
            const header = ['Data', 'Tipo', 'Descricao', 'CPF_CNPJ', 'Valor'].map(col => Utils.csvEscape(col)).join(';');
            const rows = filteredData.map(t => [
                Utils.dateBR(t.date),
                t.type,
                t.name + (t.memo ? ` - ${t.memo}` : ''),
                t.checknum,
                t.amount
            ].map(col => Utils.csvEscape(col)).join(';'));
            const csv = '\uFEFF' + [header, ...rows].join('\n');
            const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = 'extrato.csv';
            a.click();
            LOG.success('EXPORT-CSV', 'CSV gerado', { bytes: blob.size });
            setStatus('✅ CSV exportado com sucesso.');
        } catch (e) {
            LOG.error('EXPORT-CSV', 'Falha ao gerar CSV', { error: e.message });
            setStatus(`❌ Falha ao exportar CSV: ${e.message}`);
        }
    });

    $('btnExportPdf').addEventListener('click', () => {
        if (!currentStatement) return;
        if (!filteredData.length) { LOG.warn('EXPORT-PDF', 'Sem transações'); setStatus('⚠️ Não há dados para exportar.'); return; }
        if (typeof window.jspdf === 'undefined') {
            setStatus('❌ Exportação PDF indisponível: jsPDF não carregado.');
            return;
        }
        try {
            StandardPDFExporter.generate(currentStatement, filteredData);
            setStatus('✅ PDF exportado com sucesso.');
        } catch (e) {
            LOG.error('EXPORT-PDF', 'Falha ao gerar PDF', { error: e.message });
            setStatus(`❌ Falha ao exportar PDF: ${e.message}`);
        }
    });

    $('btnExportOfx').addEventListener('click', () => {
        if (!currentStatement) return;
        if (!filteredData.length) { LOG.warn('EXPORT-OFX', 'Sem transações'); setStatus('⚠️ Não há dados para exportar.'); return; }
        try {
            const ofx = OFXExporter.generate(currentStatement, filteredData);
            if (!ofx) return;
            const blob = new Blob([ofx], { type: 'text/plain;charset=utf-8;' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = 'extrato_ofx.ofx';
            a.click();
            LOG.success('EXPORT-OFX', 'OFX gerado', { bytes: blob.size });
            setStatus('✅ OFX exportado com sucesso.');
        } catch (e) {
            LOG.error('EXPORT-OFX', 'Falha ao gerar OFX', { error: e.message });
            setStatus(`❌ Falha ao exportar OFX: ${e.message}`);
        }
    });

    LOG.success('INIT', 'UI Controller inicializada');
})();
