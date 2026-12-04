(function (root) {
  async function ensurePdfJs() {
    if (typeof root.pdfjsLib === 'undefined' && root.__ETL_PDF_READY__) {
      try {
        await root.__ETL_PDF_READY__;
      } catch (error) {
        throw new Error(`PDF.js indisponível: ${error && error.message ? error.message : error}`);
      }
    }
    if (typeof root.pdfjsLib === 'undefined') {
      throw new Error('PDF.js indisponível. Verifique sua conexão ou use a versão offline.');
    }
    const pdfjsLib = root.pdfjsLib;
    if (root.__ETL_PDF_WORKER_SRC__) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = root.__ETL_PDF_WORKER_SRC__;
    } else if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build/pdf.worker.min.mjs';
    }
    return pdfjsLib;
  }

  const api = { ensurePdfJs };
  root.PDFRuntime = api;
  if (typeof globalThis !== 'undefined') globalThis.PDFRuntime = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);