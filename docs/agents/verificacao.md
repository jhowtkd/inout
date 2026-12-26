# Verificação de telas do Inout

Roteiro da prova de tela da fábrica: sobe o app em build de produção local, contra um banco descartável com dados fictícios, e fotografa antes e depois. Quem o usa é a skill `fabrica-verificar` do repo `fabrica`; o que ela manda (medir na base e no candidato, conferir os prints, teto de tempo) vale junto. Se os dois se contradizem, vale o mais restritivo.

Mudança sem tela não usa este roteiro: registre o teste ou a consulta que prova o efeito, com comando e resultado.

Antes de cada commit, a skill `verify` (`.claude/skills/verify/SKILL.md`) faz uma prova curta, que não substitui esta: só a fase "depois", com o que está preparado para o commit, e os caminhos de `scripts/verificacao/caminhos.mjs` no lugar das fotos. O comando dela, `scripts/verificacao/antes-do-commit.sh`, lê e executa os blocos deste arquivo. Mudou um título, um bloco ou uma função daqui? `test/verify-antes-do-commit.test.ts` diz se ele ainda funciona.

| Parte | Estado |
| --- | --- |
| Ambiente, banco, semente, build e servidor | executado |
| Tela de login (`/login`), nos 6 tamanhos e nos 2 temas | executado |
| Telas logadas (Hoje, Tarefas, Alertas, Diretoria), como admin e como membro, em 390 e 1440 e nos 2 temas | executado |
| Painel da tarefa (`?tarefa=IN-…`) e os outros tamanhos nas telas logadas | não ensaiado |
| Publicar os prints no PR | não ensaiado neste repo |

## Regras

- **Uma verificação por vez.** A trava é a mesma dos outros produtos da fábrica. Segure-a até terminar as duas fases.
- **Pisos:** 3 GiB de RAM disponível e 12 GiB livres no disco da verificação e no do Podman, conferidos antes de cada fase e antes do navegador. Abaixo disso, pare.
- **Portas próprias, só em loopback:** web em `127.0.0.1:53100` e Postgres em `127.0.0.1:55442`. Se uma estiver ocupada, pare; não troque de porta nem encerre quem a usa.
- **Nada de produção:** nenhum banco, porta, contêiner, volume, backup ou `.env` de outro ambiente. O arquivo de ambiente é o deste roteiro, só com valores inventados.
- **Nada pago nem externo:** as chaves da OpenAI e da Nekt ficam vazias, o worker não sobe e o navegador recusa qualquer endereço fora do app local. Ninguém clica em "Entrar com Google".
- **A sessão de teste só existe no banco descartável.** Quem a cria é `scripts/verificacao/entrar.ts`, com a trava de "Login de teste". Nada de sessão criada à mão, de mudança em `src/auth` nem de desligar a verificação de sessão para fotografar.
- **O cookie da sessão não aparece em lugar nenhum:** nem em log, commit, PR ou print. Ele só vai do script para o navegador, por um arquivo que o encerramento apaga.
- **`next build` e `next start`**, nunca `next dev`.
- **Encerre só o que subiu**, pelo ID do contêiner ou pelo PID conferido. Nunca `pkill`, `killall`, `prune` nem parada por nome.
- **O repositório é público:** os prints ficam fora do worktree e nunca entram em commit de código. Trace e log não saem da máquina.

## Preparar

Precisa de Podman sem root com cgroups v2, do Node do `.node-version`, do pnpm do `packageManager` e do clone do `fabrica` atualizado (`scripts/atualizar-clone.sh`, como manda o `GUIA.md`). Rode tudo numa única sessão Bash, a partir do worktree da issue, com o commit candidato já feito. Troque o número da issue.

```bash
set -euo pipefail
issue=123
fabrica="$HOME/.t3/projects/fabrica"
exec 9>"$HOME/.t3/fabrica-verificacao.lock"
flock -n 9 || { echo "Outra verificação usa a máquina"; exit 1; }
test -z "$(git status --porcelain)" || { echo "Há mudança sem commit"; exit 1; }

git fetch -q origin main
antes=$(git rev-parse origin/main)
depois=$(git rev-parse HEAD)
```

Daqui em diante, até `fotografar`, os blocos também servem à skill `verify`, que testa antes de existir o commit:

```bash
test "$(podman info --format '{{.Host.Security.Rootless}} {{.Host.CgroupsVersion}}')" = 'true v2'
projeto="inout-verif-${issue}"
disco_podman=$(podman info --format '{{.Store.GraphRoot}}')

conferir_recursos() {
  awk '/^MemAvailable:/ { ok = ($2 >= 3145728) } END { exit !ok }' /proc/meminfo &&
    df -Pk -- "$HOME/.t3" "$disco_podman" |
      awk 'NR > 1 && $4 < 12582912 { baixo = 1 } END { exit baixo }' ||
    { echo "RAM ou disco livre abaixo do piso"; return 1; }
}
portas_livres() {
  test -z "$(ss -H -ltn '( sport = :53100 or sport = :55442 )')" ||
    { echo "Porta 53100 ou 55442 ocupada"; return 1; }
}
conferir_recursos
portas_livres

scratch=$(mktemp -d "$HOME/.t3/${projeto}.XXXXXXXX")
mkdir -p "$scratch"/{home,navegador,prints/antes,prints/depois}
# O que já rodava na máquina, para conferir no fim.
podman ps -q --no-trunc | sort >"$scratch/conteineres-antes"
```

### Ambiente descartável

Os valores do Google são inventados e só existem para a tela de login não dizer que o login está desligado. A senha do banco só vale no contêiner desta verificação. Mantenha os valores fixos: o build guardado só é reaproveitado com o mesmo arquivo.

```bash
cat >"$scratch/verificacao.env" <<'ENV'
PGHOST=127.0.0.1
PGPORT=55442
PGUSER=inout
PGPASSWORD=somente-verificacao-local
PGDATABASE=inout_verif_tela
APP_URL=http://127.0.0.1:53100
GOOGLE_CLIENT_ID=verificacao-local
GOOGLE_CLIENT_SECRET=verificacao-local
GOOGLE_ALLOWED_DOMAIN=example.test
OPENAI_API_KEY=
ASSISTANT_DAILY_OVERVIEW=off
NEKT_API_KEY=
NEXT_TELEMETRY_DISABLED=1
ENV
```

### Encerramento

Defina antes de subir qualquer coisa. Roda no fim de cada fase e também se a sessão cair no meio.

```bash
arvore=
next_pid=
pg_id=
nav_id=
encerrar() {
  local falhou=0 id
  # Os cookies da sessão de teste saem primeiro, aconteça o que acontecer com o resto.
  rm -rf -- "$scratch/sessao" || falhou=1
  if [[ -n "$next_pid" ]] && kill -0 "$next_pid" 2>/dev/null; then
    if [[ "$(readlink -f "/proc/$next_pid/cwd")" == "$arvore" ]]; then
      kill -TERM "$next_pid" && { wait "$next_pid" || :; } || falhou=1
    else
      echo "PID $next_pid não é o servidor desta verificação; não foi parado" >&2
      falhou=1
    fi
  fi
  for id in $nav_id $pg_id; do
    if podman container exists "$id"; then podman rm -f -t 10 "$id" >/dev/null || falhou=1; fi
  done
  portas_livres || falhou=1
  if [[ -n "$(podman ps -q --no-trunc | sort | comm -23 "$scratch/conteineres-antes" -)" ]]; then
    echo "Um contêiner que já rodava antes não está mais de pé" >&2
    falhou=1
  fi
  if (( falhou == 0 )); then next_pid=; pg_id=; nav_id=; fi
  return "$falhou"
}
trap encerrar EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
```

### Navegador

O projeto não tem o Playwright como dependência e continua sem ter. O navegador roda na imagem oficial, com a versão fixada aqui; a imagem traz os navegadores, mas não a biblioteca, que é instalada na pasta descartável **na mesma versão**. Ao trocar a versão, troque as duas juntas.

```bash
playwright=1.60.0
env -i PATH="$PATH" HOME="$scratch/home" npm install --prefix "$scratch/navegador" \
  --ignore-scripts --no-audit --no-fund "playwright-core@$playwright"

cat >"$scratch/navegador/capturar.mjs" <<'JS'
import { readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const base = "http://127.0.0.1:53100";
const todos = [[320, 568], [390, 844], [768, 1024], [1280, 800], [1440, 900], [1920, 1080]];
const principais = [[390, 844], [1440, 900]];
// Os cookies do login de teste. Nunca imprima este objeto nem um valor dele.
const sessoes = JSON.parse(readFileSync("/sessao/sessoes.json", "utf8"));
const titulo = (nome) => (pagina) => [pagina.getByRole("heading", { name: nome, level: 1 })];
// Uma linha por tela: nome do arquivo, rota, tamanhos, quem abre e o que precisa estar visível.
const telas = [
  {
    nome: "login", rota: "/login", tamanhos: todos, pessoas: [null],
    visiveis: (pagina) => [...titulo("Inout")(pagina), pagina.getByRole("link", { name: "Entrar com Google" })],
  },
  { nome: "hoje", rota: "/?visao=hoje", visiveis: titulo(/hoje/i) },
  { nome: "tarefas", rota: "/?visao=tarefas", visiveis: titulo("Tarefas") },
  { nome: "alertas", rota: "/?visao=alertas", visiveis: titulo(/alertas?/i) },
  { nome: "diretoria", rota: "/?visao=diretoria", visiveis: titulo(/(até aqui|começa hoje)$/) },
];

const fila = telas.flatMap(({ tamanhos = principais, pessoas = ["admin", "membro"], ...tela }) =>
  pessoas.flatMap((pessoa) => ["light", "dark"].flatMap((tema) =>
    tamanhos.map(([width, height]) => ({ tela, pessoa, tema, width, height })))));

let falhas = 0;
const navegador = await chromium.launch();

async function fotografar({ tela, pessoa, tema, width, height }) {
  const nome = pessoa ? `${tela.nome}-${pessoa}` : tela.nome;
  const contexto = await navegador.newContext({
    viewport: { width, height }, colorScheme: tema, reducedMotion: "reduce", locale: "pt-BR", timezoneId: "America/Sao_Paulo",
  });
  // O tema do app vem deste cookie, não da preferência do sistema.
  await contexto.addCookies([{ name: "inout-color-mode", value: tema, url: base }]);
  if (pessoa) {
    // A mensagem de erro do Playwright pode citar o cookie: troque-a por uma fixa.
    await contexto.addCookies([sessoes[pessoa]]).catch(() => { throw new Error("cookie da sessão recusado pelo navegador"); });
  }
  const problemas = [];
  await contexto.route("**/*", (rota) => {
    const url = rota.request().url();
    if (url.startsWith(`${base}/`) && !url.startsWith(`${base}/api/auth/`)) return rota.continue();
    problemas.push(`pedido recusado: ${url}`);
    return rota.abort();
  });
  const pagina = await contexto.newPage();
  pagina.on("pageerror", (erro) => problemas.push(`erro na página: ${erro.message}`));
  const resposta = await pagina.goto(`${base}${tela.rota}`, { waitUntil: "networkidle" });
  if (resposta.status() !== 200) problemas.push(`HTTP ${resposta.status()}`);
  if (pagina.url() !== `${base}${tela.rota}`) problemas.push(`foi para ${pagina.url()}`);
  for (const alvo of tela.visiveis(pagina)) {
    if (!(await alvo.isVisible())) problemas.push(`não visível: ${alvo}`);
  }
  const medida = await pagina.evaluate(() => {
    // A cor que se vê atrás do título (o menu das telas logadas é escuro nos dois temas): a do primeiro elemento, de cima para baixo, com fundo opaco.
    const tinta = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    let fundo = null;
    const { left, top } = document.querySelector("h1").getBoundingClientRect();
    for (const elemento of document.elementsFromPoint(left + 1, top + 1)) {
      tinta.clearRect(0, 0, 1, 1);
      tinta.fillStyle = getComputedStyle(elemento).backgroundColor;
      tinta.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = tinta.getImageData(0, 0, 1, 1).data;
      if (a === 255) { fundo = [r, g, b]; break; }
    }
    const { scrollWidth, clientWidth } = document.documentElement;
    return { fundo, sobra: scrollWidth - clientWidth };
  });
  const escuro = medida.fundo && Math.max(...medida.fundo) < 128;
  if (!medida.fundo || escuro !== (tema === "dark")) problemas.push(`fundo não é do tema ${tema}`);
  if (medida.sobra > 0) problemas.push(`rolagem horizontal de ${medida.sobra} px`);
  await pagina.screenshot({ path: `/out/${nome}-${width}-${tema}.png` });
  console.log(`${nome} ${width}x${height} ${tema}: ${problemas.join("; ") || "ok"} (fundo ${medida.fundo?.join(",")})`);
  falhas += problemas.length;
  await contexto.close();
}

// Três páginas por vez: cabe nos 2 GiB do contêiner.
await Promise.all([1, 2, 3].map(async () => {
  for (let item = fila.shift(); item; item = fila.shift()) await fotografar(item);
}));
await navegador.close();
process.exit(falhas ? 1 : 0);
JS
```

## Rodar uma fase

O build é o do `build-verificacao.py` do `fabrica`: ele monta a árvore própria da verificação, reaproveita dependências e build e impõe o teto de tempo das duas fases somadas. Só `next build` interessa aqui; `pnpm build` também empacota o worker e os comandos, que esta prova não usa.

```bash
inicio=$(date +%s)

# Ambiente limpo: nada da sessão chega ao app.
no_app() {
  env -i PATH="$PATH" HOME="$scratch/home" \
    bash -c 'cd "$1"; set -a; source "$2"; set +a; shift 2; exec "$@"' \
    _ "$arvore" "$scratch/verificacao.env" "$@"
}

subir() {
  local fase=$1 sha=$2 rota marca
  conferir_recursos
  portas_livres
  python3 -I "$fabrica/scripts/build-verificacao.py" preparar "$sha" --pasta . \
    --env-file "$scratch/verificacao.env" --inicio "$inicio" \
    --instalar 'pnpm install --frozen-lockfile' --build 'pnpm exec next build' |
    tee "$scratch/build-$fase.log"
  arvore=$(sed -n 's/^ARVORE=//p' "$scratch/build-$fase.log" | tail -1)
  test -d "$arvore"
  test -z "$(git -C "$arvore" status --porcelain --ignored -- '.env*')" || { echo "Há .env na árvore"; return 1; }
  conferir_recursos

  # Banco novo em cada fase, em memória, sem volume. O código sorteado aqui é a marca de descartável dele.
  marca=$(openssl rand -hex 16)
  pg_id=$(podman run -d --name "$projeto-$fase-db" --memory 512m \
    -p 127.0.0.1:55442:5432 --tmpfs /var/lib/postgresql/data:rw,size=256m \
    -e POSTGRES_USER=inout -e POSTGRES_PASSWORD=somente-verificacao-local -e POSTGRES_DB=inout_verif_tela \
    docker.io/library/postgres:17-alpine 9>&-)
  for _ in {1..30}; do
    podman exec "$pg_id" pg_isready -q -h 127.0.0.1 -U inout -d inout_verif_tela && break
    sleep 1
  done
  podman exec "$pg_id" pg_isready -h 127.0.0.1 -U inout -d inout_verif_tela
  podman exec "$pg_id" psql -q -X -v ON_ERROR_STOP=1 -U inout -d inout_verif_tela \
    -c "COMMENT ON DATABASE inout_verif_tela IS 'inout-verificacao:$marca'"
  no_app pnpm db:migrate
  # A semente recusa NODE_ENV=production; por isso roda à parte, sem essa variável.
  no_app pnpm db:seed

  # Login de teste: o script do commit candidato, copiado para a árvore depois do build, serve às duas fases.
  mkdir -p "$arvore/scripts/verificacao"
  cp scripts/verificacao/*.ts "$arvore/scripts/verificacao/"
  mkdir -m 700 "$scratch/sessao"
  no_app env NODE_ENV=test INOUT_VERIFICACAO="$marca" \
    ./node_modules/.bin/tsx scripts/verificacao/entrar.ts "$scratch/sessao"

  # O exec mantém no PID guardado o próprio servidor.
  (
    cd "$arvore"
    exec env -i PATH="$PATH" HOME="$scratch/home" \
      bash -c 'set -a; source "$1"; set +a; exec ./node_modules/.bin/next start -H 127.0.0.1 -p 53100' \
      _ "$scratch/verificacao.env"
  ) 9>&- >"$scratch/next-$fase.log" 2>&1 &
  next_pid=$!
  for rota in /api/health /login; do
    curl -fsS --retry 30 --retry-connrefused --retry-delay 1 --max-time 60 -o /dev/null \
      -w "$rota %{http_code}\n" "http://127.0.0.1:53100$rota"
  done
}

fotografar() {
  local fase=$1 roteiro=${2:-capturar.mjs} codigo
  conferir_recursos
  nav_id=$(podman run -d --name "$projeto-$fase-navegador" --memory 2g --network=host --ipc=host \
    -v "$scratch/navegador:/work:ro" -v "$scratch/sessao:/sessao:ro" -v "$scratch/prints/$fase:/out:rw" -w /work \
    "mcr.microsoft.com/playwright:v$playwright-noble" node "$roteiro" 9>&-)
  codigo=$(podman wait "$nav_id")
  podman logs "$nav_id"
  test "$codigo" = 0
}
```

Rode as duas fases. O "antes" é a `main` e o "depois" é o commit candidato, cada um com banco novo.

```bash
subir antes "$antes"
fotografar antes
encerrar

subir depois "$depois"
fotografar depois
encerrar
```

`fotografar` falha se a página não responde 200, se redireciona, se falta um elemento esperado, se o fundo não é o do tema pedido, se há rolagem horizontal ou se a página tenta sair do app local. Falhou, a sessão termina e o encerramento roda sozinho. São esperados o aviso de que `next start` não funciona com `output: standalone` e um "Failed to connect" do `curl` enquanto o servidor abre a porta; o que vale é o 200 em seguida.

No ensaio de 24/12/2026, as duas fases, com 44 fotos cada uma, levaram cerca de 1min30s com o build do "antes" já guardado.

Se o critério depende de dado gravado, consulte o banco antes de `encerrar`, só com leitura:

```bash
podman exec "$pg_id" psql -X -v ON_ERROR_STOP=1 -U inout -d inout_verif_tela \
  -c 'BEGIN READ ONLY' -c 'SELECT count(*) FROM clients' -c 'SELECT count(*) FROM tasks' -c ROLLBACK
```

## Login de teste

`scripts/verificacao/entrar.ts` cria, no banco descartável, `admin@example.test` (administrador) e `membro@example.test` (membro) e uma sessão aleatória para cada um, com as funções de `src/auth`. Não é um modo sem login: o app não muda, confere a sessão como sempre, e o script nunca vai para o pacote de produção (`test/verificacao-fora-do-pacote.test.ts`).

Os cookies vão só para `sessoes.json` (permissão 600), dentro de uma pasta com permissão 700 e fora de qualquer repositório git. A saída do script não traz token. `encerrar` apaga a pasta no fim de cada fase, e o banco some com o contêiner.

A trava (`scripts/verificacao/guard.ts`) recusa e sai com erro, sem abrir conexão, se qualquer uma destas condições faltar. Não há opção de forçar, e `test/verificacao-entrar.test.ts` prova cada recusa:

1. `INOUT_VERIFICACAO` traz o código de 32 dígitos hexadecimais sorteado para aquele banco.
2. `NODE_ENV` é exatamente `test` (ausente também é recusa).
3. `PGHOST` é exatamente `127.0.0.1`: nem `localhost`, nem lista, socket ou parâmetro.
4. `PGPORT` é `55442` e `PGDATABASE` é `inout_verif_tela`.
5. `PGUSER` e `PGPASSWORD` estão preenchidos.
6. Nenhuma outra variável `PG*` existe, nem um segundo endereço de banco (`DATABASE_URL` e parecidas), mesmo que concorde com as `PG*`.
7. `APP_URL` é `http://127.0.0.1:53100`, `GOOGLE_ALLOWED_DOMAIN` é `example.test` e a configuração de login está completa.
8. A pasta de saída é particular e está fora de um repositório git.

Depois de conectar e antes de gravar, confere ainda que o banco é o `inout_verif_tela` e tem, no comentário, a marca `inout-verificacao:<código>` daquela mesma execução. Mudar porta, nome do banco ou URL neste roteiro exige mudar `EXPECTED`, em `guard.ts`.

A semente não atribui tarefa a ninguém: como membro, "Hoje" e os grupos de "Tarefas" aparecem vazios, e a lista por etapa (`grupo=etapa`) mostra tudo. Tela que dependa de tarefa atribuída precisa desse dado, gravado no mesmo banco descartável, antes da foto.

Para fotografar outra tela ou outro tamanho, acrescente a linha em `telas`. Se o login de teste recusar ou falhar, pare e relate a mensagem; não contorne a trava.

## Prints e fim

Os prints ficam em `$scratch/prints/antes` e `$scratch/prints/depois`, fora do worktree. Abra um por um antes de citar qualquer resultado: o comando confere medidas, não se a tela está certa. Em `## Evidência` do PR vão os dois SHAs, os tamanhos, os temas e o que se observou.

Publicar os prints ainda não foi ensaiado neste repo, que é público. Só saem da máquina prints revisados, sem nome de pessoa ou de cliente real (os da semente e do login de teste são fictícios), endereço, caminho de máquina ou credencial.

Terminadas as duas fases, apague o que não é print e encerre a sessão, o que solta a trava:

```bash
rm -rf -- "$scratch/home" "$scratch/navegador" "$scratch/verificacao.env"
echo "Prints em $scratch/prints"
exit 0
```

A árvore e o build guardados ficam em `~/.t3/fabrica-build/inout` para a próxima verificação. Para liberar o espaço, sem verificação em andamento: `python3 -I "$HOME/.t3/projects/fabrica/scripts/build-verificacao.py" limpar`, na pasta do repo.
