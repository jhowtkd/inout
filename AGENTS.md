# Inout

Gerenciador de tarefas para times de agência em que cada pessoa tem um agente que cruza as tarefas com o que está no ar e avisa antes da falha. Vai substituir o ClickUp do time e roda em uma VPS com Docker Compose. O repositório é público: nada de dado de cliente nem de segredo aqui.

Hoje o repositório tem a fundação (web em Next.js com App Router, worker em Node para a fila dos agentes, Postgres e o módulo de banco compartilhado em `src/db`, com Drizzle), o gerenciador de clientes e tarefas na rota `/` (com a visão "Hoje", que é a página inicial, "Tarefas" em quatro grupos e a tarefa aberta no centro, com link direto `?tarefa=IN-123`), o login com Google (OpenID Connect do Workspace da agência, sem senha local) e o agente de Meta Ads, que roda no worker e lê as contas pela Nekt (veja "Agente de Meta Ads").

## Pré-requisitos

- Node 24 e pnpm 12. O campo `packageManager` fixa o pnpm; o Node é exato: o `.node-version` (que o CI instala) e o `ARG NODE_IMAGE` do `Dockerfile` (versão e digest) têm a mesma versão, e o `test/node-version.test.ts` reprova se divergirem. Como subir: `docs/deploy.md`, seção 8
- Docker com Compose v2

## Instalar e rodar

```bash
cp .env.example .env
pnpm install
docker compose up --build
```

O Compose sobe `db`, aplica as migrações no job `migrate` e depois sobe `web` (http://localhost:3000) e `worker`. `GET /api/health` responde 200 com o banco conectado e 503 com o banco fora.

Publicar: a web exige sessão do Google para tudo, exceto `GET /api/health` (o healthcheck do Compose depende dele), as rotas `/api/auth/*` e a tela `/login`. O `ports` da web ouve só o host (`127.0.0.1`) de propósito; para publicar, siga o roteiro `docs/deploy.md`: a sobreposição `docker-compose.prod.yml` (que monta `APP_URL` como `https://${APP_DOMAIN}`, não publica o banco e traz o serviço de backup) e um proxy com TLS na frente, que pode ser o Caddy do próprio servidor ou o do Compose (`--profile proxy`). O cookie de sessão só ganha `Secure` e o prefixo `__Host-` quando `APP_URL` é https.

Para desenvolver com recarregamento automático, deixe só o banco do Compose de pé (`docker compose up -d db`) e rode:

```bash
pnpm dev          # web
pnpm worker:dev   # worker
```

## Verificar

```bash
pnpm verify
```

Roda tipos, lint, testes e build, exatamente o que o CI roda em pull request e em push na `main`. O teste `test/prod-compose.test.ts` confere o Compose de produção (portas, redes, variáveis obrigatórias, versões) e precisa do Docker Compose 2.24.4 ou mais novo (a 2.24.0 repete a porta da web): sem ele, é pulado fora do CI e falha no CI. Os testes precisam de um Postgres acessível pelas variáveis `PGHOST`, `PGUSER`, `PGPASSWORD` e `PGDATABASE` (o do Compose serve) e de um usuário que possa criar papéis; nunca aponte essas variáveis para produção.

## Login com Google

Fluxo OpenID Connect (Authorization Code com PKCE), todo do lado do servidor, sem senha local. A lógica fica em `src/auth/` (testável, fora dos componentes); as rotas são `GET /api/auth/google/login` e `GET /api/auth/google/callback`.

O botão “Entrar com Google” tem altura mínima de 44 px e ocupa a largura útil do cartão até 480 px. O aviso de erro tem `role="alert"` e fica aberto. Em `?error=domain`, explica que a conta escolhida não é do Workspace da agência e orienta a tentar de novo com o e-mail corporativo.

Para configurar, crie um cliente OAuth do tipo "Web application" no Google Cloud (APIs & Services > Credentials) com o URI de redirecionamento autorizado exatamente igual a `${APP_URL}/api/auth/google/callback` (esse caminho nunca muda) e preencha no `.env`:

- `APP_URL`: URL pública da web, sem barra no final (ex.: `https://inout.exemplo.com`)
- `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`: os do cliente OAuth
- `GOOGLE_ALLOWED_DOMAIN`: o domínio do Workspace da agência (só contas dele entram) ou, se o Workspace tem mais de um domínio, a lista deles separada por vírgula (veja "Mais de um domínio do mesmo Workspace")

Sem alguma dessas variáveis, ou com um `GOOGLE_ALLOWED_DOMAIN` inválido, ninguém entra e a tela de login diz que o login não está configurado (falha fechado; não existe modo sem login nem usuário padrão).

O que o login cobre: a página `/` redireciona para `/login` sem sessão válida; cada Server Action de `src/app/actions.ts` verifica a sessão no próprio corpo antes de gravar; a sessão (token aleatório no cookie HttpOnly, só o hash no Postgres, validade fixa de 7 dias) é conferida no banco a cada uso; o claim `hd` do ID token é comparado exatamente com um dos domínios de `GOOGLE_ALLOWED_DOMAIN`. O que ele não cobre: `GET /api/health` é público de propósito; worker, seed, migrações e scripts falam com o banco direto, sem sessão; os papéis restringem algumas ações (veja "Papéis de usuário") e a lista por etapa de "Tarefas" continua mostrando tudo, sem filtro por responsável (os grupos mostram a quem não é admin só as tarefas dele).

### Limite de tentativas no login

O retorno do Google aceita até 30 tentativas sem sucesso por endereço e 600 no total, em 10 minutos (`src/auth/login-limit.ts`). A tentativa é reservada antes de chamar o Google e devolvida quando ele aceita o código, então quem entra não gasta o limite. No limite, a pessoa volta para `/login?error=limit`; quem já tem sessão não é afetado.

- O endereço é o último valor de `X-Forwarded-For`, com IPv6 agrupado por /64; sem endereço válido, vale um grupo comum. Ele fica só na memória: nunca vai para o banco nem para o log.
- O contador zera quando a web reinicia. Com mais de uma réplica da web, ele precisaria de uma tabela.
- Testes: `test/login-limit.test.ts`.

### Mais de um domínio do mesmo Workspace

`GOOGLE_ALLOWED_DOMAIN` aceita um domínio (`example.com`, o valor de sempre) ou uma lista explícita separada por vírgulas (`example.com,example.org`). Espaços e maiúsculas são normalizados e repetições somem. Valor vazio, item vazio (vírgula sobrando), curinga (`*`, `*.example.com`) ou item que não é um nome de domínio simples (`@example.com`, `https://example.com`, acento: use a forma punycode) deixam o login desligado, como uma variável faltando.

- A dica `hd` da URL do Google só vai com um domínio. Com vários ela é omitida (o Google oferece todas as contas) e a verificação é a mesma.
- O `hd` que o Google confirma no ID token tem de ser **igual** a um dos domínios (subdomínio, sufixo e prefixo não valem). O domínio do e-mail não substitui o `hd`; as demais verificações (emissor, público, validade, nonce, e-mail verificado) seguem como estavam.
- A sessão guarda o `hd` com que nasceu e só vale enquanto esse domínio está na lista: tirar um domínio da lista invalida na hora as sessões dele, e as dos outros domínios seguem. As linhas não são apagadas, então devolver o domínio à lista devolve as sessões que ainda não venceram.

### Primeiro acesso de quem já tem usuário

Há usuários que existem antes do primeiro login: a importação do ClickUp cria um por pessoa, só com e-mail e nome, para que as tarefas dela tenham responsável. No primeiro login com Google essa linha é **vinculada** à identidade do Google (a linha mantém o `id`, então as tarefas continuam dela) quando todas estas condições valem:

- o Google confirma o e-mail (`email_verified`);
- o domínio do e-mail é, por igualdade exata, um dos domínios de `GOOGLE_ALLOWED_DOMAIN`;
- existe exatamente uma linha ainda sem identidade do Google com esse mesmo endereço (maiúsculas e minúsculas não contam).

Nada é inferido: nem alias (`+etiqueta`, pontos), nem o mesmo texto antes do `@` em outro domínio da lista, nem prefixo, nem o nome da pessoa. Duas linhas sem identidade com o mesmo endereço são ambíguas e nada é vinculado (a pessoa entra com uma linha nova). Uma linha que já tem identidade do Google nunca é revinculada, e o vínculo não mexe no papel (`users.role`) de ninguém: quem já era `admin` continua `admin`, e quem veio da importação segue como `member`.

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

## Moldura e endereços

`WorkspaceFrame.tsx` é a moldura de toda tela com sessão, também de "Tipos de atividade": recebe navegação, comandos do topo, agente, cabeçalho, conteúdo e diálogos, e só decide onde cada parte fica. O que cada parte mostra é da tela que a preenche (`Workspace.tsx`, `ActivityTypesShell.tsx`).

- **De 1280 px em diante, três caixas** (#166, desenho em `docs/prototipo-calmo`): menu de 256 px, conteúdo de 680 px e agente de 256 px, com a mesma altura. As medidas estão em `src/app/frame.css`, em px de propósito, porque o corte também é. Entre 1280 e 1440 px só margens e intervalos encolhem; acima disso só a margem cresce. Rola só o conteúdo.
- **Menu** (`FrameMenu.tsx`): Hoje, Tarefas, Clientes, Alertas (com os abertos), Diretoria e o perfil. Na página de um cliente, em Assuntos e em Cobrança, a marcada é "Clientes"; na lista de tarefas dele, "Tarefas". No menu do perfil (`ProfileMenu.tsx`) ficam o e-mail, "Trocar tema", "Tipos de atividade" (só admin) e "Sair".
- **Tipos de atividade** (`/configuracoes/tipos-de-atividade`, só admin): ao criar ou desarquivar, o tipo entra no fim da ordem em edição. Arquivar remove só aquele tipo. "Salvar ordem" aparece enquanto a ordem da tela difere da gravada (`test/activity-types-pending-order.test.ts`).
- **Topo de toda tela**, em qualquer largura: "Buscar" (a paleta) e "Nova tarefa", que abre a criação rápida num diálogo (`QuickCreateDialog.tsx`; no telefone, uma folha) por cima da tela em que a pessoa está.
- **Agente**: de 1280 px em diante, sempre à direita, sem recolher; a preferência que o navegador guardava (`inout:desktop-companion-open`) não é mais lida. Aparecer em mais telas não muda o que vai para a OpenAI, a frequência nem a cota: em "Tipos de atividade" a página só lê a conversa e a cota já gravadas.
- **Abaixo de 1280 px**, celular e tablet têm o mesmo desenho (#168): topo, uma coluna de até 680 px e a doca (veja "Celular e tablet"). Cruzar 1280 px troca só o que está em volta: a tela aberta continua montada.
- **Antes de o app ler a janela** (#237): o servidor não sabe a largura, então a página chega com as partes dos dois formatos e o `frame.css` tira o outro da tela, do teclado e do leitor de tela (`display: none`). A primeira leitura da janela (`useIsWindowRead`) descarta o que sobra; o que estava à vista continua sendo o mesmo elemento, com o foco. `IsCompactShape` diz a cada parte em que formato ela está; `useIsCompact` o respeita. O topo do celular vai em `banner` do `AppShell`, porque `topNav` ao lado do menu pinta um fundo atrás do conteúdo.
- **Endereços** (`src/app/workspace-filter.ts`): `/` abre "Hoje" em qualquer largura. `visao` aceita `hoje`, `tarefas`, `clientes`, `alertas` e `diretoria`, além de `assuntos` e `cobranca` com `cliente=<slug>` (sem cliente, essas duas abrem Clientes). Sem ela, `cliente=<slug>` sozinho (ou só com `tarefa`) abre a Página do cliente, e um endereço com `status`, `frente`, `busca`, `grupo` ou `atraso` abre Tarefas com ou sem cliente. Já `lista`, `dia` e `faixa` abrem Tarefas quando há cliente ou `visao=tarefas`. Sozinhos, abrem Hoje. A lista de um cliente sem filtro é `cliente=<slug>&visao=tarefas`. `workspaceAddress` é o único lugar que escreve endereço.
- Testes: `test/workspace-frame.test.ts` (menu, perfil, topo, agente, doca, marcos e a troca em 1280 px, e a página do servidor até o app ler a janela), `test/workspace-address.test.ts` (endereços) e `test/home-screen.test.ts` (do endereço e da pessoa até a tela, com banco).

## Carregando e falha de uma parte

Quando uma leitura falha, só a parte dela diz que falhou; o resto da página abre (#167).

- **Partes** (`src/app/workspace-parts.ts`): `partReader()` lê cada parte à parte. A que falha volta `null` e entra em `failedParts`, que `page.tsx` e "Tipos de atividade" passam à tela. Leitura nova na página passa por ele.
- **Nunca um número errado**: parte que falhou não vira zero, lista vazia, "Nunca rodou" nem "No plano". O contador de alertas mostra "–" (e "quantidade não carregada" ao leitor de tela). Sem `catalog` (clientes, tipos e frentes) as tarefas também falham, menos nas listas planas sem cliente, porque a lista de um cliente sairia como a de todos.
- **O aviso** (`PartFailure.tsx`): `role="alert"`, com "Tentar de novo", que pede a página de novo. Não há repetição automática. Se falhar outra vez, o texto muda e o foco fica no botão; se der certo e a pessoa ainda estiver ali, o foco vai para o que tomou o lugar do aviso. Entre o título e a tarefa aberta, ele guarda o mesmo espaço que o título (`task-page.css`).
- **Rascunhos**: numa falha do catálogo, `useCatalog.ts` mantém os últimos clientes, tipos e frentes lidos, para a nova tarefa não perder o destino.
- **Tarefa aberta** (`useOpenTask`, no mesmo arquivo): se ela já estava na tela e a leitura dela ou do catálogo falha, o editor fica, com o foco, o que se digita, a gravação a caminho e o conflito, e continua gravando. O aviso "Não foi possível atualizar esta tarefa" aparece em cima. O que fica é só a última leitura daquela mesma tarefa: outra que falha, ou a mesma depois de fechada, mostra só o aviso.
- **Pessoas** (`people`, `usePeople`, no mesmo arquivo): se a lista de responsáveis falha, o campo diz "Não foi possível carregar o responsável", nunca "Sem responsável", e o resto da tarefa continua editável. Se ela já tinha carregado, a última fica no campo, com o aviso embaixo.
- **Cobranças**: se falhar só `taskChase`, a tarefa abre sem a data. Sem `topicChases`, Assuntos e Cobrança preservam a lista e as escolhas manuais, sem sugestão automática. Cada aviso permite tentar de novo.
- **Log**: `page read failed: <parte> <código do Postgres>` ou, sem código, o tipo do erro e onde ele nasceu. Nunca a mensagem, que traz os valores da consulta.
- **Carregando** (`WorkspaceLoading.tsx`): o `Suspense` fica dentro da página, depois da conferência da sessão. Não use `loading.tsx`: com ele, quem não tem sessão receberia 200 e a moldura antes de ir para `/login`. A moldura de espera vem nos dois formatos, porque nenhum script roda nela (o CSS mostra o da janela), é inerte, e o leitor de tela ouve "Carregando a página…". As partes chegam juntas. Depois que a espera saiu, um erro da página inteira já não muda a resposta para 500: ele aparece em `error.tsx`.
- Sessão que não pode ser conferida e banco inteiro fora continuam em `error.tsx`.
- Testes: `test/partial-failure.test.ts` (cada leitura quebrada com um erro do Postgres, as outras telas iguais palavra por palavra, como administrador e como membro; e a tarefa aberta, com o salvamento automático, enquanto uma parte falha). Quem chama a página num teste usa `landed` (`test/page-helpers.ts`).

## Assistente

O chat de "Seu agente" roda só na web, independente do status do worker. Configure no `.env` do servidor:
`OPENAI_API_KEY` (opcional), `OPENAI_MODEL` (padrão `gpt-6-luna`) e `OPENAI_REASONING_EFFORT` (padrão `medium`).
Para desligar o chat, esvazie a chave e recrie a web. O painel indica "Assistente não configurado"; a tela "Hoje" e os alertas continuam funcionando.

- As ações em `src/app/assistant-actions.ts` e as perguntas exigem sessão. O chat usa `POST /api/assistant/ask` fora da fila de ações das tarefas. A rota confere a origem contra `APP_URL`, limita o corpo a 16 KiB e responde com `no-store`. Os dados operacionais têm a mesma visibilidade da área de trabalho; "eu" é o ID da sessão. Histórico privado por usuário, não por e-mail.
- `src/assistant/tools.ts`: somente leitura de tarefas, filhas, eventos e responsáveis, clientes e frentes, alertas abertos, contas e verbas. Gasto Meta Ads só de `ad_account_daily`, até ontem, com o último dia observado; sem Nekt. Datas em America/Sao_Paulo.
- O painel do agente ("Agente" na moldura de três caixas, "Seu agente" na folha) é a conversa e o recado da tela (veja "Visão Hoje"): no topo o estado da última rodada, depois o recado “Nesta tela” quando houver e o histórico em “Conversa”, com a data a cada mudança de dia. O rodapé da caixa de pergunta é opaco no computador e na folha. Na primeira abertura, o texto "Pergunte sobre tarefas, clientes, alertas e verbas. O agente só lê: não altera nada." e as perguntas sugeridas; "Nova conversa" aparece quando há conversa. Os números do dia ficam na visão "Hoje" e os avisos em "Alertas do Agente".
- Ao habilitar, a web envia à OpenAI (Responses, `store: false`) pergunta, cliente/frente em tela, até 10 mensagens anteriores e resultados das ferramentas, inclusive trechos de descrições. Não inclua segredos nas perguntas nem nas tarefas. O assistente cita título e código; códigos em texto comum viram link que abre a tarefa (UX-28, abaixo).
- 2.000 caracteres por pergunta, 30 perguntas por pessoa em uma hora móvel (inclusive falhas e em andamento), 60 s para o laço, até 6 rodadas de ferramentas. Até 50 tarefas por busca (com o total), ordenadas por prazo: só passadas da mais recente para a mais antiga, nas demais as abertas vêm antes das concluídas, do prazo mais antigo em diante (sem prazo no fim de cada parte). O prompt pede no máximo 5 itens por lista, com a contagem total; datas em DD/MM, com o ano (DD/MM/AA) quando não for o ano corrente. Descrição de até 4.000 caracteres, 20 eventos recentes e teto de 48.000 caracteres por resultado.
- O painel só mostra a cota quando restam 5 perguntas ou menos ("Restam 5 de 30 perguntas nesta hora. Cada uma volta 1 h depois de usada."), atualizada pelo retorno de cada pergunta. Com a cota esgotada, mantém o histórico e a última resposta. No horário de liberação, consulta a cota no servidor para reabrir o campo. Até lá exibe "Cota da hora esgotada", "Restam 0 de 30 perguntas nesta hora. Cada uma volta 1 h depois de usada. A tela Hoje e os alertas seguem funcionando." e o tempo até liberar ("Próxima pergunta liberada em 12 min", ou "em até 1 hora" quando o servidor não manda o horário), sem caixa de pergunta.
- As respostas recém-chegadas são reveladas palavra a palavra no navegador depois que o texto já chegou (D6, `RevealingMarkdown.tsx`, 42 ms por palavra); o histórico salvo e os erros ficam estáticos. O texto completo entra de uma vez na região `role="status"` / `aria-live="polite"` (`aria-atomic`), com a camada visual parcial em `aria-hidden`, então o leitor de tela não espera a animação; com `prefers-reduced-motion: reduce` (e no servidor) o texto aparece inteiro de imediato. A revelação não faz chamada nova à OpenAI.
- O estado no cabeçalho do painel vem da última rodada registrada, não mede se o worker está no ar: "Última rodada: sex 18/12, 08:31" (com "· atrasada" quando ela não cobre o último horário agendado, julgado no horário em que a página leu a rodada, e não pelo relógio do navegador; e "Agendada para dias úteis às 8h30" no fim de semana e na segunda antes das 8h30), "Última rodada falhou", "Rodando agora" ou "Nunca rodou".
- O ponto de estado do cabeçalho (`AgentStatus.tsx`) pulsa enquanto há pergunta em andamento (`assistant.pending`); "Rodando agora" continua pulsando e "Nunca rodou"/"Última rodada falhou" ficam parados. A cota vive no `Workspace` (estado controlado do `useAssistant`).
- `assistant_conversations` guarda o dono; `assistant_messages`, um par pergunta/resposta por linha, datas de criação, ferramentas (nomes e argumentos, não os resultados), tokens de entrada/saída, modelo, duração e erro amigável. O painel carrega até 50 pares da conversa atual. "Nova conversa" troca o contexto sem apagar o anterior. Sem expurgo automático; o histórico entra nos backups. Excluir o usuário apaga suas conversas em cascata.
- Testes: use apenas transporte falso e banco descartável, como em `test/assistant*.test.ts`. Nunca use uma chave real nos testes.

### Resumo diário do Companion

**Fora da tela.** Desde a visão "Hoje", o painel não mostra nem pede o resumo diário, então nada o gera e nada dele vai para a OpenAI. A rota, `useOverview.ts`, `overview.ts`, `overview-packet.ts` e `ASSISTANT_DAILY_OVERVIEW` continuam no código, sem uso pela interface, até a remoção em um PR à parte. O que segue descreve a rota; os botões citados não estão mais na tela.

- A rota gera um resumo por usuário e dia de America/Sao_Paulo. O pedido usa `POST /api/assistant/overview` (com `?refresh=1` para atualizar), fora da fila de ações, com sessão, origem igual à de `APP_URL` e resposta `no-store`. Aberturas seguintes leem o retrato salvo. `ASSISTANT_DAILY_OVERVIEW=off` na web desliga a geração automática, não a leitura nem o botão **Atualizar**. Recrie a web após alterar o ambiente.
- A geração automática não consome a cota. **Atualizar** refaz a coleta e substitui o resumo, reservando uma das 30 perguntas por hora, inclusive sem chave ou em caso de falha. As reservas ficam em `assistant_refreshes`, fora da conversa. A resposta de `?refresh=1` traz `quota` (inclusive nos erros, como 429); a carga automática mantém `{ overview }` e `{ error }` exatos, e a rota de perguntas devolve `quota` no sucesso, na recusa e no erro depois de reservar.
- Falha ao carregar o resumo mostra o erro e **Tentar de novo**, que repete o mesmo pedido (carga automática sem `?refresh=1`; atualização com `?refresh=1`). A cota restante volta na resposta de `?refresh=1` e atualiza o mesmo estado do chat.
- Escopo do resumo no momento da coleta: admin vê todos os clientes não arquivados e alertas globais. Os demais veem só suas tarefas (inclusive filhas) e os alertas e contas dos clientes em que têm alguma tarefa, mesmo concluída ou sem prazo. Mudar de papel entre admin e não admin ou alterar o conjunto de clientes acessíveis invalida o retrato; a recomposição automática usa só dados locais para não chamar a IA duas vezes no dia. Para membros e managers, se uma tarefa (inclusive filha) entra ou sai das atribuições da pessoa, mesmo sem mudar os clientes, a próxima abertura refaz o resumo localmente, sem IA nem consumo de cota.
- `src/assistant/overview-packet.ts`: até 10 tarefas abertas atrasadas (as mais recentes primeiro), 10 de hoje até domingo, 10 alertas abertos, 20 contas (gasto do mês até ontem, último dado observado, verba mensal se houver; sem dado não é zero) e 10 clientes que precisam de atenção. Mantém os totais. Antes dos cortes, cada alerta crítico soma 3 pontos, cada tarefa atrasada 2 e cada outro alerta 1. Só entram pontuações positivas, em ordem decrescente, com desempate por nome. Ritmo e falta de gasto já geram alertas; não somam de novo.
- Com chave, a web envia só esse pacote (sem descrições, com termos contendo `@` ocultos antes dos cortes) em uma chamada sem ferramentas, mesmo modelo e esforço do chat, `store: false`. Sem chave usa texto determinístico; se a IA falhar, salva essa versão com aviso e erro amigável. O Markdown segue as mesmas proteções do chat.
- A migração aditiva `0008` cria também `assistant_overviews`: pacote, texto, horário, tokens, modelo, duração e erro, por usuário e data. A `0009` acrescenta a assinatura dos IDs de clientes e cria `assistant_overview_leases`. Uma trava curta protege a coleta e a reserva por pessoa/dia. A IA (limite de 60 s) e a espera das outras abas não ocupam conexão. A reserva vence em dois minutos; uma nova transação confere o token da reserva e o escopo antes de gravar. As tabelas entram nos backups e são apagadas em cascata ao excluir o usuário.

## Comece por aqui (fila de prioridades)

"Hoje" sugere até três tarefas (`listTasksToStart`). A Página do cliente mostra só a primeira daquele cliente que está com a agência (`getNextClientTask`). A consulta `rankTasks` em `src/data/priorities.ts` soma os fatores de `PRIORITY_WEIGHTS` sem IA nem chamada externa.

| Fator de uma tarefa aberta | Pontos |
| --- | --- |
| Atrasada (prazo antes de hoje) | +4 |
| Vence hoje | +2 |
| Prioridade urgente / alta / baixa | +3 / +2 / −1 |
| Cliente com alerta crítico não resolvido | +3 |
| Cliente com alerta de atenção não resolvido (e nenhum crítico) | +1 |
| Criada pelo agente (`tasks.source = 'agent'`) | +1 |
| Aguardando o cliente | −3 |

O mínimo é 3 pontos (`PRIORITY_MIN_SCORE`), exceto em dia cheio em "Hoje". No empate, "Hoje" dá preferência ao trabalho em andamento. Depois, nas duas telas, vem o prazo mais antigo (sem prazo por último) e então o menor número de tarefa.

- O dia é o de America/Sao_Paulo. Tarefas guarda-chuva e clientes arquivados ficam de fora. Admin vê todas as demais tarefas abertas e cada outra pessoa vê só as atribuídas a ela, inclusive filhas e netas.
- O alerta pesa nas tarefas do cliente enquanto estiver aberto ou visto (`open` ou `acknowledged`). Resolver tira esse peso. A tarefa corretiva entra como qualquer outra, com a prioridade da severidade e mais um ponto por vir do agente. O recado sobre alertas em "Hoje" tem consulta própria (`getWorstOpenAlert`).
- Mudar um peso é mudar `PRIORITY_WEIGHTS` e a tabela acima; `test/priorities.test.ts` trava os valores.

## Visão "Hoje"

A página inicial (`/` ou `?visao=hoje`; item "Hoje" no menu, aba "Hoje" na doca e "Ir para Hoje" na paleta) diz como está o dia e sugere por onde começar (#170, desenho em `docs/prototipo-calmo`). Tudo sai do banco (`getTodayAgenda`, em `src/data/today-agenda.ts`) a cada carga, sem IA e sem chamada externa. Se o dia vira com "Hoje", Clientes, a Diretoria ou uma lista aberta por um número na tela (ou a aba volta em outro dia), a página pede os dados de novo. Toda troca de visão escreve o endereço, então recarregar abre o que estava na tela.

- **Frase do dia** (`todayCopy.ts`), pelos prazos de hoje que estão com a agência: nenhum, "Nada vence hoje"; de 1 a 3, a quantidade; de 4 em diante (`FULL_DAY_DEADLINES`), "Hoje está cheio". Embaixo, o próximo prazo ou, em dia cheio, o próximo dia útil livre da semana. A aba do navegador diz "Hoje, sexta 18/12".
- **Semana**: de segunda a domingo de America/Sao_Paulo, com os prazos abertos de cada dia que estão com a agência, inclusive os dias que já passaram.
- **Linhas de prioridade** em Hoje, Clientes e Diretoria têm botão na primeira e seta à direita nas demais, com destaque ao passar o mouse.
- **Até três tarefas** (`listTasksToStart`, em `src/data/priorities.ts`): os pesos e motivos da seção "Comece por aqui"; no empate, vem antes o que já está em "Fazendo" ou adiante e depois o prazo mais antigo. Em dia cheio só entra o que vence hoje e está com a agência, mesmo com menos de 3 pontos. A primeira traz "Continuar" (em "Fazendo" ou adiante) ou "Começar"; os dois só abrem a tarefa. No telefone (até 767 px, onde o botão desce para baixo do texto) cada linha mostra só o primeiro motivo, na tela e no leitor de tela; acima disso, todos.
- **O que sobra**: em dia comum, as de hoje, atrasadas, com o cliente e sem prazo, já sem as que a tela mostra; em dia cheio, só "Mais N para hoje".
- **Todo número abre a lista que ele conta**: `/?visao=tarefas&lista=atrasadas|a-vencer|sem-prazo|com-cliente` ou `&dia=AAAA-MM-DD`, com `exceto=IN-1,IN-2` para deixar de fora as que "Hoje" já mostra (`behind`, em `workspace-filter.ts`; `listTasksBehind`). Cada número deixa de fora só as sugestões do próprio grupo. Um grupo inteiro abre a aba dele em "Tarefas" (`listBehind`); um dia, ou um grupo sem as que a tela mostra, abre a lista plana de atrasadas (`OverdueList.tsx`). A fila de atrasadas preserva as exclusões de Hoje ao filtrar. Contagem e lista saem de `taskGroupScope`.
- **Quem vê o quê**: admin vê a agência toda; os demais, só as tarefas atribuídas a eles, e a tela diz "Aqui aparecem só as suas tarefas.". Quem não tem nenhuma vê uma explicação e "Ver tarefas", que leva à lista por etapa: os grupos estariam vazios também. Sem cliente ativo não há tarefa a criar: o admin vê o cadastro do primeiro cliente ou, com todos arquivados, "Ver clientes".
- **Atraso** é texto neutro com data ("era para 9 mar"), nunca vermelho. A tabela por cliente e as faixas de idade moram na Diretoria, e "Hoje" aponta para lá.
- **Recado do agente** (`agentNotice.ts`): uma regra fixa por tela, calculada no servidor. Em "Hoje" é o alerta aberto mais grave no escopo de quem olha (`getWorstOpenAlert`), com "Ver alertas", que abre a tela com esse alerta aberto; aparece no painel do agente, mesmo com o chat desligado, e na linha da doca. Em "Alertas", "Clientes", "Diretoria" e na página de um cliente, veja a seção de cada uma e, com uma tarefa aberta, "Tarefa aberta". Nada disso vai para a OpenAI nem usa cota.
- Testes: `test/today-agenda.test.ts` (dados, papéis, virada do dia e da semana, número igual à lista) e `test/today-view.test.ts` (do endereço e da pessoa até a tela).

### Números de atraso e a lista de atrasadas

`getTodayOverview` e `listOverdueTasks` (`src/data/today.ts`) contam e listam o atraso por idade e por cliente. Quem mostra é a Diretoria.

- **O que conta**: tarefas abertas de clientes não arquivados, em qualquer nível (filha conta como tarefa), **sem as guarda-chuva que têm filhas** (o trabalho está nelas); a guarda-chuva **sem filhas** conta quando está atrasada, para nenhum prazo perdido sumir da contagem (a seleção de prioridades deixa todas de fora). Ela não entra em "até domingo". Atrasada é prazo antes de hoje em America/Sao_Paulo, nas faixas de 1 a 7, 8 a 30 e mais de 30 dias; "até domingo" vai de hoje a domingo inclusive. Alerta é só o `open`.
- **A lista** (`OverdueList.tsx`, `listOverdueTasks`): substitui a lista de tarefas enquanto `atraso` está na URL, com o título "Atrasadas", com "Nova tarefa" no topo e com "Voltar para Hoje" (ou para Clientes, para a página do cliente, para Assuntos ou para Diretoria, quando o número clicado era de lá: `de=clientes|cliente|assuntos|diretoria`). `com=agencia|cliente` a recorta por quem segura a tarefa (`holder` em `todayScope`), e `assunto=IN-123`, pela tarefa principal e o que está abaixo dela. É plana (subtarefa é uma linha, com o nome da mãe), com o mesmo critério de guarda-chuva da contagem, da mais recente para a mais antiga. O servidor aplica a busca por texto ou código, cliente e faixa dentro do recorte original antes de contar e paginar. Cada lote traz até 50 linhas, com desempate pelo número único da tarefa. "Mostrar mais" leva o foco à primeira linha nova. Trocar ou limpar filtros recomeça no primeiro lote. Contagem e lista saem do mesmo critério (`todayScope`), então o total inicial é o mesmo número clicado; `test/today.test.ts` trava isso para admin e não admin. Entrar em "Hoje", voltar a "Tarefas" (aba da doca ou "Voltar às tarefas"), ir para Alertas ou para o Resumo da diretoria, ou escolher um cliente tira o recorte; ir para "Hoje" a partir da lista também limpa o cliente que o número escolheu, e voltar para a Diretoria também, quando a lista veio dela. Um `cliente` que não existe ou foi arquivado devolve a lista vazia, nunca a de todos, e o subtítulo diz "Cliente não encontrado ou arquivado".
- Testes: `test/today.test.ts` (contagens, idades, "Outros N", escopo admin e não admin, igualdade com a lista) e `test/director-overdue.test.ts`.

## Base única de contagem

Toda contagem nova de tarefas abertas sai de `src/data/task-counts.ts`, que recorta o escopo da visão "Hoje" (`todayScope`, em `src/data/today.ts`) em quatro grupos sem sobreposição: primeiro "Com o cliente" (`CLIENT_WAITING_STATUSES`: Aprovação cliente e Aguardando cliente, com qualquer prazo) e, do que resta com a agência, Atrasadas, A vencer (de hoje em diante) e Sem prazo. A guarda-chuva sem filhas, que só entra atrasada, conta sempre com a agência. Contagem e lista usam a mesma condição: não repita o escopo nem a lista de status em outra consulta.

- `getTaskGroupCounts` traz os grupos, o total e o atraso dividido entre agência e cliente (a soma é o `overdue` de `getTodayOverview`); `listTaskIdsInGroup`, as tarefas de um grupo; `getClientOverdueSplit`, o atraso por cliente em uma consulta, só com quem tem atraso.
- `getOverdueOverview` lê, no mesmo retrato do banco, os números de atraso da Diretoria. Junta `getTodayOverview`, `getTaskGroupCounts` e `getClientOverdueSplit`. “Outros N clientes” abre a lista dos clientes que ficaram fora do destaque.

- `getOverdueOverview` também aponta, da mesma leitura, os dois clientes de "Para decidir" (#179): `waitingClient`, o com mais atrasos entre os que têm ao menos metade deles à espera de resposta, e `longOverdueClient`, o com mais atrasos entre os que têm tudo vencido há mais de 30 dias (`older`, em `getClientOverdueSplit`). Nunca são o mesmo cliente; o empate cai no nome.
- `splitMonthSpend` (`src/data/director-spend.ts`, puro) divide o gasto do mês entre os 4 maiores clientes e os outros, em porcentagens inteiras que somam sempre 100 (o que sobra do arredondamento vai para os maiores restos). Conta sem dado fica fora da soma e é contada à parte; mês sem nenhum dado é `null`, e mês sem gasto é zero.
- `listCollectionTopics` traz os **assuntos**: a tarefa principal que tem, nela ou abaixo dela (filha, neta), ao menos uma tarefa atrasada e com o cliente, com a quantidade dessas tarefas e o prazo mais antigo entre elas. A soma dos assuntos é o atraso com o cliente da contagem. Ordena por `most_tasks` (padrão; a sugestão pula os já cobrados hoje) ou `oldest`; o empate cai na outra ordem e depois no número da tarefa, com o prazo comparado por dia. Para quem não é admin, só contam as tarefas da pessoa, mesmo que a principal seja de outra.
- `getTodayAgenda` (`src/data/today-agenda.ts`) traz, no mesmo retrato do banco, o dia da tela "Hoje" do redesenho (#170): os prazos de segunda a domingo de America/Sao_Paulo, o próximo prazo, até três tarefas por onde começar (`listTasksToStart`: veja "Comece por aqui") e o que sobra por grupo, já sem essas. `listTasksBehind` lista exatamente as tarefas que cada um desses números conta.
- `getClientPage` (`src/data/client-page.ts`, #178) traz, num só retrato do banco, a página de um cliente: as tarefas abertas, o atraso dividido entre agência e cliente e os três próximos passos, que são os alertas abertos dele, a primeira tarefa por pontuação que está com a agência (com quem a segura) e o assunto com mais tarefas paradas, além do assunto mais antigo. Cliente arquivado ou inexistente responde só isso, sem número nenhum. O número de um assunto abre `listOverdueTasks` com `topicCode`, que recorta a principal e o que está abaixo dela.
- `listTaskGroupLines` (`src/data/task-group-list.ts`, #171) traz **um grupo com a contagem dos quatro**, lidos juntos e com o dia a que se referem. Cliente, frente, status e busca (`findSearchMatches`, só o que casa por si) valem antes de contar e de cortar nos quatro grupos. A faixa (`late`) recorta linhas e contagens de Atrasadas e Com o cliente, exceto “paradas”, que só recorta Atrasadas. A contagem `stalled` independe da faixa. Sem grupo pedido, abre o primeiro que tem tarefa. São 6 linhas e, daí em diante, mais 50 por vez, **sempre desde a primeira**: por deslocamento, uma tarefa que muda de grupo entre duas leituras (o que a meia-noite faz com tudo que vencia na véspera) repetiria ou pularia outra. Ordem, com desempate pelo número da tarefa: em Atrasadas, as 3 urgentes de prazo mais recente no topo (`urgentOnTop`) e depois o prazo mais recente; em A vencer, o prazo mais próximo; em Sem prazo, urgentes e depois as criadas por último; em Com o cliente, o prazo mais antigo, com as sem prazo no fim. `listTaskGroupLinesAction` tira da sessão de quem são as tarefas.
- Quem usa: "Hoje", "Tarefas", "Clientes", a Página do cliente e a Diretoria. Assuntos usa essa mesma leitura. Testes: `test/client-page.test.ts`, `test/task-counts.test.ts`, `test/collection-topics.test.ts`, `test/today-agenda.test.ts`, `test/task-group-list.test.ts` e `test/director-overdue.test.ts`.

## Assuntos

Na Página do cliente, “Ver assuntos” abre `?cliente=<slug>&visao=assuntos` quando há atraso com o cliente (#181). Sem cliente no endereço, abre Clientes. O administrador conta a agência toda e os demais contam só suas tarefas, mesmo quando a principal é de outra pessoa.

- A tela começa com os três primeiros de `listCollectionTopics` ainda não cobrados hoje. “Mais antigos” ordena por dia de São Paulo, mantendo o desempate da consulta. A ordem e a escolha ficam em memória por pessoa e cliente enquanto a área de trabalho está montada, inclusive ao visitar a lista pelo número e voltar. Recarregar ou trocar de cliente volta à sugestão.
- O número abre a lista daquele assunto (`de=assuntos`). A barra soma os escolhidos e o agente oferece incluir, entre os dois mais antigos, os que ficaram de fora. Sem pendências, a tela diz “Nada espera o cliente.” Se a leitura falha, só aparece o aviso para tentar de novo.
- “Usar na mensagem” abre Cobrança com a seleção atual. Testes em `test/client-screen.test.ts` e `test/partial-failure.test.ts`.

## Preparar cobrança

Na Página do cliente e em Clientes, “Preparar cobrança” abre `?cliente=<slug>&visao=cobranca` (#181). Sem escolha anterior, sugere os três assuntos com mais tarefas entre os que ainda não foram cobrados hoje. Mostra os três primeiros por quantidade e todos os selecionados. Para ver a lista inteira, use o botão no cabeçalho. O agente resume a seleção e oferece “Deixar mais formal” no tom normal. O recado de Clientes leva ao primeiro do ranking, mesmo quando ele já aparece em “Por onde começar”.

- Só Cobrança pede os itens a `listCollectionTopics`. A mesma consulta traz até três nomes distintos em ordem alfabética entre as tarefas contadas para a pessoa, usando o tipo de atividade ou, na falta dele, o título. Só o tipo de atividade recebe inicial minúscula quando a segunda letra já é minúscula. Siglas e títulos ficam como cadastrados. A lista da tela e a mensagem usam os mesmos itens e o mesmo prazo, no horário de São Paulo.
- `chaseMessage.ts` monta os quatro modelos aprovados (normal e formal, WhatsApp e e-mail). Até onze assuntos, a quantidade vai por extenso. O e-mail também tem assunto. A edição fica na memória da página para aquele cliente. Mudar tom, canal ou seleção pede confirmação antes de substituir texto alterado, inclusive o assunto do e-mail. Recarregar ou trocar de cliente descarta o rascunho.
- “Você confere e envia” (#182) fica no fim da mensagem no celular e no rodapé da coluna central a partir de 1280 px. Só “Usar na mensagem” fica fixo acima da doca em Assuntos. Copiar leva o corpo e, no e-mail, o assunto antes dele. O WhatsApp abre em outra janela sem acesso à de origem. O e-mail usa um link `mailto:` na própria página. Ambos abrem no clique, sem destinatário. O app não envia nada. Não dá para saber se há um aplicativo instalado ou se a pessoa enviou a mensagem.
- Limites locais de `chaseLink` para o endereço completo já codificado em ASCII, contando o assunto e as quebras CRLF do e-mail ([RFC 6068, seção 5](https://www.rfc-editor.org/rfc/rfc6068#section-5)). A prova em Chromium monta um link de cada canal com acentos, símbolos e emoji, completa com letras até 4.096 bytes (WhatsApp) e 2.048 (e-mail) e lê o texto de volta do href sem navegar. Com margem, usamos 3.600 e 1.800 bytes. São limites de precaução do Inout. O máximo aceito pelo serviço e pelos aplicativos varia. Acima deles, Abrir explica o motivo e Copiar continua disponível.
- Depois que Copiar ou Abrir funciona, `ChaseBar.tsx` fixa a seleção e pede o registro da data. O último registro bem-sucedido na tela vale para a mesma seleção de assuntos e tarefas, canal, assunto do e-mail e corpo. Repetir ou alternar Copiar e Abrir reaproveita o registro. Desfazer, sair da tela ou registrar outra mensagem libera nova cobrança. Falha de cópia ou janela bloqueada não registra. “Tentar de novo” só repete a gravação. Uma resposta perdida depois de o banco confirmar a transação pode deixar o resultado incerto.
- Testes em `test/chase-message.test.ts`, `test/client-screen.test.ts`, `test/clients-screen.test.ts`, `test/collection-topics.test.ts` e `test/partial-failure.test.ts`.

## Registro de cobrança

`src/data/collection.ts` registra que o cliente foi cobrado, desfaz e responde "já cobrado hoje". Assuntos e Cobrança indicam quem já cobrou hoje e permitem escolher de novo. A escolha fica fixa ao usar a mensagem, inclusive durante a atualização da tela.

- **Registrar** (`registerClientChase(viewer, topicIds, channel)`): um evento `client_chased` em cada tarefa que os assuntos contam para aquela pessoa (`listTopicTasks`, a regra de `listCollectionTopics`: admin, todas; os demais, só as próprias), numa transação. Um assunto sem nenhuma tarefa atrasada e com o cliente (inclusive de cliente arquivado) recusa o registro inteiro com conflito. A ação também compara as tarefas exibidas com as que ainda entram na transação. A etapa e o `updated_at` da tarefa não mudam. Cobrar de novo no mesmo dia é aceito e vira outro registro.
- **O que o evento guarda**: autor, horário e canal (`whatsapp` ou `email`). Nunca o texto da mensagem nem dado do cliente final. Fica no histórico da tarefa e some com ela.
- **Desfazer** aparece na confirmação da mensagem correspondente enquanto durar o prazo. Desfaz só o registro, sem retirar a cópia nem fechar a mensagem aberta. No servidor (`undoClientChase(userId, eventIds)`, com os `eventIds` que o registro devolveu): só quem registrou, uma vez, em até 5 minutos (`CHASE_UNDO_WINDOW_MINUTES`, o único lugar do prazo). Grava `client_chase_reverted`, que aponta para o evento desfeito, em todas as tarefas ou em nenhuma. A tarefa pode ter andado. Para quem não é administrador, a ação exige que ela continue atribuída à pessoa em cliente ativo.
- **Ler** (`getTopicChases`, `getTaskChases`): `chasedToday` pelo dia de America/Sao_Paulo e a última cobrança não desfeita (quando, canal e autor). Por assunto vale a cobrança de qualquer tarefa dele, de qualquer pessoa.
- **Efeitos em outras partes**: uma cobrança logo depois de um avanço impede o "Desfazer" do avanço, como qualquer outro evento; e a reimportação do ClickUp passa a tratar a tarefa cobrada como editada no Inout.
- A migração `0013` só acrescenta os dois valores ao tipo `task_event_kind`. Testes: `test/collection.test.ts` e `test/migration-registro-cobranca.test.ts`.

## Tarefa aberta

`?tarefa=IN-123` abre a tarefa no centro (#173, desenho em `docs/prototipo-calmo`), no lugar da tela de onde ela foi aberta, sem perder a lista nem os filtros. O código precisa bater com `IN-\d{1,9}` (maiúsculas ou não; valor inválido é descartado). A página carrega a tarefa com `getTaskByCode` — mesmos detalhes de `getTask`, inclusive filhas e netas — e ela já nasce preenchida no primeiro desenho; um código que não existe mostra "Tarefa não encontrada" e o caminho de volta.

- **Lugar** (`TaskPanel.tsx`, `src/app/task-page.css`): de 1280 px em diante ocupa o lugar do conteúdo, com o menu e o agente onde estão, e fecha pelo X. Abaixo disso é página inteira: "voltar", com o nome da tela de trás, toma o lugar do topo, e a doca continua. Não é diálogo nem folha: é uma região com o nome da tarefa, e o `h1` da tela é o título dela.
- **A tela de trás continua montada, só escondida** (`WorkspaceFrame`, prop `task`): "Mostrar mais", aviso aberto e filtros ficam como estavam. `ScreenKeeper.tsx` guarda a rolagem e quem tinha o foco no instante em que a tarefa cobre a tela, venha de um clique ou do navegador, e devolve os dois; enquanto isso, pede ao navegador que não mexa na rolagem (`history.scrollRestoration`), porque abaixo de 1280 px ele a levaria ao topo ao voltar. Se quem abriu já não existe (link direto, linha que saiu da lista), o foco vai para o título da tela; se a pessoa já o levou para o menu ou o agente, fica lá.
- **O que ainda não foi gravado** fica na sessão do editor (`EditorSession`, em `taskEditorState.ts`), uma por tarefa e origem (`draftOrigin="panel"` na tarefa aberta). Fechar pelo X, por "voltar", por Esc ou por "Fechar edição" manda gravar o que falta; o que foi recusado fica guardado, a tela avisa e ele reaparece ao abrir a tarefa de novo. Excluir a tarefa descarta as sessões dela e das filhas. Veja "Salvamento automático".
- **Cabeçalho**: código e cliente, "Copiar link" (só `/?tarefa=IN-123`, sem os filtros de quem copia), título e o selo "Criada a partir de um aviso do agente" quando `tasks.source = 'agent'` — se o aviso que originou a tarefa ainda existe, o selo é um botão que fecha a tarefa e volta ao aviso na tela de alertas, já no estado dele e destacado (veja "Alertas do Agente"); sem o aviso, fica só o selo.
- **Caixa da etapa** (`TaskStage.tsx`): nome e posição em palavras ("etapa 4 de 8"), oito segmentos decorativos, o seletor com as etapas permitidas (a volta para "A fazer" e o desvio estão nele) e **um único** botão, para o próximo passo permitido (`nextStep`: `nextPipelineStatus` + `allowedTransitions`, com o desvio de revisão interna do tipo). O seletor grava ao escolher e, se a etapa escolhida é para a frente, oferece "Desfazer" como o botão; enquanto ela não foi gravada, o botão espera e diz por quê, e o mesmo vale quando a gravação do tipo falha ou é recusada. Guarda-chuva e concluída não têm botão e explicam. Em briefing sem tipo, o botão fica bloqueado com o motivo e o campo do tipo aparece ali; avançar grava **primeiro o tipo e depois a etapa**, em duas gravações, porque o "Desfazer" exige que o avanço seja o último evento da tarefa.
- **Campos**: os do `TaskEditor`, sem botão de salvar. Campo vazio (prazo, responsável, tipo, frente, descrição e links) não aparece: fica no menu "Adicionar", no pé, que o mostra e leva o foco a ele; depois de aparecer, ele fica até a tarefa fechar, mesmo esvaziado. "Copiar link" e "Mais ações" (onde está "Excluir tarefa") ficam no topo. Abaixo de 1280 px cada grupo de campos vira um cartão. Com a fonte do navegador em 200% no telefone, o "voltar" ganha uma linha só dele, as caixas perdem margem e a opção escolhida quebra linha (`@container inout-task`, em `task-page.css`).
- **Responsável** (`AssigneeField.tsx`, #175): só na tarefa aberta, não no editor da linha. Qualquer pessoa logada troca, em qualquer tarefa que já pode editar, e o histórico diz quem trocou. Mostra as iniciais (nunca a foto) e o nome, busca por nome sem acento e tem "Sem responsável". Quem passa a própria tarefa adiante continua com ela aberta, mesmo que ela saia de "Hoje" e "Tarefas" dessa pessoa. Criar tarefa não mudou: ela nasce com quem criou.
- **Quem aparece na lista** (`listPeople`, em `src/data/users.ts`): todos de `users`, inclusive quem veio da importação e nunca entrou. Só vai ao navegador com uma tarefa aberta, e leva só id e nome; o e-mail vai junto apenas de quem não tem nome ou tem nome repetido (acento e maiúscula não contam). Nunca o `google_sub`, o papel nem a foto.
- **Subtarefas**: quantas estão concluídas, a etapa e o prazo de cada uma em texto neutro. O título abre a subtarefa neste mesmo lugar; "Editar" continua abrindo o editor na linha.
- **Histórico**: recolhido, em todo editor de tarefa; na tarefa aberta, o botão fica no pé. Ele é lido mesmo fechado, porque a versão que traz denuncia uma página velha (`checkVersion`).
- **Recado do agente** (`taskNotice`, em `agentNotice.ts`): regra fixa no servidor, no lugar do recado da tela de trás. Briefing sem tipo diz que falta o tipo; senão, tarefa que veio de um alerta diz qual, com "Ver o alerta"; depois, se a última cobrança válida é tão recente quanto a última alteração da tarefa, avisa que ela já foi cobrada e segue sem mudança. O editor mostra a data da cobrança e quem registrou.
- **Filha aberta**: a projeção resolve a principal (`rootTask` em `TaskWithDetails`, na leitura de `getTask`/`getTaskByCode` e nas linhas da lista) e a tarefa mostra "Principal IN-… — título" no topo do corpo, que abre a principal neste mesmo lugar preservando lista, filtros e visão; tarefa principal não mostra o link. Na lista por etapa, cada filha recolhida mostra o próprio prazo na linha e, havendo subtarefa aberta vencida abaixo (qualquer nível), a principal recolhida avisa "N subtarefas vencidas" antes de expandir, sem mudar a etapa da principal nem duplicar contagens.
- **Abrir e fechar**: abre pelas linhas das telas, pelos alertas ("Abrir tarefa" quando o alerta já tem `createdTaskId`, ao lado do código da tarefa) e pelo link direto. Abrir cria uma entrada no histórico e fechar (X, "voltar", Esc) volta a ela; num link direto, em que não há tela do app atrás, fechar só tira `tarefa` da URL. Passar de uma tarefa para a principal troca a entrada, então "voltar" sai da tarefa. Os dois preservam o cliente, os demais filtros e a visão na URL. Fechar só volta quando a entrada de trás é a mesma lista: aberta com um filtro ainda carregando, a tarefa fecha para a lista já filtrada. "Filtrar" aberto se fecha quando uma tarefa cobre a lista. Voltar/avançar do navegador segue a URL como fonte de verdade: sem `tarefa`, a tarefa fecha. Esc que fecha um menu, uma dica ou um diálogo por cima não fecha a tarefa.
- Códigos de tarefa citados pelo assistente em texto comum são links (`Abrir tarefa IN-123`) que abrem a tarefa no centro, com a conversa ao lado; abaixo de 1280 px a folha do agente se fecha para a tarefa aparecer, e a conversa continua lá quando reabre. Código em bloco/código inline ou dentro de link existente fica texto, e código sem tarefa abre "Tarefa não encontrada" (UX-28; substitui a decisão da etapa 4 de nunca linkar). Durante a revelação palavra a palavra os links só aparecem na camada final, nunca nas camadas oculta/`aria-hidden`.

## Salvamento automático

Na tarefa aberta e no editor de cada linha, cada campo se grava sozinho (#174). As regras estão em `taskAutosave.ts`, o estado em `taskEditorState.ts` e o que a tela diz em `TaskSaving.tsx`. O servidor é o de sempre: `updateTaskAction` recebe só o campo que mudou.

- **Quando grava**: lista, data e etapa, ao escolher; texto, ao sair do campo, no Enter ou 1,5 s depois da última tecla (`TYPING_PAUSE_MS`). As pausas de um mesmo campo gravam no máximo a cada 10 s (`PAUSE_SAVE_GAP_MS`), porque cada gravação é uma linha do histórico.
- **O que a tela diz**: "Salvando…" e "Salvo" no canto do rótulo do campo e, no topo, a tarefa inteira ("Salvo", "Salvando…" ou "Não salvo"). "Salvo" só aparece depois da resposta do servidor. O leitor de tela ouve "Título: salvo" uma vez por gravação e nunca durante a digitação. Nenhum campo trava enquanto grava.
- **Inválido**: o campo diz por quê, não grava e não segura os outros.
- **Falha ou recusa**: o que foi digitado fica no campo, com o motivo e "Tentar de novo", que repete só aquele campo.
- **Ordem**: uma gravação por vez em cada tarefa (`inTaskOrder`), também para o botão de avançar e para excluir. A resposta de uma gravação anterior não mexe no que foi digitado depois.
- **Conflito**: antes de gravar, o app lê a tarefa; se aquele campo mudou no servidor desde que a pessoa o viu, nada é gravado, a tela mostra o valor atual e oferece "Gravar o meu" ou "Ficar com o atual". Mudança em outro campo não é conflito. A leitura e a gravação são dois pedidos, então uma mudança feita exatamente entre eles não é percebida.
- **Fechar ou sair com pendência**: a gravação termina mesmo com a tarefa fechada; se falhar, um aviso diz quais campos ficaram guardados. Ao sair da página, o navegador pergunta antes enquanto algo não foi gravado. O que não chegou ao servidor vive só na memória da página.
- O título digitado em "Adicionar entrega…" não se grava sozinho: criar continua no botão.
- Testes: `test/task-autosave.test.ts` (da tela ao banco, admin e membro), `test/task-assignee.test.ts` (o responsável, do endereço ao banco, e o que chega ao navegador), `test/task-editor-state.test.ts` e `test/task-editor-saving.test.ts`.

## Avançar e desfazer

O avanço continua um passo por vez no fluxo de 8 etapas (`nextPipelineStatus` + `allowedTransitions`), e "Concluído" não ganha saída no fluxo normal (D2). Logo depois de um avanço, a linha e a tarefa aberta mostram um aviso flutuante com **Desfazer** (`ToastAction` do Astryx, 4,2 s, com uma barra de tempo restante); o aviso vive menos que o prazo do servidor de propósito.

- **Regra** (`revertLastTransition(id, userId, now)` em `src/data/tasks.ts`): só desfaz quando o último evento da tarefa é um `status_changed` feito por essa mesma pessoa há no máximo 10 s (`REVERT_WINDOW_MS`). Tarefa guarda-chuva fica de fora; qualquer outra situação (prazo vencido, avanço de outra pessoa, outro evento depois do avanço, avanço já desfeito) devolve `DataError` de conflito com a mensagem que a tela mostra.
- **Aba antiga**: a caixa da linha e o botão da tarefa aberta mandam também a etapa que a tela mostrava (`shownStatus`), e `updateTask` a compara com a gravada depois de travar a linha. Se são diferentes, a etapa não muda, a pessoa lê "Esta tarefa já mudou de etapa. Confira a etapa atual antes de avançar." e a resposta traz a página atual, sem tocar no rascunho. Vale a etapa do instante do clique, mesmo que a página traga outra enquanto o avanço espera a vez. O tipo que o briefing sem tipo pede para avançar (gravado ao escolher) manda a mesma etapa: recusado, ele fica no campo com "Tentar de novo". Os outros campos não mandam etapa e se gravam mesmo que ela tenha mudado. Escolher a etapa no seletor também não manda: se ela mudou em outra aba, a pessoa vê a atual e escolhe entre "Gravar o meu" e "Ficar com o atual" (veja "Salvamento automático"), e voltar de propósito continua valendo.
- **O que muda**: a tarefa volta ao status anterior; no topo da lista, volta à mesma posição que tinha no grupo de origem (guardada em `task_events.from_position` no avanço; se outra tarefa ocupou a posição nesse meio-tempo, as seguintes descem uma). Tarefa filha mantém a posição do checklist. A reversão grava o evento `status_reverted` (from/to e autor) na mesma transação, e o Histórico mostra tanto o avanço quanto "Status revertido: … → …".
- **Ação**: `revertTaskStatusAction` em `src/app/actions.ts` confere a sessão e usa o usuário da sessão; só quem avançou consegue desfazer (o autor vem do evento).
- **Visual**: o aviso traz "Desfazer" (44 px de altura abaixo de 1280 px) e uma `ProgressBar` com o tempo restante; clicar chama a ação e troca por "Avanço desfeito: …". Se o servidor recusar, o erro aparece no aviso de erro.
- A migração `0011` só adiciona `status_reverted` ao enum `task_event_kind` e a coluna anulável `task_events.from_position`.

## Paleta de comandos

O botão "Buscar", no topo de toda tela (abaixo de 1280 px, só o ícone), e as teclas **Ctrl K** / **Cmd K** abrem a `CommandPalette` do Astryx. O atalho ignora eventos quando o foco está em campo de texto (`input`, `textarea`, `select` ou `contenteditable`), para não roubar um Ctrl K de quem está digitando.

- **Abrir é local e imediato**: `bootstrap()` devolve só clientes e as sete ações (Ir para Hoje, Ir para Tarefas, Ir para Clientes, Ir para Alertas, Ir para Diretoria, Usar tema escuro/claro conforme o modo atual, Nova tarefa), sem chamada ao servidor. O rodapé mostra "↑↓ navegar, Enter abrir, Esc fechar".
- **Busca de tarefas**: `searchTasksAction` (somente leitura, com sessão no corpo) chama `searchTasksForPalette` (`src/data/tasks.ts`). A busca usa `listTasksForSearch` como base, então encontra **filhas e netas**, mantém a visibilidade da lista (clientes não arquivados, todos os status), casa por código ou título sem acento e sem diferenciar maiúsculas (`foldForSearch`, a mesma regra da busca da lista) e devolve no máximo 8 resultados (`PALETTE_TASK_LIMIT`); código exato/prefixo vem antes de título. A fonte da paleta (`paletteSearch.ts`) espera **200 ms** depois da última tecla (`PALETTE_SEARCH_DELAY_MS`) antes de chamar a ação, cancela buscas antigas e filtra clientes e ações localmente; se a ação falhar, ainda mostra os resultados locais e diz que não procurou nas tarefas.
- **Enter**: só vem destacada (e anunciada) a tarefa que é o único resultado da busca vigente; com vários resultados, ou quando o único é cliente ou ação, a escolha é pelas setas. Enter não faz nada enquanto a busca carrega.
- **Grupos e escolha**: Tarefas, Clientes e Ações (nessa ordem). Escolher tarefa abre a tarefa em `?tarefa=`; cliente abre a página dele; as ações trocam a visão, alternam o tema (`useThemeMode`) e "Nova tarefa" abre a criação rápida por cima da tela atual.

## Busca da lista

O campo "Buscar tarefa" (`?busca=`), dentro de "Filtrar", procura em **título, código e descrição**, em tarefas, filhas e netas, sem diferenciar acento nem maiúsculas. A regra é `foldForSearch` (`src/search-text.ts`), a mesma da paleta, aplicada na aplicação (`findSearchMatches` em `src/data/tasks.ts`): o banco não precisa de extensão nem de índice, e cada busca lê os textos das tarefas ativas (do cliente, quando há um selecionado).

- **Nos quatro grupos**, cada tarefa precisa casar por si, inclusive filhas e netas. **Na lista por etapa**, uma raiz aparece quando ela ou algo abaixo dela casa, e conta uma vez só. Os filtros de cliente, frente e status valem na raiz (filha herda cliente e frente); cliente arquivado fica de fora.
- **Resultado por etapa**: com busca, as etapas com resultado abrem (inclusive Concluído, que já vem carregado), a lista de filhas abre até a que casou (a neta aparece sob a entrega) e cada filha ou neta encontrada diz "Corresponde à busca", também na lista do editor da entrega. A comparação e a página leem o mesmo retrato do banco (transação `repeatable read` só de leitura). O editor aberto recarrega os detalhes quando qualquer tarefa abaixo da linha é salva (os rascunhos ficam) e só marca a cópia da mesma gravação que casou, nunca um título antigo. Se os detalhes chegam mais novos que a lista (alguém salvou nesse meio-tempo), "Corresponde à busca" some até a lista atualizar; a tela não pede a lista sozinha, porque uma falha nesse pedido recarrega a página e apaga os rascunhos. Se a recarga falha, o editor continua aberto com o aviso "Não foi possível atualizar os detalhes" e o botão "Tentar de novo".
- **Preferência**: abrir e fechar durante a busca vale só para ela; limpar a busca devolve o que estava aberto ou fechado antes (`useListExpansion.ts`).
- Testes: `test/list-search.test.ts` (dados e escopo) e `test/list-search-ui.test.ts` (tela).

## Tarefas por grupo

"Tarefas", com ou sem filtro de cliente, mostra **um grupo por vez** (#171, desenho em `docs/prototipo-calmo`): Atrasadas, A vencer, Sem prazo e Com o cliente, cada aba com a contagem. Os dados são de `listTaskGroupLines` (veja "Base única de contagem").

- **Endereço**: `lista=atrasadas|a-vencer|sem-prazo|com-cliente` guarda a aba; sem ela, abre o primeiro grupo que tem tarefa. Cliente, status, frente e busca valem para todas as abas. A vencer e Sem prazo mantêm suas filas inteiras quando se escolhe uma faixa de atraso.
- **Linha**: a etapa (o círculo informa o nome ao passar o mouse e ao leitor de tela), o título, o cliente, onde a subtarefa está ("subtarefa de Peças, em Campanha de verão": a de cima e, se ela também é subtarefa, a principal) e a data. Atraso é texto neutro ("era para 9 mar"). Clicar abre a tarefa, onde se edita e avança; a linha não tem caixa de concluir nem "Editar". Em Atrasadas, até 3 urgentes ficam à parte, no topo.
- **"Mostrar mais"**: 6 linhas e depois mais 50 por vez. Leva o foco à primeira linha nova e anuncia a quantidade; na falha, mantém tudo e o foco vai a "Tentar de novo".
- **Virada do dia** (`useTaskGroupList.ts`): à meia-noite de São Paulo com a tela aberta, ou ao voltar à aba em outro dia, contagem e linhas são trocadas juntas, por uma única leitura desde a primeira linha. É uma ação só de leitura, não `router.refresh()`, porque uma atualização de página que falha recarrega tudo e apaga o que está sendo digitado. Se a leitura falha, a tela fica inteira no dia anterior e tenta de novo na volta à aba; se o servidor ainda está no dia anterior, pergunta outra vez um minuto depois.
- **Quem vê o quê**: admin vê a agência toda; os demais, só as tarefas atribuídas a eles, e a tela diz isso.
- **"Filtrar"** (`TaskFilter.tsx`, #172) junta cliente, frente, etapa, atraso, busca e "Ver por etapa": no fim da linha das abas ou, no telefone, um ícone ao lado do título que abre uma folha. Cada escolha vale na hora, sem fechar o painel. O que está em uso aparece em uma linha embaixo das abas, cada filtro com o seu "x", e "Limpar filtros" tira todos. O foco vai para o filtro seguinte ou, sem nenhum, para "Filtrar". Trocar de cliente tira a frente de outro. Uma frente arquivada, ausente ou de outro cliente é ignorada também em links antigos. Antes de navegar, a busca e os filtros consultam `/api/health` por até 1,5 s. Em falha, mantêm a tela e oferecem nova tentativa. Ainda pode haver uma queda entre essa consulta e a navegação.
- **Faixa de atraso** (`faixa=ate7|8a30|mais30|paradas`, `late` em `workspace-filter.ts`): só existe nos grupos; na lista por etapa e nas listas planas é descartada. `atraso=` continua abrindo a lista plana de atrasadas.
- **"Paradas há muito tempo"**: com a agência, em "Não iniciado" e com o prazo vencido há mais de 180 dias (`STALLED_AFTER_DAYS`). Em Atrasadas, uma linha acima da lista diz quantas são, mantendo cliente, frente, status e busca. O atalho substitui a faixa de idade e abre `faixa=paradas` com esse mesmo total, numa entrada nova do histórico.
- **"Ver por etapa"** (`grupo=etapa`, dentro de "Filtrar") abre a lista por etapa, com as tarefas de toda a equipe e as concluídas; "Ver por grupo", no lugar das abas, volta. É por ela que quem não é admin chega às tarefas da equipe. O filtro de etapa "Concluído" abre essa lista, porque os grupos só têm tarefa aberta. Links antigos com `grupo=prazo` abrem os quatro grupos. Cada página por etapa usa um retrato do banco. Depois de salvar, a tela recompõe a extensão já aberta em lotes de até 100 e só troca as linhas após o último lote. No fim da lista, atualiza também as contagens.
- **"Carregar mais" na lista por etapa (UX-23)**: anuncia a quantidade e leva o foco à primeira linha nova do lote, inclusive no lote final; na falha, o foco vai a "Tentar de novo" (`useLoadMoreFocus.ts`, também usado pelos grupos e pela lista de atrasadas).
- Testes: `test/task-group-list.test.ts` (dados), `test/task-group-tabs.test.ts` (abas, "Mostrar mais" e virada do dia com relógio simulado) e `test/tasks-by-group.test.ts` (filtros e abas, do endereço e da pessoa até a tela, com banco).

## Criação rápida: um rascunho por cliente

Cada cliente guarda o próprio rascunho de "Nova tarefa" (título, frente, prioridade e prazo); trocar de cliente, pela página ou pelo seletor, mostra o rascunho daquele cliente, e voltar traz o anterior. O que está na tela é o que é enviado: destino e rascunho saem só do reducer (`quickCreateClient.ts`). O estado é memória do `Workspace` (`useQuickCreate.ts`): sobrevive à troca de tela e some ao recarregar a página.

- O formulário (`QuickCreateBar`) abre pelo topo, por cima de qualquer tela: num diálogo ou, no telefone, numa folha. Fechar guarda o rascunho; criar fecha o diálogo, avisa "Tarefa criada: …" e devolve o foco a "Nova tarefa". Uma recusa, ou outro título digitado durante o envio, o mantém aberto.
- **Destino automático só onde a tela diz de qual cliente ela é**: a Página do cliente e a lista de Tarefas de um cliente (também a de atrasadas dele). O formulário mostra "Cliente: …" no alto. Em Hoje, Clientes, Alertas, Diretoria e nas listas de todos os clientes, a pessoa escolhe, mesmo que o endereço ainda guarde o filtro da última lista e mesmo com um cliente só; sem escolha, Enter não grava e o campo pede "Escolha um cliente.". Com uma tarefa aberta, vale a tela que está por baixo. Quem decide é o `Workspace` (`isOfOneClient`).
- A escolha do seletor volta junto com o rascunho enquanto ele tem título ou prazo; um envio bem-sucedido a esquece.
- Texto digitado sem cliente acompanha a primeira escolha, a menos que o cliente escolhido já tenha um rascunho com texto. A prioridade do cliente escolhido fica, salvo se a pessoa escolheu uma antes dele.
- Se o cliente em tela é arquivado, o texto fica sem destino até uma nova escolha. Se já havia um rascunho sem cliente, os dois são mantidos: o do arquivado aparece no endereço dele e o outro em "Tarefas".
- Durante um envio, o sucesso limpa só o título e o prazo que não foram editados desde o clique. Uma recusa vira aviso com o nome do cliente quando o rascunho enviado já não está na tela ou o campo recusado mudou; senão aparece no campo. Cada rascunho guarda os próprios erros.
- Testes: `test/quick-create-client.test.ts` (regras), `test/quick-create-drafts.test.ts` (ID recebido pela action) e `test/quick-create-destination.test.ts` (destino em cada tela, por clique e por teclado).

Em "Adicionar filha", "Nova frente" e na renomeação da frente, o campo continua editável durante a gravação. O sucesso só limpa o valor enviado se ele ainda estiver no campo. Se o texto mudou, uma falha de validação do envio anterior aparece em aviso, sem apagar o texto novo (`test/create-fields-typing-while-saving.test.ts`).

## Clientes

A visão "Clientes" (`?visao=clientes`, #177, desenho em `docs/prototipo-calmo`) diz por qual cliente começar, quem está devendo resposta e onde estão todos os outros. É o caminho para qualquer cliente: o menu não os lista mais. Os dados são de `getClientsOverview` (`src/data/clients-overview.ts`), num só retrato do banco, sem IA.

- **Desfazer o arquivamento** recupera os avisos abertos ou vistos daquela operação. Uma reativação posterior não reabre avisos. Desativar a conta ou já existir um aviso equivalente impede a restauração. Na edição da conta, girar a roda sobre a verba mantém o valor.
- **Por onde começar**: até 3 clientes (`CLIENT_BLOCK_SIZE`), cada um uma vez, pelo primeiro motivo que valer: alerta aberto (o mais grave e, na mesma gravidade, o mais antigo); prazo com a agência de hoje a 7 dias (`CLIENT_DEADLINE_DAYS`), do mais próximo ao mais distante; tarefa urgente atrasada com a agência, da mais antiga à mais nova. Prazos se comparam por dia e o último empate é pelo nome. O primeiro traz o botão principal, "Ver alertas", que abre a tela com o alerta daquele cliente aberto, ou "Ver tarefas".
- **Esperando resposta do cliente**: os 3 com mais tarefas atrasadas com o cliente, fora os que o bloco de cima já mostra; no empate, o prazo mais antigo.
- **Dois destinos por linha**: a linha abre a Página do cliente. O número abre a lista que ele conta, `atraso=todas&com=cliente&de=clientes`, e "Ver as N tarefas" abre a de todos os clientes. Contagem e lista saem da base única.
- **Todos os clientes**: a busca, sem acento, e "Ver todos" abrem no mesmo lugar a lista completa, com as tarefas abertas de cada um. Os arquivados ficam à parte, com a data, "Reativar" e sem número, porque as tarefas deles não são contadas. Sem nada nos dois blocos, a lista já nasce aberta.
- **Novo cliente** fica ao lado do título, com o formulário de sempre. Editar, arquivar, contas e frentes ficam na página do cliente (`ClientActions.tsx`). Sem nenhum cliente, a tela explica e oferece o cadastro.
- **Quem vê o quê**: admin, a agência; os demais, só as tarefas atribuídas a eles e os alertas dos clientes em que têm alguma, e a tela diz "Aqui contam só as suas tarefas.". A lista completa tem todos os clientes para todo mundo.
- **Recado do agente** (`clientsNotice`): quanto do que espera resposta está com os três que mais seguram, inclusive os do primeiro bloco. Sem nada esperando, não há recado. Com pendências, oferece “Preparar cobrança”.
- Testes: `test/clients-overview.test.ts` (regras, papéis e número igual à lista, com banco), `test/clients-view.test.ts` (frases, recado e componente) e `test/clients-screen.test.ts` (do endereço e da pessoa até a tela, com banco).

## Página do cliente

`cliente=<slug>` sozinho no endereço abre a página de um cliente (#178, desenho em `docs/prototipo-calmo`): com quem está o atraso, até três próximos passos e os totais. Os dados são de `getClientPage` (`src/data/client-page.ts`), num só retrato do banco, sem IA; as frases, de `clientPageCopy.ts`, e a tela, de `ClientPageView.tsx`.

- **Título e frase**: o nome e quem segura a maior parte do atraso. Sem atraso, a frase diz isso e a barra não aparece.
- **Barra agência × cliente** (`HolderBar`, a mesma da Diretoria): as duas partes somam o total de atrasadas do cliente. Cada número abre a lista que ele conta (`atraso=todas&com=agencia|cliente&de=cliente`), e "Ver as N", a de todas.
- **Próximos passos**, nesta ordem: os alertas abertos dele ("Ver alertas" abre a tela com o primeiro deles aberto), a primeira tarefa da fila que está com a agência (com a etapa e com quem ela está) e o assunto com mais tarefas esperando resposta, que abre a lista do assunto (`assunto=IN-123`). O primeiro traz o botão principal. Sem nenhum, "Nada pede ação agora.". Com assunto parado, o cabeçalho oferece “Preparar cobrança”.
- **Totais**: tarefas abertas, contas ativas no Meta e o gasto do mês até ontem, pela regra da Diretoria (`getDirectorSummary`). Conta sem dia gravado aparece como "sem dados de gasto", nunca como zero; no dia 1, a tela diz que o gasto começa no dia seguinte.
- **Ações**: "Ver tarefas" abre a lista do cliente, que tem o caminho de volta com o nome dele. "Mais ações" junta editar, contas, frentes (só admin), arquivar e excluir. "Nova tarefa" cria para o cliente da página. Ir para outra tela pelo menu ou pela doca deixa o cliente para trás.
- **Arquivado ou inexistente**: mensagem própria e "Ver clientes", na página e também na lista (`visao=tarefas` ou filtro). Nenhuma lista cai para a de todos os clientes.
- **Quem vê o quê**: admin vê o cliente inteiro; os demais, só as tarefas atribuídas a eles e, se têm alguma ali, os alertas dele. A tela diz "Aqui contam só as suas tarefas.".
- **Recado do agente** (`clientNotice`): o assunto que espera resposta há mais tempo, pela data do prazo. Sem assunto parado, não há recado. Com pendências, oferece “Preparar cobrança”.
- Testes: `test/client-page.test.ts` (regras, papéis e número igual à lista, com banco), `test/client-page-view.test.ts` (frases, recado e componente) e `test/client-screen.test.ts` (do endereço e da pessoa até a tela, com banco).

## Alertas do Agente

A visão "Alertas" (`?visao=alertas`, #176, desenho em `docs/prototipo-calmo`) mostra os avisos abertos, que chegam com a página, os últimos resolvidos e a última verificação. Todos veem os mesmos avisos, seja qual for o papel.

- **Título e frase** (`alertPhrases.ts`) saem dos avisos abertos: mesmo problema em contas diferentes vira "Duas contas sem gasto"; o resto é a contagem ("Três alertas abertos"). Embaixo, o cliente em comum ou os clientes. A aba do navegador continua "Alertas Preventivos do Agente".
- **Lista**: por gravidade e, na mesma, do mais antigo para o mais novo. O primeiro nasce aberto e abrir outro fecha o anterior. Fechado, cada um diz o problema, a gravidade em palavras, o cliente, a conta e desde quando; aberto, o que conferir, a barra de ritmo, as ações (uma principal: "Criar tarefa corretiva" ou "Abrir tarefa IN-123") e os detalhes técnicos. Só falha de leitura (`source_failed`, `collection_failed`, `run_missed`) usa a cor de erro; conta sem fonte cadastrada não é falha.
- **Resolvidos** (`getResolvedAlerts`): até duas linhas; os de mesmo tipo resolvidos no mesmo dia de America/Sao_Paulo viram uma, com a quantidade. "Ver os N" abre a lista deles.
- **Lista por estado**: "Ver os N" e "Ver todos, inclusive os vistos" trocam os abertos pela lista com o filtro (vistos, resolvidos e todos), carregada sob demanda por `listAgentAlertsAction` em páginas de 50 (`ALERTS_PAGE_LIMIT`). "Voltar aos abertos" desfaz. Quem volta de uma tarefa cai no estado do aviso, com ele aberto.
- **Teclado**: quando um aviso marcado como visto sai da lista, o foco vai para o que abriu no lugar; "Carregar mais" leva ao primeiro aviso novo; trocar entre abertos e lista por estado leva à lista.
- **Última verificação**: no pé, quando foi ("Verificado hoje às 08:31", "com atraso", "Falha na última verificação, …", "em andamento" ou "Nenhuma verificação ainda"), até que dia vão os dados (a véspera da rodada boa) e `Fonte: Nekt, sincronizado em dd/MM às HH:MM`, vinda do maior `metrics.syncedAt` dos avisos (`getLastAgentSync`); sem horário gravado, só `Fonte: Nekt`. O atraso é julgado na hora em que a página leu a rodada (`agentRunReadAt`), na frase, no vazio e no pé. Para admin, "Verificar agora".
- **Recado do agente** (`alertsNotice`): o cliente que ao menos dois avisos abertos têm em comum ou, sem ele, o dia em que começaram; sem nenhum dos dois, não há recado. Não traz botão.
- **Barra de ritmo**: o aviso de verba que tem `monthTotalCents`, `monthlyBudgetCents > 0` e `expectedCents` em `agent_alerts.metrics` mostra a `ProgressBar` do Astryx (gasto do mês sobre a verba, na cor da severidade) com a marca do esperado para a data e as duas legendas ("R$ … de R$ …" e "esperado até dd/MM: R$ …"). Sem os três números (por exemplo, `overspend_month`), fica só o texto; a regra do agente não é recalculada na tela (`alertPace.ts` + `AlertPaceBar.tsx`).
- Testes: `test/alerts-view.test.ts` (do endereço e da pessoa até a tela, com banco), `test/alert-phrases.test.ts` (título, frase e recado) e `test/resolved-alerts.test.ts` (resolvidos).
- **Texto e datas** (`alertCopy.ts`): todo aviso mostra "Aberto em dd/MM/aaaa" e, resolvido, "· Resolvido em dd/MM/aaaa" (o `updated_at`: não há coluna própria para a resolução). Aviso resolvido é lido no passado, como o que se sabia na época, e sem próximo passo. Nos detalhes técnicos a fonte aparece uma vez só, e os do resolvido começam por "Registro da época do aviso".
- **Ida e volta com a tarefa**: "Abrir tarefa" abre a tarefa do alerta; o selo roxo dela, quando o aviso que originou a tarefa ainda aponta para ela (`getAgentAlertForTask`), é um botão que fecha a tarefa, volta a `?visao=alertas` sem `tarefa` e já filtra pelo estado do aviso, destacando-o com o selo "Aviso vinculado à tarefa" e rolando até ele uma vez por retorno explícito. Se o aviso focado não estiver na primeira página daquele estado, ele entra no topo só para o destaque. O foco vive no estado do `Workspace` (não vai para a URL) e some ao trocar de visão, abrir outra tarefa ou clicar em "Voltar às tarefas".
- **Do aviso para a conta**: com conta vinculada (`adAccountId`), "Abrir conta" abre "Contas de anúncio" do cliente por cima dos alertas (o filtro de estado fica como estava), com a linha achada pelo ID, marcada "Conta deste aviso" e focada; se o ID não está na lista, o diálogo diz isso e não marca outra. Sem conta vinculada, o botão é "Abrir cliente" e leva à página dele. No diálogo, o nome da conta quebra em várias linhas e os comandos ficam abaixo dele. Depois de salvar ou desativar, a lista filtrada recarrega com as mesmas linhas já carregadas (várias páginas, se for o caso; cada página começa na última linha já lida e, se um aviso entrou ou saiu entre as consultas, a leitura recomeça uma vez, também em "Carregar mais"), e o aviso fixado pela volta de uma tarefa sai dela se a conta foi desativada (o servidor o resolveu).
- **Vazios e falha**: sem avisos abertos, o estado vazio segue a última rodada (`quietState`): "O agente ainda não rodou" (com "A primeira rodada acontece em dia útil às 8h30. Quando ela terminar, os avisos preventivos aparecem aqui."), "Nada em aberto por aqui" depois de uma rodada boa ("Você concluiu tudo desta lista. O agente segue conferindo as contas."), "Rodada em andamento", "Rodada atrasada" ou "Falha na coleta". Quando a última rodada falhou e ainda há avisos para mostrar, um `Banner` de atenção com o texto do quadro ("A última rodada falhou e os dados podem estar desatualizados. Confira se o worker está no ar e avise o responsável.") aparece acima da lista, sem duplicar quando o estado vazio já mostra a mesma falha. Os textos de "Falha na coleta" ficam em `labels.ts`.

## Resumo da diretoria

A visão "Diretoria" (`?visao=diretoria`, #179, desenho em `docs/prototipo-calmo`) resume o mês de quem decide: quanto saiu em anúncio, como se divide, o que pede decisão e o que está atrasado. Embaixo ficam as contas, com verba e ritmo, e os números de clientes e tarefas. Sem IA; todos veem a tela.

- **Título e frase** (`directorCopy.ts`): "Dezembro até aqui" e "R$ 64 mil em anúncios no Meta, em 9 clientes."; no dia 1, "Janeiro começa hoje". Sem dado e sem gasto têm frases diferentes. A aba do navegador continua "Resumo Executivo · Diretoria".
- **Divisão do gasto** (`DirectorSpend`, em `DirectorBrief.tsx`): as partes de `splitMonthSpend`, numa barra só ou, onde ela não cabe, uma linha por cliente. Os quatro maiores usam, na ordem, as cores de ação, informação, sucesso e uma mistura das duas últimas. “Outros” usa o cinza de controle. A conta sem dado fica fora e a tela diz quantas são. "Ver todas as contas" leva à lista de contas.
- **Para decidir** (`DirectorDecisions`), até três: as contas sem verba, o cliente que mais segura atrasos e o que tem tudo vencido há mais de 30 dias. "Definir verbas" mostra só as contas sem verba (filtro "Sem verba"), cada uma com "Definir verba", que abre "Contas de anúncio" do cliente na conta. O número de atrasos abre a lista que ele conta; a linha, a Página do cliente, de onde o "voltar" do navegador traz de volta à Diretoria. Para quem não é admin os atrasos são só os dele, e o bloco diz isso.
- **Recado do agente** (`directorNotice`): o cliente que mais gastou entre os que têm conta sem verba, com "Definir verbas". Sem nenhum, não há recado.
- **Ir a uma parte da tela** (`showSection.ts`) leva junto o foco; a partir da folha do agente, espera a folha fechar.
- **Dados** (`src/data/director.ts` → `getDirectorSummary(today)`): clientes não arquivados e contas `platform = 'meta'` ativas; gasto de `ad_account_daily` do dia 1 até ontem (o dia de hoje e dias futuros nunca entram; no dia 1 não há ontem e nada é avaliado), verba do mês em `ad_account_budgets` e esperado `round(verba × dias decorridos ÷ dias do mês)`. Sem linha no banco, `spendCents` é `null` ("Sem dados"), nunca zero; uma linha zerada é zero observado. Sem verba no mês, "Orçamento não informado" e `expectedCents` nulo.
- **Contas** (`DirectorSummary.tsx`): no computador, tabela com Cliente (cliente + conta), Gasto até dd/MM, Verba mensal, Ritmo (marca: esperado) e Situação, mais linha Total no rodapé (só com todas as contas na lista); no telefone vira lista de cartões e um cartão de total, sem tabela. A barra de ritmo usa `ProgressBar` com a marca do esperado, e o rótulo acessível traz gasto, verba e esperado. A nota "Dados até ontem. O dia de hoje chega parcial e nunca entra na avaliação." fica sempre visível. Sem contas ativas, estado vazio explícito sem total zero; o aviso para conectar contas e o CTA continuam iguais. Os quatro indicadores ficam no fim da tela, em "Clientes e tarefas", e são pares de lista de definições (`MetadataList`, `dt`/`dd`), nunca um título só com número; "Voltar às tarefas" vem logo abaixo deles.
- **Atraso** (`DirectorOverdue.tsx`, #169), entre "Para decidir" e as contas: a parte das tarefas abertas que está atrasada em uma frase (`overdueShare`), "72 de 171: 41 com a agência e 31 com o cliente", a barra que divide os dois (com um lado em zero, o outro ocupa a barra inteira), as três faixas de idade (`OverdueAges.tsx`) e, em "Ver por cliente", a tabela por cliente (até 4 clientes, "Outros N clientes" e o total), que vira lista onde a tabela não cabe. São **dois números por cliente**, um com a agência e outro com o cliente, porque a lista de Atrasadas da #160 não inclui o que espera o cliente; a soma dos dois é o total de atrasadas de "Hoje". "Com o cliente" aqui conta só o que está atrasado. Cada número acima de zero abre a lista com exatamente aquele total (`?atraso=…&com=agencia|cliente&de=diretoria`), e o leitor de tela ouve a medida junto ("41 atrasadas com a agência, Cliente A"); zero e a coluna de soma são só texto. Administrador vê a agência; os demais, as tarefas atribuídas a eles, e o bloco diz qual é o caso. Atraso é texto neutro. As medidas da barra e da tabela estão em `src/app/overdue.css`; as do resto da tela, em `src/app/director.css`, que também empilha o que não cabe lado a lado com a fonte do navegador aumentada.
- **Data de cada sinal**: o gasto da conta traz "Último registro: dd/MM" (último dia com linha no banco) ou "Nenhum registro até dd/MM"; a situação que vem de um alerta traz "Aviso aberto em dd/MM · dados até dd/MM". "Sem dados" não diz se faltou coleta ou gasto: um dia coletado sem gasto também não tem linha.
- **Situação** (`directorTable.ts`): alerta aberto da conta com pior severidade vence, com texto curto por tipo (`R$ … acima`, `R$ … abaixo`, `Sem gasto há N dias`, `Saldo pode não cobrir o mês`, `Sem fonte na Nekt`, `Falha na coleta`, `Dados atrasados`, etc.); sem alerta, a conta repete a regra do agente (estouro da verba é erro; gasto igual à verba é "Limite atingido"; verba nula é "Orçamento não informado" e verba zero, que o cadastro não aceita, "Orçamento zero"; diferença além da tolerância percentual e do mínimo absoluto é atenção/abaixo; senão "No plano"). O total soma só valores observados e mostra "X% da verba, Y% do mês", com "(limite atingido)" no gasto igual à verba e "(R$ … acima)" no excesso, só quando todas as contas têm verba; senão diz quantas contas estão com orçamento não informado, mesmo sem gasto ou sem nenhuma verba.
- Testes: do endereço e da pessoa até a tela em `test/director-screen.test.ts` (com banco), frases, recado e divisão em `test/director-view.test.ts`, regra pura em `test/director-table.test.ts`, dados com banco em `test/director-summary.test.ts`, atraso (do endereço à lista de cada número, com banco) em `test/director-overdue.test.ts`, tabela/telefone em `test/responsive-tables.test.ts` e `test/agent-ui.test.ts`.

## Tema Sintaxe

A identidade da Conteúdo Martech (#160) vive toda no tema `conteudo-martech`, por papel, nos modos claro e escuro: nenhuma tela escreve cor, sombra, raio ou fonte. Os valores são os do protótipo aprovado (`docs/prototipo-calmo`); papéis, contraste e acessibilidade seguem a #160. O tema implementado é a referência para as medidas atuais.

- **Onde mexer**: `src/themes/conteudo-martech/conteudoMartechTheme.ts` é a fonte. Depois de mudar, rode `pnpm theme:build`: os outros arquivos da pasta são gerados, e o `test/theme.test.ts` reprova se ficarem para trás. O guia de uso (papéis, regras, o que não fazer) é `src/themes/conteudo-martech/DESIGN.md`.
- **Cor**: uma ação em destaque por tela (`--color-action`); o acento da marca (`--color-brand`, lilás no claro) só enfeita, porque tem 2,95 sobre branco; o que tem significado (marcado, etapa, progresso, foco) usa `--color-accent`, e texto usa a cor de ligação (`--color-text-accent`). Erro é para formulário e falha de sistema; atraso é texto neutro com data (nas linhas e contagens atuais o vermelho sai com o redesenho de cada tela). Atenção e informação só dentro de uma caixa, nunca direto sobre o fundo claro.
- **Fonte**: Montserrat hospedada no app (`@fontsource-variable/montserrat`), 800 em títulos e botões, 400 no texto. A Noir Pro não entra sem licença confirmada.
- **Vidro**: o fundo tem duas manchas (`--backdrop-image`); o painel do agente é vidro com desfoque (`--glass-panel` e `--glass-filter`) e o `Card` é translúcido sem filtro (`--glass-card`), porque atrás dele só passa o próprio fundo e o desfoque custaria rolagem sem mudar nada. Nunca aninhado: dentro de outra caixa, ou com uma tabela dentro (as colunas fixas pintam um fundo opaco), o próprio tema deixa o `Card` sólido. Vira superfície sólida sem suporte a `backdrop-filter` ou com transparência reduzida (`src/app/glass.css`, as duas condições que o tema do Astryx não expressa) e com mais contraste (`adaptations` no tema, que também reforça as linhas).
- **Sombra e forma**: três níveis (`--shadow-low`, `--shadow-med`, `--shadow-high`; no `Card`, `elevation`), 10 px nos controles, 16 px nas caixas e 24 px na doca (`--radius-dock`). O degradê `--gradient-brand` é só do símbolo do agente, uma vez por tela.
- **Contraste**: `test/theme.test.ts` lê o CSS gerado e recalcula 4,5 para texto e 3 para foco, bordas de campo e marcas, no pior ponto das manchas, sobre o vidro e sobre as caixas sólidas, nos dois modos.

## Movimento

`docs/prototipo/Movimento.dc.html` é a origem histórica das medidas. Valem as durações e curvas do tema `conteudo-martech` (`src/themes/conteudo-martech/conteudoMartechTheme.ts`): escala `fast` 120 ms, `medium` 300 ms e `slow` 600 ms (`--duration-fast`, `--duration-medium`, `--duration-slow`), `--duration-medium-min: 200 ms` e `--duration-slow-min: 520 ms`, curvas padrão `--ease-standard` (`cubic-bezier(.4,0,.2,1)`), saída rápida `--ease-entrance`/`--ease-move`/`--ease-exit` (`cubic-bezier(.2,.8,.2,1)`) e, nos tokens locais, a mola `--ease-spring` (`cubic-bezier(.34,1.56,.64,1)`), `--duration-pulse: 1600 ms` e `--duration-toast: 280 ms`. Mudar o jeito do movimento é mudar o tema; `src/app/motion.css` (global, sem `@layer`, para vencer as camadas do Astryx) só usa tokens e rem, sem hex nem px.

As seis animações:

- **Concluir tarefa**: só ao avançar para `done`; o círculo do checkbox enche em 200 ms (padrão) com mola de 300 ms, o traço desenha e o título risca em 300 ms. A linha é segurada na posição original por 320 ms (`COMPLETION_HOLD_MS` em `useTaskMotion.ts`) e depois sai, com o `List`/`Collapsible` recolhendo via `animatedLayout`; falha cancela e limpa.
- **Item novo do agente**: tarefa com `source = 'agent'` que entra depois do primeiro desenho ganha um clarão na cor de acento de 600 ms (`AGENT_ENTRY_MS`); carga inicial e troca de filtro não disparam.
- **Tarefa aberta**: desliza 16 px com fade em 300 ms (`inout-panel-enter`), em qualquer largura; fechar é imediato.
- **Aviso com desfazer**: `Toast` nativo do Astryx com transição de 280 ms pela saída rápida.
- **Fala do agente**: o `StatusDot` pulsa em 1,6 s `ease-out`; o cursor na cor de acento (`inout-caret`) pisca ao fim da revelação palavra a palavra (marcador `\u258D` no `RevealingMarkdown`), com a região `aria-live` intacta.
- **Barra de ritmo**: a `ProgressBar` (alertas e resumo da diretoria, classe `inout-pace-bar`) cresce em 600 ms pela saída rápida.

`animatedLayout` vem de `useAnimatedLayout({ containerRef })` (`@astryxdesign/core/hooks`) em `Workspace` e desce para `TaskGroups` → `Collapsible`/`List` (cada `ListItem` com `itemKey`). Com `prefers-reduced-motion: reduce` nada anima: `motion.css` desliga as animações e deixa o estado final, o JS pula a conclusão animada e o clarão do agente, e a revelação D6 mostra o texto inteiro. Nenhuma animação bloqueia clique ou foco. Testes em `test/motion.test.ts` e `test/theme.test.ts`.

## Celular e tablet

Abaixo de 1280 px (`useIsCompact`), celular e tablet têm o mesmo desenho, e quem rola é a página:

- **Topo**: a marca, "Buscar", "Nova tarefa" e o perfil (`ProfileMenu` com `isOnTop`), só com ícones de 44 px. Sobe com a página.
- **Doca** (`Dock.tsx`), fixa no pé: a linha do agente (estado da última rodada e "Pergunte ao agente"), que abre a conversa numa folha (`BottomSheet` "Seu agente") e recebe o foco de volta, e as abas Hoje, Tarefas, Clientes, Alertas (com os abertos) e Diretoria, que cabem em 320 px com o nome inteiro. "Tarefas" traz a lista como a pessoa a deixou, com cliente e filtros; tocada de novo, mostra todas. Em "Tipos de atividade" nenhuma aba fica marcada.
- **Nada atrás da doca** (`src/app/frame.css`): ela mede a própria altura (`--inout-dock-height`), porque o texto acompanha a fonte do navegador, e a página reserva esse espaço no fim, na rolagem até o foco (`scroll-padding`) e no aviso com "Desfazer". Respeita a área segura do aparelho, que só existe com `viewportFit: "cover"` (`layout.tsx`). Com um campo da página em foco numa tela de toque, ela some para dar lugar ao teclado.
- **Telas baixas** (até 480 px de altura): agente e abas dividem uma linha.

Só no telefone (até 767 px, `useIsPhone`), diálogos de formulário viram folhas e as listas mudam assim:

- **Linha da subtarefa**: o conteúdo cede e o "Editar" e o contador de filhas nunca encolhem (`flexShrink: 0`, UX-06).
- **Toque**: os controles do telefone usam `size="lg"` (44 px no tema): campos e botões da criação rápida, "Ver todas" da visão Hoje e os controles da folha (fechar, nova conversa, perguntas sugeridas).
- Testes: `test/workspace-frame.test.ts` (doca, topo, agente e foco), `test/phone-nav.test.ts` (folhas, "Filtrar"), `test/dates.test.ts` (`formatTime`).

## Alvos de toque (F-18)

Todo controle clicável tem alvo de pelo menos 24 × 24 px (WCAG 2.5.8), em qualquer largura; abaixo de 44 px não é falha por si só. Os tamanhos do tema já dão o piso: `sm` 32 px, `md` 36 px e `lg` 44 px (`--size-element-*` em `conteudoMartechTheme.ts`), e o checkbox padrão (`md`) é 24 × 24 px. Os fragmentos internos do Astryx abaixo de 24 px têm crescimento próprio para o mínimo — o botão de limpar dos campos (`InputClearButton`, 20 px com faixa de toque até 24 px) é a exceção por espaçamento. O que não tinha crescimento era o botão de abrir o calendário do `DateInput` (16 × 16 px): `src/app/globals.css` dá a ele `min-width`/`min-height` de 1,5 rem pelo componente, sem mudar o ícone. O mesmo arquivo dá `min-height` de 1,5 rem ao input interno de cada campo e ao botão combobox do `Selector` (caixas de 20 px dentro de controles de 32–44 px). As perguntas sugeridas do agente são `Button` de verdade (`sm` no desktop, `lg` no telefone), nunca `Token` com botão interno de 20 px. Medido em Chromium (build de produção, página temporária com os componentes reais, dados fictícios) em 320, 390, 440, 768, 1024 e 1280 px, antes e depois: toggle do calendário 24 × 24 px em todas; checkbox da linha 24 × 24 px; `Editar` 71 × 36 px até 440 px e 63 × 32 px de 768 px em diante; `Mostrar filhas` 151 × 36 px / 143 × 32 px; sugestões 204 × 44 px até 440 px e 204 × 32 px de 768 px em diante; `Adicionar` 96 × 36 px em 1280 px; nenhum outro alvo abaixo de 24 px além do `Limpar` descrito acima, e clique real no centro e na borda dos campos abre/foca o controle, sem sobreposição entre comandos adjacentes (conclusão no início da linha e `Editar` no fim). Testes em `test/accessible-labels-and-touch-targets.test.ts` e `test/companion-assistant-states.test.ts`.

## Acabamento

`docs/prototipo/Estados.dc.html` é a origem histórica dos estados de botões e campos. Valem as medidas do tema atual. O modo compacto da D8 continua adiado: a recomendação era adiar, então não há tokens nem escolha de densidade.

- **Agente respondendo** (`CompanionPanel.tsx`): com a pergunta pendente, o cartão mostra três pontos pulsando decorativos (`aria-hidden`, três `span` com `.inout-thinking-dots-dot`) e o texto "Preparando resposta…" numa região `role="status"` anunciada uma vez só (N-06), no lugar de "Pensando…"; o texto vale do envio até a resposta chegar, falhar ou ser cancelada, sem anunciar fragmentos. A animação `inout-thinking-dot` fica em `src/app/motion.css` (1,1 s, atrasos de 0,15 s e 0,3 s, subida de 0,1875 rem) e some com `prefers-reduced-motion: reduce` (pontos parados e opacos). Some quando a resposta chega ou a chamada falha. O aviso "O agente ainda não rodou" (vazio de "Alertas do Agente") usa a cópia do protótipo ("… Quando ela terminar, os avisos preventivos aparecem aqui.").
- **Vazios e falhas** (`EmptyStates.tsx`): `NoClientsState`, `NoTasksState`, `NoResultsState` e `AgentAlertsEmptyState` (nunca rodou, em andamento, falhou, atrasada, nada em aberto) seguem as caixas do protótipo, com "Voltar às tarefas" nos vazios de alertas. Testes em `test/empty-states.test.ts`.
- **Botões e campos nos cinco estados** (tema `conteudo-martech`): `button` ganhou clique nas três hierarquias (`primary`, `secondary`, `ghost`), com guarda `:where(:not(:disabled,[aria-disabled="true"]))`; no ponteiro fino o clique é `:active` e no toque `[data-astryx-press="on"]` (ambos gerados pelo `astryx theme build`). Inativo troca o fundo e o texto por cores próprias, legíveis e sem opacidade, e bloqueia o clique; espera usa o `Spinner` e `aria-busy` do `Button`, e campo com erro usa `status="error"` com `errorStatus` (`aria-invalid` e `aria-describedby`). Testes em `test/theme.test.ts` e `test/control-states.test.ts`.
- **Prazo opcional na criação rápida (D9)** (`QuickCreateBar.tsx`): `DueDateInput` "Prazo" (`isLabelHidden`, placeholder "Sem prazo", `hasClear`, 200 px, porque o `DateInput` nunca fica com menos de 180) ao lado da prioridade; envia `dueAt` às 12h UTC (9h de São Paulo) (`dayKeyToDueAt`) e limpa no sucesso. Não envia `status`: a criação continua sempre em "Não iniciado" (`src/data/tasks.ts`). No telefone o campo usa `size="lg"` (44 px). Testes em `test/quick-create-bar.test.ts` e `test/inline-editor-and-quick-create.test.ts`.
- **Data inválida no prazo** (`DueDateInput.tsx`, na criação rápida e no editor da tarefa): um texto que não é data (31/02, `20/`) ou que o `DateInput` só aceitaria adivinhando (05/13, `20/12/`) derruba a data que estava ali e fica no rascunho como `rejectedDue`, com a mensagem no campo. Enquanto ele existe, "Adicionar" não envia nada e leva o foco ao prazo, e na tarefa o prazo não é gravado; só uma data ou o campo esvaziado o tira. Quem decide é `parseDayKey` (`dates.ts`), que relê o texto inteiro ao sair do campo ou no Enter, mesmo quando o `DateInput` não avisa nada. Ele acompanha o rascunho daquele cliente ou tarefa e reaparece no campo ao voltar. No toque, o campo de data do navegador não informa o que foi digitado: a recusa vem de `validity.badInput`, sem o texto. O campo mostra a data com o ano (DD/MM/AAAA); nas listas, `formatDay` só mostra o ano quando não é o atual. Testes em `test/quick-create-drafts.test.ts`, `test/task-editor-due-date.test.ts` e `test/dates.test.ts`.
- Testes: `test/theme.test.ts`, `test/control-states.test.ts`, `test/motion.test.ts`, `test/empty-states.test.ts`, `test/agent-ui.test.ts`, `test/companion-assistant-states.test.ts`, `test/quick-create-bar.test.ts` e `test/inline-editor-and-quick-create.test.ts`.

## Agente de Meta Ads

O agente roda no worker em dias úteis às 8h30 (São Paulo), confere as contas de anúncio contra a verba planejada e abre avisos em "Alertas do Agente". **Toda leitura passa pela Nekt**, a plataforma de dados da agência, que sincroniza as contas do Meta todo dia de madrugada num lakehouse. Não existe chamada direta ao Meta: não há token do Meta em lugar nenhum.

### Configurar a chave da Nekt

Preencha no `.env` (o Compose entrega só ao serviço `worker`; a web nunca lê):

- `NEKT_API_KEY`: a chave de API da Nekt. **Use a chave de uma conta de serviço só com leitura**, nunca a de uma pessoa, para o pior caso de um vazamento ser só leitura. Sem ela, a rodada não chama a API, registra a falha de configuração e abre **um** aviso `collection_failed` global ("Coleta do Meta Ads sem chave da Nekt"). A chave vai só no cabeçalho `x-api-key` das chamadas à Nekt; nunca aparece em log, erro, banco nem resposta.
- `NEKT_MAX_SCAN_BYTES` (opcional): teto de leitura de uma consulta, em bytes; vazio vale 50 MB. A Nekt só informa o volume depois de rodar a consulta, então o teto serve para falhar a conta da rodada com uma mensagem clara e suspender as consultas seguintes daquela rodada. O teto vale assim que o volume é lido, antes de olhar o estado: uma consulta que terminou `FAILED` (ou cancelada) depois de ler acima dele também suspende as seguintes. Cada consulta registra no log `data_scanned_in_bytes`, só como número.

`pnpm agent:run meta_ads` roda uma rodada manual pelo mesmo caminho (mesma configuração, mesma regra sem a chave). Rodada manual não segura o horário agendado nem resolve os avisos dele.

### Cadastrar a fonte de cada conta

Cada conta de anúncio guarda a **Fonte na Nekt** (`ad_accounts.nekt_source_slug`, só letras, números, hífen e sublinhado): a fonte do Meta Ads de onde a conta é lida. O ID da conta segue sendo só os dígitos. Várias contas, de clientes diferentes, podem dividir a mesma fonte (a fonte traz tudo que o login do Meta enxerga; o agente sempre filtra pelo ID da conta). Conta ativa sem fonte não é coletada e abre um `collection_failed` que diz o que falta ("Conta sem fonte na Nekt"). Esse aviso fecha assim que a conta tem uma fonte cadastrada: a rodada o encerra antes de consultar a Nekt, qualquer que seja a resposta dela. Se a fonte nova falhar, o que fica aberto é a falha verdadeira (`collection_failed` da coleta, `source_failed` ou `source_stale`); só o aviso de "sem fonte" fecha, e os outros avisos da conta ficam como estavam.

Não é preciso ajustar o prefixo no cadastro. Para cada stream, o agente procura na pasta da fonte primeiro o nome literal `{table_prefix}{stream}` e só depois `{table_prefix}_{stream}`. Por exemplo, `facebook_ads_abc1` dá preferência a `facebook_ads_abc1adsinsights`, e `facebook_ads_abc1_` a `facebook_ads_abc1_adsinsights`. Se nenhum dos dois nomes existir, o stream está ausente.

A ferramenta `active_ads` lê apenas `ad_account_active_ads`. A rodada invalida as contagens anteriores e, após conferir o gasto, consulta o stream opcional `ads` por conta. Conta IDs únicos com `effective_status = ACTIVE`. IDs ausentes ou repetidos, estados desconhecidos e ausência de linhas invalidam a contagem. O total só aparece com uma sincronização de hoje (São Paulo) para cada conta Meta ativa do cliente, com os horários das fontes. Uma falha nessa consulta não invalida o gasto.

Sem `adsinsights`, a coleta da conta falha: "A fonte da Nekt não tem a tabela de gasto (adsinsights)." Sem `adaccounts`, o agente coleta o gasto com **BRL presumida** e explica na linha de fonte dos avisos que a fonte não sincroniza a tabela de contas. O log registra a presunção sem identificar a conta. Se a tabela existe, a moeda precisa ser lida: conta ausente continua sendo falha ("Conta não encontrada na fonte da Nekt.") e moeda diferente de BRL gera `unsupported_currency`, sem gravar ou comparar o gasto. Falha ao listar as tabelas ou consultar a moeda nunca vale como ausência da tabela.

Trocar a fonte de uma conta (cadastrar a primeira, trocar por outra ou limpar) faz o Hub esquecer as marcas de dias coletados da janela que a próxima coleta vai julgar: o mês avaliado e, nos primeiros dias do mês, também o anterior. O gasto já salvo não é apagado; a próxima coleta relê toda essa janela na fonte nova e substitui o intervalo antes de avaliar, então o total do mês nunca mistura as duas fontes. Uma conta que fica sem nenhum dia marcado (a troca esquece a janela inteira quando a conta só foi coletada dentro dela, por exemplo a partir do mês anterior) é lida a partir do começo dessa mesma janela (`collectionWindowStart`, em `src/agent/calendar.ts`) e não só dos últimos 3 dias; vale também para a primeira coleta de uma conta nova. Nos primeiros dias do mês isso inclui o mês anterior inteiro, e o fechamento dele nunca soma gasto que a fonte antiga deixou salvo. Se a fonte nova não puder ser lida, a conta não é avaliada e os avisos ficam como estavam. Reenviar a mesma fonte não conta como troca.

A rodada também confere o cadastro antes de gravar: o que a Nekt devolveu só entra se a conta ainda tem o mesmo ID e a mesma fonte com que foi consultada. A conferência e a gravação dos dias e das marcas são uma única transação que começa travando a linha da conta (`SELECT … FOR UPDATE`, `storeCollectedRange` em `src/data/adAccounts.ts`), então uma edição concorrente ou vem antes da conferência (e a resposta, que veio do cadastro antigo, é descartada sem gravar nada) ou espera a gravação terminar. A conta descartada falha nessa rodada com um `collection_failed` que diz o motivo e é lida de novo, pelo cadastro novo, na próxima.

### O que o agente lê

A lista fechada de requisições está em `src/ads/nekt.ts` e é testada. Só HTTPS, sem seguir redirecionamentos:

- **Platform API** em `api.nekt.ai`: `GET /api/v1/sources/{slug}/?expand[]=output_layer&expand[]=last_run` (prefixo, pasta de saída `output_folder`, dataset, status e última execução). O campo `connector_config`, que pode ter credenciais, nunca é lido nem guardado.
- **Platform API** no mesmo host: `GET /api/v1/tables/?folder={output_folder}&page_size=100`, com `&page=N` da segunda página em diante. A lista de nomes da pasta (ou a falha) fica guardada por fonte até o fim da rodada. Só após a listagem completa o agente escolhe cada tabela pelo nome literal ou, em segunda opção, com um sublinhado extra.
- **Data API** no mesmo host: `POST /api/v1/sql-query/` com SQL só de leitura (um `SELECT`, sem `;`, valores validados antes de entrar no texto), sempre filtrado pelo `account_id` da conta. Lê a moeda de `adaccounts` quando disponível e o gasto, as impressões, os cliques e os leads por dia de `adsinsights`. Não procura moeda no gasto: sem a tabela de contas, presume BRL.
- **Resultados:** `GET` dos links assinados de CSV em `storage.googleapis.com`, sem a chave da Nekt.

O dia de hoje chega parcial e nunca entra na avaliação: os dados valem "até ontem".

Um resultado só é aceito se **cada parte** dele (cada link de `presigned_urls`) tem cabeçalho e o cabeçalho traz todas as colunas que a consulta pede (`account_id`, `day`, `spend`, `impressions`, `clicks` e `leads` no gasto; `account_id` e `currency` na moeda). Faltando uma, a coleta da conta falha com `Resposta da Nekt inválida (coluna … ausente)`, nada é gravado e os dias já salvos ficam como estavam: uma coluna renomeada nunca vale como "conta sem gasto". Parte sem nenhum cabeçalho (zero bytes, só linhas em branco, gzip vazio) também é falha (`arquivo sem cabeçalho`), **mesmo ao lado de partes que têm cabeçalho**: a consulta sempre nomeia as colunas, e uma parte vazia junto de uma parte só com o cabeçalho faria o resultado valer como "sem linhas" e apagaria o gasto salvo do intervalo. Os cabeçalhos das partes têm de ser iguais, nome por nome e na mesma posição (senão, `Resposta da Nekt inválida (CSV)`), e todo nome de coluna, até o das colunas extras, é um identificador simples (`^[a-z_][a-z0-9_]*$`: sem quebra de linha, espaço, maiúscula nem hífen; senão, `Resposta da Nekt inválida (nome de coluna)`). O nome vale exatamente como veio, sem aparar. "Sem linhas" é um resultado sem arquivos (`presigned_urls: []`) ou só com o cabeçalho, que é o que a Nekt devolve para um intervalo sem gasto.

### Frescor dos dados

Antes de avaliar uma conta, o agente lê o estado da fonte (`decideFreshness`, em `src/agent/freshness.ts`):

| Última execução da fonte | O que o agente faz |
| --- | --- |
| Sucesso (ou sucesso parcial, com observação no aviso) que terminou hoje em America/Sao_Paulo | Coleta e avalia. Os avisos trazem "Fonte: Nekt, sincronizado em 11/12 às 06:05" |
| Sucesso de antes de hoje, nunca rodou, cancelada | Aviso `source_stale` ("Dados atrasados", atenção) com a data e a hora da última sincronização; a conta não é avaliada |
| Falhou, ou fonte inativa | Aviso `source_failed` ("Fonte com falha", crítico); a conta não é avaliada |
| Rodando ou na fila | Espera 5 minutos, uma única vez para a rodada inteira, e olha de novo; se ainda não terminou, `source_stale` |
| Sucesso que terminou num dia depois do dia de referência da rodada (a espera passou da meia-noite) | A conta não é lida nesta rodada e abre um `collection_failed` que explica; a próxima rodada, com a data nova, lê. Não é `source_stale`: os dados não estão atrasados |

"Hoje" é sempre o mesmo dia de America/Sao_Paulo da data de referência da rodada, fixada quando ela começa: não vale "esse dia ou um maior".

O que a Nekt responde sobre uma fonte fica guardado até o fim da rodada, **a falha também**: várias contas que dividem uma fonte que deu erro (um 429, por exemplo) fazem uma única chamada, e todas dizem o motivo no próprio aviso. A única releitura é a segunda olhada explícita, e só de uma fonte que estava rodando ou na fila; o que ela encontra, inclusive uma falha, também fica guardado. A próxima rodada começa com um cliente novo e pergunta de novo.

Uma conta deixada de fora não é avaliada com dados velhos e os avisos de verba e ritmo dela ficam como estavam. Os dois avisos seguem o antirruído: uma `dedupe_key` por conta, tipo e dia; um dia novo substitui o aviso do dia anterior; e a fonte em dia resolve o aviso sozinha.

### Saldo pré-pago

O saldo pré-pago não está disponível pela Nekt: na tabela de contas, `balance` é a fatura a pagar, não o saldo. `fetchBalance` devolve sempre `null`, então conta pré-paga abre "Saldo não conferido" (`balance_unknown`). É uma dívida da issue #15; `balance`, `amount_spent` e `spend_cap` nunca são lidos como saldo. A presença de `funding_source_details` ou de cupons por si só não comprova o valor disponível. O cadastro informa que o aviso de saldo baixo está desligado.

### "Verificar agora" na tela

A D4 foi aplicada na etapa 13: só o admin pede uma rodada manual pela tela, e a web continua sem a chave da Nekt.

- **Fila no banco** (`agent_run_requests`): quem pediu (`requested_by`), quando (`requested_at`), o estado (`pending`, `running`, `done`, `failed`) e a rodada resultante (`run_id`). Um índice único parcial garante um pedido vivo por agente.
- **Pedido** (`requestAgentRun` em `src/data/agentRunRequests.ts`, `requestAgentRunAction`): `requireAdmin` na ação; a camada de dados recusa com `conflict` enquanto há pedido pendente ou em rodada ("Já existe um pedido de rodada aguardando o worker." / "A rodada pedida ainda está em andamento.") e por 10 minutos depois do último pedido ("Aguarde 10 minutos entre pedidos de rodada."). Uma trava de transação (`pg_advisory_xact_lock`) serializa cliques simultâneos, e o índice único é a última defesa: dois cliques nunca viram duas rodadas.
- **Worker** (`src/worker/requests.ts`, chamado por `agentBeat` a cada batida): concilia pedidos `running` com a rodada ligada (rodada `ok` vira `done`, `failed` vira `failed`, sumiu volta a `pending`) e roda o pedido `pending` mais antigo por `runConfiguredRound({ trigger: "manual" })`, pelo mesmo caminho da rodada manual do CLI. Se outra rodada está em andamento (trava única de rodada), o pedido continua `pending` para a próxima batida. A rodada manual não segura o horário agendado nem resolve os avisos dele; `onRunStarted` em `RoundOptions` liga o pedido à rodada assim que a linha de `agent_runs` existe.
- **Tela** (`AgentAlertsView` → `AgentRunRequestButton`): o botão "Verificar agora" aparece só para admin, ao lado da última verificação. Enquanto o pedido está vivo o botão fica desabilitado como "Rodando…", com texto explícito: pendente mostra "Pedido enviado às HH:MM. Aguardando o worker rodar." (sem worker no ar o pedido fica pendente em vez de girar para sempre); em rodada mostra "Rodada em andamento desde HH:MM.". Ao terminar, a tela mostra o resultado ("Rodada concluída: N avisos novos" / "Rodada concluída, sem avisos novos") ou a falha ("Falha na rodada: …") e recarrega alertas e última rodada; a consulta é `getAgentRunRequestAction` (somente leitura), sondada enquanto o pedido está vivo.
- Testes: `test/agent-run-requests.test.ts` (dados, fila, trava de rodada, conciliação e batida), `test/agent-actions.test.ts` e `test/actions-auth.test.ts` (admin, duplicidade e sessão), `test/agent-run-request-ui.test.ts` (botão, pendente, sondagem, resultado e falha).

### Testes

Nenhum teste chama a rede: `test/setup-no-network.ts` troca o `fetch` global por um que recusa tudo, e cada teste injeta o `fetch` simulado (`test/nekt-fake.ts`). Não há chave da Nekt nos testes nem no repositório.

## Papéis de usuário

Toda conta tem um papel (`users.role`): `admin`, `manager` ou `member` (padrão). Por enquanto só o `admin` abre portas: configurar tipos de atividade, gerenciar frentes e pedir "Verificar agora" no agente. A verificação é no servidor, em cada Server Action (`requireAdmin` em `src/app/actions.ts`); a interface só esconde os atalhos.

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

Para importar um export local do ClickUp, veja [ensaio, corte e reimportação](docs/importacao-clickup.md).

- A conexão vem de `PGHOST`, `PGUSER`, `PGPASSWORD` e `PGDATABASE`, lidas pelo `pg`; a senha não passa por URL.
- Esquema em `src/db/schema.ts`; migrações geradas em `drizzle/`.
- `pnpm db:generate nome` gera a migração a partir do esquema, sem precisar de banco.
- `pnpm db:migrate` aplica as migrações.
- `pnpm db:seed` cria clientes e tarefas fictícios (slug `demo-*`) para desenvolver. Só para desenvolvimento: recusa rodar com `NODE_ENV=production`, e rodar de novo não duplica nada (cliente com o mesmo slug é mantido como está).
- A web e a camada de dados usam um único pool por processo (`getDb()` em `src/db/client.ts`); `createDb()` abre um pool próprio, que quem chamou fecha (migração, worker, scripts).
- Migração é aditiva e compatível com a versão que está no ar: primeiro adiciona, depois migra, por último remove.
- Em produção, o serviço `backup` faz o `pg_dump` diário (às 03:00 de São Paulo) e `scripts/backup/restore.sh` restaura num banco novo; o CI prova a restauração com o seed (`scripts/backup/check-restore.sh`). Há uma cópia externa cifrada (age + rclone) opcional. Tudo está em `docs/deploy.md`.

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
src/ads       leitura das plataformas de anúncio: NektAdsClient (Nekt), leitor de CSV e o cliente fictício
src/agent     regras do agente de Meta Ads: avaliação, frescor da fonte, antirruído e a rodada
src/worker    worker em Node
src/db        cliente, esquema, migração e seed do banco, compartilhado pela web e pelo worker
drizzle/      migrações geradas pelo drizzle-kit
scripts/      build do worker, da migração e do auth:revoke (esbuild)
scripts/backup   serviço de backup diário, restore.sh e as provas check-*.sh (rodam no CI com Docker)
.claude/skills/verify   skill que testa no navegador o que vai entrar no commit, antes dele: três caminhos que não podem quebrar e a tela tocada (roda scripts/verificacao/antes-do-commit.sh)
scripts/verificacao   login de teste da prova de tela da fábrica: só grava no banco descartável de docs/agents/verificacao.md e nunca entra no build
scripts/deploy   validação da configuração do Caddy e dos cabeçalhos que ele manda (Caddy de verdade, sem emitir certificado) e do roteiro (os blocos de comandos de docs/deploy.md são executados com comandos de mentira)
deploy/       Caddyfile do proxy do Compose de produção e o bloco de exemplo para o Caddy do host
docs/         roteiro de deploy na VPS (deploy.md)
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
