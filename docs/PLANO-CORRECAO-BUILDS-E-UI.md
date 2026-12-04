# Plano de correção, melhoria e adequação — builds e UI de seleção/input

**Atualizado em:** 2026-12-03  
**Escopo:** builds single-file (`dist/etl-bancario.online.html`, `dist/etl-bancario.offline.html`), HTML-fonte e experiência de seleção/input de arquivos.  
**Status:** implementação aplicada e expandida. Verificado com `npm test` — **37/37 passaram** (14 E2E, 4 integração, 19 unitários), incluindo OCR com consentimento, degradação, dashboard e build resilience.

## 0. Status de implementação

| Item | Status | Evidência |
|---|---|---|
| P1.1 Bootstrap injeta UI independente do PDF.js | **Implementado** | `tools/build.cjs`: app scripts injetados antes do carregamento assíncrono do PDF.js; `__ETL_PDF_READY__` para capacidade tardia. |
| P1.2/P1.3 Degradação por capacidade | **Implementado** | `ui-controller.js` mostra banner granular; OFX funciona sem PDF/Chart/jsPDF; export PDF/OFX/dashboard dão feedback claro. |
| P2.1 Versões alinhadas/fonte única | **Implementado** | `build.cjs` lê versões de `package.json`; HTML-fonte atualizado para jsPDF 4.2.1, autotable 5.0.9, Chart 4.6.2, PDF.js 6.5.438. |
| P2.2 Worker PDF.js centralizado | **Implementado** | `src/application/pdf-runtime.js` centraliza `ensurePdfJs()`/worker; fallback 3.11.174 removido. |
| P2.3 OCR resiliente/com consentimento | **Implementado** | `PDFOCRService` suporta modo `prompt/online/local`, consentimento explícito antes de download, single-flight contra duplicação e verificação de disponibilidade. UI expõe seletor de modo. |
| P3 Validação de input/feedback | **Implementado** | `selectFile` valida extensão suportada; exportações atualizam status em sucesso/falha; KPIs renderizam sem Chart. |
| P4 Testes de resiliência E2E | **Implementado/expandido** | `build-resilience.test.cjs`, `ocr-mode.test.cjs`: CDN indisponível, OFX degradado, offline sem rede, arquivo não suportado, PDF sem PDF.js, dashboard, OCR local/online com consentimento e sem download não autorizado. |
| P5 Serve/docs/release | **Implementado** | `README.md`, `docs/OPERACAO.md`, `docs/RELEASE-CHECKSUM.md`, `CONTRIBUTING.md`, `tools/serve.cjs`, `tools/checksum.cjs`, scripts `dev/serve/checksum`. |

## 1. Contexto e evidências

### 1.1 Sintoma reportado

Os builds da aplicação ainda não funcionam, especialmente as features de **seleção e inputs** dos arquivos.

### 1.2 Evidências coletadas

| Verificação | Resultado | Leitura |
|---|---|---|
| `npm run build` | OK — `etl-bancario.online.html` 0,12 MiB; `etl-bancario.offline.html` 17,17 MiB | O build **compila/gera artefatos**; o problema não é de geração. |
| `npm test` | 23/23 passaram, incluindo 4 E2E | A suíte atual não detecta a falha de runtime dos builds. |
| Build online, navegador com `offline: true`, Playwright sem stubs | `#fileName` permaneceu “Nenhum arquivo selecionado” após `setInputFiles`; `#btnProcess` permaneceu desabilitado; `pdfjsLib`/`Chart`/`jspdf` indefinidos; banner de falha exibido | **UI inerte**: listeners de seleção/input não foram registrados. |
| Build offline, mesmo cenário | `#fileName` mudou para `x.ofx`; `#btnProcess` habilitado; sem erros | O artefato offline inicializou a UI no cenário testado. |
| HTML-fonte, `offline: true` | Seleção de arquivo funcionou; bibliotecas CDN ausentes, como esperado | O problema não está na lógica de UI em si, mas no bootstrap do build. |
| Build online, com rede real, sem stubs | Seleção, processamento OFX e renderização funcionaram | A falha é **condicional ao ambiente** (rede/CDN/carga de módulo), não determinística. |
| `HEAD` das URLs CDN usadas pelo build | Todas retornaram 200 no momento do teste | As URLs são válidas hoje; isso não elimina bloqueio corporativo, offline, CSP, instabilidade ou mudança futura. |

### 1.3 Reprodução mínima (sintoma de UI morta)

1. Abrir `dist/etl-bancario.online.html` sem acesso ao CDN/jsDelivr (offline, firewall, DNS, CSP).
2. Selecionar/arrastar um arquivo `.ofx` ou `.pdf`.
3. Observar: nome do arquivo não atualiza, botão “Executar ETL” não habilita, filtros/botões não respondem.

Causa observada no console: falha ao importar `pdf.min.mjs` do CDN; o bootstrap captura o erro e mostra banner, mas não injeta os scripts da aplicação.

## 2. Diagnóstico

### 2.1 Causa raiz principal — bootstrap assíncrono bloqueia a UI

**Arquivos:** `tools/build.cjs`, `src/ui-controller.js`.

- O HTML-fonte carrega a aplicação como scripts clássicos ao final do `<body>` (`index.html:216-231`). A UI registra listeners independentemente do sucesso das bibliotecas CDN — a verificação de dependências apenas exibe banner (`src/ui-controller.js:13-28`).
- O build remove os `<script src="src/...">` e injeta **todos** os scripts da aplicação dentro de um `<script type="module">` gerado por `onlineBootstrap`/`offlineBootstrap` (`tools/build.cjs:46-48,86-163,165-177`).
- Em ambos os modos, o bootstrap faz `await import(...)` do PDF.js **antes** de anexar qualquer script da aplicação. Se o import falha, o `catch` apenas atualiza o banner e loga erro; **nenhum listener de seleção, drop, filtro, ordenação, dashboard ou exportação é registrado**.

**Impacto:** a aplicação parece carregada visualmente, mas “nada responde” — exatamente seleção/input de arquivo e controles dependentes.

### 2.2 Cobertura de teste insuficiente para builds reais

**Arquivo:** `test/e2e/app-workflow.test.cjs`.

- `page.route('https://**/*', ...)` devolve stubs para jsPDF/autotable/PDF.js/Chart. As bibliotecas reais nunca são exercitadas.
- O fluxo usa `locator('#fileInput').setInputFiles(...)`; não cobre clique no label, drag & drop, input real de PDF, filtros, ordenação, exportações com libs reais ou falha parcial de CDN.
- O teste “online build initializes” apenas prova que, com stubs, o bootstrap consegue injetar scripts.

**Impacto:** regressões de bootstrap/CDN/dependência real passam no CI.

### 2.3 Divergência de versões e de carregamento

| Dependência | HTML-fonte | Build (`build.cjs` / deps embutidas) | Risco |
|---|---|---|---|
| PDF.js | 3.11.174, script clássico cdnjs | 6.5.438, ESM `.mjs` jsDelivr | API/comportamento diferente por artefato. |
| jsPDF | 2.5.1 cdnjs | 4.2.1 jsDelivr/npm | Diferenças de renderização/exportação. |
| jspdf-autotable | 3.8.0 cdnjs | 5.0.9 jsDelivr/npm | Compatibilidade com jsPDF. |
| Chart.js | 4.4.0 jsDelivr | 4.6.2 jsDelivr/npm | Diferenças visuais/comportamento. |
| Tesseract | carregado sob demanda por `PDFOCRService` em 7.0.0 CDN | offline embute 7.0.0; online ainda depende de CDN no OCR | OCR online frágil fora da rede/CDN permitida. |

Há também acoplamento implícito: `ETLOrchestrator` define fallback de worker para `pdf.worker.min.js` 3.11.174 (`src/application/etl-orchestrator.js:22-23`), enquanto o build injeta worker 6.5.438.

### 2.4 Build online depende de rede em pontos críticos

- PDF.js é importado do jsDelivr no bootstrap.
- `PDFOCRService.loadEngine()` carrega `tesseract.min.js` do CDN quando `Tesseract` não existe (`src/application/pdf-ocr-service.js:5-15`).
- jsPDF/autotable/Chart são tags `<script src="...">` no HTML gerado.

**Impacto:** offline parcial ou CDN bloqueado derruba a UI inteira (pela causa raiz) ou degrada OCR/exportações.

### 2.5 Build offline é pesado e sensível ao ambiente de execução

- `dist/etl-bancario.offline.html` tem ~17 MiB por embutir bibliotecas e modelo `por.traineddata.gz` em base64.
- O bootstrap usa `import('data:text/javascript;base64,...')`, `Blob`, `URL.createObjectURL` e monkey-patch de `fetch` para servir o modelo ao worker do Tesseract.
- O teste offline atual passa no Chromium headless do Playwright, mas isso não garante comportamento idêntico em `file://`, navegadores com políticas restritivas, ou contextos corporativos.

**Impacto:** risco de “funciona no teste, falha no usuário”.

### 2.6 Artefatos e reprodutibilidade

- `.gitignore` ignora `/node_modules/` e `/dist/`. Não há artefato versionado pronto para uso.
- Máquina limpa precisa de `npm install` e, para E2E, `npx playwright install chromium`.
- `dist/` pode ficar desatualizado em relação ao código-fonte; o usuário pode estar abrindo um build antigo.

## 3. Objetivos

1. **Restaurar robustez da UI:** seleção, drag & drop, filtros, ordenação e botões devem responder mesmo com falha parcial de dependências externas.
2. **Tornar falhas degradáveis:** ausência de PDF.js/Chart/jsPDF/Tesseract deve afetar apenas a capacidade correspondente, com mensagem clara.
3. **Unificar comportamento entre fonte e builds:** mesma matriz de versões e mesma lógica de bootstrap/configuração.
4. **Aumentar confiança dos testes:** E2E deve exercitar artefatos reais, sem stub cego de todas as dependências.
5. **Melhorar distribuibilidade:** builds reproduzíveis, documentados e verificáveis.

## 4. Plano de execução

### Fase 0 — Baseline e critérios (pré-requisito)

| ID | Ação | Arquivos | Critério de aceite |
|---|---|---|---|
| P0.1 | Registrar baseline atual: gerar builds, rodar testes, capturar smoke manual dos 3 artefatos (fonte, online, offline). | `dist/*`, registro em PR/issue | Baseline reproduzível; evidências anexadas. |
| P0.2 | Definir matriz suportada: navegadores, execução `file://` vs. servidor local, online com/sem rede. | `README`/doc | Matriz explícita; decisões fora de escopo registradas. |
| P0.3 | Congelar versão-alvo das libs externas em uma única fonte de verdade. | `package.json`, `tools/build.cjs`, HTML-fonte | Não há versão hardcoded divergente sem justificativa. |

### Fase 1 — Correção crítica do bootstrap (seleção/input mortos)

| ID | Ação | Detalhes técnicos | Critério de aceite |
|---|---|---|---|
| P1.1 | **Injetar scripts da aplicação independentemente do PDF.js.** | Em `tools/build.cjs`, separar bootstrap de dependências do bootstrap da UI. Os scripts de `src/*.js` devem ser anexados antes de qualquer `await import` opcional, ou em bloco `finally` garantido. Falha de PDF.js deve apenas marcar `pdfjsLib` indisponível. | Com `offline: true` no build online, selecionar arquivo atualiza `#fileName` e habilita `#btnProcess`. |
| P1.2 | **Tornar dependências opcionais por capacidade.** | `ui-controller.js` já exibe banner; ampliar para estado por capacidade: PDF requer `pdfjsLib`, export PDF requer `jspdf`, dashboard requer `Chart`, OCR requer Tesseract/worker. Desabilitar apenas ações afetadas. | Falta de Chart não impede importar OFX; falta de PDF.js não impede selecionar arquivo e mostra erro claro ao processar PDF. |
| P1.3 | **Isolar falhas por dependência.** | No bootstrap online, carregar jsPDF/autotable/Chart com tratamento individual; não deixar um erro derrubar a fila inteira. No offline, capturar erro por recurso e preservar UI. | Um recurso quebrado gera diagnóstico específico; UI permanece interativa. |
| P1.4 | **Rever estratégia do PDF.js no build.** | Avaliar: (a) manter ESM import com timeout/fallback; (b) incluir PDF.js como script clássico/UMD se compatível com versão escolhida; (c) embutir PDF.js também no online como fallback local. Escolha deve priorizar `file://` e robustez. | PDF.js carrega no modo suportado; fallback documentado. |

### Fase 2 — Alinhamento de versões e configuração

| ID | Ação | Detalhes técnicos | Critério de aceite |
|---|---|---|---|
| P2.1 | Unificar versões da fonte e do build. | Atualizar HTML-fonte ou fazer build usar as mesmas versões; eliminar cdnjs/jsDelivr misto sem motivo. Preferir uma matriz versionada em `build.cjs`/`package.json`. | Fonte e builds usam mesmas versões de libs críticas. |
| P2.2 | Centralizar configuração do worker PDF.js. | `ETLOrchestrator` usa fallback hardcoded 3.11.174. Substituir por configuração injetada pelo build (`window.__ETL_PDF_WORKER_SRC__`) e fallback coerente com a versão empacotada. | Nenhum caminho aponta para worker de versão diferente da lib carregada. |
| P2.3 | Tornar OCR online explícito e resiliente. | `PDFOCRService.loadEngine()` não deve depender silenciosamente de CDN externo em build que se diz “online pronto”. Opções: embutir loader, pré-carregar, ou informar claramente que OCR requer rede/asset local. | Usuário recebe mensagem acionável; OCR não derruba UI. |
| P2.4 | Revisar `__ETL_TESSERACT_OPTIONS__` no offline. | Confirmar que workerBlob/fetch patch funciona em `file://` nos navegadores alvo; adicionar fallback/diagnóstico. | OCR offline validado nos navegadores da matriz. |

### Fase 3 — Qualidade de UI/inputs

| ID | Ação | Critério de aceite |
|---|---|---|
| P3.1 | Garantir acessibilidade do input de arquivo. | O `label for="fileInput"` cobre a área clicável; `input` não depende de CSS que o torne inacessível; teclado/foco funcionam. |
| P3.2 | Melhorar feedback de estado. | Estados distintos: aguardando arquivo, arquivo selecionado, processando, revisão necessária, rejeitado, erro de dependência. Mensagem nunca some silenciosamente. |
| P3.3 | Endurecer drag & drop. | Aceitar drop com múltiplos arquivos? Hoje pega o primeiro — definir comportamento e mensagem. Ignorar tipos não suportados com erro claro. |
| P3.4 | Validar reset de estado. | `selectFile()` já reseta estado; cobrir com teste para evitar regressão (filtros, review, exports, dashboard, tabela). |
| P3.5 | Revisar comportamento pós-processamento com saldo desconhecido. | Já existe lógica; validar UX dos botões OFX/dashboard desabilitados e títulos explicativos. |

### Fase 4 — Testes e CI

| ID | Ação | Arquivos | Critério de aceite |
|---|---|---|---|
| P4.1 | Criar E2E de build **sem stubs de CDN**. | `test/e2e/` | Build online com rede real (ou servidor local controlado) importa OFX; build offline importa OFX sem rede. |
| P4.2 | Criar E2E de degradação. | `test/e2e/` | Simular falha de PDF.js/CDN: UI de seleção/input continua funcional; erro é exibido apenas na ação afetada. |
| P4.3 | Cobrir interações reais de input. | `test/e2e/` | Casos para `setInputFiles`, clique no label/zona, drag & drop, limpar seleção, reprocessar outro arquivo. |
| P4.4 | Cobrir filtros e ordenação em build. | `test/e2e/` | Busca, tipo, datas, descrição, doc, limpar filtros e ordenação funcionam após importação. |
| P4.5 | Adicionar smoke de navegador real para PDF/OCR conforme matriz. | `test/e2e/` ou script dedicado | Pelo menos um PDF textual e um caso OCR offline passam no artefato suportado. |
| P4.6 | Separar tiers. | `test/run.cjs`, `package.json` | `test:ci` inclui smoke de build real; testes pesados/OCR podem ficar em tier explícito. |

### Fase 5 — Distribuição e documentação

| ID | Ação | Critério de aceite |
|---|---|---|
| P5.1 | Documentar como usar cada artefato. | README ou doc indica: quando usar fonte, online, offline; pré-requisitos; limitações. |
| P5.2 | Definir política de `dist/`. | Ou versionar artefatos de release, ou publicar em release/CI artifact com checksum; nunca deixar usuário depender de dist stale sem aviso. |
| P5.3 | Adicionar verificação de integridade do build. | Script/CI compara que dist foi gerado a partir do fonte atual, ou gera em CI e publica. |
| P5.4 | Registrar troubleshooting. | Erros comuns: CDN bloqueado, `file://`, OCR sem modelo, PDF.js ausente, worker incompatível. |

## 5. Backlog técnico (melhorias/adaptação)

- **Modularizar bootstrap:** extrair geração de bootstrap para funções testáveis; evitar HTML string gigante difícil de auditar.
- **Reduzir tamanho do offline:** avaliar compressão, split por capacidade, ou build “offline-lite” sem OCR + “offline-full”.
- **CSP-friendly:** evitar dependência de inline script onde possível, ou documentar CSP necessária.
- **Observabilidade:** expor versão do app, versão das libs e modo de bootstrap no console/UI para suporte.
- **Acessibilidade:** revisar foco, aria-labels, contraste e navegação por teclado nos controles de filtro/tabela.
- **Internacionalização/encoding:** manter UTF-8 consistente; validar textos com acentuação no build.
- **Segurança:** manter política de não enviar PDFs para OCR remoto; revisar mensagens para não expor dados sensíveis em logs.

## 6. Riscos e dependências

| Risco | Impacto | Mitigação |
|---|---|---|
| Mudança de versão do PDF.js/tesseract quebra API | Build falha ou OCR/PDF para | Matriz de versões fixa, smoke real em CI, changelog de upgrade. |
| Build offline muito grande/lento para abrir | UX ruim | Medir tempo de carga; considerar variante lite. |
| `file://` com restrições de worker/blob/module | Offline não inicia em alguns browsers | Matriz explícita; fallback para servidor local estático quando necessário. |
| CDN bloqueado em ambiente corporativo | Build online inutilizável | Bootstrap tolerante a falha + opção offline; documentação clara. |
| Testes E2E reais ficam flaky/lentos | CI instável | Separar smoke rápido de suite pesada; timeouts e fixtures locais controladas. |

## 7. Plano de validação

### 7.1 Smoke manual mínimo por artefato

Executar para **fonte**, **online** e **offline**:

1. Abrir a página; confirmar ausência de erro fatal no console.
2. Selecionar `.ofx` por clique; conferir nome, botão habilitado, processamento, tabela.
3. Selecionar `.ofx` por drag & drop.
4. Usar filtros (busca, tipo, datas, descrição, doc) e limpar filtros.
5. Ordenar colunas.
6. Exportar CSV/PDF/OFX após revisão quando aplicável.
7. Repetir com PDF textual suportado.
8. No offline/ambiente suportado, testar PDF image-only com OCR.

### 7.2 Cenários de falha obrigatórios

| Cenário | Esperado |
|---|---|
| Build online sem rede/CDN bloqueado | Seleção/input e UI básica funcionam; processamento PDF/OCR/exportações dependentes falham com mensagem clara. |
| Chart.js ausente | Importação e tabela funcionam; dashboard indisponível com aviso. |
| jsPDF ausente | Exportação PDF indisponível; CSV/OFX não afetados indevidamente. |
| PDF.js ausente | Importação OFX funciona; PDF falha com erro claro. |
| Tesseract indisponível | PDF textual funciona; image-only falha com orientação. |

### 7.3 Comandos de verificação

```powershell
npm run build
npm test
npm run test:ci
# adicionar após implementação:
npm run test:e2e:builds
npm run test:e2e:degraded
```

## 8. Critérios de conclusão

O trabalho pode ser considerado concluído quando:

- A causa raiz P1 estiver corrigida e coberta por teste automatizado sem stub cego de CDN.
- Seleção/input de arquivo funcionar nos artefatos suportados, inclusive em falha parcial de dependências.
- Fonte e builds estiverem alinhados em versões/configuração crítica.
- A matriz de execução suportada estiver documentada.
- O checklist de validação da seção 7 passar no ambiente alvo.