#!/usr/bin/env bash
# Checks that docs/deploy.md does what it promises when someone pastes it into a shell. No Docker, no network, no root:
#   1. the blocks of commands where a failed step must stop the rest (an update whose migration fails must not recreate
#      the web; a restore that fails must not bring web and worker back; a firewall rule for SSH that fails must not be
#      followed by `ufw enable`...) are extracted from the guide and RUN, with docker, git, sudo, ssh, scp and friends
#      replaced by stand-ins that record the call and fail on request. For each step of each block: when that step fails,
#      no later step may run; when nothing fails, all of them run, in order;
#   2. the steps of "Mudar de servidor" are in the order that loses no write (stop the old server, take the final backup,
#      restore it on the new one, and only then switch the DNS);
#   3. the file that "Mudar de servidor" carries and restores is the one the FINAL backup reported (backup.sh once
#      --print-name), taken from the directory mounted on each server and never from a directory written in the guide or
#      from "the newest file by date": the three blocks (old server, notebook, new server) are run one after the other, the
#      way a person pastes them, with an older dump whose modification time is newer sitting in the old server's directory.
#   4. what "Mudar de servidor" says about the domain: the APP_DOMAIN of the new server is the domain the Hub serves AFTER the
#      switch (the old one only when the domain does not change), the login sends Google https://<APP_DOMAIN>/api/auth/google/callback
#      and that is the URI to register, and during a period with both domains both URIs stay registered until the old server
#      is gone. (The code side is proved elsewhere: APP_URL is built from APP_DOMAIN in test/prod-compose.test.ts and the
#      redirect_uri comes from APP_URL in test/auth.test.ts.)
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
REPLIES=$WORK/replies
mkdir -p "$SANDBOX/hub" "$SHIMS" "$WORK/blocks"

# The stand-in for every external command: records "name args" and fails when the call matches $FAIL_CALL (a grep -E pattern).
# What a real command would print comes from $REPLIES, one "pattern<TAB>output" per line: the first pattern that matches the
# recorded call wins (no file, or no match, prints nothing)
cat >"$SHIMS/shim" <<'EOF'
#!/bin/sh
call="$(basename "$0") $*"
echo "$call" >>"$CALLS"
if [ -n "${FAIL_CALL:-}" ] && echo "$call" | grep -Eq -- "$FAIL_CALL"; then
  echo "(falha simulada: $call)" >&2
  exit 1
fi
# Run the remote lookup in a separate shell, still with the stand-in docker.
case "$call" in
  "ssh deploy@servidor"*'docker inspect '*) SERVER=${1#*@} exec sh -c "$2" ;;
  "docker compose ps -q backup")
    [ "$PWD" = "$HOME/hub" ] || exit 1
    echo "id-${SERVER:-servidor-antigo}"
    exit 0 ;;
esac
if [ -n "${REPLIES:-}" ] && [ -f "$REPLIES" ]; then
  while IFS="$(printf '\t')" read -r pattern output; do
    if echo "$call" | grep -Eq -- "$pattern"; then
      printf '%s\n' "$output"
      break
    fi
  done <"$REPLIES"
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
  OUT=$(cd "$SANDBOX" && env -i PATH="$SHIMS:/usr/bin:/bin" HOME="$SANDBOX" CALLS="$CALLS" REPLIES="$REPLIES" FAIL_CALL="$2" bash "$1" 2>&1) && STATUS=0 || STATUS=$?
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
    line=$(grep -nE -- "${steps[$i]}" "$CALLS" | head -n 1 | cut -d: -f1 || true)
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
check_blocks "restaurar por cima do banco em uso" 'restore\.sh --overwrite-live /backups/;up -d --wait' \
  '^docker compose stop web worker' '^docker compose run --rm --no-deps backup restore\.sh --overwrite-live' '^docker compose up -d --wait'
check_blocks "troca de servidor, no novo: restaurar no contêiner em execução" 'restore\.sh --overwrite-live;ARQUIVO=' \
  '^docker compose stop web worker' '^docker compose exec backup restore\.sh --overwrite-live' '^docker compose up -d --wait'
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
check_blocks "cópia do rclone.conf para o servidor" 'install -d -m 700 ~/hub-secrets' \
  '^ssh .*install -d' '^scp hub-rclone\.conf' '^ssh .*chmod 600'
check_blocks "restaurar a cópia externa no contêiner em execução" 'restore\.sh /backups/recuperado\.dump' \
  '^docker compose exec backup restore\.sh /backups/recuperado\.dump hub_recuperado$'
mount_template='{{range .Mounts}}{{if eq .Destination "/backups"}}{{.Source}}{{end}}{{end}}'
inspect="^docker inspect -f $(sed 's/[.{}]/\\&/g' <<<"$mount_template") id-"
printf '%s\t%s\n' "${inspect}servidor$" '/dados/externa' >"$REPLIES"
check_blocks "baixar, decifrar e enviar o backup da cópia externa" 'age --decrypt' \
  '^rclone copyto' '^age --decrypt' '^ssh deploy@servidor cd ' "${inspect}servidor$" \
  '^scp recuperado\.dump deploy@servidor:/dados/externa/$' "^ssh deploy@servidor chmod 600 '/dados/externa/recuperado.dump'$"
: >"$REPLIES"
run_block "$(blocks_with 'age --decrypt')" ""
if [[ $STATUS -eq 0 ]] || ran '^scp '; then fail "cópia externa: sem montagem, o bloco devia parar antes do scp"; fi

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
# No command of the section may write the directory of the backups or look for the file by date: the directory is the
# mount of each server and the file is the one the final backup reported. A listing by date picks an older
# dump with a newer modification time, and /srv/hub-backups is only the example value of BACKUP_DIR
section11_commands=$(awk '/^```(bash|sh)[[:space:]]*$/ { inside = 1; next } /^```/ { inside = 0; next } inside' <<<"$section11")
[[ $section11_commands != *'/srv/hub-backups'* ]] || fail "\"Mudar de servidor\": um comando escreve /srv/hub-backups em vez de usar a pasta montada em cada servidor"
! grep -Eq '(^|[^a-z])ls +(-[a-zA-Z]*t|--sort)|head -n 1 *$|find .*-newer' <<<"$section11_commands" \
  || fail "\"Mudar de servidor\": um comando escolhe o arquivo pela data de modificação (ls -t, head -n 1, find -newer), e o mais novo por data pode ser um dump mais velho"
echo "ok: \"Mudar de servidor\": nenhum comando escreve a pasta de backups nem procura o arquivo pela data"

# The domain: the new .env must not copy the old APP_DOMAIN by reflex. With a new domain, an APP_DOMAIN kept from the old server
# makes the login send Google the callback of the OLD domain (APP_URL is https://APP_DOMAIN), so the guide has to say what the
# APP_DOMAIN of the new server is, which URI is registered at Google, and that during a period with both domains both stay
# registered (the old server is the way back until it leaves, and it keeps its own domain)
section11_flat=$(tr -s '[:space:]' ' ' <<<"$section11") # one line: a phrase of the guide may be wrapped at any word
# shellcheck disable=SC2016  # the backticks are the Markdown of the guide, not a command substitution
[[ $section11_flat != *'precisa ter o mesmo `APP_DOMAIN`'* ]] \
  || fail "\"Mudar de servidor\": o roteiro manda o .env do novo ter o mesmo APP_DOMAIN do antigo; se o domínio mudar na virada, o login devolve o callback do domínio antigo"
[[ $section11_flat != *'troque também o URI de redirecionamento'* ]] \
  || fail "\"Mudar de servidor\": o roteiro manda TROCAR o URI de redirecionamento do Google; o do domínio antigo tem de continuar cadastrado enquanto o antigo puder voltar (acrescente o novo)"
# shellcheck disable=SC2016  # the same: backticks of the Markdown of the guide
for fact in \
  '`APP_DOMAIN` do novo é o domínio que o Hub vai atender depois da troca|o APP_DOMAIN do novo ser o domínio que o Hub atende DEPOIS da troca' \
  'só repete o do antigo se o domínio não mudar|o APP_DOMAIN repetir o do antigo só se o domínio não mudar' \
  '/api/auth/google/callback|o URI de redirecionamento do Google (…/api/auth/google/callback)' \
  'usa esse mesmo domínio|o URI do Google usar o mesmo domínio do APP_DOMAIN' \
  'os dois URIs ficam cadastrados até o antigo sair|os dois URIs continuarem cadastrados até o servidor antigo sair'; do
  [[ $section11_flat == *"${fact%%|*}"* ]] || fail "\"Mudar de servidor\": o roteiro precisa dizer ${fact#*|} (esperava o trecho: ${fact%%|*})"
done
echo "ok: \"Mudar de servidor\": o APP_DOMAIN do novo é o domínio de depois da troca, o callback do Google usa esse domínio e os dois URIs ficam cadastrados até o antigo sair"

# ---- "Mudar de servidor": the file that is carried and restored is the one the final backup reported ----------------------
# The three blocks (step 1 on the old server, step 2 on the notebook, step 3 on the new server) run one after the other, the
# way a person pastes them: the name that step 1 prints is what goes into the first line of steps 2 and 3. The old server's
# mount is not /srv/hub-backups, and its directory also holds an OLDER dump whose modification time is
# NEWER than the final backup, which is the file that "the latest backup" of a listing by date would pick.
FINAL=hub-20261211-181500.dump
OLDER=hub-20261210-030000.dump
OLD_DIR=$SANDBOX/servidor-antigo/dados/backups
NEW_DIR=$SANDBOX/servidor-novo/outra-pasta/backups
mkdir -p "$OLD_DIR" "$NEW_DIR"
printf 'dump final\n' >"$OLD_DIR/$FINAL"
printf 'dump de ontem\n' >"$OLD_DIR/$OLDER"
touch -d '1 hour' "$OLD_DIR/$OLDER"
printf 'PGUSER=hub\nBACKUP_DIR=%s   # pasta\nAPP_DOMAIN=hub.example.com\n' "$OLD_DIR" >"$SANDBOX/hub/.env"
newest=$(find "$OLD_DIR" -type f -name 'hub-*.dump' -printf '%T@ %f\n' | sort -rn | head -n 1 | cut -d' ' -f2-)
[[ $newest == "$OLDER" ]] || fail "\"Mudar de servidor\": a armadilha da prova não está armada (o mais novo por data devia ser $OLDER, e é $newest)"
swap_replies() { # what the commands of the two servers print: the file the final backup reported and the source of each mount
  printf '%s\t%s\n' \
    'docker compose exec -T backup backup\.sh once --print-name' "$FINAL" \
    "${inspect}servidor-antigo$" "$OLD_DIR" \
    "${inspect}servidor-novo$" "$NEW_DIR" >"$REPLIES"
}
swap_replies

check_blocks "troca de servidor, no antigo: parar antes do backup final" 'stop web worker;once --print-name' \
  '^docker compose stop web worker' '^docker compose exec -T backup backup\.sh once --print-name' \
  '^docker compose ps -q backup' "${inspect}servidor-antigo$"
check_blocks "troca de servidor, no notebook: levar o backup final" 'shred -u;ARQUIVO=' \
  '^ssh deploy@servidor-antigo cd ' "${inspect}servidor-antigo$" '^ssh deploy@servidor-novo cd ' "${inspect}servidor-novo$" \
  '^scp deploy@servidor-antigo' '^scp hub-' '^ssh deploy@servidor-novo chmod' '^shred -u'

step1=$(blocks_with 'stop web worker' 'once --print-name' | head -n 1)
step2=$(blocks_with 'shred -u' 'ARQUIVO=' | head -n 1)
step3=$(blocks_with 'restore\.sh --overwrite-live' 'ARQUIVO=' | head -n 1)
[[ -n $step1 && -n $step2 && -n $step3 ]] || fail "\"Mudar de servidor\": não achei os blocos dos passos 1, 2 e 3 (com ARQUIVO=)"
# What a person does between two sessions: paste the line ARQUIVO=... that step 1 printed over the first line of the next block
paste_into() { # <block> <the ARQUIVO=... line> -> a copy of the block with that line in place of the placeholder
  [[ $(grep -c '^ARQUIVO=' "$1") -eq 1 ]] || fail "\"Mudar de servidor\": o bloco da linha ${1##*/L} precisa de uma única linha ARQUIVO= para a pessoa trocar"
  sed "s/^ARQUIVO=.*/$2/" "$1" >"$WORK/pasted-${1##*/}"
  echo "$WORK/pasted-${1##*/}"
}

run_block "$step1" ""
[[ $STATUS -eq 0 ]] || fail "\"Mudar de servidor\", passo 1: o bloco falhou com tudo funcionando (status $STATUS; saída: $OUT)"
ran '^docker compose exec -T backup backup\.sh once --print-name' || fail "\"Mudar de servidor\", passo 1: não chamou o backup final com --print-name"
pasted=$(grep -E '^ARQUIVO=' <<<"$OUT" | head -n 1)
[[ $pasted == "ARQUIVO=$FINAL" ]] || fail "\"Mudar de servidor\", passo 1: devia imprimir ARQUIVO=$FINAL (o nome que o backup final informou), e imprimiu '$pasted'"
[[ $OUT == *"$OLD_DIR/$FINAL"* ]] || fail "\"Mudar de servidor\", passo 1: devia mostrar o arquivo na pasta montada no antigo ($OLD_DIR/$FINAL; saída: $OUT)"
[[ $OUT != *"$OLDER"* ]] || fail "\"Mudar de servidor\", passo 1: mostrou o dump mais velho ($OLDER), que só parece o mais recente pela data de modificação"
echo "ok: \"Mudar de servidor\", passo 1: guarda o nome que o backup final informou ($FINAL), e não o do dump que parece mais recente pela data ($OLDER)"

run_block "$(paste_into "$step2" "$pasted")" ""
[[ $STATUS -eq 0 ]] || fail "\"Mudar de servidor\", passo 2: o bloco falhou com tudo funcionando (status $STATUS; saída: $OUT; chamadas: $(tr '\n' '|' <"$CALLS"))"
ran "^scp deploy@servidor-antigo:$OLD_DIR/$FINAL \\.\$" || fail "\"Mudar de servidor\", passo 2: devia copiar $OLD_DIR/$FINAL do servidor antigo (chamadas: $(tr '\n' '|' <"$CALLS"))"
ran "^scp $FINAL deploy@servidor-novo:$NEW_DIR/\$" || fail "\"Mudar de servidor\", passo 2: devia pôr o arquivo na pasta BACKUP_DIR do servidor novo ($NEW_DIR/; chamadas: $(tr '\n' '|' <"$CALLS"))"
ran "^ssh deploy@servidor-novo chmod 600 '$NEW_DIR/$FINAL'\$" || fail "\"Mudar de servidor\", passo 2: devia pôr modo 600 em $NEW_DIR/$FINAL (chamadas: $(tr '\n' '|' <"$CALLS"))"
ran "^shred -u $FINAL\$" || fail "\"Mudar de servidor\", passo 2: devia apagar a cópia em claro do notebook"
! ran "$OLDER" || fail "\"Mudar de servidor\", passo 2: levou o dump mais velho ($OLDER) (chamadas: $(tr '\n' '|' <"$CALLS"))"
! ran '/srv/hub-backups' || fail "\"Mudar de servidor\", passo 2: usou /srv/hub-backups, que não é a pasta configurada nos servidores (chamadas: $(tr '\n' '|' <"$CALLS"))"
echo "ok: \"Mudar de servidor\", passo 2: copia $FINAL de $OLD_DIR (BACKUP_DIR do antigo) para $NEW_DIR (BACKUP_DIR do novo), modo 600, e apaga a cópia do notebook"

run_block "$(paste_into "$step3" "$pasted")" ""
ran "^docker compose exec backup restore\.sh --overwrite-live /backups/$FINAL hub\$" \
  || fail "\"Mudar de servidor\", passo 3: devia restaurar /backups/$FINAL (o backup final), e restaurou outra coisa (chamadas: $(tr '\n' '|' <"$CALLS"))"
! ran "$OLDER" || fail "\"Mudar de servidor\", passo 3: restaurou o dump mais velho ($OLDER)"
echo "ok: \"Mudar de servidor\", passo 3: restaura /backups/$FINAL, o arquivo do backup final"

# If the final backup reported no file (it failed, or another backup was running), nothing is carried or restored
for reason in "falha:docker compose exec -T backup backup\.sh once --print-name" "sem nome:"; do
  : >"$REPLIES"
  run_block "$step1" "${reason#*:}"
  [[ $STATUS -ne 0 && $OUT != *ARQUIVO=* ]] || fail "\"Mudar de servidor\", passo 1 (${reason%%:*}): sem o nome do arquivo o bloco devia parar sem imprimir ARQUIVO= (status $STATUS; saída: $OUT)"
done
# A missing mount on the destination must stop even the download to the notebook.
swap_replies
sed -i '/servidor-novo/d' "$REPLIES"
run_block "$step2" ""
if [[ $STATUS -eq 0 ]] || ran '^scp '; then fail "troca de servidor: sem a montagem do novo, o bloco devia parar antes do scp"; fi
swap_replies # the two servers answer; what stops the blocks below is only the empty ARQUIVO
run_block "$(paste_into "$step2" "ARQUIVO=")" ""
[[ $OUT == *'ARQUIVO: parameter null or not set'* ]] || fail "\"Mudar de servidor\", passo 2: com ARQUIVO vazio o bloco devia parar por causa do ARQUIVO (saída: $OUT)"
if [[ $STATUS -eq 0 ]] || ran '^scp '; then fail "\"Mudar de servidor\", passo 2: com ARQUIVO vazio o bloco devia parar antes de qualquer scp (status $STATUS; chamadas: $(tr '\n' '|' <"$CALLS"))"; fi
run_block "$(paste_into "$step3" "ARQUIVO=")" ""
[[ $OUT == *'ARQUIVO: parameter null or not set'* ]] || fail "\"Mudar de servidor\", passo 3: com ARQUIVO vazio o bloco devia parar por causa do ARQUIVO (saída: $OUT)"
if [[ $STATUS -eq 0 ]] || ran 'restore\.sh'; then fail "\"Mudar de servidor\", passo 3: com ARQUIVO vazio o bloco devia parar antes do restore.sh (status $STATUS; chamadas: $(tr '\n' '|' <"$CALLS"))"; fi
echo "ok: \"Mudar de servidor\": sem o nome do arquivo (backup que falhou, status 3 ou nome vazio) nada é impresso, levado nem restaurado"
: >"$REPLIES"
