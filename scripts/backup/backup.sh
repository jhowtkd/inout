#!/usr/bin/env bash
# Daily backup of the Hub database.
#
#   backup.sh daemon   runs forever: one backup a day at BACKUP_TIME (default 03:00, America/Sao_Paulo)
#   backup.sh once     one backup now, then exits (0 = backed up, 1 = failed, 3 = another backup is running)
#
# Each backup is `pg_dump --format=custom` of $PGDATABASE into $BACKUP_DIR/hub-YYYYMMDD-HHMMSS.dump (mode 600),
# written under a hidden name and renamed only once pg_restore can read its table of contents, so a file with the
# final name is always a complete archive. Backups older than BACKUP_RETENTION_DAYS are deleted, and only after a new
# one succeeded: a service that cannot back up never throws old backups away.
#
# Health (see healthcheck.sh) follows the same state files: it turns bad as soon as a backup fails and when the last
# success is older than BACKUP_MAX_AGE_HOURS.
set -uo pipefail

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

validate_config() {
  [[ $BACKUP_TIME =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] \
    || die "BACKUP_TIME inválido ('$BACKUP_TIME'): use HH:MM, de 00:00 a 23:59, no horário de $TZ"
  is_positive_int "$BACKUP_RETENTION_DAYS" \
    || die "BACKUP_RETENTION_DAYS inválido ('$BACKUP_RETENTION_DAYS'): use um número inteiro de dias, no mínimo 1"
  is_positive_int "$BACKUP_RETRY_MINUTES" || die "BACKUP_RETRY_MINUTES inválido ('$BACKUP_RETRY_MINUTES')"
  is_positive_int "$DUMP_TIMEOUT_SECONDS" || die "DUMP_TIMEOUT_SECONDS inválido ('$DUMP_TIMEOUT_SECONDS')"
  is_positive_int "$BACKUP_TICK_SECONDS" || die "BACKUP_TICK_SECONDS inválido ('$BACKUP_TICK_SECONDS')"
  local name
  for name in PGHOST PGUSER PGDATABASE; do
    [[ -n ${!name:-} ]] || die "$name precisa estar definida (a mesma conexão do banco que web e worker usam)"
  done
}

prepare_dirs() {
  [[ -d $BACKUP_DIR ]] || die "$BACKUP_DIR não existe: monte nele o diretório de backups do servidor (BACKUP_DIR)"
  (umask 077 && mkdir -p "$STATE_DIR") 2>/dev/null && [[ -w $STATE_DIR ]] \
    || die "sem permissão de escrita em $BACKUP_DIR: BACKUP_UID e BACKUP_GID precisam ser os do dono do diretório no servidor (rode id -u e id -g)"
}

# Dumps the database into a new dated file
dump_database() {
  local stamp final partial
  stamp=$(date +%Y%m%d-%H%M%S)
  final="$BACKUP_DIR/$BACKUP_FILE_PREFIX-$stamp.dump"
  partial="$BACKUP_DIR/.$BACKUP_FILE_PREFIX-$stamp.dump.partial"
  if [[ -e $final ]]; then
    err "o arquivo $(basename "$final") já existe"
    return 1
  fi

  log "backup: pg_dump de $PGDATABASE em $PGHOST"
  if ! (umask 077 && timeout "$DUMP_TIMEOUT_SECONDS" pg_dump --no-password --format=custom --lock-wait-timeout=5min --file="$partial"); then
    err "pg_dump falhou (mensagem acima)"
    rm -f "$partial"
    return 1
  fi
  # An unreadable table of contents means a truncated or empty archive: it is discarded, never promoted to a backup
  if [[ ! -s $partial ]] || ! pg_restore --list "$partial" >/dev/null 2>&1; then
    err "o arquivo gerado não passou na conferência do pg_restore --list e foi descartado"
    rm -f "$partial"
    return 1
  fi
  if ! chmod 600 "$partial" || ! mv "$partial" "$final"; then
    err "não consegui gravar $(basename "$final")"
    rm -f "$partial"
    return 1
  fi
  log "backup: gravado $(basename "$final") ($(stat -c %s "$final") bytes, modo $(stat -c %a "$final"))"
}

# Removes backups older than BACKUP_RETENTION_DAYS (by modification time) and the leftovers of runs that died halfway
prune_local() {
  local file
  while IFS= read -r file; do
    if rm -f -- "$file"; then
      log "backup: removido pela retenção de $BACKUP_RETENTION_DAYS dias: $(basename "$file")"
    else
      warn "não consegui remover $(basename "$file")"
    fi
  done < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name "$BACKUP_FILE_PREFIX-*.dump" -mmin "+$((BACKUP_RETENTION_DAYS * 1440))")
  find "$BACKUP_DIR" -maxdepth 1 -type f -name ".$BACKUP_FILE_PREFIX-*.partial" -mmin +1440 -delete
}

# One attempt: dump, record the outcome, then apply the retention. Status 1 = the backup failed.
do_backup() {
  if ! dump_database; then
    write_state backup-failed "$(now_epoch)"
    err "backup FALHOU: nenhum arquivo novo foi gravado e os anteriores continuam onde estão"
    return 1
  fi
  write_state backup-ok "$(now_epoch)"
  clear_state backup-failed
  prune_local
  return 0
}

# Only one backup at a time, even across containers that share the directory (a manual `once` while the daemon runs)
run_backup() {
  local status=0
  exec 9>"$STATE_DIR/lock" || return 1
  if ! flock -n 9; then
    warn "outro backup está em andamento; este foi ignorado"
    exec 9>&-
    return 3
  fi
  do_backup || status=$?
  exec 9>&-
  return "$status"
}

daemon() {
  validate_config
  prepare_dirs
  log "backup: serviço iniciado; diário às $BACKUP_TIME ($TZ), destino $BACKUP_DIR, retenção de $BACKUP_RETENTION_DAYS dias"
  trap 'log "backup: parada solicitada, encerrando"; exit 0' TERM INT

  local retry_after=0 now status last
  while true; do
    now=$(now_epoch)
    if ((now >= retry_after)) && backup_due "$now"; then
      last=$(read_epoch backup-ok)
      if ((last > 0)); then log "backup: devido (último sucesso em $(describe_epoch "$last"))"; else log "backup: devido (ainda não há backup)"; fi
      run_backup
      status=$?
      if ((status == 0)); then
        retry_after=0
      else
        retry_after=$((now + BACKUP_RETRY_MINUTES * 60))
        warn "nova tentativa em $BACKUP_RETRY_MINUTES minutos"
      fi
    fi
    # Backgrounded sleep + wait: the trap above runs the moment a stop signal arrives instead of after the sleep
    sleep "$BACKUP_TICK_SECONDS" &
    wait $!
  done
}

once() {
  validate_config
  prepare_dirs
  run_backup
}

case "${1:-}" in
  daemon) daemon ;;
  once) once ;;
  *)
    echo "Uso: backup.sh daemon | once" >&2
    exit 2
    ;;
esac
