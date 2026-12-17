#!/usr/bin/env bash
# Proves how the backup service behaves, against a throwaway Postgres 17 and the production backup image:
# the dump, its name and mode, the São Paulo schedule, the retention, a failing run that must not cost an old backup,
# a truncated archive, one backup at a time, invalid settings, the health check and the daemon; then the off-site copy:
# with an rclone remote of the local type and an age key pair generated here (no credential, no network), it shows that
# what is uploaded is encrypted, that it decrypts and restores, that the remote retention and the failures behave, and
# that a broken off-site copy never costs a local backup.
# Needs Docker. Run it from anywhere: scripts/backup/check-backup.sh
set -euo pipefail

# shellcheck source=check-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/check-lib.sh"

check_init
start_postgres
sql_db postgres "create database app"
sql_db app "create table notes (id int primary key, body text); insert into notes select g, 'linha ' || g from generate_series(1, 2000) g"

new_dir() { # <name> -> a private backups directory owned by the current user, like the one on the host
  mkdir -m 700 "$WORK/$1"
  echo "$WORK/$1"
}
dump_count() { find "$1" -maxdepth 1 -type f -name 'hub-*.dump' | wc -l | tr -d ' '; }
partial_count() { find "$1" -maxdepth 1 -name '.hub-*.partial' | wc -l | tr -d ' '; }
# One `backup.sh once`, log in $WORK/last.log; extra flags for docker run go after the directory
run_once() { # <backups dir> [docker flags...]
  local dir=$1
  shift
  in_image -e PGDATABASE=app -v "$dir:/backups" "$@" -- backup.sh once >"$WORK/last.log" 2>&1
}
# `backup.sh once --print-name`: the file name it prints (stdout) goes to $WORK/name.out and the log (stderr) to $WORK/last.log
once_name() { # <backups dir> [docker flags...]
  local dir=$1
  shift
  in_image -e PGDATABASE=app -v "$dir:/backups" "$@" -- backup.sh once --print-name >"$WORK/name.out" 2>"$WORK/last.log"
}
# The health check on a backups directory, log in $WORK/last.log
health() { # <backups dir> [docker flags...]
  local dir=$1
  shift
  in_image -v "$dir:/backups:ro" "$@" -- healthcheck.sh >"$WORK/last.log" 2>&1
}

# Let the producer finish before searching: grep -q on a pipe can give it SIGPIPE under pipefail.
expect_notes() { # <dump name> <failure message>
  in_image -v "$dir:/backups:ro" -- pg_restore --list "/backups/$1" >"$WORK/list.out" || check_fail "pg_restore --list falhou para $1"
  grep -q 'TABLE DATA public notes' "$WORK/list.out" || check_fail "$2"
}
read_daemon_log() {
  docker logs "$daemon" >"$WORK/last.log" 2>&1 || check_fail "não consegui ler o log de $daemon"
}

check_section "um backup"
dir=$(new_dir one)
status=0
run_once "$dir" || status=$?
expect_status 0 "$status" "backup.sh once termina com sucesso"
expect_equal "$(dump_count "$dir")" 1 "grava exatamente um arquivo hub-*.dump"
dump=$(find "$dir" -maxdepth 1 -name 'hub-*.dump')
name=$(basename "$dump")
[[ $name =~ ^hub-[0-9]{8}-[0-9]{6}\.dump$ ]] || check_fail "nome fora do padrão hub-AAAAMMDD-HHMMSS.dump: $name"
check_ok "nome datado ($name)"
expect_equal "$(stat -c %a "$dump")" 600 "o backup tem permissão 600"
expect_equal "$(stat -c %a "$dir/.state/backup-ok")" 600 "o estado também é privado (600)"
# The date and the hour in the name are São Paulo time, never UTC (3 hours apart): yesterday or an hour back covers a midnight crossing
sp_day=$(TZ=America/Sao_Paulo date +%Y%m%d)
sp_yesterday=$(TZ=America/Sao_Paulo date -d yesterday +%Y%m%d)
[[ ${name:4:8} == "$sp_day" || ${name:4:8} == "$sp_yesterday" ]] || check_fail "a data de $name não é a de São Paulo ($sp_day)"
sp_hour=$((10#$(TZ=America/Sao_Paulo date +%H)))
name_hour=$((10#${name:13:2}))
((name_hour == sp_hour || (name_hour + 1) % 24 == sp_hour)) || check_fail "a hora de $name não é a de São Paulo ($sp_hour h)"
check_ok "a data e a hora do nome são de America/Sao_Paulo"
expect_notes "$name" "pg_restore --list não enxerga a tabela notes no backup"
check_ok "o arquivo é um dump legível (pg_restore --list vê a tabela e os dados)"
expect_equal "$(partial_count "$dir")" 0 "não sobra arquivo parcial"

check_section "once --print-name: o nome do arquivo que ESTA execução gravou (é o que se leva para outro servidor)"
dir=$(new_dir print-name)
# An older dump whose modification time is NEWER than the backup about to be written (a copy restored from elsewhere, say):
# the newest file of the directory by date is the wrong one, and "the latest backup" of a listing would pick it
decoy=hub-20200101-030000.dump
printf 'um dump de outro dia\n' >"$dir/$decoy"
touch -d '1 hour' "$dir/$decoy"
status=0
once_name "$dir" || status=$?
expect_status 0 "$status" "backup.sh once --print-name termina com sucesso"
printed=$(<"$WORK/name.out")
[[ $printed =~ ^hub-[0-9]{8}-[0-9]{6}\.dump$ ]] || check_fail "o que once --print-name imprimiu não é um nome de backup: '$printed'"
expect_equal "$(wc -l <"$WORK/name.out" | tr -d ' ')" 1 "a saída padrão é uma linha só: o nome do arquivo"
[[ $printed != "$decoy" && -s $dir/$printed ]] || check_fail "o nome impresso ($printed) não é o do arquivo que esta execução gravou"
expect_notes "$printed" "o arquivo $printed não é o dump que esta execução acabou de gravar"
check_ok "o nome impresso ($printed) é o de um dump legível, gravado agora"
expect_equal "$(newest_by_mtime "$dir")" "$decoy" "a armadilha está armada: o arquivo mais novo por data de modificação é o OUTRO"
expect_log "backup: gravado $printed" "o log foi para a saída de erro e continua à vista (a saída padrão ficou só com o nome)"
dir=$(new_dir print-name-plain)
status=0
in_image -e PGDATABASE=app -v "$dir:/backups" -- backup.sh once >"$WORK/plain.out" 2>"$WORK/plain.err" || status=$?
[[ $status -eq 0 ]] || check_fail "backup.sh once (sem a opção) falhou: $(cat "$WORK/plain.err")"
grep -q 'backup: gravado hub-' "$WORK/plain.out" || check_fail "sem --print-name o log deveria continuar na saída padrão"
[[ ! -s $WORK/plain.err ]] || check_fail "sem --print-name a saída de erro deveria ficar vazia: $(cat "$WORK/plain.err")"
check_ok "sem a opção nada muda: o log segue na saída padrão e a saída de erro fica vazia"
status=0
once_name "$(new_dir print-name-failure)" -e PGPASSWORD=senha-errada || status=$?
expect_status 1 "$status" "com a senha errada, once --print-name falha (status 1)"
[[ ! -s $WORK/name.out ]] || check_fail "um backup que falhou imprimiu um nome: $(<"$WORK/name.out")"
check_ok "e não imprime nome algum: não há o que levar"
dir=$(new_dir print-name-unknown)
status=0
in_image -e PGDATABASE=app -v "$dir:/backups" -- backup.sh once --nome >"$WORK/name.out" 2>"$WORK/last.log" || status=$?
expect_status 1 "$status" "uma opção desconhecida é recusada (status 1: nenhum backup foi feito)"
expect_log "opção desconhecida para once: '--nome'" "e o log diz qual"
expect_equal "$(dump_count "$dir")" 0 "sem gravar backup algum"
[[ ! -s $WORK/name.out ]] || check_fail "uma opção desconhecida imprimiu um nome: $(<"$WORK/name.out")"
check_ok "e sem imprimir nome algum"

check_section "agenda: o horário é de America/Sao_Paulo"
slot_for() { # <BACKUP_TIME> <"now", São Paulo> -> the slot, São Paulo
  # shellcheck disable=SC2016  # single quotes on purpose: the script runs inside the container
  in_image -e BACKUP_TIME="$1" -- bash -c 'source /opt/hub-backup/lib.sh; at=$(date -d "$1" +%s); date -d "@$(latest_slot "$at")" "+%F %T"' _ "$2"
}
expect_equal "$(slot_for 03:00 '2024-06-11 10:00:00')" "2024-06-11 03:00:00" "depois das 03:00 o horário é o de hoje"
expect_equal "$(slot_for 03:00 '2024-06-11 03:00:00')" "2024-06-11 03:00:00" "às 03:00 em ponto o horário de hoje já vale"
expect_equal "$(slot_for 03:00 '2024-06-11 02:59:59')" "2024-06-10 03:00:00" "um segundo antes, ainda vale o de ontem"
expect_equal "$(slot_for 00:00 '2024-06-11 00:00:00')" "2024-06-11 00:00:00" "00:00 também funciona"
expect_equal "$(slot_for 23:30 '2024-06-11 00:10:00')" "2024-06-10 23:30:00" "23:30 antes da meia-noite fica no dia anterior"
expect_equal "$(slot_for 03:00 '2024-03-01 01:00:00')" "2024-02-29 03:00:00" "virada de mês em ano bissexto"
expect_equal "$(slot_for 03:00 '2026-03-01 01:00:00')" "2026-02-28 03:00:00" "virada de mês em ano comum"
# The zone is fixed in lib.sh: neither the TZ of the container nor a BACKUP_TIMEZONE in the environment moves the schedule
# (1800000000 is 2027-01-15 08:00:00 UTC, which is 05:00:00 in São Paulo)
# shellcheck disable=SC2016  # single quotes on purpose: the script runs inside the container
sp_view=$(in_image -e TZ=UTC -e BACKUP_TIMEZONE=UTC -- bash -c 'source /opt/hub-backup/lib.sh; echo "$TZ|$(date -d @1800000000 "+%F %T")"')
expect_equal "$sp_view" "America/Sao_Paulo|2027-01-15 05:00:00" "o fuso é fixo: nem o TZ do contêiner nem uma BACKUP_TIMEZONE do ambiente o mudam"
due() { # <BACKUP_TIME> <now> <last success>: the exit status of backup_due (0 = a backup is due)
  # shellcheck disable=SC2016  # single quotes on purpose: the script runs inside the container
  in_image -e BACKUP_TIME="$1" -e BACKUP_DIR=/tmp/due -- bash -c '
    source /opt/hub-backup/lib.sh
    mkdir -p "$STATE_DIR"
    date -d "$2" +%s >"$STATE_DIR/backup-ok"
    backup_due "$(date -d "$1" +%s)"' _ "$2" "$3"
}
status=0
due 03:00 '2024-06-11 10:00:00' '2024-06-11 02:59:59' || status=$?
expect_equal "$status" 0 "sem sucesso desde as 03:00 de hoje, o backup é devido"
status=0
due 03:00 '2024-06-11 10:00:00' '2024-06-11 03:00:07' || status=$?
expect_equal "$status" 1 "com sucesso depois das 03:00, não é devido (um redeploy não faz backup extra)"
status=0
due 03:00 '2024-06-11 02:00:00' '2024-06-10 03:00:07' || status=$?
expect_equal "$status" 1 "às 02:00 o sucesso de ontem às 03:00 ainda vale"
status=0
due 03:00 '2024-06-11 02:00:00' '2024-06-09 03:00:07' || status=$?
expect_equal "$status" 0 "um dia inteiro sem backup (contêiner parado às 03:00) é devido na partida"

check_section "retenção: só passa de BACKUP_RETENTION_DAYS depois de um backup novo"
dir=$(new_dir retention)
touch -d "$(days_ago 15)" "$dir/hub-20200101-030000.dump"
touch -d "$(days_ago 13)" "$dir/hub-20200102-030000.dump"
touch -d "$(days_ago 40)" "$dir/pre-restore-20200101.dump"
touch -d "$(days_ago 40)" "$dir/notas.txt"
touch -d "$(days_ago 2)" "$dir/.hub-20200103-030000.dump.partial"
status=0
run_once "$dir" -e BACKUP_RETENTION_DAYS=14 || status=$?
expect_status 0 "$status" "backup com retenção de 14 dias"
[[ ! -e $dir/hub-20200101-030000.dump ]] || check_fail "o backup de 15 dias deveria ter sido removido"
check_ok "remove o backup mais velho que 14 dias"
[[ -e $dir/hub-20200102-030000.dump ]] || check_fail "o backup de 13 dias não podia ser removido"
check_ok "mantém o de 13 dias"
[[ -e $dir/pre-restore-20200101.dump && -e $dir/notas.txt ]] || check_fail "arquivos que não são hub-*.dump foram tocados"
check_ok "não toca em arquivos de outro nome (pre-restore-*, anotações)"
[[ ! -e $dir/.hub-20200103-030000.dump.partial ]] || check_fail "o parcial velho deveria ter sido limpo"
check_ok "limpa o parcial abandonado de uma execução que morreu"
expect_equal "$(dump_count "$dir")" 2 "ficam o de 13 dias e o novo"

check_section "falha: o backup antigo não se perde e a saúde fica ruim"
dir=$(new_dir failure)
touch -d "$(days_ago 15)" "$dir/hub-20200101-030000.dump"
status=0
run_once "$dir" -e PGPASSWORD=senha-errada || status=$?
expect_status 1 "$status" "com a senha errada o backup falha"
expect_log 'ERRO: backup FALHOU' "a falha aparece no log"
[[ -e $dir/.state/backup-failed ]] || check_fail "faltou a marca backup-failed"
check_ok "grava a marca de falha"
expect_equal "$(dump_count "$dir")" 1 "nenhum arquivo novo foi criado"
[[ -e $dir/hub-20200101-030000.dump ]] || check_fail "a retenção apagou um backup depois de uma falha"
check_ok "a retenção só roda depois de um backup bem-sucedido: o antigo continua lá, mesmo com 15 dias"
expect_equal "$(partial_count "$dir")" 0 "não deixa arquivo parcial"
status=0
health "$dir" || status=$?
expect_status 1 "$status" "o healthcheck fica ruim depois da falha"
expect_log 'última tentativa de backup falhou' "e diz o motivo"
status=0
run_once "$dir" || status=$?
expect_status 0 "$status" "a tentativa seguinte, com a senha certa, funciona"
[[ ! -e $dir/.state/backup-failed ]] || check_fail "a marca de falha deveria ter sumido"
check_ok "o sucesso apaga a marca de falha"
status=0
health "$dir" || status=$?
expect_status 0 "$status" "o healthcheck volta a ficar bom"
[[ ! -e $dir/hub-20200101-030000.dump ]] || check_fail "com o backup novo, a retenção deveria ter removido o de 15 dias"
check_ok "e a retenção passa a valer"

check_section "arquivo truncado é descartado"
dir=$(new_dir truncated)
mkdir "$WORK/stub"
cat >"$WORK/stub/pg_dump" <<'EOF'
#!/bin/sh
# Pretends to succeed while writing something that is not an archive
for arg in "$@"; do
  case "$arg" in --file=*) out=${arg#--file=} ;; esac
done
echo "isto não é um dump" >"$out"
exit 0
EOF
chmod +x "$WORK/stub/pg_dump"
status=0
run_once "$dir" -v "$WORK/stub:/stub:ro" -e PATH=/stub:/opt/hub-backup:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin || status=$?
expect_status 1 "$status" "um pg_dump que 'termina bem' com lixo é uma falha"
expect_log 'pg_restore --list' "o log diz que a conferência do arquivo falhou"
expect_equal "$(dump_count "$dir")" 0 "o lixo nunca vira um backup"
expect_equal "$(partial_count "$dir")" 0 "e o parcial é apagado"

check_section "um backup de cada vez"
dir=$(new_dir lock)
mkdir -m 700 "$dir/.state"
holder="hubcheck-holder-$$"
CHECK_CONTAINERS+=("$holder")
docker run -d --name "$holder" --user "$(id -u):$(id -g)" -v "$dir:/backups" "$BACKUP_IMAGE" \
  sh -c 'exec 9>/backups/.state/lock; flock 9; sleep 120' >/dev/null
lock_held() { ! docker exec "$holder" flock -n /backups/.state/lock true 2>/dev/null; }
wait_for "o outro contêiner pegar a trava" 20 lock_held
status=0
run_once "$dir" || status=$?
expect_status 3 "$status" "com a trava ocupada, o segundo backup desiste (status 3)"
expect_log 'outro backup está em andamento' "e avisa no log"
expect_equal "$(dump_count "$dir")" 0 "sem gravar nada"
status=0
once_name "$dir" || status=$?
expect_status 3 "$status" "com a trava ocupada, once --print-name também desiste (status 3)"
[[ ! -s $WORK/name.out ]] || check_fail "um backup que desistiu imprimiu um nome: $(<"$WORK/name.out")"
check_ok "e não imprime nome algum (o arquivo de outro backup não é o desta execução)"
docker rm -f "$holder" >/dev/null

check_section "configuração inválida é recusada, sem apagar nada"
dir=$(new_dir invalid)
touch -d "$(days_ago 30)" "$dir/hub-20200101-030000.dump"
while IFS='|' read -r setting expected; do
  status=0
  run_once "$dir" -e "$setting" || status=$?
  expect_status 1 "$status" "$setting é recusado"
  expect_log "$expected" "com a mensagem certa"
done <<'EOF'
BACKUP_RETENTION_DAYS=0|BACKUP_RETENTION_DAYS inválido
BACKUP_RETENTION_DAYS=14d|BACKUP_RETENTION_DAYS inválido
BACKUP_TIME=25:00|BACKUP_TIME inválido
BACKUP_TIME=3:00|BACKUP_TIME inválido
BACKUP_TICK_SECONDS=0|BACKUP_TICK_SECONDS inválido
PGHOST=|PGHOST precisa estar definida
EOF
[[ -e $dir/hub-20200101-030000.dump ]] || check_fail "uma configuração inválida apagou um backup (retenção 0 não pode apagar tudo)"
check_ok "o backup de 30 dias continua lá: configuração inválida nunca apaga"
status=0
in_image -e PGDATABASE=app -e BACKUP_DIR=/nao-existe -- backup.sh once >"$WORK/last.log" 2>&1 || status=$?
expect_status 1 "$status" "diretório de backups ausente é recusado"
expect_log 'não existe' "e o log explica"
chmod 500 "$dir"
status=0
run_once "$dir" || status=$?
chmod 700 "$dir"
expect_status 1 "$status" "diretório sem permissão de escrita é recusado"
expect_log 'BACKUP_UID e BACKUP_GID' "e o log aponta o BACKUP_UID/BACKUP_GID"

check_section "healthcheck: o instante do último sucesso"
dir=$(new_dir health)
status=0
health "$dir" || status=$?
expect_status 1 "$status" "sem nenhum backup, o serviço não está saudável"
mkdir -m 700 "$dir/.state"
now=$(date +%s)
echo $((now - 20 * 3600)) >"$dir/.state/backup-ok"
status=0
health "$dir" || status=$?
expect_status 0 "$status" "sucesso de 20 h atrás (< 26 h): saudável"
echo $((now - 30 * 3600)) >"$dir/.state/backup-ok"
status=0
health "$dir" || status=$?
expect_status 1 "$status" "sucesso de 30 h atrás (> 26 h): não saudável"
expect_log 'mais velho que 26h' "e o motivo é a idade"
status=0
health "$dir" -e BACKUP_MAX_AGE_HOURS=48 || status=$?
expect_status 0 "$status" "BACKUP_MAX_AGE_HOURS=48 aceita os mesmos 30 h"
echo $((now + 99999)) >"$dir/.state/backup-ok"
status=0
health "$dir" || status=$?
expect_status 1 "$status" "um instante no futuro (relógio errado) não esconde a falta de backup"

check_section "daemon: backup na partida, nenhum a mais num reinício, parada limpa"
dir=$(new_dir daemon)
daemon="hubcheck-daemon-$$"
CHECK_CONTAINERS+=("$daemon")
# A time 6 hours ahead: the latest slot is yesterday's, with no success since it, so the first start backs up at once
slot=$(TZ=America/Sao_Paulo date -d "@$(($(date +%s) + 6 * 3600))" +%H:%M)
# Keep the line count stable: a small local rotation limit could move the final stop before the cutoff.
docker run -d --name "$daemon" --init --network "$NET" --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --log-driver json-file --log-opt max-size=10m \
  --health-cmd healthcheck.sh --health-interval 2s --health-retries 1 --health-start-period 1s \
  -e PGHOST=db -e PGUSER=hubcheck -e PGPASSWORD="$PGPASS" -e PGDATABASE=app \
  -e BACKUP_TIME="$slot" -e BACKUP_TICK_SECONDS=2 -v "$dir:/backups" "$BACKUP_IMAGE" >/dev/null
has_one_dump() { [[ $(dump_count "$dir") -eq 1 ]]; }
wait_for "o primeiro backup na partida" 30 has_one_dump
check_ok "primeira partida: faz o backup na hora, sem esperar o dia seguinte"
is_healthy() { [[ $(docker inspect -f '{{.State.Health.Status}}' "$daemon") == healthy ]]; }
wait_for "o serviço ficar saudável" 30 is_healthy
check_ok "e o contêiner fica healthy"
docker restart "$daemon" >/dev/null
sleep 8
expect_equal "$(dump_count "$dir")" 1 "reiniciar o contêiner não faz outro backup (o de hoje já existe)"
# The restart already logged a stop. Only lines added by the final stop count.
read_daemon_log
before_stop=$(wc -l <"$WORK/last.log")
log_contains_after 0 'parada solicitada' || check_fail "o log não registra a parada do docker restart"
log_contains_after "$before_stop" 'parada solicitada' && check_fail "a parada do docker restart contou como nova"
check_ok "a armadilha está armada: a parada do restart já está no log, mas não conta como nova"
started=$(date +%s)
docker stop "$daemon" >/dev/null
elapsed=$(($(date +%s) - started))
((elapsed <= 3)) || check_fail "docker stop levou ${elapsed}s"
check_ok "docker stop leva ${elapsed}s (o laço atende o sinal na hora)"
expect_equal "$(docker inspect -f '{{.State.ExitCode}}' "$daemon")" 0 "e sai com status 0"
read_daemon_log
log_contains_after "$before_stop" 'parada solicitada' || check_fail "o log não registra a parada do docker stop final"
check_ok "registrando a parada no log"

# ---------------------------------------------------------------------------------------------------------------------
# Off-site copy. The "server" side gets the PUBLIC key only; the private key sits in $keys and is mounted only into the
# containers that play the person who restores.
# ---------------------------------------------------------------------------------------------------------------------
fingerprint() { in_image -- table-counts.sh "$1" --checksums; }

check_section "cópia externa: chaves e remote de teste (nada real, nada de rede)"
keys=$WORK/keys
mkdir -m 700 "$keys"
in_image -v "$keys:/keys" -- age-keygen -o /keys/age.key >"$WORK/last.log" 2>&1 || {
  cat "$WORK/last.log" >&2
  check_fail "age-keygen falhou"
}
in_image -v "$keys:/keys" -- age-keygen -o /keys/outra.key >/dev/null 2>&1
recipient=$(in_image -v "$keys:/keys:ro" -- age-keygen -y /keys/age.key)
other_recipient=$(in_image -v "$keys:/keys:ro" -- age-keygen -y /keys/outra.key)
[[ $recipient =~ ^age1[0-9a-z]{20,}$ && $other_recipient =~ ^age1[0-9a-z]{20,}$ && $recipient != "$other_recipient" ]] \
  || check_fail "não consegui gerar dois pares de chaves age"
check_ok "dois pares de chaves age gerados agora, no teste"
rclone_conf=$WORK/rclone.conf
printf '[offsite]\ntype = local\n' >"$rclone_conf"
chmod 600 "$rclone_conf"
check_ok "remote 'offsite' do rclone do tipo local, arquivo com modo 600"

check_section "cópia externa: o que sai do servidor está cifrado e restaura"
dir=$(new_dir offsite)
remote=$WORK/remote
mkdir -m 700 "$remote"
# What Compose passes in production: the remote, the PUBLIC key and the config mounted read-only; a folder of the host
# stands in for the Drive
status=0
run_once "$dir" -e BACKUP_OFFSITE_REMOTE=offsite:/offsite/hub-backups -e BACKUP_AGE_RECIPIENT="$recipient" \
  -v "$rclone_conf:/run/secrets/rclone.conf:ro" -v "$remote:/offsite" || status=$?
expect_status 0 "$status" "backup once com a cópia externa ligada termina com sucesso"
expect_log 'cópia externa: concluída' "e o log registra o envio"
local_dump=$(find "$dir" -maxdepth 1 -name 'hub-*.dump')
local_name=$(basename "$local_dump")
expect_equal "$(find "$remote" -type f | wc -l | tr -d ' ')" 1 "o destino recebeu exatamente um arquivo"
sent="$remote/hub-backups/$local_name.age"
[[ -f $sent ]] || check_fail "o arquivo $local_name.age não está no destino"
check_ok "chamado $local_name.age, na pasta pedida"
[[ -z $(find "$remote" -name '*.dump') ]] || check_fail "o dump SEM cifra foi parar no destino"
check_ok "nenhum .dump em claro no destino"
expect_equal "$(head -c 21 "$sent")" "age-encryption.org/v1" "o arquivo enviado tem o cabeçalho do age"
status=0
in_image -v "$remote:/offsite:ro" -- pg_restore --list "/offsite/hub-backups/$local_name.age" >/dev/null 2>&1 || status=$?
[[ $status -ne 0 ]] || check_fail "o pg_restore conseguiu ler o arquivo enviado: ele não está cifrado"
check_ok "o pg_restore não lê o arquivo enviado (cifrado, ilegível sem a chave)"
expect_equal "$(grep -ac 'PGDMP' "$sent" || true)" 0 "a assinatura PGDMP do dump não aparece em lugar nenhum do arquivo enviado"
if cmp -s "$local_dump" "$sent"; then check_fail "o arquivo enviado é idêntico ao dump local"; fi
check_ok "e não é igual ao dump local"
(($(stat -c %s "$sent") > $(stat -c %s "$local_dump"))) || check_fail "o arquivo cifrado deveria ser maior que o dump (cabeçalho e autenticação do age)"
check_ok "é maior que o dump (cabeçalho e autenticação do age)"

mkdir -m 700 "$WORK/out"
status=0
in_image -v "$keys:/keys:ro" -v "$remote:/offsite:ro" -v "$WORK/out:/out" -- \
  age --decrypt --identity /keys/age.key --output /out/decifrado.dump "/offsite/hub-backups/$local_name.age" >"$WORK/last.log" 2>&1 || status=$?
expect_status 0 "$status" "com a chave privada, o arquivo decifra"
cmp -s "$local_dump" "$WORK/out/decifrado.dump" || check_fail "o arquivo decifrado difere do dump local"
check_ok "e é idêntico, byte a byte, ao dump local"
status=0
in_image -v "$keys:/keys:ro" -v "$remote:/offsite:ro" -v "$WORK/out:/out" -- \
  age --decrypt --identity /keys/outra.key --output /out/errada.dump "/offsite/hub-backups/$local_name.age" >"$WORK/last.log" 2>&1 || status=$?
[[ $status -ne 0 ]] || check_fail "uma chave que não é a do destinatário conseguiu decifrar"
[[ ! -s $WORK/out/errada.dump ]] || check_fail "a chave errada produziu conteúdo"
check_ok "com outra chave, não decifra e não sai nada"
status=0
in_image -e PGDATABASE=app -v "$WORK/out:/backups:ro" -- restore.sh /backups/decifrado.dump app_do_destino >"$WORK/last.log" 2>&1 || status=$?
expect_status 0 "$status" "o arquivo decifrado restaura num banco novo com restore.sh"
expect_equal "$(fingerprint app_do_destino)" "$(fingerprint app)" "e o banco restaurado tem as mesmas contagens e o mesmo md5 que o original"
[[ -z $(grep -rl 'AGE-SECRET-KEY' "$dir" "$remote" 2>/dev/null || true) ]] || check_fail "uma chave privada apareceu no diretório de backups ou no destino"
check_ok "nenhuma chave privada no diretório de backups nem no destino"
[[ ! -e $dir/.work/$local_name.age ]] || check_fail "sobrou a cópia cifrada temporária"
check_ok "a cópia cifrada temporária é apagada depois do envio"
expect_equal "$(stat -c %a "$dir/.state/offsite-ok")" 600 "o estado do envio também é privado (600)"
status=0
health "$dir" -e BACKUP_OFFSITE_REMOTE=offsite:/offsite/hub-backups || status=$?
expect_status 0 "$status" "o healthcheck, com a cópia ligada, está saudável"

check_section "cópia externa: a retenção do destino só toca os envios deste serviço"
dir=$(new_dir offsite-retention)
remote=$WORK/remote-retention
mkdir -m 700 "$remote"
mkdir -p "$remote/hub-backups/sub"
touch -d "$(days_ago 40)" "$remote/hub-backups/hub-20200101-030000.dump.age"
touch -d "$(days_ago 10)" "$remote/hub-backups/hub-20200102-030000.dump.age"
touch -d "$(days_ago 90)" "$remote/hub-backups/notas.txt"
touch -d "$(days_ago 90)" "$remote/hub-backups/outro-20200101.dump.age"
touch -d "$(days_ago 90)" "$remote/hub-backups/sub/hub-20190101-030000.dump.age"
status=0
run_once "$dir" -e BACKUP_OFFSITE_REMOTE=offsite:/offsite/hub-backups -e BACKUP_AGE_RECIPIENT="$recipient" -e BACKUP_OFFSITE_RETENTION_DAYS=30 \
  -v "$rclone_conf:/run/secrets/rclone.conf:ro" -v "$remote:/offsite" || status=$?
expect_status 0 "$status" "backup com retenção remota de 30 dias"
[[ ! -e $remote/hub-backups/hub-20200101-030000.dump.age ]] || check_fail "o envio de 40 dias deveria ter sido removido do destino"
check_ok "remove do destino o envio mais velho que 30 dias"
expect_log 'removido do destino pela retenção de 30 dias: hub-20200101-030000.dump.age' "e registra no log"
[[ -e $remote/hub-backups/hub-20200102-030000.dump.age ]] || check_fail "o envio de 10 dias não podia ser removido"
check_ok "mantém o de 10 dias"
[[ -e $remote/hub-backups/notas.txt && -e $remote/hub-backups/outro-20200101.dump.age ]] || check_fail "a retenção tocou em arquivos que não são hub-*.dump.age"
check_ok "não toca em arquivos de outro nome, mesmo velhos"
[[ -e $remote/hub-backups/sub/hub-20190101-030000.dump.age ]] || check_fail "a retenção desceu para uma subpasta"
check_ok "não desce em subpastas"
expect_equal "$(find "$remote/hub-backups" -maxdepth 1 -name 'hub-*.dump.age' | wc -l | tr -d ' ')" 2 "ficam o de 10 dias e o novo"

check_section "cópia externa: falha no envio fica no log e na saúde, e não apaga o backup local"
dir=$(new_dir offsite-failure)
touch -d "$(days_ago 3)" "$dir/hub-20200101-030000.dump"
read_only_remote=$WORK/remote-readonly
mkdir -m 700 "$read_only_remote"
status=0
run_once "$dir" -e BACKUP_OFFSITE_REMOTE=offsite:/offsite-ro/hub-backups -e BACKUP_AGE_RECIPIENT="$recipient" \
  -v "$rclone_conf:/run/secrets/rclone.conf:ro" -v "$read_only_remote:/offsite-ro:ro" || status=$?
expect_status 2 "$status" "com o destino que não aceita gravação, termina com status 2 (backup local feito, cópia falhou)"
expect_log 'ERRO: o rclone não conseguiu enviar' "o log diz que o envio falhou"
expect_log 'ERRO: cópia externa FALHOU: o backup local hub-' "e que o backup local foi mantido"
expect_equal "$(dump_count "$dir")" 2 "o backup local novo e o antigo continuam no diretório"
[[ -e $dir/.state/backup-ok && ! -e $dir/.state/backup-failed ]] || check_fail "o backup local deveria constar como bem-sucedido"
check_ok "o backup local consta como bem-sucedido"
[[ -e $dir/.state/offsite-failed ]] || check_fail "faltou a marca offsite-failed"
check_ok "e a cópia externa, como falha"
[[ -z $(find "$dir/.work" -type f 2>/dev/null) ]] || check_fail "sobrou arquivo cifrado temporário depois da falha"
check_ok "sem cópia cifrada temporária sobrando"
status=0
health "$dir" -e BACKUP_OFFSITE_REMOTE=offsite:/offsite-ro/hub-backups || status=$?
expect_status 1 "$status" "o healthcheck fica ruim por causa da cópia externa"
expect_log 'cópia externa falhou' "e diz isso"
status=0
health "$dir" || status=$?
expect_status 0 "$status" "sem a cópia externa ligada, o mesmo diretório está saudável (o backup local está em dia)"
sleep 1 # the name of a dump has a one-second resolution, and the service refuses to overwrite a backup
status=0
once_name "$dir" -e BACKUP_OFFSITE_REMOTE=inexistente:/x -e BACKUP_AGE_RECIPIENT="$recipient" -v "$rclone_conf:/run/secrets/rclone.conf:ro" || status=$?
expect_status 2 "$status" "um remote que não existe na configuração do rclone também é falha da cópia (status 2)"
printed=$(<"$WORK/name.out")
[[ $printed =~ ^hub-[0-9]{8}-[0-9]{6}\.dump$ && -s $dir/$printed ]] || check_fail "com a cópia falhando, o nome impresso ('$printed') deveria ser o do backup local que foi feito"
check_ok "com a cópia externa falhando (status 2), once --print-name ainda imprime o nome do backup local que foi feito ($printed)"
remote=$WORK/remote-recovered
mkdir -m 700 "$remote"
sleep 1
status=0
run_once "$dir" -e BACKUP_OFFSITE_REMOTE=offsite:/offsite/hub-backups -e BACKUP_AGE_RECIPIENT="$recipient" \
  -v "$rclone_conf:/run/secrets/rclone.conf:ro" -v "$remote:/offsite" || status=$?
expect_status 0 "$status" "com o destino de volta, o envio funciona"
[[ ! -e $dir/.state/offsite-failed ]] || check_fail "a marca de falha da cópia deveria ter sumido"
check_ok "o sucesso apaga a marca de falha da cópia"
status=0
health "$dir" -e BACKUP_OFFSITE_REMOTE=offsite:/offsite/hub-backups || status=$?
expect_status 0 "$status" "e a saúde volta a ficar boa"

check_section "cópia externa: configuração inválida nunca bloqueia o backup local"
printf '[offsite]\ntype = local\n' >"$WORK/rclone-aberta.conf"
chmod 644 "$WORK/rclone-aberta.conf"
# A fake private key, built at run time: spelled out, it would look like a leaked key to secret scanners of a public repository
secret_like="AGE-SECRET-KEY-1$(printf 'TEST%.0s' {1..16})"
# label | message expected in the log | rclone config | remote | recipient | remote retention in days
invalid_cases=(
  "chave-privada|contém uma chave PRIVADA|ok|offsite:/offsite/hub-backups|secret|30"
  "sem-chave|BACKUP_AGE_RECIPIENT não está definida|ok|offsite:/offsite/hub-backups|none|30"
  "chave-malformada|BACKUP_AGE_RECIPIENT inválido|ok|offsite:/offsite/hub-backups|bad|30"
  "remote-sem-pasta|BACKUP_OFFSITE_REMOTE inválido|ok|offsite:|ok|30"
  "retencao-zero|BACKUP_OFFSITE_RETENTION_DAYS inválido|ok|offsite:/offsite/hub-backups|ok|0"
  "config-aberta|chmod 600|open|offsite:/offsite/hub-backups|ok|30"
  "sem-config|não consigo ler a configuração do rclone|none|offsite:/offsite/hub-backups|ok|30"
)
for entry in "${invalid_cases[@]}"; do
  IFS='|' read -r label expected conf_kind remote_setting recipient_kind retention_setting <<<"$entry"
  dir=$(new_dir "invalid-$label")
  remote=$WORK/remote-$label
  mkdir -m 700 "$remote"
  conf_flags=()
  case $conf_kind in
    ok) conf_flags=(-v "$rclone_conf:/run/secrets/rclone.conf:ro") ;;
    open) conf_flags=(-v "$WORK/rclone-aberta.conf:/run/secrets/rclone.conf:ro") ;;
    none) conf_flags=() ;;
  esac
  case $recipient_kind in
    ok) recipient_value=$recipient ;;
    secret) recipient_value=$secret_like ;;
    bad) recipient_value="ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQ" ;;
    none) recipient_value="" ;;
  esac
  status=0
  run_once "$dir" -e BACKUP_OFFSITE_REMOTE="$remote_setting" -e BACKUP_AGE_RECIPIENT="$recipient_value" \
    -e BACKUP_OFFSITE_RETENTION_DAYS="$retention_setting" "${conf_flags[@]}" -v "$remote:/offsite" || status=$?
  expect_status 2 "$status" "$label: a cópia é recusada (status 2)"
  expect_log "$expected" "$label: com a mensagem certa"
  expect_equal "$(dump_count "$dir")" 1 "$label: e o backup local foi feito mesmo assim"
  expect_equal "$(find "$remote" -type f | wc -l | tr -d ' ')" 0 "$label: nada foi enviado"
  if grep -q 'AGE-SECRET-KEY-1TEST' "$WORK/last.log"; then check_fail "$label: o log repetiu o valor da chave privada"; fi
done

check_section "cópia externa: a pasta nunca é a raiz do destino (a retenção só pode apagar dentro de uma pasta do Hub)"
# normalize_remote_path resolves //, . and .. before anything else looks at the path. It prints "/" for the root of the
# remote and nothing (status 1) when a .. climbs above where the path starts. <path>|<what it prints>
while IFS='|' read -r path expected; do
  status=0
  # shellcheck disable=SC2016  # single quotes on purpose: the script runs inside the container
  got=$(in_image -- bash -c 'source /opt/hub-backup/lib.sh; normalize_remote_path "$1"' _ "$path") || status=$?
  [[ $status -eq 0 ]] || got=ESCAPES
  expect_equal "$got" "$expected" "'$path' vira '$expected'"
done <<'EOF'
hub-backups|hub-backups
/hub-backups|/hub-backups
hub-backups/|hub-backups
//offsite///hub-backups//|/offsite/hub-backups
a/./b|a/b
a/b/..|a
a/../b|b
/a/../b|/b
Pasta com espaço/Hub|Pasta com espaço/Hub
a/.../b|a/.../b
/|/
//|/
.|/
./|/
./.|/
a/..|/
pasta/..|/
/pasta/..|/
a/b/../..|/
/a/b/../..|/
pasta/../..|ESCAPES
..|ESCAPES
../x|ESCAPES
/..|ESCAPES
/a/../..|ESCAPES
a/../../b|ESCAPES
EOF
# An rclone "alias" remote stands for a destination whose root is a folder that also holds other things (the root of a
# Drive): there the root is writable, and the retention would reach whatever hub-*.dump.age sits in it
printf '[raiz]\ntype = alias\nremote = /offsite\n' >"$WORK/rclone-alias.conf"
chmod 600 "$WORK/rclone-alias.conf"
root_case=0
while IFS='|' read -r value expected; do
  root_case=$((root_case + 1))
  dir=$(new_dir "root-$root_case")
  remote=$WORK/remote-root-$root_case
  mkdir -m 700 "$remote"
  touch -d "$(days_ago 40)" "$remote/hub-20200101-030000.dump.age" "$remote/notas.txt"
  status=0
  run_once "$dir" -e BACKUP_OFFSITE_REMOTE="$value" -e BACKUP_AGE_RECIPIENT="$recipient" \
    -v "$WORK/rclone-alias.conf:/run/secrets/rclone.conf:ro" -v "$remote:/offsite" || status=$?
  expect_status 2 "$status" "$value é recusado: o backup local sai, a cópia não (status 2)"
  expect_log "$expected" "$value: com a mensagem certa"
  if grep -Eq 'cifrando|enviando|removido do destino' "$WORK/last.log"; then check_fail "$value: o serviço começou a cifrar ou a enviar antes de recusar"; fi
  expect_equal "$(dump_count "$dir")" 1 "$value: o backup local foi feito mesmo assim"
  expect_equal "$(find "$remote" -type f | wc -l | tr -d ' ')" 2 "$value: nada foi enviado ao destino"
  [[ -e $remote/hub-20200101-030000.dump.age && -e $remote/notas.txt ]] || check_fail "$value: a retenção apagou um arquivo da raiz do destino"
  check_ok "$value: o envio antigo e a anotação da raiz continuam lá"
done <<'EOF'
raiz:/|aponta para a raiz do destino
raiz:.|aponta para a raiz do destino
raiz:./|aponta para a raiz do destino
raiz://|aponta para a raiz do destino
raiz:/.|aponta para a raiz do destino
raiz:pasta/..|aponta para a raiz do destino
raiz:/pasta/..|aponta para a raiz do destino
raiz:a/./b/../..|aponta para a raiz do destino
raiz:pasta/../..|sobe acima da pasta do remote
raiz:..|sobe acima da pasta do remote
raiz:/..|sobe acima da pasta do remote
EOF
# A path that only needs tidying is accepted, and what is used is the tidied path: the retention stays in hub-backups
dir=$(new_dir root-tidy)
remote=$WORK/remote-root-tidy
mkdir -m 700 "$remote"
touch -d "$(days_ago 40)" "$remote/hub-20200101-030000.dump.age"
status=0
run_once "$dir" -e BACKUP_OFFSITE_REMOTE='raiz:/pasta/../hub-backups//' -e BACKUP_AGE_RECIPIENT="$recipient" \
  -v "$WORK/rclone-alias.conf:/run/secrets/rclone.conf:ro" -v "$remote:/offsite" || status=$?
expect_status 0 "$status" "raiz:/pasta/../hub-backups// é aceito depois de arrumado"
expect_log 'enviando hub-.*dump\.age .* para raiz:/hub-backups$' "e o envio usa o caminho arrumado (raiz:/hub-backups)"
expect_equal "$(find "$remote/hub-backups" -maxdepth 1 -name 'hub-*.dump.age' | wc -l | tr -d ' ')" 1 "o envio está na pasta hub-backups"
[[ -e $remote/hub-20200101-030000.dump.age ]] || check_fail "a retenção saiu da pasta hub-backups e apagou um arquivo da raiz"
check_ok "e a retenção não tocou no envio antigo que está na raiz"

check_section "cópia externa: duas chaves públicas (uma de reserva) e o daemon refazendo o envio pendente"
dir=$(new_dir offsite-two-keys)
remote=$WORK/remote-two
mkdir -m 700 "$remote"
status=0
run_once "$dir" -e BACKUP_OFFSITE_REMOTE=offsite:/offsite/hub-backups -e BACKUP_AGE_RECIPIENT="$recipient,$other_recipient" \
  -v "$rclone_conf:/run/secrets/rclone.conf:ro" -v "$remote:/offsite" || status=$?
expect_status 0 "$status" "duas chaves públicas separadas por vírgula"
two_keys_file=$(find "$remote" -name '*.age')
for identity in age.key outra.key; do
  status=0
  in_image -v "$keys:/keys:ro" -v "$remote:/offsite:ro" -v "$WORK/out:/out" -- \
    age --decrypt --identity "/keys/$identity" --output "/out/duas-$identity.dump" "/offsite/hub-backups/$(basename "$two_keys_file")" >/dev/null 2>&1 || status=$?
  expect_equal "$status" 0 "a chave $identity decifra a mesma cópia"
done

dir=$(new_dir offsite-daemon)
remote=$WORK/remote-daemon
mkdir -m 700 "$remote"
daemon_conf=$WORK/rclone-daemon.conf
printf '# o remote ainda não foi criado\n' >"$daemon_conf"
chmod 600 "$daemon_conf"
daemon="hubcheck-offsite-daemon-$$"
CHECK_CONTAINERS+=("$daemon")
slot=$(TZ=America/Sao_Paulo date -d "@$(($(date +%s) + 6 * 3600))" +%H:%M)
docker run -d --name "$daemon" --init --network "$NET" --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges:true \
  --health-cmd healthcheck.sh --health-interval 2s --health-retries 1 --health-start-period 1s \
  -e PGHOST=db -e PGUSER=hubcheck -e PGPASSWORD="$PGPASS" -e PGDATABASE=app \
  -e BACKUP_TIME="$slot" -e BACKUP_TICK_SECONDS=1 -e BACKUP_RETRY_SECONDS=3 \
  -e BACKUP_OFFSITE_REMOTE=offsite:/offsite/hub-backups -e BACKUP_AGE_RECIPIENT="$recipient" \
  -v "$dir:/backups" -v "$daemon_conf:/run/secrets/rclone.conf:ro" -v "$remote:/offsite" "$BACKUP_IMAGE" >/dev/null
offsite_daemon_has_dump() { [[ $(dump_count "$dir") -eq 1 ]]; }
wait_for "o backup local da partida" 30 offsite_daemon_has_dump
check_ok "com a configuração do rclone ainda sem o remote, o backup local acontece normalmente"
is_unhealthy() { [[ $(docker inspect -f '{{.State.Health.Status}}' "$daemon") == unhealthy ]]; }
wait_for "o serviço ficar unhealthy" 30 is_unhealthy
check_ok "e o contêiner fica unhealthy por causa da cópia externa"
read_daemon_log
expect_log 'cópia externa FALHOU' "falha da cópia externa no log do serviço"
# The remote gets created in the config file the container already has mounted
printf '[offsite]\ntype = local\n' >"$daemon_conf"
has_sent_file() { [[ -n $(find "$remote" -name 'hub-*.dump.age' 2>/dev/null) ]]; }
wait_for "o daemon refazer o envio pendente" 40 has_sent_file
check_ok "criado o remote, o daemon refaz o envio pendente sozinho"
expect_equal "$(dump_count "$dir")" 1 "sem fazer outro backup (era só o envio que estava pendente)"
offsite_daemon_healthy() { [[ $(docker inspect -f '{{.State.Health.Status}}' "$daemon") == healthy ]]; }
wait_for "o serviço voltar a ficar saudável" 30 offsite_daemon_healthy
check_ok "e o contêiner volta a ficar healthy"
docker restart "$daemon" >/dev/null
sleep 6
expect_equal "$(find "$remote" -name 'hub-*.dump.age' | wc -l | tr -d ' ')" 1 "reiniciar o contêiner não reenvia o que já foi enviado"
docker stop "$daemon" >/dev/null
