# Direcionamento estratégico

## Tese de produto

Posicionar a aplicação como **conversor/normalizador local de arquivos financeiros operacionais**: uma camada de interface e tradução entre arquivos estranhos/distintos da tesouraria e formatos familiares do meio corporativo.

> Não prometer “leitura mágica perfeita”. Prometer **normalização auditável, privacidade local e revisão humana onde há ambiguidade**.

## Dor que resolve

Tesouraria e operações financeiras recebem arquivos em formatos variados (OFX, PDFs bancários, exports legados, arquivos de imagem/scan), com qualidade inconsistente. O custo está em:

- abrir e entender cada formato;
- copiar/limpar manualmente;
- correr risco de erro silencioso;
- adaptar para planilha, ERP, conciliação ou arquivo.

## Proposta de valor

| Para quem | Dor | Valor entregue |
|---|---|---|
| Tesouraria | Muitos extratos/formatos | Importa, normaliza e exporta com revisão. |
| Conciliação | Divergência e retrabalho | Validação, alertas, FITID, base para comparação. |
| Contabilidade/ERP | Entrada manual | CSV/OFX/perfis de exportação compatíveis. |
| Compliance/Segurança | Dados sensíveis | Processamento local, OCR com consentimento. |

## SWOT

### Forças
- Processamento local-first e privacidade.
- Modelo canônico com `valid/review/rejected`.
- Builds single-file online/offline.
- OCR com consentimento e modo local.
- Base de testes automatizados.

### Fraquezas
- Cobertura limitada de formatos.
- Certificação real incompleta.
- Sem lote, API/CLI, workspace persistente.
- Layouts PDF frágeis a mudanças bancárias.
- Offline build pesado.

### Oportunidades
- Suporte a formatos padrão de tesouraria: CNAB 240/400, MT940, CAMT.053/054, CSV/XLSX.
- Perfis de exportação para ERP/planilhas.
- Mapeamento assistido para layouts desconhecidos.
- Conciliação, deduplicação e regras.
- Automação local (CLI/pasta monitorada).

### Ameaças
- Mudanças de layout dos bancos.
- Falsa confiança em OCR/extração.
- Conectores nativos/Open Finance reduzirem parte do problema.
- Expectativa de certificação contábil sem base.

## Princípios de direção

1. **Local-first por padrão**: dado sensível não sai sem necessidade/consentimento.
2. **Sem falso sucesso**: incerteza gera `review` ou `rejected`.
3. **Canonizar antes de integrar**: todo formato vira `StandardStatement`.
4. **Humano no circuito**: automação para o repetível; revisão para o ambíguo.
5. **Extensibilidade por contrato**: novos formatos entram por parser/mapeamento, não por gambiarra na UI.

## Apostas estratégicas

| Aposta | Retorno | Esforço | Prioridade |
|---|---|---:|---:|
| Perfis de exportação CSV/Excel configuráveis | Alto | Médio | P1 |
| Importação em lote + relatório de exceções | Alto | Médio | P1 |
| CNAB 240/400, MT940, CAMT, CSV/XLSX | Alto | Alto | P1/P2 |
| Mapeamento assistido para layout desconhecido | Alto | Alto | P2 |
| CLI/API local | Médio/Alto | Médio | P2 |
| Conciliação e deduplicação | Alto | Alto | P2/P3 |
| Trilha de auditoria e permissões | Médio | Médio/Alto | P3 |

## Não-objetivos (por enquanto)

- Ser sistema contábil/ERP.
- Prometer certificação automática sem revisão.
- Enviar documentos financeiros para serviços externos por padrão.
- Cobrir “qualquer formato” sem declarar matriz de suporte.