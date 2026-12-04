/* ============================================================================
 * 4. EXPORTADORES
 * ==========================================================================*/
class ExportValidation {
    static assertExportable(statement) {
        const validation = statement.validation || statement.sanityCheck();
        if (validation.status === 'rejected') {
            throw new Error('Exportação bloqueada: extrato rejeitado pela validação.');
        }
        if (validation.status === 'review' && !statement.reviewConfirmed) {
            throw new Error('Exportação bloqueada: revise e confirme os dados do extrato primeiro.');
        }
    }
}

class StandardPDFExporter {
    static generate(stmt, trns) {
        const cat = 'EXPORT-PDF';
        ExportValidation.assertExportable(stmt);
        if (typeof window.jspdf === 'undefined') {
            LOG.error(cat, 'jsPDF não disponível'); throw new Error('jsPDF não carregado.');
        }
        const data = trns || stmt.transactions;
        LOG.info(cat, 'Gerando PDF', { transacoes: data.length });
        if (!data.length) { LOG.warn(cat, 'Sem transações — abortando'); return; }

        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

        doc.setFontSize(16); doc.setTextColor(15, 23, 42);
        doc.text('Relatório Consolidado de Extrato Bancário', 14, 20);
        doc.setFontSize(10); doc.setTextColor(100, 116, 139);
        doc.text(`Origem: ${stmt.meta.format} | Banco: ${stmt.meta.bankId} | Conta: ${stmt.meta.acctId}`, 14, 28);
        const endingBalance = stmt.balance.isKnown ? Utils.formatBR(stmt.balance.amount) : 'Não identificado';
        doc.text(`Saldo Final: ${endingBalance}`, 14, 34);
        doc.text(`Transações no relatório: ${data.length}`, 14, 40);

        const rows = data.map(t => [
            Utils.dateBR(t.date),
            t.type === 'CREDIT' ? 'Entrada' : 'Saída',
            t.name + (t.memo ? ` (${t.memo})` : ''),
            t.checknum, t.amount.replace('.', ',')
        ]);

        doc.autoTable({
            startY: 46,
            head: [['Data', 'Tipo', 'Descrição', 'CPF/CNPJ', 'Valor (R$)']],
            body: rows, theme: 'striped',
            headStyles: { fillColor: [30, 41, 59], textColor: 255 },
            styles: { fontSize: 8 },
            columnStyles: {
                0: { cellWidth: 25 }, 1: { cellWidth: 25 }, 2: { cellWidth: 120 },
                3: { cellWidth: 45 }, 4: { cellWidth: 35, halign: 'right' }
            }
        });
        doc.save('relatorio_padronizado.pdf');
        LOG.success(cat, 'PDF gerado', { bytes_aprox: doc.output('blob').size });
    }
}

class OFXExporter {
    static generate(stmt, trns) {
        const cat = 'EXPORT-OFX';
        ExportValidation.assertExportable(stmt);
        if (!stmt.balance.isKnown) {
            throw new Error('Exportação OFX bloqueada: saldo final não identificado.');
        }
        const data = trns || stmt.transactions;
        LOG.info(cat, 'Gerando OFX', { transacoes: data.length });
        if (!data.length) { LOG.warn(cat, 'Sem transações — abortando'); return null; }

        const sorted = [...data].sort((a, b) => a.date.localeCompare(b.date));
        const dtStart = sorted[0]?.date || '';
        const dtEnd = stmt.balance.date || sorted[sorted.length - 1]?.date || '';

        // CORREÇÃO: verifica colisões de FITID
        const fitids = new Set(data.map(t => t.fitid));
        if (fitids.size !== data.length) {
            LOG.warn(cat, 'FITIDs duplicados detectados', { total: data.length, unicos: fitids.size });
            const warning = {
                code: 'DUPLICATE_FITID',
                message: 'FITIDs duplicados detectados; o arquivo gerado pode ser rejeitado por alguns bancos'
            };
            if (!stmt.warnings.some(w => w.code === warning.code)) stmt.addWarning(warning.code, warning.message);
            if (stmt.validation) {
                stmt.validation.warnings.push(warning);
                stmt.validation.status = 'review';
            }
        }

        const xml = data.map(t => `
        <STMTTRN>
          <TRNTYPE>${t.type}</TRNTYPE>
          <DTPOSTED>${t.date}</DTPOSTED>
          <TRNAMT>${t.amount}</TRNAMT>
          <FITID>${this.esc(t.fitid)}</FITID>
          <CHECKNUM>${this.esc(t.checknum)}</CHECKNUM>
          <NAME>${this.esc(t.name)}</NAME>
          <MEMO>${this.esc(t.memo)}</MEMO>
        </STMTTRN>`).join('');

        // CORREÇÃO: declara UTF-8 (header) coerente com o Blob
        const header = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
SECURITY:NONE
ENCODING:UTF-8
CHARSET:UTF-8
COMPRESSION:NONE
OLDFILEUID:NONE
NEWFILEUID:NONE
`;

        const body = `<OFX>
<SIGNONMSGSRSV1>
<SONRS>
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<DTSERVER>${dtEnd}</DTSERVER>
<LANGUAGE>POR</LANGUAGE>
</SONRS>
</SIGNONMSGSRSV1>
<BANKMSGSRSV1>
<STMTTRNRS>
<TRNUID>1</TRNUID>
<STATUS><CODE>0</CODE><SEVERITY>INFO</SEVERITY></STATUS>
<STMTRS>
<CURDEF>BRL</CURDEF>
<BANKACCTFROM><BANKID>${this.esc(stmt.meta.bankId)}</BANKID><ACCTID>${this.esc(stmt.meta.acctId)}</ACCTID><ACCTTYPE>${this.esc(stmt.meta.acctType)}</ACCTTYPE></BANKACCTFROM>
<BANKTRANLIST>
<DTSTART>${dtStart}</DTSTART>
<DTEND>${dtEnd}</DTEND>
${xml}
</BANKTRANLIST>
<LEDGERBAL>
<BALAMT>${stmt.balance.amount}</BALAMT>
<DTASOF>${stmt.balance.date || dtEnd}</DTASOF>
</LEDGERBAL>
</STMTRS>
</STMTTRNRS>
</BANKMSGSRSV1>
</OFX>`;

        LOG.success(cat, 'OFX gerado', { fitids_unicos: fitids.size });
        return header + body;
    }

    static esc(u) {
        if (!u) return '';
        return String(u).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '\'': '&apos;', '"': '&quot;' }[c]));
    }
}
