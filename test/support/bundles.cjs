const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..', '..');
const bundles = [
  path.join(root, 'dist', 'fotonfin.online.html'),
  path.join(root, 'dist', 'fotonfin.offline.html')
];
const inputs = [
  path.join(root, 'index.html'),
  path.join(root, 'package.json'),
  path.join(root, 'tools', 'build.cjs'),
  path.join(root, 'src')
];

function newestMtime(targets) {
  let newest = 0;
  const visit = entry => {
    if (!fs.existsSync(entry)) return;
    const stat = fs.statSync(entry);
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(entry)) visit(path.join(entry, child));
    } else if (stat.mtimeMs > newest) {
      newest = stat.mtimeMs;
    }
  };
  targets.forEach(visit);
  return newest;
}

/** Reconstrói os bundles apenas se alguma fonte for mais nova que eles. */
function ensureBundles() {
  const bundleTimes = bundles.map(b => fs.existsSync(b) ? fs.statSync(b).mtimeMs : 0);
  const oldestBundle = Math.min(...bundleTimes);
  if (oldestBundle > newestMtime(inputs)) return;
  execFileSync(process.execPath, [path.join(root, 'tools', 'build.cjs')], { cwd: root, stdio: 'inherit' });
}

/** Aguarda a aplicação estar inicializada (PDFOCRService é exposto globalmente). */
async function waitForApp(page) {
  await page.waitForFunction(
    () => typeof window.PDFOCRService !== 'undefined',
    null,
    { timeout: 20000 }
  );
}

module.exports = { ensureBundles, bundles, root, waitForApp };
