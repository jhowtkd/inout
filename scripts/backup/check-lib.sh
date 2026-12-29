#!/usr/bin/env bash
# Helpers of the check-*.sh scripts. They prove how the backup behaves against a throwaway Postgres 17 and against the
# very image that production builds. Sourced, never executed; needs Docker and a Linux shell (GNU coreutils).
#
# These checks never read PGHOST, PGPASSWORD or any other PG* variable of the calling shell: the only database they can
# touch is the one they start themselves (random password, no port beyond the loopback), and they remove it on exit.

# shellcheck disable=SC2034  # the variables below are read by the check scripts that source this file
CHECK_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
# The server of the checks is the one production runs; check_init refuses to go on if the two ever drift apart
POSTGRES_IMAGE="${POSTGRES_IMAGE:-postgres:17.12-alpine}"
BACKUP_IMAGE="${BACKUP_IMAGE:-hub-backup:check}"
PASSED=0
CHECK_CONTAINERS=()

check_fail() {
  printf 'FALHA: %s\n' "$*" >&2
  exit 1
}
check_ok() {
  PASSED=$((PASSED + 1))
  printf '  ok: %s\n' "$*"
}
check_section() { printf '\n== %s\n' "$*"; }

expect_equal() { # <actual> <expected> <message>
  [[ $1 == "$2" ]] || check_fail "$3 (esperado '$2', veio '$1')"
  check_ok "$3"
}

# <expected status> <actual status> <message>; shows the last captured log when they differ
expect_status() {
  if [[ $2 != "$1" ]]; then
    [[ -f $WORK/last.log ]] && sed 's/^/    | /' "$WORK/last.log" >&2
    check_fail "$3 (status esperado $1, veio $2)"
  fi
  check_ok "$3"
}

expect_log() { # <regex> <message>: the last captured log must match
  grep -Eq -- "$1" "$WORK/last.log" || {
    sed 's/^/    | /' "$WORK/last.log" >&2
    check_fail "$2 (o log não tem /$1/)"
  }
  check_ok "$2"
}

log_contains_after() { # <line count> <literal message> in the last captured log
  MESSAGE="$2" awk -v start="$1" 'NR > start && index($0, ENVIRON["MESSAGE"]) { seen = 1 } END { exit !seen }' "$WORK/last.log"
}

check_cleanup() {
  local status=$?
  # -v: the Postgres image declares a VOLUME, and without -v every run would leave its data directory behind
  docker rm -fv "${DB_CONTAINER:-}" "${CHECK_CONTAINERS[@]}" >/dev/null 2>&1 || true
  docker network rm "${NET:-}" >/dev/null 2>&1 || true
  if [[ -n ${WORK:-} ]]; then
    chmod -R u+rwX "$WORK" 2>/dev/null || true
    rm -rf "$WORK"
  fi
  if ((status == 0)); then
    printf '\nOK: %d verificações\n' "$PASSED"
  else
    printf '\nverificação interrompida (status %d); contêineres e arquivos temporários foram removidos\n' "$status" >&2
  fi
}

check_init() {
  command -v docker >/dev/null || check_fail "docker não encontrado"
  grep -qF "image: $POSTGRES_IMAGE" "$CHECK_ROOT/docker-compose.prod.yml" \
    || check_fail "o Postgres da verificação ($POSTGRES_IMAGE) não é o fixado em docker-compose.prod.yml"
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/hub-check.XXXXXX")
  NET="hubcheck-$$"
  DB_CONTAINER="hubcheck-db-$$"
  PGPASS=$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')
  trap check_cleanup EXIT
  echo "construindo a imagem de backup ($BACKUP_IMAGE)..."
  docker build -q -t "$BACKUP_IMAGE" "$CHECK_ROOT/scripts/backup" >/dev/null || check_fail "não consegui construir a imagem de backup"
}

start_postgres() {
  docker network create "$NET" >/dev/null
  # Keep session counts deterministic: check-restore.sh simulates an active autovacuum worker during the swap.
  docker run -d --name "$DB_CONTAINER" --network "$NET" --network-alias db \
    -e POSTGRES_USER=hubcheck -e POSTGRES_PASSWORD="$PGPASS" -e POSTGRES_DB=postgres \
    -p 127.0.0.1::5432 "$POSTGRES_IMAGE" -c autovacuum=off >/dev/null
  # By TCP, like the production healthcheck: while a new volume initializes, Postgres first answers only on the Unix socket
  local tries=0
  until docker exec "$DB_CONTAINER" pg_isready -q -h 127.0.0.1 -U hubcheck -d postgres; do
    tries=$((tries + 1))
    ((tries < 60)) || check_fail "o Postgres de teste não ficou pronto em 60 s"
    sleep 1
  done
  DB_PORT=$(docker port "$DB_CONTAINER" 5432/tcp | sed -n '1s/.*://p') || check_fail "não consegui consultar a porta do Postgres"
}

# SQL through the server container's own socket: only for preparing and inspecting the databases of the check
sql_db() { # <database> <sql>
  docker exec -i "$DB_CONTAINER" psql -U hubcheck -d "$1" -X -qAt -v ON_ERROR_STOP=1 -c "$2"
}

# Runs a command in the backup image the way Compose runs the service: the host user, a read-only root, no capabilities.
# Flags for docker run go before `--`; the command goes after it. PGDATABASE comes from the flags.
in_image() {
  local flags=()
  while (($#)) && [[ $1 != -- ]]; do
    flags+=("$1")
    shift
  done
  shift
  docker run --rm --network "$NET" --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp \
    --cap-drop ALL --security-opt no-new-privileges:true \
    -e PGHOST=db -e PGUSER=hubcheck -e PGPASSWORD="$PGPASS" "${flags[@]}" "$BACKUP_IMAGE" "$@"
}

# Waits up to <seconds> for a command to succeed
wait_for() { # <message> <seconds> <command...>
  local message=$1 limit=$2 waited=0
  shift 2
  until "$@"; do
    waited=$((waited + 1))
    ((waited <= limit)) || check_fail "esperei ${limit}s e não aconteceu: $message"
    sleep 1
  done
}

# An mtime <days> in the past, for retention checks
days_ago() { echo "@$(($(date +%s) - $1 * 86400))"; }

# The hub-*.dump that a listing by modification time (ls -t) puts first: what "the latest backup" of a directory would be.
# It is NOT how to pick the file of the final backup (a restored or copied older dump can have a newer mtime): the name
# comes from `backup.sh once --print-name`. The checks use this only to arm that trap and to show what it would cost.
newest_by_mtime() { # <backups dir> -> the file name
  find "$1" -maxdepth 1 -type f -name 'hub-*.dump' -printf '%T@ %f\n' | sort -rn | sed -n '1p' | cut -d' ' -f2-
}
