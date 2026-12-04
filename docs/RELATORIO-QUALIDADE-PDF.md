# Relatório de qualidade, benchmark e eficácia — importação de PDF

Data: 2026-12-04. Escopo: os **64 PDFs** de exemplo em `samples/raw`, executados com PDF.js real
(no navegador, via Playwright), mais os 74 OFX de exemplo e o fluxo completo do orquestrador.

> Regra adotada: **"valid" só quando há reconciliação exata** entre saldo inicial, soma das
> transações e saldo final. "review" significa dado incompleto — **não** é aprovação disfarçada.

## 1. Resultado executivo

| Indicador | Antes | Depois |
|---|---|---|
| Testes automatizados | 37/37 (mas somente fixtures sintéticas) | **39/39** (inclui 2 testes de regressão Itaú com layout real) |
| PDFs com falha de execução no smoke test | **64/64 (100%)** | **0/64** |
| Transações extraídas dos PDFs no smoke test | **0** | **8.885** |
| PDFs aprovados (`valid`, reconciliação fechada) | **0** | **12** |
| PDFs em `review` (com motivo visível) | 0 (erros genéricos) | 33 |
| PDFs rejeitados com diagnóstico | 0 | 4 |
| PDFs que exigem OCR (imagem pura) | 0 (erro genérico) | 15 |
| Fluxo real do orquestrador no PDF problemático | falha/dado errado | **`valid`, 330 transações, reconciliação `matched`** |

O número que importa: o arquivo **`LIMA ITAU 09 2026 995578 ... (1).pdf`** passou de
**18 transações, líquido −2.323,06 e saldo 339,98 (review)** para
**330 transações, líquido +95,77, saldo final 154,08, saldo inicial 58,31, reconciliação exata e status `valid`**.
A aplicação agora aprova de fato — e o faz com verificação, não com "blind feature".

## 2. Causas-raiz encontradas (erros "crassos")

### 2.1 Smoke test quebrado — todos os PDFs viravam "erro"
`tools/validate-samples.cjs` chamava `pdfjsLib.getDocument()` diretamente, sem passar por
`PDFRuntime.ensurePdfJs()`. Resultado: `No "GlobalWorkerOptions.workerSrc" specified.` — exceção
capturada e **silenciada**, classificando os 64 PDFs como `unresolved/error`. O relatório ficava
"limpo" enquanto nenhum PDF era testado de verdade. Corrigido: o smoke test agora inicializa o
runtime e expõe a mensagem de erro real.

### 2.2 Parser Itaú — a regressão grave
O parser achatava todo o texto (`replace(/\s+/g, ' ')`) e usava um único regex com lookahead:

```js
/(\d{2}\/\d{2}\/\d{4})\s+([\s\S]*?)\s+(-?[\d.]+,\d{2})(?=\s+\d{2}\/\d{2}\/\d{4}|...)/g
```

Esse regex associa **a data de uma linha ao valor da linha seguinte**. Consequências no PDF de setembro:

- 18 transações em vez de **330** (94,5% de perda);
- descrições "fundidas" contendo dezenas de lançamentos (uma delas com mais de 1.000 caracteres);
- valores e datas deslocados (líquido −2.323,06 em vez de +95,77);
- saldo final 339,98 retirado do cabeçalho "Saldo total" — que é o saldo **atual na data de geração
  (04/11)**, não o saldo do período (30/09 = 154,08);
- nenhum saldo inicial era extraído, então `OPENING_BALANCE_UNKNOWN` marcava tudo como `review` —
  um status que **parecia** cautela, mas escondia um parse incorreto.

**Correção:** parsing orientado a linhas (`PDFTextExtractor.lines`). Cada linha iniciada por
`DD/MM/AAAA` é um lançamento, com o valor no fim da linha; linhas `SALDO ANTERIOR`,
`SALDO TOTAL DISPONÍVEL DIA` e `SALDO EM CONTA CORRENTE` alimentam abertura/fechamento; linhas
sem data que antecedem o lançamento são continuação da descrição. Agora há validação por
reconciliação — se os números não fecham, o extrato é **rejeitado com o valor da divergência**.

### 2.3 Status "review" sem motivo visível
`sanityCheck()` guardava `DUPLICATE_FITID`, `ENDING_BALANCE_UNKNOWN`, `NO_TRANSACTIONS` etc.
apenas numa cópia local; `statement.warnings` ficava vazio enquanto a UI mostrava "review".
Corrigido: os arrays do objeto agora espelham o resultado da validação. Avisos duplicados em
chamadas repetidas de `sanityCheck()` também foram eliminados (o orquestrador chama de novo).

### 2.4 FITID falso-positivo
Lançamentos legítimos com mesma data/valor/descrição (ex.: dois PIX idênticos no mesmo dia)
colidiam no hash e geravam `DUPLICATE_FITID`. O gerador agora diferencia a ocorrência mantendo
FITIDs originais de OFX intactos.

## 3. Eficácia por banco (PDFs reais)

| Banco | Arquivos | Transações | `valid` | `review` | `rejected` | Observações |
|---|---:|---:|---:|---:|---:|---|
| 341 — Itaú | 15 | 3.981 | **12** | 0 | 3 | 2 rejeições são o mesmo extrato duplicado (divergência de R$ 0,01); 1 é divergência de R$ 35,22 |
| 001 — Banco do Brasil | 8 | 1.263 | 0 | 8 | 0 | 4 com `AMBIGUOUS_DAILY_BALANCE`; nenhum traz saldo inicial |
| 104 — Caixa | 13 | 83 | 0 | 13 | 0 | `OPENING_BALANCE_UNKNOWN` — saldo inicial não presente no documento |
| 748 — Sicredi (PDF renderizado de OFX) | 5 | 860 | 0 | 5 | 0 | sem saldo inicial; reconciliação indisponível |
| 756 — Sicoob | 8 | 2.698 | 0 | 7 | 1 | `03.pdf` tem 3 linhas com valor `*`, sem marcador C/D — rejeitado com alerta |
| Sem texto (imagem) | 15 | 0 | — | — | — | exigem OCR; o smoke test não executa OCR por decisão explícita |

Os 74 OFX de exemplo seguem processando (14.179 transações no total), todos em `review` pelo
mesmo motivo honesto: saldo inicial/reconciliação indisponível. Um detalhe a corrigir depois:
23 arquivos reportam `bankId` `0341` em vez de `341` (zero à esquerda).

## 4. Benchmark

Execução do parser sobre os 64 PDFs, mesma máquina, PDF.js real, OCR desligado:

| Métrica | Valor |
|---|---|
| Tempo total (64 arquivos) | **2,4 s** |
| Mediana por arquivo | **31 ms** |
| p95 por arquivo | **80 ms** |
| Pior caso | **264 ms** (PDF de 10 páginas / 33 mil caracteres) |
| Vazão | ~27 PDFs/s; o PDF de setembro (330 transações, 10 páginas) leva ~140 ms |
| Orquestrador completo (com aquecimento do worker) | 1.172 ms no primeiro arquivo, **139 ms** nos seguintes |

Não há "ineficiência estrutural": o custo é dominado pela decodificação do PDF, não pelo parser.
O único caminho caro é OCR, que não foi incluído neste benchmark.

## 5. O que ainda impede aprovação — e por quê

1. **4 PDFs rejeitados por reconciliação.** São divergências reais nos dados extraídos:
   - dois exemplares do extrato 20/07–18/08: **R$ 0,01** de diferença (provável arredondamento no
     PDF de origem). Hoje o alerta informa o valor exato;
   - `LIMA ITAU 02 2026`: **R$ 35,22**. O texto extraível não contém essa transação — é uma
     limitação do documento, não do parser. Rejeitar é mais correto que inventar um lançamento.
2. **15 PDFs de imagem pura.** Precisa de OCR local. Foram separados explicitamente; não são
   contados como "erro" nem como "aprovado".
3. **33 PDFs em `review`.** Na maioria, o documento não traz saldo inicial. Isso é uma limitação
   de informação, não um bug — mas significa que **"review" não é aprovação**. Para chegar a
   `valid` nesses casos seria preciso o usuário informar o saldo inicial (recurso de UI) ou
   cruzar com o extrato OFX do mesmo período.
4. **1 PDF Sicoob rejeitado** por 3 linhas com marcador `*`. A regra atual prefere rejeitar a
   adivinhar sinal. Se o banco confirmar que `*` equivale a crédito nestas linhas, a regra pode
   ser relaxada com aviso explícito.

## 6. Como reproduzir

```bash
npm test                         # 39 testes (unit/integration/e2e)
npm run samples:smoke            #quality gate dos 64 PDFs + 74 OFX (status, issues, reconciliação)
npm run samples:diagnose         # diagnóstico por arquivo + benchmark de tempo
npm run samples:audit-itau       # compara linhas reais do PDF Itaú vs saída do parser
npm run samples:orchestrator     # valida o fluxo REAL ETLOrchestrator.processFile
node tools/dump-pdf.cjs <pdf>    # auditoria linha a linha de um PDF específico
npm run build:all                # reconstrói dist/online e dist/offline
```

Ferramentas novas: `tools/diagnose-pdfs.cjs` (não silencia exceções, mede tempo e mostra o motivo),
`tools/audit-itau.cjs` (ground truth por reconciliação), `tools/check-orchestrator.cjs` (teste do
caminho que o usuário realmente usa) e `tools/dump-pdf.cjs` (inspeção de linhas).

## 7. Limitações honestas deste relatório

- Não foi executado OCR nos 15 PDFs de imagem; a eficácia do OCR não é afirmada aqui.
- A verificação linha a linha com ground truth independente foi feita apenas para os PDFs Itaú,
  usando os próprios saldos diários do documento como referência. Para os demais bancos, o
  resultado é o do parser, não uma certificação de exatidão.
- `valid` significa reconciliação interna consistente. Não significa que o PDF do banco esteja
  correto — se o documento vier errado, a reconciliação tende a detectar, mas não garante.
