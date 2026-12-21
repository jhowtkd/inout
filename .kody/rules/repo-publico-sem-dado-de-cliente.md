---
title: "Repositório público: nenhum dado de cliente nem segredo"
scope: "pull-request"
severity_min: "critical"
enabled: true
---

## Instructions

O repositório do Inout é público. Comente se o PR (código, teste, fixture, seed, documento, mensagem de commit, título ou descrição do PR) traz:

- dado real de cliente da agência: nome de cliente, de conta de anúncio, de campanha, ID de conta (Meta Ads, Nekt, ClickUp), gasto, verba, e-mail ou nome de pessoa de verdade, link interno do ClickUp ou do Google Workspace;
- segredo ou credencial: chave de API, token, senha, segredo do cliente OAuth, cookie ou link de sessão, `.env` real, string de conexão com senha;
- trecho de log, saída de comando ou captura de tela de produção com esses dados.

Dados de exemplo precisam ser claramente falsos (`Cliente Exemplo`, `act_0000000000`, `pessoa@example.com`). Na dúvida entre real e exemplo, comente. Aponte o arquivo e a linha, sem repetir o valor no comentário. Se for segredo, diga que ele precisa ser trocado, porque já ficou público no histórico.

## Examples

### Bad example

```ts
// ID e nome de uma conta real de cliente, copiados de produção
const accounts = [{ id: "act_<id real da conta>", name: "<nome real do cliente>", spend: 18234.55 }];
```

### Good example

```ts
const accounts = [{ id: "act_0000000001", name: "Cliente Exemplo - Meta Ads", spend: 100 }];
```
