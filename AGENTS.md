# Inout

Gerenciador de tarefas para times de agência em que cada pessoa tem um agente que cruza as tarefas com o que está no ar e avisa antes da falha. Vai substituir o ClickUp do time e roda em uma VPS com Docker Compose. O repositório é público: nada de dado de cliente nem de segredo aqui.

Hoje o repositório tem a fundação (web em Next.js com App Router, worker em Node para a fila dos agentes, Postgres e o módulo de banco compartilhado em `src/db`, com Drizzle), o gerenciador de clientes e tarefas na rota `/` e o login com Google (OpenID Connect do Workspace da agência, sem senha local). Ainda não há integração com Meta Ads (PR 4): o painel do agente é só a moldura.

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

Publicar: a web exige sessão do Google para tudo, exceto `GET /api/health` (o healthcheck do Compose depende dele), as rotas `/api/auth/*` e a tela `/login`. O `ports` da web ouve só o host (`127.0.0.1`) de propósito; para publicar, ponha um proxy reverso com TLS na frente e aponte `APP_URL` para a URL pública — o cookie de sessão só ganha `Secure` e o prefixo `__Host-` quando `APP_URL` é https.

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

## Login com Google

Fluxo OpenID Connect (Authorization Code com PKCE), todo do lado do servidor, sem senha local. A lógica fica em `src/auth/` (testável, fora dos componentes); as rotas são `GET /api/auth/google/login` e `GET /api/auth/google/callback`.

Para configurar, crie um cliente OAuth do tipo "Web application" no Google Cloud (APIs & Services > Credentials) com o URI de redirecionamento autorizado exatamente igual a `${APP_URL}/api/auth/google/callback` (esse caminho nunca muda) e preencha no `.env`:

- `APP_URL`: URL pública da web, sem barra no final (ex.: `https://inout.exemplo.com`)
- `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`: os do cliente OAuth
- `GOOGLE_ALLOWED_DOMAIN`: o domínio do Workspace da agência (só contas dele entram)

Sem alguma dessas variáveis, ninguém entra e a tela de login diz que o login não está configurado (falha fechado; não existe modo sem login nem usuário padrão).

O que o login cobre: a página `/` redireciona para `/login` sem sessão válida; cada Server Action de `src/app/actions.ts` verifica a sessão no próprio corpo antes de gravar; a sessão (token aleatório no cookie HttpOnly, só o hash no Postgres, validade fixa de 7 dias) é conferida no banco a cada uso; o claim `hd` do ID token é comparado exatamente com `GOOGLE_ALLOWED_DOMAIN`. O que ele não cobre: `GET /api/health` é público de propósito; worker, seed, migrações e scripts falam com o banco direto, sem sessão; não há papéis nem permissões — qualquer conta do Workspace entra com acesso total — e "Minhas Tarefas" continua mostrando tudo, sem filtro por responsável.

No desligamento de uma pessoa, siga estes passos — sem a revogação, a sessão continua valendo até vencer (7 dias):

1. Suspenda a conta no Google Workspace e confirme que a suspensão está valendo.
2. Apague as sessões dela no Inout:

```bash
pnpm auth:revoke <google_sub_ou_email>
```

3. Espere um minuto e rode o mesmo comando de novo.
4. O procedimento só termina quando uma execução bem-sucedida informar zero sessões apagadas (`revoked 0 session(s)`); se informar mais que zero, repita o passo 3; se o comando falhar (sai com erro, por exemplo `auth:revoke failed`), corrija a causa e repita o passo 3.

Depois da suspensão o Google não aprova login novo, então só um login já aprovado e ainda em andamento pode criar sessão depois da primeira revogação, e a repetição o alcança.

Com o banco do Compose de pé (`docker compose up -d db`), o mesmo comando no host alcança o banco pela porta mapeada. O comando apaga só as sessões (`sessions`); o cadastro em `users` e tudo que a pessoa criou (clientes, tarefas, subtarefas e o responsável das tarefas) ficam no banco. O e-mail ignora maiúsculas e minúsculas e, se pertencer a mais de uma conta, revoga as sessões de todas e diz quantas encontrou.

Na imagem de produção (sem tsx nem fonte), o CLI vai empacotado junto com a migração e roda dentro do contêiner pelo serviço `migrate`, que já leva as variáveis do banco:

```bash
docker compose run --rm migrate node dist/auth/revoke-cli.js <google_sub_ou_email>
```

## Papéis de usuário

Toda conta tem um papel (`users.role`): `admin`, `manager` ou `member` (padrão). Por enquanto só o `admin` abre portas: configurar tipos de atividade e gerenciar frentes. A verificação é no servidor, em cada Server Action (`requireAdmin` em `src/app/actions.ts`); a interface só esconde os atalhos.

Para dar ou tirar o papel de alguém:

```bash
pnpm user:role <email> <admin|manager|member>
```

O e-mail ignora maiúsculas e minúsculas. Um endereço reaproveitado pelo Google Workspace pode pertencer a mais de uma conta: nesse caso o comando não altera nenhuma e lista as contas (só `id` e `google_sub`) para o operador escolher uma com `--sub`:

```bash
pnpm user:role <email> <admin|manager|member> --sub <google_sub>
```

Em produção, dentro do contêiner pelo serviço `migrate`:

```bash
docker compose run --rm migrate node dist/auth/role-cli.js <email> <admin|manager|member> [--sub <google_sub>]
```

## Banco e migrações

- A conexão vem de `PGHOST`, `PGUSER`, `PGPASSWORD` e `PGDATABASE`, lidas pelo `pg`; a senha não passa por URL.
- Esquema em `src/db/schema.ts`; migrações geradas em `drizzle/`.
- `pnpm db:generate nome` gera a migração a partir do esquema, sem precisar de banco.
- `pnpm db:migrate` aplica as migrações.
- `pnpm db:seed` cria clientes e tarefas fictícios (slug `demo-*`) para desenvolver. Só para desenvolvimento: recusa rodar com `NODE_ENV=production`, e rodar de novo não duplica nada (cliente com o mesmo slug é mantido como está).
- A web e a camada de dados usam um único pool por processo (`getDb()` em `src/db/client.ts`); `createDb()` abre um pool próprio, que quem chamou fecha (migração, worker, scripts).
- Migração é aditiva e compatível com a versão que está no ar: primeiro adiciona, depois migra, por último remove.

### Migrações que exigem parada

A `drizzle/0003_nucleo_fluxo.sql` é a exceção: ela quebra a versão anterior (remove `subtasks` e troca os status), então o deploy é com parada — parar a web e o worker, migrar, subir a versão nova. A migração trava as tabelas antigas (`LOCK TABLE ... IN ACCESS EXCLUSIVE MODE`) antes de copiar o checklist, na mesma transação, para nenhuma edição confirmada se perder na cópia; voltar só a imagem da web não recupera o serviço (o banco já não tem `subtasks`).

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
src/app       web (Next.js, App Router): page.tsx lê os dados, actions.ts tem as Server Actions
src/app/_components/workspace   interface da rota / (só apresentação; chama as actions)
src/data      camada de dados: clientes, tarefas e subtarefas, com validação estrita e DataError
src/worker    worker em Node
src/db        cliente, esquema, migração e seed do banco, compartilhado pela web e pelo worker
drizzle/      migrações geradas pelo drizzle-kit
scripts/      build do worker, da migração e do auth:revoke (esbuild)
test/         testes (Vitest); os de integração usam o Postgres e apagam o que criam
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

<!-- ASTRYX:START -->
Astryx v0.7.20 · 178 components
CLI: run every command as `pnpm exec astryx <cmd>` (shown below as `astryx ...`).

SETUP (once, in app entry e.g. main.tsx) — without these, components render unstyled:
  import "@astryxdesign/core/reset.css";
  import "@astryxdesign/core/astryx.css";

WORKFLOW — start every page from a template, never from scratch:
1. `astryx build "<idea>"` — names the template to scaffold from and the parts it lacks.
2. `astryx template <name> <path>` — scaffold it; keep its frame, gap and padding; replace the content.
3. `astryx component <Name>` to read props before using one; `astryx template <Block>` prints a block example to read for a part it lacks. Astryx names differ from other libraries: buttons, badges, tokens and tabs take their text in `label` (Text, Heading and Link take children), booleans start with `is` or `has` (`isOpen`, `isDisabled`), and every input takes `value` and `onChange`.
Changing an existing page? Keep it: skip step 2 and add components inside its sections; read a block example when it helps.
Before you deliver a build, run `astryx doctor --built <dir>`; don't deliver it if it fails.
When asked to share a page as one file, run `astryx experimental export <page.tsx>`: the file opens anywhere and its controls work; `--reverse` gets the source back.

RULES:
- No <div> — components handle all layout and spacing.
- Read `astryx docs layout` before changing a template's frame.
- Dense data = rows (Table, List/Item), not Card-wrapped lists. Badge = counts only.
- Style with component props first, then tokens (var(--color-*|--spacing-*|--radius-*)). No raw hex/px. No StyleX/Tailwind compiler here — don't use xstyle/utility classes directly. Some templates use StyleX and need a compiler plugin; see `astryx docs styling-overview`.
- Palettes and custom colors go through the theme, never :root overrides; so does a denser or roomier app, never gap and padding changes page by page. A change to one kind of part (the sidebar, its selected item, the gaps in a form) is a theme change too, not props on one page. Run `astryx theme add <slug>` to import; in code, extend an imported theme to customize it; `theme eject <slug>` only forks source. See `astryx docs theme`.
- SELF-CHECK: re-read the file; replace any raw <div>/<span>, imported .css/@apply, or hardcoded #hex/px with the component or a token.

`astryx help` lists every command. Key ones beyond the workflow:
  search "<query>"   find any component / hook / doc / template
  discover <words>   integrations you could add
  docs <topic>       getting-started, principles, tokens, theme … (`astryx docs` lists all)
  docs cli           commands and API reference
  docs authoring     build an integration package, and every field it holds
  upgrade --from <old version> --apply   run after a dependency bump
To remove this block, run `astryx init --remove-agents`, which removes it from the agent files at the project root and in the folder you run it in; from any other file it leaves, delete everything from ASTRYX:START to ASTRYX:END.
<!-- ASTRYX:END -->
