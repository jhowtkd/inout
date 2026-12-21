---
title: "Dia e prazo são calculados em America/Sao_Paulo"
scope: "file"
path: ["src/agent/**", "src/assistant/**", "src/data/**"]
severity_min: "high"
enabled: true
---

## Instructions

Atrasada, vence hoje, até domingo, "último dia observado", dias de gasto e a agenda do agente usam o dia em America/Sao_Paulo (`AGENT_TIME_ZONE`, `toAgentDayKey`, `addDaysKey`, `previousDayKey` de `src/agent/calendar.ts`). Comente se o PR:

- calcula "hoje", "ontem", início de semana ou de mês com `new Date()` e `toISOString().slice(0, 10)`, `getDate()`, `getDay()` ou o fuso do servidor ou do navegador, em vez dos auxiliares de `src/agent/calendar.ts`;
- compara prazo e hoje como instantes UTC, de forma que uma tarefa muda de dia às 21h;
- usa outro fuso para o agendamento dos dias úteis às 8h30;
- mostra datas fora do formato DD/MM, com o ano (DD/MM/AA) quando não é o ano corrente, nas respostas do assistente.

## Examples

### Bad example

```ts
const today = new Date().toISOString().slice(0, 10);
const overdue = tasks.filter(t => t.dueDate < today);
```

### Good example

```ts
const today = toAgentDayKey(new Date());
const overdue = tasks.filter(t => t.dueDate < today);
```
