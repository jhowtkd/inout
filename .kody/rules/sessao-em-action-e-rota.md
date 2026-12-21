---
title: "Server Action e rota verificam a sessão no próprio corpo"
scope: "file"
path: ["src/app/**"]
severity_min: "high"
enabled: true
---

## Instructions

Toda a web exige sessão do Google, exceto `GET /api/health`, as rotas `/api/auth/*` e a tela `/login`. Em `src/app/`, comente se:

- uma Server Action nova ou alterada (por exemplo em `src/app/actions.ts` e `src/app/assistant-actions.ts`) lê ou grava dados sem verificar a sessão no próprio corpo, antes de qualquer leitura ou escrita. Não vale confiar só na página que a chama;
- uma rota nova ou alterada de `src/app/api/` não exige sessão, e não é `/api/health` nem `/api/auth/*`;
- uma rota que muda estado não confere a origem da requisição contra `APP_URL`, quando as rotas vizinhas conferem;
- uma ação usa o ID de usuário vindo do cliente em vez do ID da sessão (o "eu" é sempre o da sessão);
- uma ação de admin não verifica o papel (`requireAdmin`);
- o PR torna pública uma rota que era protegida.

Aponte a função ou a rota e o que falta.

## Examples

### Bad example

```ts
export async function archiveClient(id: string) {
  await db.update(clients).set({ archived: true }).where(eq(clients.id, id));
}
```

### Good example

```ts
export async function archiveClient(id: string) {
  const session = await requireSession();
  await requireAdmin(session);
  await db.update(clients).set({ archived: true }).where(eq(clients.id, id));
}
```
