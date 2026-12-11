#!/usr/bin/env bash
# Restores a backup made by backup.sh (a pg_dump --format=custom file) into a NEW database and prints the row counts of
# its tables. The database in use is not touched.
#
#   restore.sh ARQUIVO.dump BANCO_NOVO
#   restore.sh --overwrite-live ARQUIVO.dump BANCO_EM_USO
#
# --overwrite-live puts the backup in place of the database in use ($PGDATABASE), after a typed confirmation and only
# with web and worker stopped. It never drops anything: the current database is renamed to BANCO_antes_AAAAMMDDHHMMSS
# and stays there until you drop it, and if the restore fails it is renamed back.
set -uo pipefail

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

usage() {
  cat >&2 <<'EOF'
Uso:
  restore.sh ARQUIVO.dump BANCO_NOVO
      Restaura o backup num banco NOVO (o nome não pode existir) e mostra a contagem de linhas das tabelas.
      O banco em uso não é tocado.
  restore.sh --overwrite-live ARQUIVO.dump BANCO_EM_USO
      Troca o banco em uso pelo conteúdo do backup. Exige web e worker parados e a confirmação digitada.
      O banco atual não é apagado: vira BANCO_EM_USO_antes_AAAAMMDDHHMMSS.

A conexão vem de PGHOST, PGUSER, PGPASSWORD e PGDATABASE (o banco em uso), como nos outros scripts de backup.
BANCO: letras minúsculas, números e _, até 40 caracteres.
EOF
  exit 2
}

overwrite=0
args=()
for arg in "$@"; do
  case "$arg" in
    --overwrite-live) overwrite=1 ;;
    -h | --help) usage ;;
    -*) die "opção desconhecida: $arg (veja restore.sh --help)" ;;
    *) args+=("$arg") ;;
  esac
done
((${#args[@]} == 2)) || usage
file=${args[0]}
target=${args[1]}

[[ -n ${PGHOST:-} && -n ${PGUSER:-} && -n ${PGDATABASE:-} ]] || die "PGHOST, PGUSER e PGDATABASE precisam estar definidas"
[[ $target =~ ^[a-z_][a-z0-9_]{0,39}$ ]] || die "nome de banco inválido ('$target'): use letras minúsculas, números e _, até 40 caracteres"
case "$target" in
  postgres | template0 | template1) die "'$target' é um banco do próprio Postgres e não pode ser alvo da restauração" ;;
esac

[[ -f $file && -r $file ]] || die "não consigo ler o arquivo de backup: $file"
# (a real dump starts with binary bytes, NUL included, which a bash command substitution would warn about)
if [[ $file == *.age ]] || [[ $(head -c 21 "$file" 2>/dev/null | tr -d '\000') == "age-encryption.org/v1" ]]; then
  die "$(basename "$file") está cifrado com age. Decifre antes, com a chave PRIVADA (que não fica no servidor): age -d -i chave.key -o hub.dump $(basename "$file")"
fi
pg_restore --list "$file" >/dev/null 2>&1 \
  || die "$(basename "$file") não é um dump válido do pg_dump --format=custom (truncado, vazio ou de outro tipo); nada foi alterado"

admin_sql() { psql --no-psqlrc -X -qAt -v ON_ERROR_STOP=1 -d postgres -c "$1"; }
db_exists() { [[ $(admin_sql "select 1 from pg_database where datname = '$1'") == 1 ]]; }
create_db() { admin_sql "create database \"$1\" template template0 encoding 'UTF8'" >/dev/null; }
drop_db() { admin_sql "drop database if exists \"$1\"" >/dev/null; }

admin_sql "select 1" >/dev/null 2>&1 || die "não consegui conectar ao Postgres em $PGHOST como $PGUSER (confira PGHOST, PGUSER e PGPASSWORD)"

# One transaction: it either restores everything or leaves the new database empty. Owners and grants are not carried
# over, so the dump also restores on a server whose roles are named differently.
restore_into() { pg_restore --no-owner --no-acl --single-transaction --exit-on-error --dbname "$1" "$file"; }

print_counts() { # <database>
  local counts
  counts=$("$(dirname "${BASH_SOURCE[0]}")/table-counts.sh" "$1") || die "não consegui contar as linhas de $1"
  echo
  echo "Linhas por tabela em $1:"
  awk -F'\t' '{ printf "  %-40s %10d\n", $1, $2; tables += 1; total += $2 } END { printf "  %d tabelas, %d linhas\n", tables, total }' <<<"$counts"
  echo
}

restore_new() {
  [[ $target != "$PGDATABASE" ]] \
    || die "'$target' é o banco em uso. Para restaurar por cima dele use --overwrite-live (e pare web e worker antes); nada foi alterado"
  db_exists "$target" && die "o banco '$target' já existe; escolha um nome novo (nada foi alterado)"

  log "restore: criando o banco $target"
  create_db "$target" || die "não consegui criar o banco $target"
  log "restore: restaurando $(basename "$file") em $target"
  if ! restore_into "$target"; then
    drop_db "$target"
    die "a restauração falhou; o banco $target foi apagado e o banco em uso ($PGDATABASE) não foi tocado"
  fi
  print_counts "$target"
  log "restore: concluído. O banco em uso ($PGDATABASE) não foi tocado; o restaurado está em $target"
}

restore_over_live() {
  [[ $target == "$PGDATABASE" ]] || die "--overwrite-live só vale para o banco em uso ($PGDATABASE), não para '$target'; nada foi alterado"
  db_exists "$target" || die "o banco em uso ($target) não existe neste servidor; restaure num banco novo (sem --overwrite-live)"

  local sessions previous
  sessions=$(admin_sql "select count(*) from pg_stat_activity where datname = '$target' and pid <> pg_backend_pid()")
  ((sessions == 0)) \
    || die "há $sessions conexão(ões) abertas no banco $target. Pare a web e o worker antes (docker compose stop web worker) e tente de novo; nada foi alterado"
  previous="${target}_antes_$(date +%Y%m%d%H%M%S)"

  cat >&2 <<EOF

ATENÇÃO: isto troca o banco em uso ($target) pelo conteúdo de $(basename "$file").
  - O banco atual NÃO é apagado: vira "$previous" e fica para você conferir e apagar depois.
  - Se a restauração falhar, o nome original volta sozinho.
  - Os dados gravados depois desse backup deixam de aparecer na aplicação.

EOF
  local answer
  printf 'Digite o nome do banco (%s) para confirmar: ' "$target" >&2
  read -r answer || answer=""
  [[ $answer == "$target" ]] || die "confirmação diferente de '$target'; nada foi alterado"

  log "restore: renomeando $target para $previous"
  admin_sql "alter database \"$target\" rename to \"$previous\"" >/dev/null || die "não consegui renomear $target (há conexões abertas?); nada foi alterado"
  if ! create_db "$target"; then
    admin_sql "alter database \"$previous\" rename to \"$target\"" >/dev/null
    die "não consegui criar o banco novo; o banco original voltou a se chamar $target"
  fi
  log "restore: restaurando $(basename "$file") em $target"
  if ! restore_into "$target"; then
    drop_db "$target"
    admin_sql "alter database \"$previous\" rename to \"$target\"" >/dev/null
    die "a restauração falhou; o banco original voltou a se chamar $target e está como estava"
  fi
  print_counts "$target"
  log "restore: concluído. O banco antigo ficou como $previous; quando tiver certeza, apague com: DROP DATABASE \"$previous\";"
}

if ((overwrite)); then restore_over_live; else restore_new; fi
