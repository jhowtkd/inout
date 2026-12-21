---
title: "Tabela nova com dado de usuário apaga em cascata e a migração é aditiva"
scope: "file"
path: ["drizzle/**", "src/db/**"]
severity_min: "high"
enabled: true
---

## Instructions

Comente se o PR, em `drizzle/` ou `src/db/`:

- cria uma tabela que guarda dado de uma pessoa (conversa, mensagem, resumo, reserva, histórico, sessão) com chave para `users` sem `ON DELETE CASCADE`. Excluir o usuário apaga o que é dele;
- cria uma migração que apaga ou renomeia tabela ou coluna, ou muda o tipo de coluna com dados, sem passo de cópia e sem o roteiro de retorno na descrição do PR. As migrações do produto são aditivas;
- altera uma migração já aplicada (um arquivo `drizzle/NNNN_*.sql` com número já existente na `main`), em vez de criar uma nova;
- muda `drizzle/meta/_journal.json` ou os `*_snapshot.json` sem a migração correspondente, ou o contrário;
- cria uma tabela que guarda texto de conversa ou de tarefa sem dizer, no `AGENTS.md`, o que fica guardado e por quanto tempo.

O backup é um `pg_dump` do banco inteiro; não precisa listar tabela nova.

## Examples

### Bad example

```sql
CREATE TABLE assistant_notes (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  body text NOT NULL
);
```

### Good example

```sql
CREATE TABLE assistant_notes (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body text NOT NULL
);
```
