# Verificação de telas do Inout

Roteiro da prova de tela da fábrica: sobe o app em build de produção local, contra um banco descartável com dados fictícios, e fotografa antes e depois. Quem o usa é a skill `fabrica-verificar` do repo `fabrica`; o que ela manda (medir na base e no candidato, conferir os prints, teto de tempo) vale junto. Se os dois se contradizem, vale o mais restritivo.

Mudança sem tela não usa este roteiro: registre o teste ou a consulta que prova o efeito, com comando e resultado.

| Parte | Estado |
| --- | --- |
| Ambiente, banco, semente, build e servidor | executado |
| Tela de login (`/login`), nos 6 tamanhos e nos 2 temas | executado |
| Telas logadas (Hoje, Tarefas, Alertas, Diretoria, painel da tarefa) | **pendente, issue #163** |
| Publicar os prints no PR | não ensaiado neste repo |

## Regras

- **Uma verificação por vez.** A trava é a mesma dos outros produtos da fábrica. Segure-a até terminar as duas fases.
- **Pisos:** 3 GiB de RAM disponível e 12 GiB livres no disco da verificação e no do Podman, conferidos antes de cada fase e antes do navegador. Abaixo disso, pare.
- **Portas próprias, só em loopback:** web em `127.0.0.1:53100` e Postgres em `127.0.0.1:55442`. Se uma estiver ocupada, pare; não troque de porta nem encerre quem a usa.
- **Nada de produção:** nenhum banco, porta, contêiner, volume, backup ou `.env` de outro ambiente. O arquivo de ambiente é o deste roteiro, só com valores inventados.
- **Nada pago nem externo:** as chaves da OpenAI e da Nekt ficam vazias, o worker não sobe e o navegador recusa qualquer endereço fora do app local. Ninguém clica em "Entrar com Google".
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
test "$(podman info --format '{{.Host.Security.Rootless}} {{.Host.CgroupsVersion}}')" = 'true v2'
test -z "$(git status --porcelain)" || { echo "Há mudança sem commit"; exit 1; }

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

git fetch -q origin main
antes=$(git rev-parse origin/main)
depois=$(git rev-parse HEAD)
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
import { chromium } from "playwright-core";

const base = "http://127.0.0.1:53100";
const tamanhos = [[320, 568], [390, 844], [768, 1024], [1280, 800], [1440, 900], [1920, 1080]];
// Uma linha por tela: nome do arquivo, rota e o que precisa estar visível.
const telas = [{
  nome: "login",
  rota: "/login",
  visiveis: (pagina) => [
    pagina.getByRole("heading", { name: "Inout", level: 1 }),
    pagina.getByRole("link", { name: "Entrar com Google" }),
  ],
}];

let falhas = 0;
const navegador = await chromium.launch();
for (const tela of telas) {
  for (const tema of ["light", "dark"]) {
    for (const [width, height] of tamanhos) {
      const contexto = await navegador.newContext({
        viewport: { width, height }, colorScheme: tema, reducedMotion: "reduce", locale: "pt-BR",
      });
      // O tema do app vem deste cookie, não da preferência do sistema.
      await contexto.addCookies([{ name: "inout-color-mode", value: tema, url: base }]);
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
      if (new URL(pagina.url()).pathname !== tela.rota) problemas.push(`foi para ${pagina.url()}`);
      for (const alvo of tela.visiveis(pagina)) {
        if (!(await alvo.isVisible())) problemas.push(`não visível: ${alvo}`);
      }
      const medida = await pagina.evaluate(() => {
        // A cor que se vê no canto: a do primeiro elemento, de cima para baixo, com fundo opaco.
        const tinta = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
        let fundo = null;
        for (const elemento of document.elementsFromPoint(2, 2)) {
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
      await pagina.screenshot({ path: `/out/${tela.nome}-${width}-${tema}.png` });
      console.log(`${tela.nome} ${width}x${height} ${tema}: ${problemas.join("; ") || "ok"} (fundo ${medida.fundo?.join(",")})`);
      falhas += problemas.length;
      await contexto.close();
    }
  }
}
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
  local fase=$1 sha=$2 rota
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

  # Banco novo em cada fase, em memória, sem volume.
  pg_id=$(podman run -d --name "$projeto-$fase-db" --memory 512m \
    -p 127.0.0.1:55442:5432 --tmpfs /var/lib/postgresql/data:rw,size=256m \
    -e POSTGRES_USER=inout -e POSTGRES_PASSWORD=somente-verificacao-local -e POSTGRES_DB=inout_verif_tela \
    docker.io/library/postgres:17-alpine 9>&-)
  for _ in {1..30}; do
    podman exec "$pg_id" pg_isready -q -h 127.0.0.1 -U inout -d inout_verif_tela && break
    sleep 1
  done
  podman exec "$pg_id" pg_isready -h 127.0.0.1 -U inout -d inout_verif_tela
  no_app pnpm db:migrate
  # A semente recusa NODE_ENV=production; por isso roda à parte, sem essa variável.
  no_app pnpm db:seed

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
  local fase=$1 codigo
  conferir_recursos
  nav_id=$(podman run -d --name "$projeto-$fase-navegador" --memory 2g --network=host --ipc=host \
    -v "$scratch/navegador:/work:ro" -v "$scratch/prints/$fase:/out:rw" -w /work \
    "mcr.microsoft.com/playwright:v$playwright-noble" node capturar.mjs 9>&-)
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

No ensaio de 24/12/2026, as duas fases levaram menos de 2 minutos: 5 s de dependências, 28 s e 26 s de build. A árvore, as dependências e os builds guardados ocuparam 1,2 GB. A imagem do navegador ocupa 2,7 GB e já estava na máquina; sem ela, o primeiro `podman run` a baixa.

Se o critério depende de dado gravado, consulte o banco antes de `encerrar`, só com leitura:

```bash
podman exec "$pg_id" psql -X -v ON_ERROR_STOP=1 -U inout -d inout_verif_tela \
  -c 'BEGIN READ ONLY' -c 'SELECT count(*) FROM clients' -c 'SELECT count(*) FROM tasks' -c ROLLBACK
```

## Telas logadas: pendente, issue #163

Este roteiro **não abre nenhuma tela que exige sessão**. Sem sessão, `/` leva a `/login`, e é assim que tem de ser. O caminho para abrir Hoje, Tarefas, Alertas e Diretoria com uma pessoa fictícia depende de decisão do dono, registrada na #163.

Até lá, PR que muda tela logada declara em `## Evidência` e no campo `validacao` que a prova visual não rodou, com o motivo "telas logadas pendentes, #163". Não improvise: nada de sessão criada à mão, de mudança em `src/auth` nem de desligar a verificação de sessão para fotografar. Correção visual (`bug`) em tela logada para com `bloqueado`, como manda a `fabrica-verificar`.

## Prints e fim

Os prints ficam em `$scratch/prints/antes` e `$scratch/prints/depois`, fora do worktree. Abra um por um antes de citar qualquer resultado: o comando confere medidas, não se a tela está certa. Em `## Evidência` do PR vão os dois SHAs, os tamanhos, os temas e o que se observou.

Publicar os prints ainda não foi ensaiado neste repo, que é público. Só saem da máquina prints revisados, sem nome de pessoa ou de cliente real, endereço, caminho de máquina ou credencial.

Terminadas as duas fases, apague o que não é print e encerre a sessão, o que solta a trava:

```bash
rm -rf -- "$scratch/home" "$scratch/navegador" "$scratch/verificacao.env"
echo "Prints em $scratch/prints"
exit 0
```

A árvore e o build guardados ficam em `~/.t3/fabrica-build/inout` para a próxima verificação. Para liberar o espaço, sem verificação em andamento: `python3 -I "$HOME/.t3/projects/fabrica/scripts/build-verificacao.py" limpar`, na pasta do repo.
