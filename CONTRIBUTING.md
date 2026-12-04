# Contribuição

## Princípios

- **TDD**: escreva/atualize testes antes ou junto da correção.
- **DDD e modularidade**: mantenha regras de domínio em `src/domain`, orquestração em `src/application`, parsing em `src/parsers`, UI em `src/ui`/controllers pequenos.
- **DRY**: evite duplicação de regras, versões e fluxos.
- **Sem godfiles/godclass/functions**: prefira módulos pequenos com responsabilidade clara.
- **Segurança/privacidade**: nunca commitar extratos reais; use fixtures sintéticas.

## Setup

```powershell
npm install
npx playwright install chromium
npm run build
npm test
```

## Fluxo de desenvolvimento

1. Crie branch a partir da base atual.
2. Reproduza o problema com teste automatizado quando possível.
3. Implemente a menor mudança correta.
4. Rode `npm run build` e `npm test`.
5. Atualize docs se comportamento/comando mudou.
6. Abra PR com: problema, causa raiz, abordagem, riscos, evidências de teste.

## Padrões de código

- JS clássico compatível com a arquitetura atual (scripts carregados no HTML/build single-file).
- Evite dependências novas sem justificativa.
- Mantenha mensagens de erro claras e acionáveis.
- Não transforme incerteza financeira em sucesso silencioso; preserve status `review/rejected`.
- Para OCR/downloads externos, exija consentimento explícito e evite duplicação.

## Testes

- Unit: `test/unit/*.test.cjs`
- Integration: `test/integration/*.test.cjs`
- E2E: `test/e2e/*.test.cjs` (Playwright/Chromium)
- Adicione `[critical|important|alert|noncritical]` no título quando aplicável.

## Checklist de PR

- [ ] Teste cobrindo a mudança.
- [ ] `npm run build` passou.
- [ ] `npm test` passou.
- [ ] Sem dados sensíveis/fixtures reais.
- [ ] Documentação atualizada (se necessário).
- [ ] Sem regressão de seleção/input/build offline/online.