#!/usr/bin/env bash
# Health of the backup service, in the style of the worker heartbeat: it reads the instant of the last good run from
# the state files and never touches the database. Healthy (exit 0) while
#   - the last backup attempt did not fail, and
#   - the last successful backup is not older than BACKUP_MAX_AGE_HOURS,
# and, when the off-site copy is on (BACKUP_OFFSITE_REMOTE), also while
#   - the last upload did not fail, and
#   - the last successful upload is not older than BACKUP_MAX_AGE_HOURS.
# The reason of an unhealthy answer goes to stderr, where `docker inspect` shows it.
set -uo pipefail

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

unhealthy() {
  echo "backup sem saúde: $*" >&2
  exit 1
}

now=$(now_epoch)
last_ok=$(read_epoch backup-ok)
max_age=$((BACKUP_MAX_AGE_HOURS * 3600))

if [[ -e $STATE_DIR/backup-failed ]]; then
  unhealthy "a última tentativa de backup falhou (veja docker compose logs backup)"
fi
if ((last_ok == 0)); then
  unhealthy "ainda não há backup concluído"
fi
if ((now - last_ok > max_age)); then
  unhealthy "o último backup bem-sucedido é de $(describe_epoch "$last_ok"), mais velho que ${BACKUP_MAX_AGE_HOURS}h"
fi

if offsite_enabled; then
  last_offsite=$(read_epoch offsite-ok)
  if [[ -e $STATE_DIR/offsite-failed ]]; then
    unhealthy "o último envio da cópia externa falhou; o backup local está guardado (veja docker compose logs backup)"
  fi
  if ((last_offsite == 0)); then
    unhealthy "ainda não há cópia externa concluída"
  fi
  if ((now - last_offsite > max_age)); then
    unhealthy "a última cópia externa bem-sucedida é de $(describe_epoch "$last_offsite"), mais velha que ${BACKUP_MAX_AGE_HOURS}h"
  fi
fi
exit 0
