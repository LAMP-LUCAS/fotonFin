# Documentação operacional

## Visão geral

A aplicação é um ETL bancário local (HTML/JS) que importa extratos OFX/PDF, normaliza transações, aplica validação e permite exportar CSV/PDF/OFX. Há dois artefatos single-file em `dist/`:

- `etl-bancario.online.html`: menor, carrega dependências externas por CDN quando necessário; pode operar degradado sem rede para fluxos que não dependem de CDN.
- `etl-bancario.offline.html`: embute dependências e OCR local; indicado para ambientes sem rede.

## Pré-requisitos

- Node.js LTS para build/teste/serve.
- `npm install`
- Para E2E: `npx playwright install chromium`

## Comandos

```powershell
npm run build          # gera online + offline em dist/
npm run build:online
npm run build:offline
npm test               # suíte completa
npm run test:unit
npm run test:integration
npm run test:e2e
npm run dev            # serve dist em http://localhost:4173
npm run serve
```

## Fluxo operacional

1. Abra `dist/etl-bancario.online.html` ou `dist/etl-bancario.offline.html`, ou rode `npm run dev`.
2. Selecione/arraste um arquivo `.ofx` ou `.pdf`.
3. Escolha o modo de OCR antes de processar PDFs que possam precisar OCR:
   - **Perguntar antes de baixar** (padrão): o app solicita consentimento explícito antes de baixar mecanismo/modelo OCR.
   - **Online (CDN, com consentimento)**: permite download do OCR pela CDN somente após autorização.
   - **Local/embutido (sem download)**: nunca baixa OCR da CDN; funciona no build offline ou quando o Tesseract já está disponível localmente.
4. Clique em **Executar ETL**.
5. Revise a tabela, filtros e avisos. Se o status for `review`, confirme a revisão antes de exportar.
6. Exporte CSV/PDF/OFX conforme necessidade.

## OCR: política de download e disponibilidade

- O download de OCR é **deliberado**: não ocorre automaticamente sem consentimento quando o engine não está disponível.
- O sistema verifica disponibilidade antes de baixar (`Tesseract` presente / build offline embutido).
- Existe proteção contra duplicação: o carregamento do engine usa single-flight; chamadas concorrentes não injetam script repetidamente.
- Modo **Local/embutido**: sem download; se indisponível, o app orienta usar build offline ou autorizar modo online.
- Modo **Online**: pode baixar da CDN somente após confirmação explícita.
- Build offline: OCR português embutido; operação sem rede para OCR.

## Degradação esperada

| Capacidade ausente | Comportamento esperado |
|---|---|
| PDF.js | Seleção/input continuam; OFX pode funcionar; PDF falha com erro claro. |
| Chart.js | Tabela/filtros/exportações funcionam; dashboard renderiza KPIs sem gráficos. |
| jsPDF/autotable | Exportação PDF indisponível; CSV/OFX não afetados. |
| Tesseract/OCR | PDFs textuais funcionam; PDFs image-only pedem consentimento/modo adequado ou falham com orientação. |

## Troubleshooting

- **Nada responde ao selecionar arquivo**: verifique se está usando build atualizado (`npm run build`) e console do navegador. O bootstrap atual injeta UI antes de deps opcionais; se ocorrer, reporte com console/log.
- **CDN bloqueada/offline**: use `etl-bancario.offline.html` ou `npm run dev` servindo `dist/`.
- **Dashboard indisponível**: Chart.js ausente; use build offline ou rede permitida.
- **OCR indisponível**: no build online, autorize download ou use build offline. No modo local, não há download automático.
- **Exportação bloqueada**: status `review` requer confirmação manual; `rejected` bloqueia exportação.
- **`file://` com restrições**: prefira `npm run dev`/servidor local estático.

## Segurança e privacidade

- PDFs/OFX são processados localmente no navegador.
- OCR local/offline não envia documentos para serviço OCR externo.
- OCR online baixa mecanismo/modelo da CDN após consentimento; os dados do documento permanecem no processamento local do browser.
- Não commitar `samples/raw/` nem extratos reais. `dist/` e `node_modules/` são artefatos gerados/instalados.