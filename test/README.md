# Estratégia de testes

Os testes usam o runner nativo `node:test`. Nenhum extrato real é usado como fixture: contratos sintéticos ficam no código de teste e o E2E monta um OFX em memória.

## Níveis

| Nível | Local | Escopo |
|---|---|---|
| Unitário | `test/unit/` | Regras de domínio, normalização e cada parser isoladamente |
| Integração | `test/integration/` | Extração + roteamento + validação e barreiras de exportação |
| E2E | `test/e2e/` | Aplicação no Chromium, importação via interface, tabela e confirmação de revisão |

## Tiers de prioridade

Cada título de teste tem uma marca de nível e uma de prioridade: `[unit][critical]`, por exemplo.

- **critical**: erro pode criar ou exportar valores financeiros incorretos, ou contornar uma barreira de validação.
- **important**: comportamento relevante para compatibilidade, cobertura de formatos e cenários de conta.
- **alert**: incertezas que devem gerar aviso explícito e revisão humana, sem transformar alerta esperado em falha.
- **noncritical**: casos de borda de baixo impacto; não substituem a cobertura crítica.

## Comandos

```powershell
npm test                 # todos os níveis e tiers
npm run test:unit        # apenas testes unitários
npm run test:integration # apenas integração
npm run test:e2e         # Chromium + fluxo real de UI
npm run test:critical    # tier crítico de todos os níveis
npm run test:important   # tier importante
npm run test:alert       # avisos e casos que exigem revisão
npm run test:noncritical # casos de baixo impacto
npm run test:ci          # critical + important
npm run samples:smoke    # faz smoke check dos documentos reais locais
```

O tier `alert` valida que uma condição incerta é sinalizada corretamente; a execução bem-sucedida não significa que o extrato real foi aprovado. `npm test` e `test:ci` incluem E2E e precisam do Chromium instalado pelo Playwright (`npx playwright install chromium`).

## Dados financeiros reais

Os originais ficam em `samples/raw/`, fora das fixtures automatizadas. A suíte sintética é determinística e não depende dos nomes, valores ou disponibilidade desses documentos. `samples:smoke` usa o navegador e PDF.js para produzir apenas agregados locais; requer acesso aos scripts CDN, não envia os documentos e retorna código não-zero se houver rejeições, erros/layout desconhecido ou PDFs pendentes de OCR. Uma leitura sem erros técnicos não certifica a extração: para isso ainda é necessária a conferência independente de cada arquivo contra o documento visual ou uma fonte equivalente.
