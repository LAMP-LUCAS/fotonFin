# Arquitetura

## Objetivo arquitetural

Converter arquivos financeiros heterogêneos (OFX/PDF, com OCR quando necessário) em um **modelo canônico validado**, permitindo revisão humana e exportação para formatos corporativos familiares (CSV/PDF/OFX), com privacidade local-first.

## Visão em camadas

```text
Entrada (arquivo)
  -> Extração/Decodificação
      -> OFX: encoding + parser SGML/XML/regex
      -> PDF: pdf.js + PDFTextExtractor + PDFBankDetector
      -> OCR: PDFOCRService (local/online com consentimento)
  -> Parsers por layout/banco
  -> Modelo canônico: StandardStatement
  -> Validação: valid | review | rejected
  -> UI: revisão, filtros, dashboard, confirmação
  -> Exportação: CSV / PDF / OFX (bloqueada sem revisão quando aplicável)
```

## Módulos principais

| Área | Arquivos | Responsabilidade |
|---|---|---|
| Domínio | `src/domain/standard-statement.js` | Entidade canônica, issues, sanity check, reconciliação, status de validação. |
| Utilitários | `src/utils.js` | Parsing numérico estrito, datas OFX/BR, normalização, CSV/HTML escape. |
| Logging | `src/logger.js` | Logs estruturados, métricas, inspeção de segurança. |
| PDF runtime | `src/application/pdf-runtime.js` | Inicialização única de PDF.js/worker, tolerante a carregamento assíncrono. |
| OCR | `src/application/pdf-ocr-service.js` | Disponibilidade, modo `prompt/local/online`, consentimento antes de download, single-flight, extração por página. |
| Orquestração | `src/application/etl-orchestrator.js` | Roteia por tipo de arquivo, detecta banco/layout, aciona OCR, parser e validação. |
| Parsers OFX | `src/parsers/ofx-parser.js` | Decodificação, parse SGML/XML, fallback regex, preservação FITID. |
| Parsers PDF | `src/parsers/pdf/*.js` | Extração de texto, detecção de banco, parsers Itaú/BB/Caixa/Sicoob/Sicredi OFX-PDF. |
| Exportação | `src/exporters.js` | Validação antes de exportar, CSV/PDF/OFX. |
| UI | `src/ui-controller.js`, `src/application/dashboard-view.js` | Seleção/input, processamento, revisão, filtros, tabela, dashboard, exportações, feedback de capacidade. |
| Build | `tools/build.cjs` | Gera single-file online/offline; injeta scripts da app antes de deps opcionais; deriva versões do `package.json`. |

## Contratos importantes

### StandardStatement

- `meta`: banco, conta, período, formato, origem de extração, confiança OCR.
- `transactions`: data normalizada, valor assinado, descrição, documento, FITID/ID determinístico.
- `balance`: saldo inicial/final/conhecido.
- `validation`: `ok`, `status`, `errors`, `warnings`, `reconciliation`.

### Regras de validação

- `valid`: exportações liberadas.
- `review`: dados exibidos; exportações bloqueadas até confirmação explícita do usuário.
- `rejected`: falha explícita; sem falso sucesso.

Casos típicos de review: saldo inicial/final desconhecido, OCR utilizado, extrato vazio com incerteza, FITIDs duplicados. Casos de rejeição: valor essencial inválido, parse quebrado, transações todas zeradas de forma inválida.

## Decisões de resiliência

- **Bootstrap tolerante a falha**: UI registra listeners mesmo se PDF.js/CDN falhar.
- **Degradação por capacidade**: PDF, Chart, jsPDF e Tesseract afetam apenas funções correspondentes.
- **OCR deliberado**: sem download implícito; verificação de disponibilidade e single-flight.
- **Privacidade local-first**: processamento no navegador; amostras reais fora do Git.

## Extensão: adicionar novo parser

1. Implementar parser em `src/parsers/pdf/` ou `src/parsers/`.
2. Detectar layout com assinatura específica em `pdf-bank-detector.js` ou roteador equivalente.
3. Produzir `StandardStatement` com issues claras, sem inventar valores.
4. Cobrir com testes unitários sintéticos e integração.
5. Atualizar matriz de suporte/documentação.