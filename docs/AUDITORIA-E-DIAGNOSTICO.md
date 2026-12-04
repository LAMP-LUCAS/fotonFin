# Auditoria e diagnóstico

## Escopo da auditoria

Auditoria técnica e operacional do repositório `etl-bancario`, com foco em: builds/UI, confiabilidade de extração, privacidade, manutenibilidade e adequação à dor de tesouraria (arquivos financeiros heterogêneos).

## Resumo executivo

| Área | Situação | Evidência |
|---|---|---|
| Build/geração | **OK** | `npm run build` gera online/offline. |
| Testes automatizados | **OK** | `npm test`: 37/37 passando (14 E2E, 4 integração, 19 unit). |
| Seleção/input em builds | **Corrigido** | Bootstrap injeta UI antes de deps opcionais; testes de resiliência cobrem CDN offline. |
| OCR | **Controlado com consentimento** | Modo `prompt/local/online`, confirmação antes de download, single-flight, verificação de disponibilidade. |
| Cobertura de formatos | **Limitada** | OFX + PDFs Itaú/BB/Caixa/Sicoob/Sicredi OFX-PDF; sem CNAB/MT940/CAMT/XLSX. |
| Certificação real | **Pendente** | `docs/ESTADO-E-PLANO-ETL.md`: smoke local útil, mas não certifica extração linha a linha. |
| Privacidade | **Boa base** | Processamento local; `samples/raw` ignorado; sem commit de amostras reais. |
| Organização | **Melhorada** | Documentação centralizada em `docs/`; políticas de release/contribuição/operação. |

## Achados positivos

1. **Modelo canônico com validação**: `StandardStatement` impede parte importante de falsos positivos (valor inválido não vira zero; review bloqueia exportação).
2. **Privacidade local-first**: adequado para dados financeiros sensíveis.
3. **Degradação por capacidade**: UI não depende totalmente de PDF/Chart/jsPDF/Tesseract.
4. **Distribuição simples**: single-file offline para ambientes restritos.
5. **TDD presente**: suíte cobre regras críticas, integração e E2E de builds.

## Debilidades e riscos

| ID | Severidade | Debilidade | Risco | Mitigação recomendada |
|---|---|---|---|---|
| D1 | Alta | Cobertura limitada de formatos bancários/tesouraria | Ferramenta não resolve casos comuns do dia a dia | Priorizar CNAB 240/400, MT940, CAMT.053, CSV/XLSX bancário. |
| D2 | Alta | Certificação real incompleta | Usuário pode confiar em extração não conferida | Matriz por banco/conta/período com status experimental/revisado/certificado. |
| D3 | Média | OCR pode errar campo financeiro | Divergência contábil/operacional | Manter revisão obrigatória, destacar campos de baixa confiança, diff visual. |
| D4 | Média | Sem lote/consolidação | Baixa eficiência em tesouraria | Batch import, fila, relatório de exceções, export consolidado. |
| D5 | Média | Sem CLI/API | Difícil automatizar | Expor engine por CLI e API local. |
| D6 | Média | Layout PDF frágil | Quebra com mudança bancária | Parser versionado, fixtures sintéticas, detecção por assinatura, fallback assistido. |
| D7 | Baixa | Offline build pesado (~17 MiB) | Custo de distribuição/abertura | Variante lite/full, lazy load de OCR. |
| D8 | Baixa | `file://` e políticas de browser | Comportamento variável | Recomendar `npm run dev`/servidor local; matriz de browsers suportados. |

## Avaliação por dimensão

### Confiabilidade

- **Bom**: validação, review gate, parse numérico estrito, preservação FITID.
- **A melhorar**: certificação por amostras reais, reconciliação independente, testes de round-trip com arquivos reais anonimizados/sintetizados.

### Segurança e privacidade

- **Bom**: local-first, OCR com consentimento, `.gitignore` cobre `samples/raw` e formatos sensíveis.
- **A melhorar**: política explícita de retenção local, limpeza de cache, redaction em logs/exportações de debug.

### Manutenibilidade

- **Bom**: separação por domínio/aplicação/parsers/UI, testes 37/37.
- **A melhorar**: reduzir acoplamento global em scripts clássicos, formalizar contrato de parser, documentar matriz de compatibilidade.

### Produto/UX

- **Bom**: fluxo simples, feedback claro, degradação.
- **A melhorar**: onboarding para tesouraria, presets de exportação, batch, assistente para layout desconhecido.

## Conclusão da auditoria

O projeto tem **boa base técnica e de confiança** para ser uma ferramenta de interface/tradução financeira local. O principal gap não é “funcionar”, mas **cobrir a variedade operacional real** e **escalar o fluxo de tesouraria** (lote, mapeamento, formatos padrão, integrações) sem perder a disciplina de validação e privacidade.