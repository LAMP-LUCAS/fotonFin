'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const files = ['etl-bancario.online.html', 'etl-bancario.offline.html'];

function sha256(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

const lines = [];
for (const name of files) {
  const filePath = path.join(dist, name);
  if (!fs.existsSync(filePath)) {
    throw new Error(`Artefato ausente: ${name}. Rode npm run build antes.`);
  }
  lines.push(`${sha256(filePath)}  ${name}`);
}

const output = lines.join('\n') + '\n';
const outPath = path.join(dist, 'checksums.sha256');
fs.writeFileSync(outPath, output);
console.log(output.trimEnd());
console.log(`\nWrote ${outPath}`);