# Política de release e checksum

## Objetivo

Garantir que os artefatos distribuídos sejam reproduzíveis, verificáveis e rastreáveis ao código-fonte.

## Artefatos de release

- `dist/etl-bancario.online.html`
- `dist/etl-bancario.offline.html`
- `dist/checksums.sha256` (ou arquivo de checksums publicado junto à release)

`dist/` está no `.gitignore` por padrão; artefatos devem ser publicados como **Release Assets** ou artefatos de CI, não como binários comuns no histórico Git, salvo política explícita.

## Processo de release

1. Atualizar versão/changelog (quando aplicável).
2. Executar validação completa:
   ```powershell
   npm ci
   npm run build
   npm test
   npm run checksum
   ```
3. Gerar checksums SHA-256 dos artefatos.
4. Publicar release com:
   - tag Git;
   - notas de release;
   - artefatos HTML;
   - arquivo de checksums;
   - commit SHA de origem.
5. Registrar matriz suportada (navegadores, `file://`/servidor local, online/offline).

## Checksums

Gerar:

```powershell
npm run checksum
```

O comando gera `dist/checksums.sha256` com hashes SHA-256 dos HTMLs em `dist/`.

Verificar (PowerShell):

```powershell
Get-FileHash dist\etl-bancario.online.html -Algorithm SHA256
Get-FileHash dist\etl-bancario.offline.html -Algorithm SHA256
Get-Content dist\checksums.sha256
```

Verificar (Linux/macOS):

```bash
sha256sum -c dist/checksums.sha256
```

## Política de integridade

- Não distribuir artefato sem checksum.
- Não alterar artefato publicado sem bump de versão/release.
- O checksum deve corresponder ao arquivo baixado byte a byte.
- Em caso de incidente, retirar artefato, publicar hotfix e nota de segurança/operação.

## Reprodutibilidade

- Builds dependem de `package.json`/`package-lock.json` e do código-fonte.
- A versão das libs externas é derivada de `package.json` no build.
- Ambiente de release deve registrar: SO, versão Node, commit SHA, data e resultado dos testes.