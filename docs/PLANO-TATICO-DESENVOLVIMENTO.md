# Plano tático de desenvolvimento

## Objetivo

Evoluir o ETL bancário de conversor de layouts específicos para uma **plataforma local de tradução de arquivos financeiros operacionais**, mantendo confiabilidade, privacidade e simplicidade.

## Roadmap por horizonte

### H1 — Confiabilidade e eficiência operacional (0–6 semanas)

| Iniciativa | Entregas | Critério de aceite | Métrica |
|---|---|---|---|
| Matriz de suporte | Tabela por formato/layout com status experimental/revisado/certificado | Cada parser tem status, limitações e fixtures | % layouts com status declarado |
| Perfis de exportação | CSV/Excel configurável (colunas, delimitador, decimal, data, sinal) | Usuário salva/aplica perfil | Tempo para preparar arquivo para ERP/planilha |
| Batch import | Múltiplos arquivos, fila, resumo por arquivo | Processa N arquivos com relatório de erros/review | Arquivos/hora, taxa de exceção |
| Relatório de exceções | Motivos de review/reject por arquivo/campo | Exportável em CSV/JSON | % arquivos com diagnóstico acionável |
| Hardening de testes | Fixtures sintéticas por banco, regressão de UI/build | CI verde com critical+important | Cobertura de casos críticos |

### H2 — Cobertura de tesouraria (6–14 semanas)

| Iniciativa | Entregas | Critério de aceite | Métrica |
|---|---|---|---|
| CNAB 240/400 | Parser + modelo canônico + export | Arquivos de amostra sintética validados | Taxa de parse/review |
| MT940/CAMT.053 | Ingestão padrão bancário | Campos essenciais preservados | % campos mapeados |
| CSV/XLSX bancário | Importador com mapeamento de colunas | Usuário mapeia e salva preset | Tempo de configuração |
| Mapeamento assistido | UI para layout desconhecido | Perfil salvo e reutilizado | Reuso de perfil |
| CLI local | `etl convert/import/validate` | Roda sem UI, mesmo engine | Automação possível |

### H3 — Integração e governança (14+ semanas)

| Iniciativa | Entregas | Critério de aceite | Métrica |
|---|---|---|---|
| Conciliação | Extrato x planilha/ERP | Relatório de divergências | Tempo de conciliação |
| Deduplicação/regras | Regras por descrição/documento/valor/data | Regras auditáveis | Redução de retrabalho |
| Trilha de auditoria | Quem/quando/o que mudou/confirmou | Log exportável | Rastreabilidade |
| Plugins de parser | Contrato estável de extensão | Parser externo passa testes de contrato | Tempo para novo formato |

## Táticas de engenharia

### TDD
- Escrever teste falhando antes da correção/feature.
- Separar unit (regra), integration (pipeline), e2e (UI/build).
- Todo bug de produção vira teste.

### DDD/modularidade
- `domain`: invariantes e status; sem dependência de UI/browser.
- `application`: orquestração, capabilities, políticas.
- `parsers`: adaptadores por formato/layout.
- `ui`: interação e feedback; sem regra financeira duplicada.

### DRY e anti-godfile
- Limite prático: arquivo cresce > ~300 linhas, avaliar extração por responsabilidade.
- Centralizar versões/config em `package.json` e build.
- Reutilizar `PDFRuntime`, `StandardStatement`, helpers de validação.

## Táticas de produto

- **Transparência**: mostrar origem, confiança, campos inferidos e pendências.
- **Revisão humana**: nunca ocultar ambiguidade.
- **Presets**: exportação e mapeamento salvos por banco/ERP.
- **Modo assistido**: layout desconhecido gera rascunho de mapeamento, não resultado silencioso.

## Métricas

| Métrica | Objetivo |
|---|---|
| Taxa de arquivos processados sem rejeição técnica | Subir por formato suportado |
| Taxa de arquivos em review | Diminuir com melhor parser/mapeamento |
| Tempo médio de preparação por arquivo | Reduzir com batch/presets |
| Taxa de regressão em build/UI | Próxima de zero com E2E resilience |
| Cobertura de formatos de tesouraria | Aumentar por roadmap |

## Higiene de dados e Git

- Nunca versionar `samples/raw` ou extratos reais.
- `.gitignore` deve cobrir amostras, artefatos e caches.
- Se dados sensíveis entrarem no histórico: remover com `git filter-repo`/BFG, rotacionar credenciais expostas, invalidar artefatos e comunicar.
- Neste repositório, a estrutura atual foi preparada sem rastrear `samples/raw`.

## Critérios de pronto (Definition of Done)

- Testes automatizados passando.
- Build online/offline gerado.
- Documentação atualizada.
- Sem dados sensíveis versionados.
- Mudança cobre caso feliz, erro e degradação.