(function (root) {
  const OCR_MODE_KEY = 'etl:ocr-mode';
  const VALID_MODES = new Set(['local', 'online', 'prompt']);
  let enginePromise = null;

  function getStorage() {
    try { return root.localStorage || null; } catch (_) { return null; }
  }

  function getMode() {
    const storage = getStorage();
    const value = storage ? storage.getItem(OCR_MODE_KEY) : null;
    return VALID_MODES.has(value) ? value : 'prompt';
  }

  function setMode(mode) {
    if (!VALID_MODES.has(mode)) throw new Error(`Modo de OCR inválido: ${mode}`);
    const storage = getStorage();
    if (storage) storage.setItem(OCR_MODE_KEY, mode);
    return mode;
  }

  function clearMode() {
    const storage = getStorage();
    if (storage) storage.removeItem(OCR_MODE_KEY);
  }

  function isAvailable() {
    return typeof root.Tesseract !== 'undefined';
  }

  async function requestConsent(confirmDownload, mode) {
    if (typeof confirmDownload === 'function') {
      return !!(await confirmDownload({ mode, source: 'cdn', engine: 'tesseract.js' }));
    }
    return false;
  }

  async function loadScriptEngine() {
    if (isAvailable()) return root.Tesseract;
    if (enginePromise) return enginePromise;

    enginePromise = new Promise((resolve, reject) => {
      if (typeof document === 'undefined' || !document.head || !document.createElement) {
        reject(new Error('OCR indisponível neste ambiente.'));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
      script.onload = () => {
        if (typeof root.Tesseract === 'undefined') {
          reject(new Error('Mecanismo OCR carregou sem disponibilizar a API.'));
          return;
        }
        resolve(root.Tesseract);
      };
      script.onerror = () => reject(new Error('Não foi possível carregar o mecanismo OCR.'));
      document.head.appendChild(script);
    }).finally(() => {
      // Keep resolved engine cached through global Tesseract; allow retry on failure.
      if (!isAvailable()) enginePromise = null;
    });

    return enginePromise;
  }

  async function ensureEngine(options = {}) {
    const mode = VALID_MODES.has(options.mode) ? options.mode : getMode();

    if (isAvailable()) return root.Tesseract;

    if (mode === 'local') {
      throw new Error('OCR local indisponível neste build. Use a versão offline com OCR embutido ou autorize o OCR online.');
    }

    const allowed = await requestConsent(options.confirmDownload, mode);
    if (!allowed) {
      throw new Error('Download do OCR não autorizado. O processamento OCR foi cancelado.');
    }

    return loadScriptEngine();
  }

  async function loadEngine() {
    // Backward-compatible: explicit online load requires no interactive consent in legacy callers.
    // New callers should use ensureEngine with confirmDownload.
    if (isAvailable()) return root.Tesseract;
    return loadScriptEngine();
  }

  async function extract(pdf, onProgress = () => {}, pageNumbers = null, options = {}) {
    const engine = await ensureEngine(options);
    const worker = await engine.createWorker('por', 1, {
      ...(root.__ETL_TESSERACT_OPTIONS__ || {}),
      logger: event => onProgress(event)
    });
    const pages = [];
    const requestedPages = pageNumbers || Array.from({ length: pdf.numPages }, (_, index) => index + 1);

    try {
      for (const pageNumber of requestedPages) {
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 2 });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error(`Não foi possível criar canvas para OCR da página ${pageNumber}.`);

        await page.render({ canvasContext: context, viewport }).promise;
        const result = await worker.recognize(canvas);
        const text = String(result.data.text || '');
        const recognizedLines = Array.isArray(result.data.lines)
          ? result.data.lines
          : text.split(/\r?\n/).filter(Boolean).map(line => ({ text: line, confidence: result.data.confidence }));
        pages.push({
          page: pageNumber,
          text,
          confidence: Number(result.data.confidence) || 0,
          lines: recognizedLines.map(line => ({
            page: pageNumber,
            text: line.text,
            confidence: Number(line.confidence) || 0
          }))
        });
        canvas.width = 0;
        canvas.height = 0;
      }
    } finally {
      await worker.terminate();
    }

    const confidence = pages.length
      ? pages.reduce((sum, page) => sum + page.confidence, 0) / pages.length
      : 0;
    return {
      numPages: pdf.numPages,
      pages,
      lines: pages.flatMap(page => page.lines),
      text: pages.map(page => page.text).join('\n'),
      source: 'ocr',
      confidence
    };
  }

  const api = {
    getMode,
    setMode,
    clearMode,
    isAvailable,
    ensureEngine,
    loadEngine,
    extract
  };
  root.PDFOCRService = api;
  if (typeof globalThis !== 'undefined') globalThis.PDFOCRService = api;
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);