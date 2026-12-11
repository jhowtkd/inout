#!/usr/bin/env bash
# Proves that a backup restores. Against a throwaway Postgres 17 (never a real database), it
#   1. creates the schema with the project's migrations and fills it with the project's own seed (fictitious data);
#   2. backs it up with the production backup service (backup.sh once) and restores the file into a second, new
#      database with restore.sh;
#   3. compares every table of the two databases: the row counts, and an md5 of the content of every row;
#   4. checks that the comparison can fail (a deleted row and an altered value must both show up);
#   5. exercises the refusals of restore.sh and the --overwrite-live swap, including the rollback.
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

# A restore that fails after the swap must give the original database its name back
mkdir "$WORK/stub"
cat >"$WORK/stub/pg_restore" <<'EOF'
#!/bin/sh
# Reads archives like the real one but fails the actual restore
case " $* " in *" --list "*) PATH=${PATH#/stub:} exec pg_restore "$@" ;; esac
echo "falha simulada do pg_restore" >&2
exit 1
EOF
chmod +x "$WORK/stub/pg_restore"
status=0
in_image -e PGDATABASE="$source_db" -v "$backups:/backups:ro" -v "$WORK/stub:/stub:ro" -e PATH=/stub:/opt/hub-backup:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
  -i -- restore.sh --overwrite-live "/backups/$dump_name" "$source_db" <<<"$source_db" >"$WORK/last.log" 2>&1 || status=$?
expect_status 1 "$status" "se a restauração falha depois da troca, o comando falha"
expect_log 'voltou a se chamar' "e diz que o banco original recuperou o nome"
expect_equal "$(counts_of "$source_db")" "$live_after_damage" "o banco em uso está exatamente como estava (rollback)"
expect_equal "$(sql_db postgres "select count(*) from pg_database where datname like '${source_db}_antes_%'")" 0 "sem banco 'antes' sobrando"

status=0
restore --overwrite-live "/backups/$dump_name" "$source_db" <<<"$source_db" || status=$?
expect_status 0 "$status" "com a confirmação certa e sem conexões, a troca acontece"
expect_equal "$(counts_of "$source_db")" "$source_fingerprint" "o banco em uso voltou a ser idêntico ao do backup (contagens e md5)"
previous=$(sql_db postgres "select datname from pg_database where datname like '${source_db}_antes_%'")
[[ -n $previous ]] || check_fail "o banco antigo não foi preservado"
expect_equal "$(counts_of "$previous")" "$live_after_damage" "o banco antigo foi preservado, com os dados que tinha antes da troca"
expect_log "DROP DATABASE \"$previous\"" "e o log diz como apagá-lo"
