const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const scopes = new Set(['all', 'unit', 'integration', 'e2e', 'critical', 'important', 'alert', 'noncritical', 'ci']);
const scope = process.argv[2] || 'all';

if (!scopes.has(scope)) {
  console.error(`Escopo de teste inválido: ${scope}`);
  console.error(`Use um de: ${[...scopes].join(', ')}`);
  process.exit(2);
}

function findTests(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true })
    .flatMap(entry => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) return findTests(entryPath);
      return entry.isFile() && entry.name.endsWith('.test.cjs') ? [entryPath] : [];
    });
}

const levelScopes = ['unit', 'integration', 'e2e'];
const directories = levelScopes
  .filter(level => scope === 'all' || scope === level || ['critical', 'important', 'alert', 'noncritical', 'ci'].includes(scope))
  .map(level => path.join(__dirname, level));
const files = directories.flatMap(findTests).sort();

if (!files.length) {
  console.error(`Nenhum teste encontrado para o escopo "${scope}".`);
  process.exit(2);
}

const patterns = {
  critical: String.raw`\[critical\]`,
  important: String.raw`\[important\]`,
  alert: String.raw`\[alert\]`,
  noncritical: String.raw`\[noncritical\]`,
  ci: String.raw`\[(critical|important)\]`
};
if (patterns[scope]) {
  const tierPattern = new RegExp(patterns[scope]);
  const selectedFiles = files.filter(filename => tierPattern.test(fs.readFileSync(filename, 'utf8')));
  if (!selectedFiles.length) {
    console.error(`Nenhum teste marcado para o tier "${scope}".`);
    process.exit(2);
  }
  files.splice(0, files.length, ...selectedFiles);
}

// Construir os bundles uma vez antes dos testes e2e para evitar condições de corrida
// na reconstrução paralela de dist/.
const { execFileSync } = require('node:child_process');
if (scope === 'all' || scope === 'e2e') {
  console.log('Construindo bundles para testes e2e…');
  execFileSync(process.execPath, [path.join(root, 'tools', 'build.cjs')], { cwd: root, stdio: 'inherit' });
}

const args = ['--test'];
if (patterns[scope]) args.push('--test-name-pattern', patterns[scope]);
args.push(...files);

const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status ?? 1);
