#!/usr/bin/env bash
# Proves that a backup restores. Against a throwaway Postgres 17 (never a real database), it
#   1. creates the schema with the project's migrations and fills it with the project's own seed (fictitious data);
#   2. backs it up with the production backup service (backup.sh once) and restores the file into a second, new
#      database with restore.sh;
#   3. compares every table of the two databases: the row counts, and an md5 of the content of every row;
#   4. checks that the comparison can fail (a deleted row and an altered value must both show up);
#   5. exercises the refusals of restore.sh and the --overwrite-live swap: a restore that fails, a process killed in the
#      middle of the restore and a swap that fails must all leave the database in use as it was.
# Needs Docker, Node and the project's dependencies (pnpm install). Run it from anywhere: scripts/backup/check-restore.sh
set -euo pipefail

# shellcheck source=check-lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/check-lib.sh"

[[ -d $CHECK_ROOT/node_modules ]] || check_fail "faltam as dependências do projeto: rode pnpm install (o seed e a migração vêm delas)"
command -v pnpm >/dev/null || check_fail "pnpm não encontrado"

check_init
start_postgres
source_db=hub_check_source
restored_db=hub_check_restored

check_section "banco de origem: migrações e seed do projeto, num Postgres descartável"
sql_db postgres "create database $source_db"
# env -i: the project's tooling gets only the connection to the throwaway server, whatever PG* the shell has
run_project() { (cd "$CHECK_ROOT" && env -i PATH="$PATH" HOME="${HOME:-/tmp}" PGHOST=127.0.0.1 PGPORT="$DB_PORT" PGUSER=hubcheck PGPASSWORD="$PGPASS" PGDATABASE="$source_db" pnpm --silent "$@"); }
run_project db:migrate >"$WORK/last.log" 2>&1 || {
  cat "$WORK/last.log" >&2
  check_fail "pnpm db:migrate falhou"
}
run_project db:seed >"$WORK/last.log" 2>&1 || {
  cat "$WORK/last.log" >&2
  check_fail "pnpm db:seed falhou"
}
check_ok "migrações e seed aplicados em $source_db"

counts_of() { in_image -- table-counts.sh "$1" --checksums; } # <database>
source_fingerprint=$(counts_of "$source_db")
table_count=$(wc -l <<<"$source_fingerprint" | tr -d ' ')
row_total=$(awk -F'\t' '{ total += $2 } END { print total + 0 }' <<<"$source_fingerprint")
((table_count >= 10)) || check_fail "esperava ao menos 10 tabelas no banco migrado, achei $table_count"
grep -Eq '^public\.clients	[1-9][0-9]*	' <<<"$source_fingerprint" || check_fail "o seed não criou clientes: a prova compararia tabelas vazias"
grep -Eq '^public\.tasks	[1-9][0-9]*	' <<<"$source_fingerprint" || check_fail "o seed não criou tarefas: a prova compararia tabelas vazias"
grep -q '^drizzle\.__drizzle_migrations	' <<<"$source_fingerprint" || check_fail "a tabela de migrações do drizzle não entrou na comparação"
check_ok "$table_count tabelas e $row_total linhas na origem (clientes e tarefas do seed incluídos, e o controle de migrações)"

check_section "backup com o código de produção e restauração em um banco novo"
backups=$WORK/backups
mkdir -m 700 "$backups"
status=0
in_image -e PGDATABASE="$source_db" -v "$backups:/backups" -- backup.sh once >"$WORK/last.log" 2>&1 || status=$?
expect_status 0 "$status" "backup.sh once faz o backup do banco semeado"
dump=$(find "$backups" -maxdepth 1 -name 'hub-*.dump')
[[ -n $dump ]] || check_fail "o backup não gravou arquivo"
dump_name=$(basename "$dump")
check_ok "arquivo $dump_name ($(stat -c %s "$dump") bytes, modo $(stat -c %a "$dump"))"

status=0
in_image -e PGDATABASE="$source_db" -v "$backups:/backups:ro" -- restore.sh "/backups/$dump_name" "$restored_db" >"$WORK/last.log" 2>&1 || status=$?
expect_status 0 "$status" "restore.sh restaura em $restored_db"
expect_log 'public\.clients +[1-9]' "e imprime a contagem de linhas das tabelas"
expect_log "$table_count tabelas, $row_total linhas" "o total impresso é o da origem"

check_section "comparação de todas as tabelas"
restored_fingerprint=$(counts_of "$restored_db")
if [[ $source_fingerprint == "$restored_fingerprint" ]]; then
  check_ok "contagens e md5 iguais nas $table_count tabelas ($row_total linhas)"
else
  diff <(echo "$source_fingerprint") <(echo "$restored_fingerprint") >&2 || true
  check_fail "a restauração difere da origem (diferenças acima)"
fi
expect_equal "$(counts_of "$source_db")" "$source_fingerprint" "a origem continua intacta depois da restauração"

check_section "a comparação sabe falhar (controle negativo)"
sql_db "$restored_db" "delete from task_events where id = (select id from task_events limit 1)" >/dev/null
[[ $(counts_of "$restored_db") != "$source_fingerprint" ]] || check_fail "apagar uma linha não mudou a impressão digital"
check_ok "uma linha apagada aparece na comparação"
sql_db postgres "drop database $restored_db" >/dev/null
sql_db postgres "create database $restored_db template $source_db" >/dev/null
sql_db "$restored_db" "update clients set name = name || ' x' where id = (select id from clients limit 1)" >/dev/null
[[ $(counts_of "$restored_db") != "$source_fingerprint" ]] || check_fail "alterar um valor não mudou a impressão digital"
diff <(echo "$source_fingerprint" | cut -f1,2) <(counts_of "$restored_db" | cut -f1,2) >/dev/null || check_fail "o controle esperava contagens iguais com conteúdo diferente"
check_ok "um valor alterado (mesmas contagens) aparece pelo md5"
sql_db postgres "drop database $restored_db" >/dev/null

check_section "restore.sh: recusas (nada é alterado)"
restore() { # <args...>: restore.sh against the source database as the one in use, from the backup directory
  in_image -e PGDATABASE="$source_db" -v "$backups:/backups:ro" -i -- restore.sh "$@" >"$WORK/last.log" 2>&1
}
status=0
restore "/backups/$dump_name" "$source_db" </dev/null || status=$?
expect_status 1 "$status" "restaurar sobre o banco em uso sem a flag é recusado"
expect_log 'é o banco em uso' "e o log manda usar --overwrite-live"
sql_db postgres "create database hub_ja_existe" >/dev/null
status=0
restore "/backups/$dump_name" hub_ja_existe </dev/null || status=$?
expect_status 1 "$status" "restaurar num banco que já existe é recusado"
expect_log 'já existe' "e o log explica"
expect_equal "$(sql_db hub_ja_existe "select count(*) from information_schema.tables where table_schema = 'public'")" 0 "o banco que já existia ficou vazio, como estava"
for bad in 'Hub-Teste' 'x; drop database app' '1abc' 'postgres' 'template1' ''; do
  status=0
  restore "/backups/$dump_name" "$bad" </dev/null || status=$?
  expect_status 1 "$status" "nome de banco inválido ('$bad') é recusado"
done
printf 'isto não é um dump\n' >"$backups/lixo.dump"
status=0
restore /backups/lixo.dump hub_lixo </dev/null || status=$?
expect_status 1 "$status" "um arquivo que não é dump é recusado"
expect_log 'não é um dump válido' "e o log diz isso"
[[ $(sql_db postgres "select count(*) from pg_database where datname = 'hub_lixo'") == 0 ]] || check_fail "criou o banco hub_lixo apesar do arquivo inválido"
check_ok "sem criar banco algum"
printf 'age-encryption.org/v1\n-> X25519 AAAA\n' >"$backups/cifrado.dump"
status=0
restore /backups/cifrado.dump hub_cifrado </dev/null || status=$?
expect_status 1 "$status" "um arquivo cifrado com age é recusado com instrução"
expect_log 'cifrado com age' "dizendo para decifrar antes, com a chave privada"
expect_equal "$(sql_db postgres "select count(*) from pg_database where datname = 'hub_ja_existe'")" 1 "e o banco pré-existente segue lá"
sql_db postgres "drop database hub_ja_existe" >/dev/null

check_section "restore.sh --overwrite-live: confirmação, conexões e troca"
sql_db "$source_db" "delete from task_events" >/dev/null
live_after_damage=$(counts_of "$source_db")
[[ $live_after_damage != "$source_fingerprint" ]] || check_fail "o dano de teste não mudou o banco em uso"
status=0
restore --overwrite-live "/backups/$dump_name" "$source_db" <<<"outro-nome" || status=$?
expect_status 1 "$status" "confirmação errada cancela"
expect_log 'confirmação diferente' "e diz que nada foi alterado"
expect_equal "$(counts_of "$source_db")" "$live_after_damage" "o banco em uso ficou como estava"
status=0
restore --overwrite-live "/backups/$dump_name" hub_check_outro <<<"hub_check_outro" || status=$?
expect_status 1 "$status" "--overwrite-live com outro nome que não é o banco em uso é recusado"

# An open session on the live database must stop the swap: web and worker have to be down first
docker exec -d "$DB_CONTAINER" sh -c "psql -U hubcheck -d $source_db -c 'select pg_sleep(120)' >/dev/null 2>&1" || check_fail "não consegui abrir a sessão de teste"
session_open() { [[ $(sql_db postgres "select count(*) from pg_stat_activity where datname = '$source_db' and state = 'active' and query like '%pg_sleep%'") -ge 1 ]]; }
wait_for "a sessão aberta no banco em uso" 20 session_open
status=0
restore --overwrite-live "/backups/$dump_name" "$source_db" <<<"$source_db" || status=$?
expect_status 1 "$status" "com conexão aberta no banco em uso, a troca é recusada"
expect_log 'conexão\(ões\) abertas' "e manda parar web e worker"
expect_equal "$(counts_of "$source_db")" "$live_after_damage" "e nada foi alterado"
sql_db postgres "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$source_db' and query like '%pg_sleep%'" >/dev/null
no_sessions() { [[ $(sql_db postgres "select count(*) from pg_stat_activity where datname = '$source_db'") -eq 0 ]]; }
wait_for "a sessão de teste encerrar" 20 no_sessions

# --overwrite-live restores into a temporary database first (<name>_novo_<stamp>), checks it, and only then renames, in
# ONE transaction, the database in use to <name>_antes_<stamp> and the temporary one to the name in use. Whatever goes
# wrong before the swap must leave the database in use exactly as it was. The stubs below stand in for pg_restore.
count_dbs() { sql_db postgres "select count(*) from pg_database where datname like '$1'"; } # <LIKE pattern>
stub_path=/stub:/opt/hub-backup:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
new_stub() { # <name>; the body of the stub (what it does instead of the actual restore) comes on stdin
  mkdir "$WORK/stub-$1"
  {
    # Reading an archive (--list) always goes to the real pg_restore; so does everything after the first PATH cut
    # shellcheck disable=SC2016  # single quotes on purpose: $* and $@ belong to the stub being written
    printf '#!/bin/sh\ncase " $* " in *" --list "*) PATH=${PATH#/stub:} exec pg_restore "$@" ;; esac\nPATH=${PATH#/stub:}\n'
    cat
  } >"$WORK/stub-$1/pg_restore"
  chmod +x "$WORK/stub-$1/pg_restore"
}
with_stub() { # <name> <docker flags...> -- <restore.sh args...>: confirms with the name of the database in use
  local name=$1
  shift
  local flags=()
  while (($#)) && [[ $1 != -- ]]; do
    flags+=("$1")
    shift
  done
  shift
  in_image -e PGDATABASE="$source_db" -v "$backups:/backups:ro" -v "$WORK/stub-$name:/stub:ro" -e PATH="$stub_path" "${flags[@]}" \
    -i -- restore.sh "$@" <<<"$source_db"
}

new_stub fail <<'EOF'
echo "falha simulada do pg_restore" >&2
exit 1
EOF
status=0
with_stub fail -- --overwrite-live "/backups/$dump_name" "$source_db" >"$WORK/last.log" 2>&1 || status=$?
expect_status 1 "$status" "se a restauração falha, o comando falha"
expect_log 'não foi tocado' "e diz que o banco em uso não foi tocado"
expect_equal "$(counts_of "$source_db")" "$live_after_damage" "o banco em uso está exatamente como estava"
expect_equal "$(count_dbs "${source_db}_antes_%")" 0 "sem banco 'antes': o atual nunca foi renomeado"
expect_equal "$(count_dbs "${source_db}_novo_%")" 0 "e o banco temporário foi apagado"

# The process dies in the middle of the restore (a killed container: out of memory, a lost SSH session, a reboot). The
# stub reports that it started and never ends, like a pg_restore of a big database
mkdir -m 700 "$WORK/marker"
new_stub hang <<'EOF'
echo started >/marker/started
exec sleep 600
EOF
killed="hubcheck-restore-killed-$$"
CHECK_CONTAINERS+=("$killed")
with_stub hang --name "$killed" -v "$WORK/marker:/marker" -- --overwrite-live "/backups/$dump_name" "$source_db" >"$WORK/last.log" 2>&1 &
restore_pid=$!
restore_started() { [[ -e $WORK/marker/started ]]; }
wait_for "o restore.sh chegar ao pg_restore" 60 restore_started
docker kill "$killed" >/dev/null
status=0
wait "$restore_pid" || status=$?
expect_status 137 "$status" "o processo é morto no meio do pg_restore (SIGKILL)"
expect_equal "$(counts_of "$source_db")" "$live_after_damage" "o banco em uso continua com os dados antigos (contagens e md5)"
expect_equal "$(count_dbs "${source_db}_antes_%")" 0 "o banco atual nunca foi renomeado: não há banco 'antes'"
expect_equal "$(count_dbs "${source_db}_novo_%")" 1 "só sobra o banco temporário da restauração morta (o script não teve como apagá-lo)"

# The swap itself is atomic: a session open on the temporary database makes the second rename fail, and the first one
# (the database in use to <name>_antes_) must not stay done. The stub restores for real, then leaves that session open
new_stub hold <<'EOF'
pg_restore "$@" || exit $?
db=
while [ $# -gt 0 ]; do [ "$1" = --dbname ] && db=$2; shift; done
psql -X -qAt -d "$db" -c 'select pg_sleep(300)' >/dev/null 2>&1 &
sleep 1
EOF
status=0
with_stub hold -- --overwrite-live "/backups/$dump_name" "$source_db" >"$WORK/last.log" 2>&1 || status=$?
expect_status 1 "$status" "se a troca dos nomes falha, o comando falha"
expect_log 'troca dos nomes falhou' "e diz que a troca falhou"
expect_log 'restauração interrompida' "e a execução avisa do banco temporário que a restauração morta deixou"
expect_equal "$(counts_of "$source_db")" "$live_after_damage" "o banco em uso continua com os dados antigos: o primeiro nome não ficou trocado (uma transação só)"
expect_equal "$(count_dbs "${source_db}_antes_%")" 0 "sem banco 'antes'"
expect_equal "$(count_dbs "${source_db}_novo_%")" 1 "o temporário desta tentativa foi apagado; segue só o da restauração morta"
leftover=$(sql_db postgres "select datname from pg_database where datname like '${source_db}_novo_%'")
sql_db postgres "drop database \"$leftover\"" >/dev/null
expect_equal "$(count_dbs "${source_db}_novo_%")" 0 "o operador apaga o que sobrou, como o aviso manda"

# A valid archive of a database with no table (the empty first backup of a fresh deploy, say) is looked at and refused
sql_db postgres "create database hub_check_vazio" >/dev/null
in_image -e PGDATABASE=hub_check_vazio -v "$backups:/backups" -- pg_dump --format=custom --file=/backups/vazio.dump >/dev/null 2>&1 \
  || check_fail "não consegui gerar o dump do banco vazio"
sql_db postgres "drop database hub_check_vazio" >/dev/null
status=0
restore --overwrite-live /backups/vazio.dump "$source_db" <<<"$source_db" || status=$?
expect_status 1 "$status" "um backup sem nenhuma tabela é recusado, mesmo sendo um dump válido"
expect_log 'nenhuma tabela' "e o log diz isso"
expect_equal "$(counts_of "$source_db")" "$live_after_damage" "o banco em uso continua com os dados antigos"
expect_equal "$(count_dbs "${source_db}_antes_%")" 0 "sem banco 'antes'"
expect_equal "$(count_dbs "${source_db}_novo_%")" 0 "e o temporário foi apagado"

# Only the admin database sees the simulated activity. Always undo the override, even on a failed assertion.
(
  trap 'sql_db postgres "alter database postgres reset search_path;
    drop view if exists simulated.pg_stat_activity; drop schema if exists simulated"' EXIT
  sql_db postgres "create schema simulated;
    create view simulated.pg_stat_activity as
      select datname, pid from pg_catalog.pg_stat_activity;
    alter database postgres set search_path = simulated, pg_catalog"

  # Without backend_type the session query must fail, not assume zero connections.
  status=0
  restore --overwrite-live "/backups/$dump_name" "$source_db" <<<"$source_db" || status=$?
  expect_status 1 "$status" "se a consulta de sessões falha, a troca é recusada"
  expect_log 'não consegui conferir as conexões abertas' "o log explica a falha na consulta"
  expect_equal "$(counts_of "$source_db")" "$live_after_damage" "a falha na consulta deixa o banco em uso intacto"

  sql_db postgres "create or replace view simulated.pg_stat_activity as
    select datname, pid, backend_type from pg_catalog.pg_stat_activity
    union all select '$source_db', -1, null"
  status=0
  restore --overwrite-live "/backups/$dump_name" "$source_db" <<<"$source_db" || status=$?
  expect_status 1 "$status" "com backend_type nulo, a troca é recusada"
  expect_log '1 conexão\(ões\) abertas' "a sessão de tipo desconhecido conta como conexão aberta"
  expect_equal "$(counts_of "$source_db")" "$live_after_damage" "a sessão de tipo desconhecido preserva o banco em uso"

  # Replace the unknown session with one worker for the entire swap instead of racing the scheduler.
  sql_db postgres "create or replace view simulated.pg_stat_activity as
    select datname, pid, backend_type from pg_catalog.pg_stat_activity
    union all select '$source_db', -1, 'autovacuum worker'"
  expect_equal "$(sql_db postgres "select backend_type from pg_stat_activity where datname = '$source_db'")" \
    "autovacuum worker" "só o autovacuum simulado aparece no banco em uso"
  status=0
  restore --overwrite-live "/backups/$dump_name" "$source_db" <<<"$source_db" || status=$?
  expect_status 0 "$status" "com apenas um autovacuum worker, a troca acontece"
  echo "$PASSED" >"$WORK/passed"
)
read -r PASSED <"$WORK/passed"
expect_equal "$(counts_of "$source_db")" "$source_fingerprint" "o banco em uso voltou a ser idêntico ao do backup (contagens e md5)"
previous=$(sql_db postgres "select datname from pg_database where datname like '${source_db}_antes_%'")
[[ -n $previous ]] || check_fail "o banco antigo não foi preservado"
expect_equal "$(counts_of "$previous")" "$live_after_damage" "o banco antigo foi preservado, com os dados que tinha antes da troca"
expect_equal "$(count_dbs "${source_db}_novo_%")" 0 "o banco temporário virou o banco em uso: nenhum sobra"
expect_log "DROP DATABASE \"$previous\"" "e o log diz como apagá-lo"

check_section "troca de servidor (seção 11 do roteiro): o antigo para de gravar antes do backup que se leva, e o que se leva é o arquivo que o backup final informou"
# The old server is $source_db, and its web and worker are a writer: a row every 0.1 s, each one acknowledged in a file
# only after it was committed (that is what a person who saw "saved" can count on). The new server is another database
# that a backup is restored into with --overwrite-live, as in the guide. "Switching the DNS" is the moment people start
# reading the new one: every acknowledged row has to be there.
sql_db "$source_db" "create table gravacoes (id serial primary key, quando timestamptz not null default now())" >/dev/null
sql_db postgres "create database hub_check_nova_errada" >/dev/null
sql_db postgres "create database hub_check_nova_data" >/dev/null
sql_db postgres "create database hub_check_nova" >/dev/null
mkdir -m 700 "$WORK/ack"
writer="hubcheck-writer-$$"
CHECK_CONTAINERS+=("$writer")
start_writer() {
  : >"$WORK/ack/ack.txt"
  # shellcheck disable=SC2016  # single quotes on purpose: the loop runs inside the container
  docker run -d --name "$writer" --network "$NET" --user "$(id -u):$(id -g)" -v "$WORK/ack:/ack" \
    -e PGHOST=db -e PGUSER=hubcheck -e PGPASSWORD="$PGPASS" -e PGDATABASE="$source_db" "$BACKUP_IMAGE" \
    sh -c 'while true; do id=$(psql -X -qAt -c "insert into gravacoes default values returning id") && echo "$id" >>/ack/ack.txt; sleep 0.1; done' >/dev/null
}
stop_writer() { docker rm -f "$writer" >/dev/null; } # what `docker compose stop web worker` does to the old server
acked_count() { wc -l <"$WORK/ack/ack.txt" | tr -d ' '; }
enough_writes() { [[ $(acked_count) -ge $1 ]]; }
missing_in() { comm -23 <(sort "$WORK/ack/ack.txt") <(sql_db "$1" "select id from gravacoes" | sort); } # <database>: acknowledged rows it lacks
# What step 1 of the guide does: ARQUIVO=$(docker compose exec -T backup backup.sh once --print-name). The name of the file
# THIS run wrote is on stdout and the log is on stderr; the exit status is the backup's
final_backup() {
  in_image -e PGDATABASE="$source_db" -v "$backups:/backups" -- backup.sh once --print-name 2>"$WORK/last.log"
}
restore_on_new() { # <new server's database> <dump>
  in_image -e PGDATABASE="$1" -v "$backups:/backups:ro" -i -- restore.sh --overwrite-live "/backups/$2" "$1" <<<"$1" >"$WORK/last.log" 2>&1
}

# The old script of the guide: the latest backup is restored on the new server while the old one is still taking writes
start_writer
wait_for "o servidor antigo gravar" 30 enough_writes 5
sleep 1
status=0
stale_dump=$(final_backup) || status=$?
expect_status 0 "$status" "o backup de sempre (o 'mais recente'), com o servidor antigo no ar"
written_at_backup=$(acked_count)
wait_for "o antigo seguir gravando depois do backup" 30 enough_writes $((written_at_backup + 10))
status=0
restore_on_new hub_check_nova_errada "$stale_dump" || status=$?
expect_status 0 "$status" "o backup mais recente é restaurado na nova"
lost=$(missing_in hub_check_nova_errada | wc -l | tr -d ' ')
((lost > 0)) || check_fail "o roteiro antigo deveria perder linhas e não perdeu nenhuma: a prova não distingue o procedimento certo do errado"
check_ok "controle negativo: com o antigo ainda gravando, $lost linhas já confirmadas ao usuário não existem na nova (o defeito do roteiro antigo)"
stop_writer

# The corrected order: stop web and worker of the old server, final backup, restore it on the new one, and only then the DNS
start_writer
wait_for "o servidor antigo voltar a gravar" 30 enough_writes 10
stop_writer
sleep 1 # the name of a dump has a one-second resolution
status=0
final_dump=$(final_backup) || status=$?
expect_status 0 "$status" "passo 1: com web e worker parados, o backup final"
[[ $final_dump =~ ^hub-[0-9]{8}-[0-9]{6}\.dump$ && -s $backups/$final_dump ]] || check_fail "o nome que o backup final informou ('$final_dump') não é o de um arquivo gravado"
[[ $final_dump != "$stale_dump" ]] || check_fail "o backup final não gerou um arquivo novo"
check_ok "o backup final informou o nome do arquivo que gravou: $final_dump"

# The trap of the old guide: it carried "the newest file by modification time". An older dump can have a newer mtime than the
# final backup (a copy restored from elsewhere, a touch, a sync), and then that listing names the WRONG file. Here the dump
# from before the old server stopped gets the newest mtime of the directory
touch "$backups/$stale_dump"
expect_equal "$(newest_by_mtime "$backups")" "$stale_dump" "a armadilha está armada: o arquivo mais novo por data de modificação é o dump de ANTES do backup final"
status=0
restore_on_new hub_check_nova_data "$(newest_by_mtime "$backups")" || status=$?
expect_status 0 "$status" "o roteiro antigo (levar o mais novo por data) restaura sem erro algum"
lost_by_date=$(missing_in hub_check_nova_data | wc -l | tr -d ' ')
((lost_by_date > 0)) || check_fail "levar o mais novo por data deveria perder linhas e não perdeu: a prova não distingue o arquivo certo do errado"
check_ok "controle negativo: o mais novo por data é o dump errado, e faltam $lost_by_date linhas já confirmadas ao usuário na nova"

status=0
restore_on_new hub_check_nova "$final_dump" || status=$?
expect_status 0 "$status" "passos 2 e 3: o arquivo que o backup final informou é restaurado na nova"
expect_equal "$(missing_in hub_check_nova | wc -l | tr -d ' ')" 0 "nenhuma linha confirmada ao usuário falta na nova ($(acked_count) confirmadas), mesmo com o dump errado mais novo por data"
expect_equal "$(counts_of hub_check_nova)" "$(counts_of "$source_db")" "e a nova é idêntica à antiga: contagens e md5 de todas as tabelas"
