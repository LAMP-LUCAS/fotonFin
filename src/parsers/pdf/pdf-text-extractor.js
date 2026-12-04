class PDFTextExtractor {
    static groupItems(items, pageNumber, tolerance = 2) {
        const rows = [];
        const textItems = items
            .filter(item => typeof item.str === 'string' && item.str.trim())
            .map(item => ({
                text: item.str.trim(),
                x: Number(item.transform?.[4]) || 0,
                y: Number(item.transform?.[5]) || 0
            }))
            .sort((a, b) => b.y - a.y || a.x - b.x);

        for (const item of textItems) {
            let row = rows.find(candidate => Math.abs(candidate.y - item.y) <= tolerance);
            if (!row) {
                row = { page: pageNumber, y: item.y, items: [] };
                rows.push(row);
            }
            row.items.push(item);
        }

        return rows
            .sort((a, b) => b.y - a.y)
            .map(row => ({
                page: row.page,
                y: row.y,
                items: row.items.sort((a, b) => a.x - b.x),
                text: row.items.map(item => item.text).join(' ').replace(/\s+/g, ' ').trim()
            }));
    }

    static async extract(pdf) {
        const pages = [];
        for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
            const page = await pdf.getPage(pageNumber);
            const content = await page.getTextContent();
            const lines = this.groupItems(content.items, pageNumber);
            pages.push({ page: pageNumber, lines, text: lines.map(line => line.text).join('\n') });
        }
        return {
            numPages: pdf.numPages,
            pages,
            lines: pages.flatMap(page => page.lines),
            text: pages.map(page => page.text).join('\n'),
            source: 'text'
        };
    }
}
