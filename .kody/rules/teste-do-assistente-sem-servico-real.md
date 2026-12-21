---
title: "Teste do assistente usa transporte falso e banco descartável"
scope: "file"
path: ["test/**"]
severity_min: "high"
enabled: true
---

## Instructions

Os testes do assistente e do agente (`test/assistant*.test.ts`, `test/fake-ads-client.test.ts` e vizinhos) usam só transporte falso e banco descartável. Comente se um teste criado ou alterado:

- usa uma chave real da OpenAI, do Google, da Nekt ou da Meta, ou lê uma do ambiente em vez de um valor falso;
- chama a API real da OpenAI, da Nekt, da Meta Ads ou do ClickUp, em vez do transporte falso (`src/ads/fake.ts` e equivalentes);
- usa variáveis `PG*` que podem apontar para outro banco que não um Postgres descartável em loopback, ou limpa tabelas sem garantir isso;
- depende de um `.env` presente na máquina (o Vitest carrega `.env` se existir).

## Examples

### Bad example

```ts
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
```

### Good example

```ts
const transport = fakeTransport([{ output: "ok" }]); // sem rede, sem chave
```
