#!/usr/bin/env bash
# Runs the app exactly as the next commit will leave it and walks, with real clicks, the paths that must not break
# (caminhos.mjs). When to call it and what to do with each answer: .claude/skills/verify/SKILL.md.
#
#   scripts/verificacao/antes-do-commit.sh (--tela <arquivo.mjs> | --sem-tela "<motivo>")
#                                          [--conserto "<o que foi consertado>"] [--espera <segundos>]
#
# It tests what is staged: `git write-tree` and `git commit-tree` make a loose commit that no branch, tag or reflog points
# to. Nothing is committed, stashed or changed in the worktree. The environment is the one of docs/agents/verificacao.md:
# its blocks are read from there and run, so the guide stays the only description of it.
#
# Exit: 0 tested, or nothing that reaches the screen; 1 something broke; 2 refused; 75 NOT verified.
set -euo pipefail

GUIDE=docs/agents/verificacao.md
SCRIPTS=scripts/verificacao
MAX_ATTEMPTS=3

refuse() { echo "RECUSADO: $*" >&2; exit 2; }
duration() { if (($1 < 60)); then echo "$1s"; else printf '%dmin%02ds\n' $(($1 / 60)) $(($1 % 60)); fi; }
# A busy machine stretches every time, so the answer says how busy it was (one-minute average) once the lock came and at the end
load() { awk '{ printf "%.0f", $1 }' /proc/loadavg; }

screen='' no_screen='' fix='' wait_limit=1200
while (($# > 0)); do
  [[ -n "${2:-}" ]] || refuse "falta o valor de $1"
  case $1 in
    --tela) screen=$(realpath -e -- "$2") || refuse "não achei o arquivo de --tela" ;;
    --sem-tela) no_screen=$2 ;;
    --conserto) fix=$2 ;;
    --espera) wait_limit=$2 ;;
    *) refuse "opção desconhecida: $1" ;;
  esac
  shift 2
done
[[ "$wait_limit" =~ ^[0-9]+$ ]] || refuse "--espera é em segundos"

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

# ---- What goes into the commit ----

if git diff --cached --quiet; then refuse "nada preparado: rode git add só no que entra no commit"; fi
tree=$(git write-tree) || refuse "não consegui ler o que está preparado (há conflito por resolver?)"

# Only what surely stays away from the screen and from what it reads. In doubt, a file is not here and the test runs;
# test/verify-antes-do-commit.test.ts proves that neither the web nor the seed imports the src folders listed.
reaches_screen() {
  case $1 in
    "$GUIDE") return 0 ;; # this document is run, not only read
    *.md | docs/* | test/* | .github/* | .kody/* | deploy/* | scripts/backup/* | scripts/deploy/* | Dockerfile | docker-compose*.yml) return 1 ;;
    src/worker/* | src/import/*) return 1 ;;
  esac
}
reach=0 staged=0
while IFS= read -r -d '' file; do
  staged=$((staged + 1))
  if reaches_screen "$file"; then reach=$((reach + 1)); fi
done < <(git diff --cached --name-only --no-renames -z)
if ((reach == 0)); then
  echo "verify: PULADA: nenhum dos $staged arquivos do commit chega à tela nem ao que ela lê (documentação, teste, CI, deploy, worker ou importação)"
  exit 0
fi

[[ -n "$screen" || -n "$no_screen" ]] || refuse "diga o que a mudança tocou: --tela <arquivo.mjs>, ou --sem-tela \"<motivo>\""
[[ -z "$screen" || -z "$no_screen" ]] || refuse "use --tela ou --sem-tela, não os dois"
# The guide and the scripts are read from the worktree, so they must be the ones of the commit: now and at the end
rules_are_staged() { [[ -z "$(git ls-files --modified --deleted --others --exclude-standard -- "$GUIDE" "$SCRIPTS")" ]]; }
rules_are_staged ||
  refuse "há mudança não preparada em $GUIDE ou $SCRIPTS: a conferência seria outra, não a do commit"

# One line per broken attempt on top of this HEAD (seconds, wait, fix); the first line says which HEAD. It lives in the git
# folder of this worktree, next to the photos and logs of the last run, and can never enter a commit.
state=$(git rev-parse --path-format=absolute --git-path inout-verify)
attempts=$state/tentativas
mkdir -p "$state"
base=$(git rev-parse HEAD)
if [[ ! -f "$attempts" || "$(head -n 1 "$attempts")" != "$base" ]]; then echo "$base" >"$attempts"; fi
attempt=$(wc -l <"$attempts")
((attempt <= MAX_ATTEMPTS)) ||
  refuse "já foram $MAX_ATTEMPTS tentativas quebradas: pare e relate, sem commit. Só com ordem da pessoa, apague $attempts e recomece"
((attempt == 1)) || [[ -n "$fix" ]] || refuse "a tentativa anterior quebrou: diga o que consertou, com --conserto \"...\""

candidate=$(git -c user.name=verify -c user.email=verify@example.test commit-tree "$tree" -p HEAD -m "candidato da verify")
echo "Candidato: o que está preparado sobre ${base:0:12}, árvore ${tree:0:12}"
left_out=$(git ls-files --modified --deleted --others --exclude-standard | sort -u)
if [[ -n "$left_out" ]]; then
  echo "Fora do teste e do commit, porque não está preparado:"
  head -n 20 <<<"$left_out"
fi
if ! git diff --cached --quiet -- "$GUIDE" "$SCRIPTS"; then
  echo "ATENÇÃO: a própria conferência muda neste commit. Diga no PR o que mudou nela e por quê."
fi

# ---- The end, whatever happens ----

phase=trava waited=0 load_start=$(load) scratch=''
# The guide's functions write to logs, and `set -e` may end the script from inside one of them, with the output still
# there: the answer goes out through 3. A container that outlives the script must not hold it open.
exec 3>&1
podman() { command podman "$@" 3>&-; }
# The guide's own limits (memory, disk, ports, the build ceiling) stopping the run are not a defect of the change
machine_refused() { grep -qE '^(RAM ou disco livre|Porta [0-9]+|RECUSADO:|TETO:|SEM DADO:)' "$scratch/app.log"; }

finish() {
  local code=$? result='' reason='' logs=(navegador app next-depois) log fixes totals machine
  trap - EXIT
  set +e
  exec >&3 2>&3
  if [[ $phase == trava ]]; then waited=$SECONDS; fi # it never came: all the time was wait
  if declare -F encerrar >/dev/null && ! encerrar; then
    echo "ATENÇÃO: veja acima o que o encerramento apontou. Contêiner de outra thread que parou durante o teste também aparece ali."
  fi

  if [[ -n "$scratch" ]]; then
    rm -rf -- "$state/ultima"
    mkdir -p "$state/ultima"
    cp -- "$scratch"/*.log "$scratch"/prints/depois/* "$state/ultima/" 2>/dev/null
    result=$(sed -n 's/^RESUMO=//p' "$scratch/caminhos.log" 2>/dev/null)
  fi

  # One of three answers: tested (0), something broke (1) or, whenever there is a `reason`, NOT verified (75). The reason
  # goes to the PR, which is public: never quote a log in it.
  if ((code >= 128)); then
    reason="interrompido"
  elif ((code == 0)); then
    if [[ -z "$result" ]]; then reason="o navegador não disse o que percorreu"
    elif [[ "$(git write-tree)" != "$tree" ]] || ! rules_are_staged; then reason="o que está preparado mudou durante o teste"; fi
  else
    code=1
    case $phase in
      trava) reason="a trava da máquina não veio" ;;
      preparo) reason="o ambiente do roteiro não ficou pronto" ;;
      app) if machine_refused; then reason="a máquina não deixou o app subir"; else result="o app não subiu"; fi ;;
      caminhos) if [[ -n "$result" ]]; then logs=(next-depois); else reason="o navegador não chegou ao fim"; fi ;;
      servidor) result="${result:+$result, }erro no log do servidor" logs=(next-depois) ;;
    esac
  fi
  [[ -z "$reason" ]] || code=75

  if [[ -n "$scratch" ]]; then
    grep -v '^RESUMO=' "$scratch/caminhos.log" 2>/dev/null
    if ((code != 0)); then
      for log in "${logs[@]}"; do
        [[ ! -s "$scratch/$log.log" ]] || { echo "--- fim de $log.log"; tail -n 25 "$scratch/$log.log"; }
      done
    fi
    echo "Fotos e logs: $state/ultima"
    rm -rf -- "$scratch"
  fi
  machine="carga $load_start → $(load) em $(nproc) CPUs"
  if ((code == 75)); then
    echo "verify: NÃO VERIFICADO, sem commit ($reason) | total $(duration "$SECONDS"), espera da trava $(duration "$waited") | $machine"
    exit "$code"
  fi

  printf '%s\t%s\t%s\n' "$SECONDS" "$waited" "${fix//[$'\t\n']/ }" >>"$attempts"
  totals=$(awk -F '\t' 'NR > 1 { total += $1; wait += $2 } END { print total, wait }' "$attempts")
  fixes=$(awk -F '\t' 'NR > 1 && $3 != "" { printf "%s%s", sep, $3; sep = "; " }' "$attempts")
  [[ -z "$no_screen" ]] || result+=", tela tocada não se aplica ($no_screen)"
  if ((code == 0)); then rm -f -- "$attempts"; result="LIBERADO: $result"; else result="QUEBRADO, sem commit: $result"; fi
  echo "verify: $result | consertos: ${fixes:-nenhum} | tentativa $attempt de $MAX_ATTEMPTS | total $(duration "${totals% *}"), espera da trava $(duration "${totals#* }") | $machine | árvore ${tree:0:12}"
  exit "$code"
}
trap finish EXIT

# ---- One check at a time on this machine ----

echo "Esperando a trava da máquina, por até $(duration "$wait_limit")"
exec 9>"$HOME/.t3/fabrica-verificacao.lock"
flock -w "$wait_limit" 9
waited=$SECONDS load_start=$(load)

# ---- The guide's environment, one phase only ----

run_block() { # <heading> <which of its bash blocks>
  local block
  block=$(awk -v heading="$1" -v wanted="$2" '
    /^```/ { printing = (!inside && here && $0 == "```bash" && ++seen == wanted); inside = !inside; next }
    !inside && /^#+ / { sub(/^#+ /, ""); here = ($0 == heading); next }
    printing { print }' "$GUIDE")
  [[ -n "$block" ]] || { echo "O roteiro não tem mais o bloco $2 de \"$1\""; return 1; }
  eval "$block"
}

phase=preparo
# shellcheck disable=SC2034 # read by the blocks of the guide
fabrica="$HOME/.t3/projects/fabrica" issue=antes-do-commit
run_block Preparar 2
run_block "Ambiente descartável" 1
run_block Encerramento 1
trap finish EXIT # the block above sets its own
run_block Navegador 1 >"$scratch/navegador.log" 2>&1
run_block "Rodar uma fase" 1
cp "$SCRIPTS"/{caminhos,percorrer}.mjs "$scratch/navegador/"
[[ -z "$screen" ]] || cp -- "$screen" "$scratch/navegador/tela.mjs"

echo "Trava obtida em $(duration "$waited"). Subindo o app..."
phase=app
subir depois "$candidate" >"$scratch/app.log" 2>&1
echo "App de pé em $(duration $((SECONDS - waited))). Percorrendo os caminhos..."
phase=caminhos
fotografar depois percorrer.mjs >"$scratch/caminhos.log" 2>&1
phase=servidor
if grep -qE '⨯|server action failed' "$scratch/next-depois.log"; then exit 1; fi
