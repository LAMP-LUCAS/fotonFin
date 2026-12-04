# fotonFin

Ferramenta open source (GPL-3.0) local-first para converter, normalizar e revisar extratos financeiros (OFX/PDF) de forma rápida, segura e assertiva.

## Proposta

- **Rápida**: fluxo simples de selecionar, processar, revisar e exportar.
- **Segura**: processamento local no navegador, OCR com consentimento explícito e sem envio padrão de dados para terceiros.
- **Assertiva**: modelo canônico com validação `valid/review/rejected`, sem falso sucesso silencioso.

## Builds

- `dist/fotonfin.online.html` — single-file, dependências externas por CDN quando necessário.
- `dist/fotonfin.offline.html` — single-file com dependências e OCR embutidos.

## Uso rápido

```powershell
npm install
npm run build
npm run dev
```

Abra `http://localhost:4173/fotonfin.online.html` ou `fotonfin.offline.html`.

## OCR

- Padrão: **Perguntar antes de baixar**.
- **Online**: baixa mecanismo/modelo OCR da CDN somente com consentimento explícito.
- **Local/embutido**: não baixa da CDN; use o build offline.
- O sistema verifica disponibilidade antes de baixar e evita carregamento duplicado.

## Documentação

- [Operação](docs/OPERACAO.md)
- [Arquitetura](docs/ARQUITETURA.md)
- [Auditoria e diagnóstico](docs/AUDITORIA-E-DIAGNOSTICO.md)
- [Direcionamento estratégico e SWOT](docs/DIRECIONAMENTO-ESTRATEGICO.md)
- [Plano tático de desenvolvimento](docs/PLANO-TATICO-DESENVOLVIMENTO.md)
- [Release e checksum](docs/RELEASE-CHECKSUM.md)
- [Contribuição](CONTRIBUTING.md)
- [Estado e plano ETL](docs/ESTADO-E-PLANO-ETL.md)
- [Plano de correção builds/UI](docs/PLANO-CORRECAO-BUILDS-E-UI.md)

## Qualidade

```powershell
npm test
npm run checksum
```

## Licença

[GPL-3.0-only](LICENSE) © fotonFin contributors.