---
title: "Agentes só leem: nenhuma escrita em ferramenta conectada"
scope: "pull-request"
severity_min: "critical"
enabled: true
---

## Instructions

Princípio do produto: o agente pessoal (assistente em `src/assistant/`) e o agente de Meta Ads (`src/agent/`, `src/ads/`) só leem das ferramentas conectadas (Nekt, Meta Ads, ClickUp, Google) e nunca escrevem nelas.

Comente se o PR:

- adiciona ao assistente uma ferramenta (`src/assistant/tools.ts`) que altera dados: cria, edita, apaga ou muda estado de tarefa, cliente, alerta, verba ou qualquer outra coisa, em vez de só ler;
- faz o agente de Meta Ads ou a camada `src/ads/` chamar uma operação de escrita da API de uma ferramenta conectada (criar ou pausar campanha, mudar verba ou lance, publicar, enviar mensagem);
- usa método `POST`, `PUT`, `PATCH` ou `DELETE`, ou uma mutação GraphQL, contra um serviço conectado a partir do agente ou do assistente, exceto o que o agente grava no próprio banco do Inout (alertas, rodadas, histórico);
- amplia as permissões ou os escopos OAuth do agente para além de leitura;
- deixa o resultado de uma ferramenta de leitura disparar uma ação de escrita sem a pessoa pedir pela interface.

Aponte o arquivo e a chamada. Não comente leitura, nem gravação no banco do próprio Inout feita pelo agente.

## Examples

### Bad example

```ts
// src/assistant/tools.ts
export async function pauseCampaign({ campaignId }: { campaignId: string }) {
  return metaAds.post(`/${campaignId}`, { status: "PAUSED" });
}
```

### Good example

```ts
// src/assistant/tools.ts
export async function getAdSpend({ account, from, to }: SpendArgs) {
  return dailyTotals({ account, from, to }); // leitura de ad_account_daily
}
```
