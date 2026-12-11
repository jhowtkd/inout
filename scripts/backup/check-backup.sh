#!/usr/bin/env bash
# Proves how the backup service behaves, against a throwaway Postgres 17 and the production backup image:
# the dump, its name and mode, the São Paulo schedule, the retention, a failing run that must not cost an old backup,
# a truncated archive, one backup at a time, invalid settings, the health check and the daemon.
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
# The health check on a backups directory, log in $WORK/last.log
health() { # <backups dir> [docker flags...]
  local dir=$1
  shift
  in_image -v "$dir:/backups:ro" "$@" -- healthcheck.sh >"$WORK/last.log" 2>&1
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
in_image -v "$dir:/backups:ro" -- pg_restore --list "/backups/$name" | grep -q 'TABLE DATA public notes' \
  || check_fail "pg_restore --list não enxerga a tabela notes no backup"
check_ok "o arquivo é um dump legível (pg_restore --list vê a tabela e os dados)"
expect_equal "$(partial_count "$dir")" 0 "não sobra arquivo parcial"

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
docker run -d --name "$daemon" --init --network "$NET" --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges:true \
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
started=$(date +%s)
docker stop "$daemon" >/dev/null
elapsed=$(($(date +%s) - started))
((elapsed <= 3)) || check_fail "docker stop levou ${elapsed}s"
check_ok "docker stop leva ${elapsed}s (o laço atende o sinal na hora)"
expect_equal "$(docker inspect -f '{{.State.ExitCode}}' "$daemon")" 0 "e sai com status 0"
docker logs "$daemon" 2>&1 | grep -q 'parada solicitada' || check_fail "o log não registra a parada"
check_ok "registrando a parada no log"
