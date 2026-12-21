---
title: "Mudar PRIORITY_WEIGHTS muda a tabela do AGENTS.md e o teste"
scope: "pull-request"
severity_min: "high"
enabled: true
---

## Instructions

Os pesos da fila "Comece por aqui" ficam num só lugar (`PRIORITY_WEIGHTS`, em `src/data/priorities.ts`), a tabela de fatores está no `AGENTS.md` e `test/priorities.test.ts` trava os valores.

Se o PR muda `PRIORITY_WEIGHTS`, `PRIORITY_MIN_SCORE`, a pontuação de alerta aberto ou a regra de desempate, comente se o mesmo PR não atualiza:

- a tabela de fatores e o texto da seção "Comece por aqui" do `AGENTS.md`;
- `test/priorities.test.ts`, com os novos valores.

Comente também se o `AGENTS.md` ou o teste mudam os pontos sem a mudança correspondente no código. Se os três concordam depois do PR, não comente.

## Examples

### Bad example

```text
PR muda "Atrasada" de +4 para +5 em PRIORITY_WEIGHTS. AGENTS.md e test/priorities.test.ts ficam como estavam.
```

### Good example

```text
PR muda "Atrasada" de +4 para +5 em PRIORITY_WEIGHTS, na tabela do AGENTS.md e em test/priorities.test.ts.
```
