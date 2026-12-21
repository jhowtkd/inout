---
title: "O que vai para a OpenAI: store false, pacote mínimo, sem segredo"
scope: "file"
path: ["src/assistant/**", "src/agent/**"]
severity_min: "high"
enabled: true
---

## Instructions

Os dados do agente ficam na ferramenta e são anônimos. Comente se uma chamada à OpenAI (Responses) criada ou alterada no PR:

- não usa `store: false`;
- envia mais do que está documentado em `AGENTS.md`: no chat, a pergunta, o cliente ou a frente em tela, as mensagens anteriores e os resultados das ferramentas (o código de `src/assistant/history.ts` limita as mensagens anteriores, hoje a 5; aumentar esse limite sem atualizar o `AGENTS.md` é violação); no resumo diário, só o pacote de `overview-packet.ts`, sem descrições, com termos contendo `@` ocultados antes dos cortes;
- inclui segredo, token, e-mail de pessoa, cookie ou variável de ambiente no texto enviado;
- tira um limite documentado (2.000 caracteres por pergunta, 30 perguntas por pessoa por hora, 60 s para o laço, 6 rodadas de ferramentas, teto de 48.000 caracteres por resultado) sem atualizar `AGENTS.md` no mesmo PR;
- registra em log o texto enviado, a resposta ou a chave;
- passa a mandar dados a outro serviço de IA ou a um novo destino externo.

Se o PR muda o que sai para a OpenAI de propósito, o `AGENTS.md` precisa descrever a mudança no mesmo PR; sem isso, comente.

## Examples

### Bad example

```ts
await openai.responses.create({ model, input: [...history, { role: "user", content: `${question}\n${process.env.NEKT_TOKEN}` }] });
```

### Good example

```ts
await openai.responses.create({ model, input: messages, store: false });
```
