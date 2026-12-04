/* ============================================================================
 * 1. UTILITÁRIOS
 * ==========================================================================*/
const Utils = {
    escapeHtml(s) {
        if (s == null) return '';
        return String(s)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    },

    csvEscape(value, category = 'EXPORT-CSV') {
        if (value == null) return '';
        let s = String(value);
        // Neutraliza injeção de fórmula (Excel/LibreOffice), mas não corrompe
        // valores numéricos legítimos (ex.: "-20.00" precisa continuar número).
        const probe = s.trimStart();
        if (/^[=+\-@\t\r]/.test(probe) && !Number.isFinite(Number(probe))) {
            LOG.security(category, 'Possível injeção de fórmula neutralizada', { preview: s.substring(0, 100) });
            s = "'" + s;
        }
        // Escapa separador e quebras
        if (/[";\n\r]/.test(s)) {
            s = '"' + s.replace(/"/g, '""') + '"';
        }
        return s;
    },

    debounce(fn, delay) {
        let t;
        return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
    },

    formatBR(n) {
        const num = Number(n);
        if (!Number.isFinite(num)) return 'R$ 0,00';
        return 'R$ ' + num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    },

    dateBR(yyyymmdd) {
        if (!yyyymmdd || yyyymmdd.length < 8) return '';
        return `${yyyymmdd.substring(6,8)}/${yyyymmdd.substring(4,6)}/${yyyymmdd.substring(0,4)}`;
    }
};
/* ---------- Num: parser numérico universal ---------- */
const Num = {
    parse(raw) {
        if (typeof raw === 'number') return Number.isFinite(raw) ? raw : NaN;
        if (raw == null) return NaN;

        let value = String(raw).replace(/\u00A0/g, ' ').trim();
        if (/^R\$\s*/i.test(value)) value = value.replace(/^R\$\s*/i, '');
        value = value.replace(/\s+/g, '');
        if (!value) return NaN;

        const sign = /^[+-]/.test(value) ? value[0] : '';
        if (sign) value = value.slice(1);

        if (value.includes(',') && value.includes('.')) {
            if (/^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(value)) {
                value = value.replace(/\./g, '').replace(',', '.');
            } else if (/^\d{1,3}(?:,\d{3})+\.\d{1,2}$/.test(value)) {
                value = value.replace(/,/g, '');
            } else {
                return NaN;
            }
        } else if (value.includes(',')) {
            if (/^\d+,\d{1,2}$/.test(value)) {
                value = value.replace(',', '.');
            } else if (/^\d{1,3}(?:,\d{3})+$/.test(value)) {
                value = value.replace(/,/g, '');
            } else {
                return NaN;
            }
        } else if (value.includes('.')) {
            if (/^\d{1,3}(?:\.\d{3})+$/.test(value)) {
                value = value.replace(/\./g, '');
            } else if (/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) {
                value = value.startsWith('.') ? `0${value}` : value;
            } else {
                return NaN;
            }
        } else if (!/^\d+$/.test(value)) {
            return NaN;
        }

        const amount = Number(`${sign}${value}`);
        return Number.isFinite(amount) ? amount : NaN;
    }
};

const BankAmount = {
    parse(raw) {
        if (raw == null) return NaN;
        const value = String(raw).trim();
        const suffix = value.match(/([CD])$/i)?.[1]?.toUpperCase();
        const amount = Num.parse(suffix ? value.slice(0, -1) : value);
        if (!Number.isFinite(amount)) return NaN;
        if (suffix === 'D') return -Math.abs(amount);
        if (suffix === 'C') return Math.abs(amount);
        return amount;
    }
};

/* ---------- OFXDate: normalização de datas ---------- */
const OFXDate = {
    /** Normalize OFX dates and Brazilian statement dates to the internal date shape. */
    normalize(raw) {
        if (!raw) return '';
        const value = String(raw).replace(/\[.*$/, '').trim();
        let match = value.match(/^(\d{4})(\d{2})(\d{2})(?:([0-2]\d)([0-5]\d)([0-5]\d))?$/);
        if (match) {
            const [, year, month, day, hour = '12', minute = '00', second = '00'] = match;
            return this.build(year, month, day, hour, minute, second);
        }

        match = value.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2}):(\d{2}))?$/);
        if (match) {
            const [, day, month, year, hour, minute, second] = match;
            return this.build(year, month, day, hour || '12', minute || '00', second || '00');
        }

        match = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?$/);
        if (match) {
            const [, year, month, day, hour, minute, second] = match;
            return this.build(year, month, day, hour || '12', minute || '00', second || '00');
        }

        throw new Error(`Data bancária inválida: ${value}`);
    },

    build(year, month, day, hour, minute, second) {
        const parts = [year, month, day, hour, minute, second].map(Number);
        const [y, m, d, h, min, s] = parts;
        const date = new Date(Date.UTC(y, m - 1, d));
        if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d
            || h > 23 || min > 59 || s > 59) {
            throw new Error(`Data bancária inválida: ${year}${month}${day}`);
        }
        return [year, month, day, hour, minute, second].join('');
    }
};

/* ---------- OFXEncoding: detecta CHARSET e decodifica ---------- */
const OFXEncoding = {
    detectAndDecode(arrayBuffer) {
        const bytes = new Uint8Array(arrayBuffer);
        // Lê primeiros 1000 bytes como ASCII para inspecionar header
        const probe = new TextDecoder('us-ascii', { fatal: false }).decode(bytes.slice(0, 1000));

        const charsetM  = probe.match(/CHARSET\s*:\s*([\w\-]+)/i);
        const encodingM = probe.match(/ENCODING\s*:\s*([\w\-]+)/i);
        const charset   = (charsetM?.[1] || '').toUpperCase();
        const encoding  = (encodingM?.[1] || '').toUpperCase();

        const map = {
            '1252': 'windows-1252', 'ISO-8859-1': 'iso-8859-1',
            'ISO8859-1': 'iso-8859-1', '8859-1': 'iso-8859-1',
            '88591': 'iso-8859-1', 'ISO-8859-15': 'iso-8859-15',
            'UTF-8': 'utf-8', 'UTF8': 'utf-8',
            'USASCII': 'us-ascii', 'ASCII': 'us-ascii',
            'NONE': 'windows-1252'
        };
        const label = map[charset] || (encoding === 'UTF-8' ? 'utf-8' : 'windows-1252');
        LOG.debug('DECODE', 'Header OFX', { charset, encoding, decoder_escolhido: label });

        // Tenta decodificar com fatal (detecta erros reais)
        const tryDecode = (label) => {
            try {
                const text = new TextDecoder(label, { fatal: true }).decode(bytes);
                return { text, decoder: label, ok: true };
            } catch (e) {
                return { ok: false, error: e.message, decoder: label };
            }
        };

        let r = tryDecode(label);
        if (r.ok) {
            LOG.success('DECODE', `Decodificado como ${label}`, {
                chars: r.text.length, primeiros_acentos: r.text.match(/[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/g)?.length || 0
            });
            return r;
        }
        LOG.warn('DECODE', `Decoder ${label} falhou — tentando fallbacks`, { error: r.error });

        for (const fallback of ['utf-8', 'windows-1252']) {
            r = tryDecode(fallback);
            if (r.ok) {
                LOG.warn('DECODE', `Fallback ${fallback} usado (charset declarado era ${charset})`);
                return r;
            }
        }
        // Último recurso: non-fatal
        LOG.error('DECODE', 'Todos os decoders falharam — usando windows-1252 non-fatal');
        return {
            text: new TextDecoder('windows-1252', { fatal: false }).decode(bytes),
            decoder: 'windows-1252 (fallback não-fatal)', ok: false
        };
    }
};
