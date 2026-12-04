# Estado e plano de leitura de extratos

**Atualizado em:** 2026-12-03  
**Aplicação:** [`index.html`](./index.html)  
**Objetivo:** ler extratos PDF/OFX dos bancos identificados na pasta, sem transformar falhas de extração em dados financeiros aparentemente válidos.

## 1. Objetivos e princípios

1. Identificar o banco pelo conteúdo e pelo layout, nunca pelo nome do arquivo ou por sinais genéricos.
2. Distinguir zero real de valor ausente ou inválido.
3. Preservar sinais, datas, FITIDs, descrições e origem da extração.
4. Reconciliar saldos quando os dados permitirem; não tratar uma reconciliação aritmética como prova de que cada linha está correta.
5. Rejeitar campos essenciais inválidos e exigir revisão humana quando houver incerteza.
6. Manter os documentos financeiros no navegador; OCR processa localmente as imagens do PDF.
7. Testar cada layout com dados sintéticos e usar documentos reais apenas em validações locais; não copiá-los para fixtures nem publicá-los.

## 2. Estado da implementação

O JavaScript foi extraído do HTML para arquivos clássicos em `src/`. O HTML continua sendo o ponto de entrada e carrega os scripts em ordem, preservando a aplicação local sem empacotador.

### Fluxo e módulos

| Responsabilidade | Arquivo(s) |
|---|---|
| Modelo canônico, issues e validação | `src/domain/standard-statement.js` |
| Normalização numérica, datas e encoding OFX | `src/utils.js` |
| Leitura de texto/posições por página | `src/parsers/pdf/pdf-text-extractor.js` |
| Detecção do banco pelo texto | `src/parsers/pdf/pdf-bank-detector.js` |
| Helpers de valor/data para layouts PDF | `src/parsers/pdf/pdf-parser-utils.js` |
| Parsers PDF | `src/parsers/pdf/*-pdf-parser.js` |
| OCR local sob demanda | `src/application/pdf-ocr-service.js` |
| Roteamento e barreira de validação | `src/application/etl-orchestrator.js` |
| OFX/CSV/PDF e bloqueio de exportação | `src/exporters.js`, `src/ui-controller.js` |

### OFX e modelo

- OFX é lido como `ArrayBuffer`, decodificado por `OFXEncoding.detectAndDecode`, e analisado como SGML/XML ou pelo fallback regex.
- DOM e fallback usam `Num.parse` e `OFXDate.normalize` para transações e saldo.
- `Num.parse` retorna `NaN` para vazio/malformado; `StandardStatement.addTransaction` descarta a linha e registra erro, em vez de inserir zero.
- `StandardStatement` preserva FITID de origem e gera ID determinístico quando ausente. O hash curto não é criptográfico nem garante unicidade; duplicidades são detectadas pela validação.
- `sanityCheck` classifica a saída como `valid`, `review` ou `rejected`. Transações todas zeradas, saldo/valor inválido e issues de parser rejeitam. Saldo inicial desconhecido, saldo final desconhecido, extrato vazio e FITIDs duplicados exigem revisão ou geram aviso.
- Saldo final sem saldo inicial não é uma reconciliação independente. Se saldo inicial conhecido estiver disponível, o saldo inicial + movimentos deve igualar o final.

### PDFs e OCR

- O PDF é aberto uma vez. `PDFTextExtractor` extrai linhas ordenadas por página, preservando coordenadas dos itens; o parser Itaú reutiliza o texto extraído.
- `PDFBankDetector` usa assinaturas específicas; Agência/Conta sozinha não identifica Itaú. PDF sem texto segue para OCR; banco/layout desconhecido termina com erro explícito.
- Parsers implementados: Itaú, Banco do Brasil, Caixa textual, Sicoob e relatório OFX/Sicredi impresso em PDF. O smoke local passou pelos parsers de 48 PDFs textuais reais, além dos contratos sintéticos. Os dados extraídos ainda não foram conferidos linha a linha e **não certificam a leitura dos demais períodos/contas**.
- Para páginas sem camada de texto, `PDFOCRService` renderiza no navegador e chama Tesseract.js com idioma português. O PDF/imagem não é enviado para um serviço OCR. O mecanismo e os dados de idioma são obtidos do CDN da jsDelivr sob demanda; OCR precisa de rede para essa primeira carga.
- OCR abaixo de 70% de confiança é recusado. Mesmo acima desse limite, o resultado fica em `review` e exportações permanecem bloqueadas até a pessoa revisar a tabela e confirmar explicitamente. A confiança média do OCR não prova que cada valor financeiro está correto.
- A aplicação e o worker de PDF.js foram exercitados via `file://`; o worker/modelo do Tesseract e a revisão visual dos PDFs que exigem OCR ainda precisam de validação.

## 3. Inventário de documentos observado

Os documentos de entrada foram organizados em `samples/raw/`, preservando as nove subpastas de origem. O inventário encontrou **63 PDFs, 74 OFXs e 9 RARs**; são arquivos, não extratos únicos. `samples/raw/` está listado no `.gitignore` por conter dados financeiros reais.

| Família | PDFs | Layout observado | Estado do parser |
|---|---:|---|---|
| Itaú | 15 | Inclui um PDF de 9 páginas; o smoke reconheceu 14 arquivos como banco 341 | Parser existente ajustado; distribuição numérica da amostra auditada, falta conferência linha a linha |
| Banco do Brasil | 8 | Pesquisáveis, 5–7 páginas; movimento, balancete, C/D e descrições continuadas | `BancoBrasilPDFParser`; contrato sintético aprovado, falta validar PDFs reais |
| Sicoob | 8 | SISBR pesquisável, 10–13 páginas; datas DD/MM, C/D e histórico em linhas subsequentes | `SicoobPDFParser`; contrato sintético aprovado, falta validar PDFs reais |
| Caixa | 27 | 13 pesquisáveis; 14 identificados anteriormente como PDFs de uma página compostos por imagem | `CaixaPDFParser` textual e OCR local implementados; validação real e smoke test do OCR pendentes |
| Sicredi — relatório OFX em PDF | 5 | Extrato tabular exportado/imprimido de OFX, inclui FITID | `SicrediOFXPDFParser`; contrato sintético aprovado, falta validar PDFs reais |

Particularidades relevantes:

- **Banco do Brasil:** usar data de movimento, não balancete; valor com sufixo `C`/`D`; saldo anterior/diário não é transação; descrições Pix podem continuar em outra linha.
- **Sicoob:** ano da transação deve vir do período; tratar C/D, linhas continuadas e saldos diários/bloqueados.
- **Caixa:** usar o primeiro valor C/D da linha como movimento, não o saldo corrido; `SALDO DIA` é controle. A extração textual observada tem variações de acento.
- **Sicredi:** layout observado é relatório OFX impresso, não extrato nativo Sicredi. Preservar FITID e tipo. A separação Nome/Memo requer confirmação contra os PDFs reais.

O smoke test com PDF.js classificou **15 PDFs sem texto extraível** como image-only e pendentes de OCR. O inventário anterior atribuía 14 PDFs image-only à Caixa; a origem do 15º e sua classificação por família ainda precisam ser conferidas.

## 4. Evidências e diagnósticos

### 4.1 OFX Itaú Conta Garantia — líquido zero legítimo

Inspeção local do arquivo indicado no histórico encontrou 38 transações: 19 créditos e 19 débitos. Nenhum `TRNAMT` individual é zero; créditos e débitos somam R$ 226.045,12 cada, saldo líquido zero e `BALAMT` zero. Portanto, saldo líquido zero não indica falha de parse nesse arquivo. Foi incluído teste sintético de movimentos não-zero que se anulam.

### 4.2 PDF Itaú de 9 páginas — distribuição

Foi reexecutado localmente o padrão regex do parser sobre a amostra que originou o alerta:

| Medida | Resultado |
|---|---:|
| Correspondências | 402 |
| Linhas de saldo ignoradas | 19 |
| Transações restantes | 383 |
| Créditos | 75 / R$ 312.497,28 |
| Débitos | 308 / -R$ 312.373,54 |
| Líquido | R$ 123,74 |
| Transações acima de R$ 100 em valor absoluto | 323 |
| Abaixo de R$ 10 / abaixo de R$ 1 | 16 / 9 |
| Maior valor absoluto | R$ 61.422,94 |
| Descrições aceitas contendo “SALDO” | 0 |
| Dias com movimentação / dias com linha de saldo detectada | 20 / 19 |

Os números refutam a hipótese de que as 383 linhas sejam apenas pequenos saldos capturados: há volume bruto alto e nenhuma descrição `SALDO` permaneceu nas transações. Ainda falta conferir amostras de cada página, verificar a linha de saldo ausente e comparar quantidade/valores com a tabela visual do PDF. A igualdade entre saldo final e saldo inicial calculado a partir do líquido não valida, por si só, a extração linha a linha.

### 4.3 Evidências anteriores fornecidas pelo usuário

- Logs reportaram detecção Itaú com 4/6 sinais, 124 caracteres acentuados Windows-1252 em OFX Sicoob, normalização de timezone e reconciliação entre dois períodos Sicoob.
- Esses resultados são evidências úteis relatadas, mas não foram reproduzidos com o mesmo navegador/arquivos nesta etapa.
- FITID determinístico e preservação do FITID original têm teste automatizado sintético. Round-trip com arquivo original ainda pendente.

## 5. Contrato de validação e experiência

1. **`valid`:** libera a tabela e exportações.
2. **`review`:** apresenta os dados, mas bloqueia CSV/PDF/OFX e dashboard até a pessoa clicar em “Confirmo que revisei os dados”.
3. **`rejected`:** erro explícito; não mostra uma importação como sucesso e não permite exportar.

Motivos de revisão incluem saldo inicial indisponível, saldo final não identificado, extrato sem transações, FITIDs duplicados e qualquer uso de OCR. Erro de parse de campo essencial, linha com valor inválido e todas as transações zeradas rejeitam o extrato.

Saldo desconhecido é exibido como “Não identificado”, nunca como R$ 0,00. Sem saldo final, o OFX e o dashboard ficam indisponíveis; CSV/PDF podem ser liberados após revisão, e o PDF informa que o saldo não foi identificado.

Não afirmar “reconciliado” se o saldo inicial não veio do documento. A validação aritmética baseada apenas no saldo final e na soma líquida produz um saldo inicial implícito, não uma verificação independente.

## 6. Plano de trabalho — sete passos

| # | Etapa | Situação |
|---:|---|---|
| 1 | Fechar os diagnósticos Itaú: Conta Garantia e distribuição do PDF de 383 linhas | **Parcialmente concluído.** OFX confirmado como líquido zero real; distribuição do PDF auditada por agregados. Conferência visual linha a linha pendente. |
| 2 | Tornar parse numérico estrito e normalizar datas/saldos OFX | **Implementado e coberto por testes sintéticos.** |
| 3 | Criar detector PDF específico, inclusive rejeição de layouts desconhecidos | **Implementado e coberto por testes sintéticos.** |
| 4 | Criar parsers pesquisáveis BB, Caixa, Sicoob e Sicredi OFX-PDF; integrar Itaú | **Implementado e exercitado.** Contratos sintéticos passam; o smoke local analisou 48 PDFs textuais. Um PDF Sicoob foi rejeitado por valores sem marcador C/D; falta conferir visualmente e validar outras contas/períodos. |
| 5 | Processar PDFs Caixa imagem-only por OCR local ou falhar explicitamente | **Implementado.** Falta smoke test de worker/modelo em `file://` e conferência visual de scans reais. |
| 6 | Ligar validação à interface e impedir falso sucesso/exportação sem revisão | **Implementado.** `review` exige confirmação explícita; `rejected` bloqueia o fluxo. |
| 7 | Validar exports, round-trip FITID, CSV no Excel e reconciliação entre períodos | **Parcial.** Preservação de FITID e bloqueio de exportação estão em testes sintéticos; Excel, round-trip real e reconciliação de documentos reais pendentes. |

## 7. Testes e como executar

O projeto usa o runner nativo do Node; Playwright é a única dependência de desenvolvimento para E2E:

```powershell
npm test                    # suíte completa
npm run test:unit
npm run test:integration
npm run test:e2e
npm run test:critical
npm run test:important
npm run test:alert
npm run test:noncritical
npm run test:ci             # critical + important
npm run samples:smoke       # validação local agregada dos documentos em samples/raw
```

A suíte tem **20 testes** em `test/unit/`, `test/integration/` e `test/e2e/`. Cada teste recebe um tier (`critical`, `important`, `alert` ou `noncritical`); os comandos filtram essas marcas. O E2E abre a aplicação no Chromium, importa OFX sintético em memória e confirma que as exportações só liberam após revisão. Não depende dos extratos pessoais.

O comando `samples:smoke` usa PDF.js real e os parsers da aplicação localmente; o resumo não imprime nomes de arquivos, contas, descrições ou valores. No inventário atual: todos os 74 OFXs foram decodificados/analisados e ficaram em `review`; 48 PDFs textuais foram reconhecidos e analisados, todos em `review` exceto um PDF Sicoob rejeitado por três linhas sem marcador C/D; 15 PDFs ficaram pendentes de OCR. Quatro PDFs Banco do Brasil também geraram avisos de saldo diário ambíguo. A validação não altera os documentos e retorna código de saída não-zero se houver rejeições, erros/layout desconhecido ou OCR pendente.

Esse smoke check comprova execução e detecta casos que exigem atenção, **não certifica a exatidão das transações**: ainda falta OCR das amostras pendentes e conferência visual/independente das linhas e saldos. Os arquivos reais permanecem ignorados pelo Git e não são usados como fixtures.

## 8. Critérios para declarar leitura confiável

Para cada banco/layout e mais de uma conta/período:

- detectar banco e conta pelo documento;
- conferir total de transações por página e todas as linhas ambíguas;
- conferir datas, valores, sinal C/D, histórico, documento e FITID;
- confirmar que saldos diários/bloqueados não viraram movimentações;
- comparar saldo inicial e final com valores independentes do PDF/OFX quando disponíveis;
- testar arquivos com acentos, layouts em mais de uma página e variações de exportação;
- executar scans Caixa em navegador real, confirmar confiança e legibilidade;
- abrir CSV no Excel e testar round-trip OFX sem perda de acentos/FITID;
- confirmar que arquivos desconhecidos ou incompletos falham explicitamente.

## 9. Estado da conclusão

A aplicação foi dividida em módulos, tem parsers iniciais para os layouts inventariados, tratamento estrito de valores, validação com barreira de revisão e OCR local sob demanda. **Ainda não se deve declarar leitura certificada de todos os arquivos.** O próximo trabalho é validar os parsers contra PDFs reais sem persistir seus dados no código, executar o smoke test do OCR local, conferir visualmente o Itaú de 9 páginas e concluir os testes de exportação e reconciliação real.
