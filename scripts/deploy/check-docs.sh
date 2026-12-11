#!/usr/bin/env bash
# Checks that docs/deploy.md does what it promises when someone pastes it into a shell. No Docker, no network, no root:
#   1. the blocks of commands where a failed step must stop the rest (an update whose migration fails must not recreate
#      the web; a restore that fails must not bring web and worker back; a firewall rule for SSH that fails must not be
#      followed by `ufw enable`...) are extracted from the guide and RUN, with docker, git, sudo, ssh, scp and friends
#      replaced by stand-ins that record the call and fail on request. For each step of each block: when that step fails,
#      no later step may run; when nothing fails, all of them run, in order;
#   2. the steps of "Mudar de servidor" are in the order that loses no write (stop the old server, take the final backup,
#      restore it on the new one, and only then switch the DNS).
# A shell keeps going after a failed command unless the commands are chained (&&), and so does a person pasting a block.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

DOC=${CHECK_DOC:-docs/deploy.md} # another copy of the guide can be checked: CHECK_DOC=/path/deploy.md
fail() { echo "FALHA: $*" >&2; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
SANDBOX=$WORK/home
SHIMS=$WORK/shims
CALLS=$WORK/calls
mkdir -p "$SANDBOX/hub" "$SHIMS" "$WORK/blocks"

# The stand-in for every external command: records "name args" and fails when the call matches $FAIL_CALL (a grep -E pattern)
cat >"$SHIMS/shim" <<'EOF'
#!/bin/sh
call="$(basename "$0") $*"
echo "$call" >>"$CALLS"
if [ -n "${FAIL_CALL:-}" ] && echo "$call" | grep -Eq -- "$FAIL_CALL"; then
  echo "(falha simulada: $call)" >&2
  exit 1
fi
exit 0
EOF
chmod +x "$SHIMS/shim"
for name in docker git curl sudo ssh scp rclone age shred diff caddy systemctl journalctl; do ln -s shim "$SHIMS/$name"; done

# Every ```bash block of the guide, one file each, named after the line where its first command is
awk -v dir="$WORK/blocks" '
  /^```(bash|sh)[[:space:]]*$/ && !inside { inside = 1; file = sprintf("%s/L%04d", dir, NR + 1); next }
  /^```/ && inside { inside = 0; close(file); next }
  inside { print > file }' "$DOC"

blocks_with() { # <regex>...: the blocks that have a line matching every regex
  local file re
  for file in "$WORK"/blocks/*; do
    for re in "$@"; do grep -Eq -- "$re" "$file" || continue 2; done
    echo "$file"
  done
}

STATUS=0 OUT=""
run_block() { # <block file> <call pattern that fails, or empty>: sets STATUS and OUT, and records the calls in $CALLS
  : >"$CALLS"
  OUT=$(cd "$SANDBOX" && env -i PATH="$SHIMS:/usr/bin:/bin" HOME="$SANDBOX" CALLS="$CALLS" FAIL_CALL="$2" bash "$1" 2>&1) && STATUS=0 || STATUS=$?
}
ran() { grep -Eq -- "$1" "$CALLS"; }

stops_at_first_error() { # <label> <block file> <step: a grep -E pattern of a recorded call>...
  local label=$1 block=$2 i j line last=0
  shift 2
  local steps=("$@")

  # With every command working, every step runs, in order (a block may end in a diagnostic such as a grep that finds
  # nothing among stand-ins, so its own exit status says nothing)
  run_block "$block" ""
  for i in "${!steps[@]}"; do
    line=$(grep -nE -- "${steps[$i]}" "$CALLS" | head -n 1 | cut -d: -f1)
    [[ -n $line ]] || fail "$label: o passo '${steps[$i]}' não rodou (status $STATUS; saída: $OUT; chamadas: $(tr '\n' '|' <"$CALLS"))"
    ((line > last)) || fail "$label: o passo '${steps[$i]}' rodou fora de ordem"
    last=$line
  done

  for i in "${!steps[@]}"; do
    run_block "$block" "${steps[$i]}"
    ran "${steps[$i]}" || fail "$label: o passo '${steps[$i]}' nem chegou a rodar (chamadas: $(tr '\n' '|' <"$CALLS"))"
    for ((j = i + 1; j < ${#steps[@]}; j++)); do
      if ran "${steps[$j]}"; then
        fail "$label: com '${steps[$i]}' falhando, o bloco seguiu e rodou '${steps[$j]}' (chamadas: $(tr '\n' '|' <"$CALLS"))"
      fi
    done
  done
  echo "ok: $label: ${#steps[@]} passos em ordem, e a falha de qualquer um deles para os seguintes"
}

# <label> <block regexes joined by ;> <steps...>: every block of the guide that matches is run
check_blocks() {
  local label=$1 selector=$2 block
  shift 2
  local -a regexes found
  IFS=';' read -ra regexes <<<"$selector"
  mapfile -t found < <(blocks_with "${regexes[@]}")
  ((${#found[@]} > 0)) || fail "$label: não achei no roteiro o bloco com $selector"
  for block in "${found[@]}"; do
    stops_at_first_error "$label (bloco da linha ${block##*/L})" "$block" "$@"
  done
}

# ---- the blocks ---------------------------------------------------------------------------------------------------------
check_blocks "atualizar: a migração falhando não recria a web" 'git pull --ff-only' \
  '^git pull --ff-only' '^docker compose build' '^docker compose exec backup backup\.sh once' \
  '^docker compose run --rm --no-deps migrate' '^docker compose up -d --wait'
check_blocks "parada planejada" 'stop web worker;docker compose build' \
  '^docker compose stop web worker' '^docker compose exec backup backup\.sh once' '^docker compose build' \
  '^docker compose run --rm --no-deps migrate' '^docker compose up -d --wait'
check_blocks "restaurar por cima do banco em uso" 'restore\.sh --overwrite-live;up -d --wait' \
  '^docker compose stop web worker' '^docker compose run --rm --no-deps backup restore\.sh --overwrite-live' '^docker compose up -d --wait'
check_blocks "firewall: sem regra do SSH não há ufw enable" 'ufw enable' \
  '^sudo ufw default deny incoming' '^sudo ufw default allow outgoing' '^sudo ufw allow 22/tcp' '^sudo ufw allow 80/tcp' \
  '^sudo ufw allow 443/tcp' '^sudo ufw allow 443/udp' '^sudo ufw enable'
check_blocks "Caddy do host: validar antes de recarregar" 'sudo caddy validate' \
  '^sudo caddy validate' '^sudo systemctl reload caddy' '^sudo systemctl status caddy'
check_blocks "Caddy do Compose: validar antes de recarregar" 'exec proxy caddy validate' \
  '^docker compose exec proxy caddy validate' '^docker compose exec proxy caddy reload'
check_blocks "instalar o Docker" 'download\.docker\.com/linux/ubuntu/gpg' \
  '^sudo apt install -y ca-certificates' '^sudo curl -fsSL https://download.docker.com' '^sudo chmod a\+r' \
  '^sudo tee /etc/apt/sources.list.d/docker.list' '^sudo apt install -y docker-ce' '^sudo usermod -aG docker'
check_blocks "teste do remote do rclone" 'rclone mkdir' \
  '^rclone mkdir' '^rclone copyto t\.txt' '^rclone ls' '^rclone deletefile'
check_blocks "troca de servidor, no antigo: parar antes do backup final" 'ls -t /srv/hub-backups' \
  '^docker compose stop web worker' '^docker compose exec backup backup\.sh once'
check_blocks "troca de servidor, no notebook: levar o backup final" 'shred -u' \
  '^scp deploy@servidor-antigo' '^scp hub-' '^ssh deploy@servidor-novo' '^shred -u'
check_blocks "cópia do rclone.conf para o servidor" 'install -d -m 700 ~/hub-secrets' \
  '^ssh .*install -d' '^scp hub-rclone\.conf' '^ssh .*chmod 600'
check_blocks "baixar, decifrar e enviar o backup da cópia externa" 'age --decrypt' \
  '^rclone copyto' '^age --decrypt' '^scp recuperado\.dump' '^ssh .*chmod 600'

# The comparison of the live database with the restored one prints "idênticos" only when both lists were made: two failed
# listings are two empty files, and `diff` of two empty files is a false proof. The block writes in /tmp: point it at the sandbox
compare=$(blocks_with 'table-counts\.sh hub --checksums' | head -n 1)
[[ -n $compare ]] || fail "comparar os bancos: não achei o bloco do table-counts.sh no roteiro"
sed "s#/tmp/#$SANDBOX/#g" "$compare" >"$WORK/compare.sh"
stops_at_first_error "comparar o banco vivo com o restaurado" "$WORK/compare.sh" \
  'table-counts\.sh hub --checksums' 'table-counts\.sh hub_restaurado --checksums' '^diff '
run_block "$WORK/compare.sh" 'table-counts\.sh hub --checksums'
[[ $OUT != *idênticos* ]] || fail "comparar os bancos: a primeira listagem falhou e o bloco imprimiu \"idênticos\""
echo "ok: comparar os bancos: com a listagem falhando, o bloco não imprime \"idênticos\""

# ---- "Mudar de servidor": the order that loses no write -----------------------------------------------------------------
# The backup that is carried to the new server must be taken AFTER the old one stopped taking writes, and the DNS is the
# last thing to change. (scripts/backup/check-restore.sh proves, with a writer that acknowledges each row, that this order
# loses nothing and that the old one, restoring "the latest backup" with the old server still up, loses rows.)
section11=$(awk '/^## 11\. / { on = 1 } /^## 12\. / { on = 0 } on' "$DOC")
[[ -n $section11 ]] || fail "\"Mudar de servidor\": não achei a seção 11 do roteiro"
previous=-1 previous_marker=""
for marker in 'docker compose stop web worker' 'backup.sh once' 'scp ' 'restore.sh --overwrite-live' '**4. Troque o DNS'; do
  before=${section11%%"$marker"*}
  [[ $before != "$section11" ]] || fail "\"Mudar de servidor\": não achei '$marker'"
  ((${#before} > previous)) || fail "\"Mudar de servidor\": '$marker' vem antes de '$previous_marker': o servidor antigo precisa parar, o backup final ser feito, levado e restaurado, e só então o DNS trocar"
  previous=${#before}
  previous_marker=$marker
done
[[ $section11 != *'baixe o backup mais recente'* ]] || fail "\"Mudar de servidor\": o roteiro volta a mandar baixar \"o backup mais recente\" como caminho normal, e ele não é o final"
echo "ok: \"Mudar de servidor\": parar o antigo, backup final, levar, restaurar na nova e só então o DNS"
