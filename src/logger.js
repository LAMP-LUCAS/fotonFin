/* ============================================================================
 * 0. LOGGER ESTRUTURADO
 * Níveis: INFO, DEBUG, SUCCESS, WARN, ERROR, SECURITY, METRIC, TRACE
 * ==========================================================================*/
const LOG = (() => {
    const buffer = [];
    let enabled = true;

    function emit(level, color, icon, category, msg, data) {
        const now = new Date();
        const ts = now.toISOString();
        const time = ts.substring(11, 23);
        const entry = { ts, level, category, msg, data };
        buffer.push(entry);
        if (buffer.length > 5000) buffer.shift();
        if (!enabled) return;

        const badge = `color:${color};font-weight:700;background:${color}22;padding:1px 6px;border-radius:3px;font-size:11px;`;
        const cat = `color:#475569;font-weight:600;font-size:11px;`;
        const msgStyle = `color:#0f172a;font-size:12px;`;

        const parts = [`%c${icon} ${level}%c  %c[${time}] [${category}]%c  %c${msg}%c`];
        if (data !== undefined) {
            console.log(parts.join(''), badge, '', cat, '', msgStyle, '', data);
        } else {
            console.log(parts.join(''), badge, '', cat, '', msgStyle, '');
        }
    }

    const api = {
        info:    (c, m, d) => emit('INFO',    '#0ea5e9', 'ℹ️', c, m, d),
        debug:   (c, m, d) => emit('DEBUG',   '#a855f7', '🔧', c, m, d),
        success: (c, m, d) => emit('SUCCESS', '#10b981', '✅', c, m, d),
        warn:    (c, m, d) => emit('WARN',    '#f59e0b', '⚠️', c, m, d),
        error:   (c, m, d) => emit('ERROR',   '#ef4444', '❌', c, m, d),
        security:(c, m, d) => emit('SECURITY','#dc2626', '🛡️', c, m, d),
        metric:  (c, m, d) => emit('METRIC',  '#8b5cf6', '📊', c, m, d),
        trace:   (c, m, d) => emit('TRACE',   '#6366f1', '🔍', c, m, d),

        // Timing wrapper
        time(category, label, fn) {
            const start = performance.now();
            try {
                const r = fn();
                const ms = +(performance.now() - start).toFixed(2);
                api.metric(category, `${label} concluído em ${ms}ms`, { duration_ms: ms });
                return r;
            } catch (e) {
                const ms = +(performance.now() - start).toFixed(2);
                api.error(category, `${label} falhou após ${ms}ms: ${e.message}`, { duration_ms: ms, error: e.message });
                throw e;
            }
        },

        async timeAsync(category, label, fn) {
            const start = performance.now();
            try {
                const r = await fn();
                const ms = +(performance.now() - start).toFixed(2);
                api.metric(category, `${label} concluído em ${ms}ms`, { duration_ms: ms });
                return r;
            } catch (e) {
                const ms = +(performance.now() - start).toFixed(2);
                api.error(category, `${label} falhou após ${ms}ms: ${e.message}`, { duration_ms: ms, error: e.message });
                throw e;
            }
        },

        inspect(category, label, value) {
            const s = String(value ?? '');
            const suspicious = /<script|javascript:|\son\w+\s*=|data:text\/html|=HYPERLINK|@SUM\(|cmd\||\|\s*sh\b/i.test(s);
            if (suspicious) {
                api.security(category, `Conteúdo suspeito em "${label}"`, { label, preview: s.substring(0, 160) });
            }
            return value;
        },

        dump: () => buffer.slice(),
        clear: () => { buffer.length = 0; },
        setEnabled: v => { enabled = !!v; }
    };
    return api;
})();
window.LOG = LOG; // exposto para inspeção no console

// Handlers globais
window.addEventListener('error', e => LOG.error('GLOBAL', 'Erro não capturado', {
    message: e.message, file: e.filename, line: e.lineno, col: e.colno
}));
window.addEventListener('unhandledrejection', e => LOG.error('GLOBAL', 'Promise rejeitada', { reason: String(e.reason) }));
