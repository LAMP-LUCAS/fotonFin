'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const inputPath = path.join(root, 'index.html');
const outputDirectory = path.join(root, 'dist');
const sourceScriptPattern = /<script src="(src\/[^"]+)"><\/script>/g;
const externalScriptPattern = /<script src="(https?:\/\/[^"]+)"[^>]*><\/script>/g;

function readPackageVersions() {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const get = name => {
    const value = deps[name];
    if (!value) throw new Error(`Dependência ausente em package.json: ${name}`);
    return String(value).replace(/^[\^~]/, '');
  };
  return {
    jspdf: get('jspdf'),
    autotable: get('jspdf-autotable'),
    chart: get('chart.js'),
    pdfjs: get('pdfjs-dist'),
    tesseract: get('tesseract.js'),
    por: get('@tesseract.js-data/por')
  };
}

const versions = readPackageVersions();

const cdn = {
  jspdf: `https://cdn.jsdelivr.net/npm/jspdf@${versions.jspdf}/dist/jspdf.umd.min.js`,
  autotable: `https://cdn.jsdelivr.net/npm/jspdf-autotable@${versions.autotable}/dist/jspdf.plugin.autotable.js`,
  chart: `https://cdn.jsdelivr.net/npm/chart.js@${versions.chart}/dist/chart.umd.min.js`,
  pdfModule: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${versions.pdfjs}/legacy/build/pdf.min.mjs`,
  pdfWorker: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${versions.pdfjs}/legacy/build/pdf.worker.min.mjs`,
  tesseract: `https://cdn.jsdelivr.net/npm/tesseract.js@${versions.tesseract}/dist/tesseract.min.js`
};

const offlineFiles = {
  pdfModule: 'pdfjs-dist/legacy/build/pdf.min.mjs',
  pdfWorker: 'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
  jspdf: 'jspdf/dist/jspdf.umd.min.js',
  autotable: 'jspdf-autotable/dist/jspdf.plugin.autotable.js',
  chart: 'chart.js/dist/chart.umd.min.js',
  tesseract: 'tesseract.js/dist/tesseract.min.js',
  tesseractWorker: 'tesseract.js/dist/worker.min.js',
  tesseractCore: 'tesseract.js-core/tesseract-core-lstm.wasm.js',
  portuguese: '@tesseract.js-data/por/4.0.0/por.traineddata.gz'
};

function parseModes(args) {
  const allowed = new Set(['--online', '--offline']);
  const invalid = args.filter(arg => !allowed.has(arg));
  if (invalid.length) {
    throw new Error(`Flag(s) desconhecida(s): ${invalid.join(', ')}. Use --online e/ou --offline.`);
  }
  return args.length ? new Set(args) : new Set(['--online', '--offline']);
}

function readSource() {
  const html = fs.readFileSync(inputPath, 'utf8');
  const scripts = [];
  const withoutLoader = html.replace(/<script\b[^>]*data-etl-pdf-loader[^>]*>[\s\S]*?<\/script>\s*/g, '');
  const strippedHtml = withoutLoader.replace(sourceScriptPattern, (_match, relativePath) => {
    const filePath = path.join(root, relativePath);
    if (!fs.existsSync(filePath)) throw new Error(`Script-fonte não encontrado: ${relativePath}`);
    scripts.push({ path: relativePath, code: fs.readFileSync(filePath, 'utf8') });
    return '';
  });
  if (!scripts.length) throw new Error('Nenhum script-fonte local encontrado no HTML de entrada.');
  return { html: strippedHtml, scripts };
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function onlineLibraries(html) {
  const urls = { jspdf: cdn.jspdf, autotable: cdn.autotable, chart: cdn.chart };
  const seen = new Set();
  const output = html.replace(externalScriptPattern, (_match, url) => {
    let key;
    if (url.includes('jspdf-autotable')) key = 'autotable';
    else if (url.includes('jspdf')) key = 'jspdf';
    else if (url.includes('chart.js') || url.includes('chart.umd')) key = 'chart';
    else if (url.includes('pdf.js') || url.includes('pdfjs')) return '';
    else throw new Error(`Dependência externa não reconhecida no HTML: ${url}`);
    seen.add(key);
    return `<script src="${urls[key]}" onerror="window.__cdnErrors=(window.__cdnErrors||[]).concat('${key}')"></script>`;
  });
  for (const key of Object.keys(urls)) {
    if (!seen.has(key)) throw new Error(`Dependência ${key} não encontrada no HTML de entrada.`);
  }
  return output;
}

function encodedBytes(relativePath) {
  const filePath = path.join(root, 'node_modules', relativePath);
  if (!fs.existsSync(filePath)) throw new Error(`Arquivo offline ausente: ${relativePath}. Execute npm install.`);
  return fs.readFileSync(filePath).toString('base64');
}

function bootstrapPreamble(scriptSources) {
  return `const scriptSources=${safeJson(scriptSources)};
const decodeSource=encoded=>new TextDecoder().decode(Uint8Array.from(atob(encoded),character=>character.charCodeAt(0)));
const reportBootstrapError=message=>{
  console.error(message);
  const banner=document.getElementById('cdnBanner');
  if(banner){banner.style.display='block';banner.textContent=message;}
};
const injectAppScripts=()=>{
  for(const encoded of scriptSources){
    const script=document.createElement('script');
    script.textContent=decodeSource(encoded);
    document.body.appendChild(script);
  }
};
window.__ETL_BUILD__=${safeJson({ versions })};`;
}

function onlineBootstrap(scripts) {
  const scriptSources = scripts.map(item => Buffer.from(item.code, 'utf8').toString('base64'));
  return `<script type="module">
${bootstrapPreamble(scriptSources)}
const loadPdf=async()=>{
  try{
    const pdfModule=await import(${safeJson(cdn.pdfModule)});
    window.pdfjsLib=pdfModule;
    window.__ETL_PDF_WORKER_SRC__=${safeJson(cdn.pdfWorker)};
    window.dispatchEvent(new CustomEvent('etl:deps-ready',{detail:{pdfjsLib:true}}));
  }catch(error){
    console.error('Falha ao carregar PDF.js:',error);
    window.__ETL_PDF_LOAD_ERROR__=error;
    window.dispatchEvent(new CustomEvent('etl:deps-ready',{detail:{pdfjsLib:false,error:String(error.message||error)}}));
  }
};
window.__ETL_PDF_READY__=loadPdf();
try{
  injectAppScripts();
}catch(error){
  reportBootstrapError('Falha ao inicializar scripts da aplicação: '+(error&&error.message?error.message:error));
}
</script>`;
}

function offlineBootstrap(scripts) {
  const resources = {
    pdfModule: encodedBytes(offlineFiles.pdfModule),
    pdfWorker: encodedBytes(offlineFiles.pdfWorker),
    jspdf: encodedBytes(offlineFiles.jspdf),
    autotable: encodedBytes(offlineFiles.autotable),
    chart: encodedBytes(offlineFiles.chart),
    tesseract: encodedBytes(offlineFiles.tesseract),
    tesseractWorker: encodedBytes(offlineFiles.tesseractWorker),
    tesseractCore: encodedBytes(offlineFiles.tesseractCore),
    portuguese: encodedBytes(offlineFiles.portuguese),
    scripts: scripts.map(item => Buffer.from(item.code, 'utf8').toString('base64'))
  };

  return `<script type="module">
const resources=${safeJson(resources)};
const asBytes=encoded=>Uint8Array.from(atob(encoded),character=>character.charCodeAt(0));
const decode=encoded=>new TextDecoder().decode(asBytes(encoded));
const blobUrl=(encoded,type)=>URL.createObjectURL(new Blob([asBytes(encoded)],{type}));
const reportBootstrapError=message=>{
  console.error(message);
  const banner=document.getElementById('cdnBanner');
  if(banner){banner.style.display='block';banner.textContent=message;}
};
const appendScript=code=>{const script=document.createElement('script');script.textContent=code;document.body.appendChild(script);};
window.__ETL_BUILD__=${safeJson({ versions, mode: 'offline' })};
const injectAppScripts=()=>{
  for(const encoded of resources.scripts) appendScript(decode(encoded));
};
const loadDeps=async()=>{
  const failures=[];
  try{
    const pdfModule=await import('data:text/javascript;base64,'+resources.pdfModule);
    window.pdfjsLib=pdfModule;
    window.__ETL_PDF_WORKER_SRC__=blobUrl(resources.pdfWorker,'text/javascript');
  }catch(error){
    failures.push('pdfjs');
    console.error('Falha ao carregar PDF.js offline:',error);
    window.__ETL_PDF_LOAD_ERROR__=error;
  }
  try{
    const modelBase64=resources.portuguese;
    const workerBootstrap=[
      'const nativeFetch=globalThis.fetch.bind(globalThis);',
      'globalThis.fetch=(input,init)=>{',
      'const url=typeof input==="string"?input:(input&&input.url)||"";',
      'if(url.endsWith("/por.traineddata.gz")){',
      'const bytes=Uint8Array.from(atob('+JSON.stringify('MODEL_PLACEHOLDER')+'),c=>c.charCodeAt(0));',
      'return Promise.resolve(new Response(bytes,{status:200,headers:{"Content-Type":"application/gzip"}}));',
      '}',
      'return nativeFetch(input,init);',
      '};',
      decode(resources.tesseractCore),
      decode(resources.tesseractWorker)
    ].join('');
    const workerCode=workerBootstrap.replace('MODEL_PLACEHOLDER',modelBase64);
    const workerPath=URL.createObjectURL(new Blob([workerCode],{type:'text/javascript'}));
    window.__ETL_TESSERACT_OPTIONS__={
      workerPath,
      workerBlobURL:false,
      langPath:'https://etl-offline.invalid/assets',
      cacheMethod:'none',
      gzip:true
    };
  }catch(error){
    failures.push('tesseract-worker');
    console.error('Falha ao preparar OCR offline:',error);
  }
  for(const key of ['jspdf','autotable','chart','tesseract']){
    try{ appendScript(decode(resources[key])); }
    catch(error){ failures.push(key); console.error('Falha ao carregar dependência offline:',key,error); }
  }
  if(failures.length){
    window.__cdnErrors=(window.__cdnErrors||[]).concat(failures);
  }
  window.dispatchEvent(new CustomEvent('etl:deps-ready',{detail:{failures}}));
  return failures;
};
window.__ETL_PDF_READY__=loadDeps().then(()=>{
  if(!window.pdfjsLib) throw window.__ETL_PDF_LOAD_ERROR__ || new Error('PDF.js offline indisponível.');
});
try{
  injectAppScripts();
}catch(error){
  reportBootstrapError('Falha ao inicializar scripts da aplicação: '+(error&&error.message?error.message:error));
}
</script>`;
}

function writeBuild(mode, source) {
  let html = source.html;
  if (mode === 'online') {
    html = onlineLibraries(html);
    html = html.replace('</body>', `${onlineBootstrap(source.scripts)}\n</body>`);
  } else {
    html = html.replace(externalScriptPattern, '');
    html = html.replace('</body>', `${offlineBootstrap(source.scripts)}\n</body>`);
    if (/<script src="(?:https?:|src\/)/i.test(html)) {
      throw new Error('O HTML offline ainda contém uma dependência de script externa.');
    }
  }

  const fileName = `etl-bancario.${mode}.html`;
  const outputPath = path.join(outputDirectory, fileName);
  fs.mkdirSync(outputDirectory, { recursive: true });
  fs.writeFileSync(outputPath, html);
  console.log(`${fileName}: ${(fs.statSync(outputPath).size / (1024 * 1024)).toFixed(2)} MiB`);
}

try {
  const modes = parseModes(process.argv.slice(2));
  const source = readSource();
  for (const mode of ['online', 'offline']) {
    if (modes.has(`--${mode}`)) writeBuild(mode, source);
  }
} catch (error) {
  console.error(`Build falhou: ${error.message}`);
  process.exitCode = 1;
}