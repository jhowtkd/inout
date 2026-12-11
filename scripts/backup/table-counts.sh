#!/usr/bin/env bash
# One line per user table of a database, sorted by name: "schema.table<TAB>rows".
#   table-counts.sh BANCO               the exact row count of every table (count(*), never an estimate)
#   table-counts.sh BANCO --checksums   adds a third column, the md5 of every row of the table (in a fixed order)
# Two databases that print the same lines hold the same data. restore.sh shows the counts after a restore and
# check-restore.sh compares the counts and the checksums of the database it backed up against the one it restored.
# The connection comes from PGHOST, PGUSER and PGPASSWORD, like every backup script.
set -euo pipefail

database=${1:-}
mode=${2:-}
[[ $database =~ ^[a-z_][a-z0-9_]{0,62}$ ]] || {
  echo "Uso: table-counts.sh BANCO [--checksums]  (BANCO: minúsculas, números e _)" >&2
  exit 2
}
[[ -z $mode || $mode == --checksums ]] || {
  echo "Uso: table-counts.sh BANCO [--checksums]" >&2
  exit 2
}

psql_db() { psql --no-psqlrc -X -qAt -v ON_ERROR_STOP=1 -F $'\t' -d "$database" "$@"; }

# The quoted name goes into the query, the plain name into the label: a table named with odd characters still counts
tables=$(psql_db -c "select format('%I.%I', schemaname, tablename), schemaname || '.' || tablename
  from pg_tables where schemaname not in ('pg_catalog', 'information_schema') order by schemaname, tablename")

while IFS=$'\t' read -r quoted label; do
  [[ -n $quoted ]] || continue
  if [[ $mode == --checksums ]]; then
    row=$(psql_db -c "select count(*), md5(coalesce(string_agg(t::text, E'\n' order by t::text), '')) from $quoted t")
  else
    row=$(psql_db -c "select count(*) from $quoted")
  fi
  printf '%s\t%s\n' "$label" "$row"
done <<<"$tables"
