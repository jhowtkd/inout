#!/usr/bin/env bash
# Helpers shared by the backup scripts (sourced, never executed). Code and comments are in English; the messages an
# operator reads are in Portuguese.

# shellcheck disable=SC2034  # the variables below are read by the scripts that source this file

# Everything the backup scripts create (dumps, state, locks) is private to the owner
umask 077

# São Paulo has no daylight saving time. The zone is fixed here, not configurable: the schedule and the file names are
# São Paulo time no matter what the TZ of the container says.
export TZ=America/Sao_Paulo

# Inside the container this is the mount of the host directory chosen with BACKUP_DIR in the Compose .env
BACKUP_DIR="${BACKUP_DIR:-/backups}"
STATE_DIR="$BACKUP_DIR/.state"
BACKUP_FILE_PREFIX="hub"
BACKUP_TIME="${BACKUP_TIME:-03:00}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
# A daily backup plus 2 hours of margin: older than this and the service reports itself unhealthy
BACKUP_MAX_AGE_HOURS="${BACKUP_MAX_AGE_HOURS:-26}"
# After a failed run, wait this long before trying again
BACKUP_RETRY_MINUTES="${BACKUP_RETRY_MINUTES:-30}"
DUMP_TIMEOUT_SECONDS="${DUMP_TIMEOUT_SECONDS:-3600}"
# How often the daemon looks at the clock; only tests change it
BACKUP_TICK_SECONDS="${BACKUP_TICK_SECONDS:-30}"

# Off-site copy: off unless BACKUP_OFFSITE_REMOTE (an rclone "remote:folder") is set. Every dump is encrypted with age
# for the PUBLIC key(s) in BACKUP_AGE_RECIPIENT before it leaves the server; the private key never lives here.
BACKUP_OFFSITE_REMOTE="${BACKUP_OFFSITE_REMOTE:-}"
BACKUP_AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
BACKUP_OFFSITE_RETENTION_DAYS="${BACKUP_OFFSITE_RETENTION_DAYS:-30}"
# Mounted read-only from a file outside the repository (BACKUP_RCLONE_CONFIG in the Compose .env), mode 600
BACKUP_RCLONE_CONFIG_FILE="${BACKUP_RCLONE_CONFIG_FILE:-/run/secrets/rclone.conf}"
OFFSITE_TIMEOUT_SECONDS="${OFFSITE_TIMEOUT_SECONDS:-7200}"
# The encrypted copy is staged on the same disk as the dumps (a RAM-backed /tmp would hold the whole dump in memory)
WORK_DIR="$BACKUP_DIR/.work"

log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
warn() { log "AVISO: $*" >&2; }
err() { log "ERRO: $*" >&2; }
die() {
  err "$*"
  exit 1
}

is_positive_int() { [[ $1 =~ ^[1-9][0-9]*$ ]]; }

# Tidies the folder part of an rclone "remote:folder" the way a file system would (//, . and ..), so that whoever judges
# the path judges the path that is really used. Prints it (a leading / is kept: for some remotes it means an absolute
# path) and prints "/" when nothing is left, which is the root of the remote. Status 1, printing nothing, when a ..
# climbs above where the path starts.
normalize_remote_path() { # <path>
  local path=$1 segment result=""
  local -a parts=() stack=()
  IFS=/ read -ra parts <<<"$path"
  for segment in "${parts[@]}"; do
    case $segment in
      "" | .) ;;
      ..)
        ((${#stack[@]} > 0)) || return 1
        unset 'stack[-1]'
        ;;
      *) stack+=("$segment") ;;
    esac
  done
  if ((${#stack[@]} == 0)); then
    echo /
    return 0
  fi
  for segment in "${stack[@]}"; do result+="/$segment"; done
  [[ $path == /* ]] || result=${result#/}
  printf '%s\n' "$result"
}

now_epoch() { date +%s; }

describe_epoch() { date -d "@$1" "+%Y-%m-%d %H:%M:%S %Z"; }

# Epoch of the latest BACKUP_TIME (read in $TZ) at or before $1 (default: now)
latest_slot() {
  local at=${1:-$(now_epoch)} day slot
  day=$(date -d "@$at" +%Y-%m-%d)
  slot=$(date -d "$day $BACKUP_TIME:00" +%s)
  if ((slot > at)); then
    day=$(date -d "@$((at - 86400))" +%Y-%m-%d)
    slot=$(date -d "$day $BACKUP_TIME:00" +%s)
  fi
  echo "$slot"
}

# State is a handful of tiny files in $STATE_DIR; the health check reads them without touching the database.
# An epoch file that is missing, garbled or in the future reads as 0, so it can never hide a missing backup.
read_epoch() {
  local value
  value=$(head -n 1 "$STATE_DIR/$1" 2>/dev/null) || value=0
  [[ $value =~ ^[0-9]+$ ]] || value=0
  if ((value > $(now_epoch) + 300)); then value=0; fi
  echo "$value"
}

# Atomic write: a reader never sees half a value
write_state() { # <name> <content>
  local tmp
  tmp=$(mktemp "$STATE_DIR/.tmp.XXXXXX") || return 1
  if printf '%s\n' "$2" >"$tmp" && mv -f "$tmp" "$STATE_DIR/$1"; then return 0; fi
  rm -f "$tmp"
  return 1
}

clear_state() { rm -f "$STATE_DIR/$1"; }

# Due when no backup succeeded since the latest BACKUP_TIME. That is also what makes the first start (and a container
# that was stopped at 03:00) back up right away instead of waiting a day.
backup_due() { # <now epoch>
  (($(read_epoch backup-ok) < $(latest_slot "$1")))
}

offsite_enabled() { [[ -n $BACKUP_OFFSITE_REMOTE ]]; }

# The newest backup file (the names sort by date), or nothing
latest_dump() { find "$BACKUP_DIR" -maxdepth 1 -type f -name "$BACKUP_FILE_PREFIX-*.dump" | sort | tail -n 1; }
