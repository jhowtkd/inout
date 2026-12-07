# Inout

Gerenciador de tarefas para times de agência em que cada pessoa tem um agente que cruza as tarefas com o que está no ar e avisa antes da falha. Vai substituir o ClickUp do time e roda em uma VPS com Docker Compose. O repositório é público: nada de dado de cliente nem de segredo aqui.

Hoje o repositório tem só a fundação: web em Next.js (App Router), worker em Node para a fila dos agentes, Postgres e o módulo de banco compartilhado em `src/db` (Drizzle).

## Pré-requisitos

- Node 24 e pnpm 12 (o campo `packageManager` fixa a versão)
- Docker com Compose v2

## Instalar e rodar

```bash
cp .env.example .env
pnpm install
docker compose up --build
```

O Compose sobe `db`, aplica as migrações no job `migrate` e depois sobe `web` (http://localhost:3000) e `worker`. `GET /api/health` responde 200 com o banco conectado e 503 com o banco fora.

Para desenvolver com recarregamento automático, deixe só o banco do Compose de pé (`docker compose up -d db`) e rode:

```bash
pnpm dev          # web
pnpm worker:dev   # worker
```

## Verificar

```bash
pnpm verify
```

Roda tipos, lint, testes e build, exatamente o que o CI roda em pull request e em push na `main`. Os testes precisam de um Postgres acessível pelas variáveis `PGHOST`, `PGUSER`, `PGPASSWORD` e `PGDATABASE` (o do Compose serve) e de um usuário que possa criar papéis; nunca aponte essas variáveis para produção.

## Banco e migrações

- A conexão vem de `PGHOST`, `PGUSER`, `PGPASSWORD` e `PGDATABASE`, lidas pelo `pg`; a senha não passa por URL.
- Esquema em `src/db/schema.ts`; migrações geradas em `drizzle/`.
- `pnpm db:generate nome` gera a migração a partir do esquema, sem precisar de banco.
- `pnpm db:migrate` aplica as migrações.
- Migração é aditiva e compatível com a versão que está no ar: primeiro adiciona, depois migra, por último remove.

## Dependências

- O lockfile é versionado e o CI instala com `--frozen-lockfile`.
- O pnpm segura versões publicadas há menos de 24h (`minimumReleaseAge` em `pnpm-workspace.yaml`). Para usar uma versão nova na hora, liste o pacote em `minimumReleaseAgeExclude`.

## Convenções

- Idioma: código e identificadores em inglês; commits, PRs e textos de interface em português.
- Branch `tipo/descricao-curta` (`feat`, `fix`, `chore`, `docs`) saindo da `main` atualizada. Um PR, um propósito, nascido como rascunho; fica pronto para revisão quando `pnpm verify` e o CI passam.
- A descrição do PR diz o que mudou e por quê, como foi verificado (comandos e saída), o risco e como desfazer, e o que ficou de fora.
- Configuração por variável de ambiente; `.env.example` é o modelo e não tem segredo.

## Estrutura

```
src/app       web (Next.js, App Router)
src/worker    worker em Node
src/db        cliente, esquema e migração do banco, compartilhado pela web e pelo worker
drizzle/      migrações geradas pelo drizzle-kit
scripts/      build do worker e da migração (esbuild)
test/         testes (Vitest)
```

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
