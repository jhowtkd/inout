#!/usr/bin/env bash
# Daily backup of the Hub database.
#
#   backup.sh daemon   runs forever: one backup a day at BACKUP_TIME (default 03:00, America/Sao_Paulo)
#   backup.sh once     one backup now, then exits
#                      0 = backed up, 1 = the backup failed, 2 = backed up but the off-site copy failed,
#                      3 = another backup is running
#   backup.sh once --print-name
#                      the same, and stdout carries only the NAME of the file this very run wrote (hub-YYYYMMDD-HHMMSS.dump;
#                      nothing when the run wrote none, i.e. with status 1 or 3), while the log goes to stderr. A script
#                      captures it with ARQUIVO=$(backup.sh once --print-name) and keeps the exit status of the backup. It is
#                      what to carry to another server: the newest file of the directory is not necessarily this one
#
# Each backup is `pg_dump --format=custom` of $PGDATABASE into $BACKUP_DIR/hub-YYYYMMDD-HHMMSS.dump (mode 600),
# written under a hidden name and renamed only once pg_restore can read its table of contents, so a file with the
# final name is always a complete archive. Backups older than BACKUP_RETENTION_DAYS are deleted, and only after a new
# one succeeded: a service that cannot back up never throws old backups away.
#
# Off-site copy (off unless BACKUP_OFFSITE_REMOTE is set): after a good backup the dump is encrypted with age for the
# PUBLIC key in BACKUP_AGE_RECIPIENT and uploaded with rclone to that remote; the private key is not on this server,
# so what leaves it can only be read by whoever holds it. Uploads older than BACKUP_OFFSITE_RETENTION_DAYS are deleted
# from the remote, after a good upload; that is why the folder of BACKUP_OFFSITE_REMOTE must be a folder of the Hub and
# never the root of the remote (or any path that leads back to it): the setting is refused before rclone runs. A failing
# copy is logged, flags the health check and is retried, but it never touches the local backup, and a broken off-site
# setting never stops the local backups either.
#
# Health (see healthcheck.sh) follows the same state files: it turns bad as soon as a backup or an upload fails and
# when the last success of either is older than BACKUP_MAX_AGE_HOURS.
set -uo pipefail

# shellcheck source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# What the local backup cannot run without. Off-site settings are validated where they are used (validate_offsite).
validate_config() {
  [[ $BACKUP_TIME =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] \
    || die "BACKUP_TIME inválido ('$BACKUP_TIME'): use HH:MM, de 00:00 a 23:59, no horário de $TZ"
  is_positive_int "$BACKUP_RETENTION_DAYS" \
    || die "BACKUP_RETENTION_DAYS inválido ('$BACKUP_RETENTION_DAYS'): use um número inteiro de dias, no mínimo 1"
  is_positive_int "$BACKUP_RETRY_MINUTES" || die "BACKUP_RETRY_MINUTES inválido ('$BACKUP_RETRY_MINUTES')"
  is_positive_int "${BACKUP_RETRY_SECONDS:-1}" || die "BACKUP_RETRY_SECONDS inválido ('$BACKUP_RETRY_SECONDS')"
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
  # Encrypted copies are staged here only while they upload; a leftover is from a run that died halfway
  find "$WORK_DIR" -type f -mmin +1440 -delete 2>/dev/null || true
}

# Dumps the database into a new dated file and sets LAST_DUMP to its path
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
  LAST_DUMP=$final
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

# ---- off-site copy ----------------------------------------------------------------------------------------------

AGE_ARGS=()
RCLONE_CONF_COPY=""
# Path of the encrypted copy being uploaded (removed on every exit path, including TERM/INT via the EXIT trap)
OFFSITE_ENCRYPTED=""
# "remote:folder" as validated: the folder tidied up (see normalize_remote_path) and never the root. Every rclone call
# uses this value, never the raw BACKUP_OFFSITE_REMOTE
OFFSITE_REMOTE_DIR=""

# Everything the copy needs, checked before any byte leaves the server. Never prints a value of BACKUP_AGE_RECIPIENT:
# a private key pasted there by mistake must not reach the log.
validate_offsite() {
  local conf=$BACKUP_RCLONE_CONFIG_FILE entry perm remote_name folder
  local -a recipients

  [[ $BACKUP_OFFSITE_REMOTE =~ ^([A-Za-z0-9_][A-Za-z0-9_.+@-]*):([^[:cntrl:]]+)$ ]] || {
    err "BACKUP_OFFSITE_REMOTE inválido: use remote:pasta, com a pasta preenchida (ex.: gdrive:hub-backups)"
    return 1
  }
  remote_name=${BASH_REMATCH[1]}
  folder=${BASH_REMATCH[2]}
  # The retention deletes hub-*.dump.age from this folder, so it must be a folder of the Hub and never the root of the
  # remote, which holds whatever else lives there. The check looks at the tidied-up path (a/.., ./ and // all end at the
  # root) and happens before any call to rclone
  folder=$(normalize_remote_path "$folder") || {
    err "BACKUP_OFFSITE_REMOTE sobe acima da pasta do remote ('$BACKUP_OFFSITE_REMOTE'): tire os .. do caminho e use uma pasta só do Hub (ex.: gdrive:hub-backups)"
    return 1
  }
  if [[ $folder == / ]]; then
    err "BACKUP_OFFSITE_REMOTE aponta para a raiz do destino ('$BACKUP_OFFSITE_REMOTE'): a retenção apagaria os hub-*.dump.age que já estão ali. Use uma pasta só do Hub (ex.: gdrive:hub-backups)"
    return 1
  fi
  OFFSITE_REMOTE_DIR="$remote_name:$folder"
  is_positive_int "$BACKUP_OFFSITE_RETENTION_DAYS" || {
    err "BACKUP_OFFSITE_RETENTION_DAYS inválido ('$BACKUP_OFFSITE_RETENTION_DAYS'): use um número inteiro de dias, no mínimo 1"
    return 1
  }
  is_positive_int "$OFFSITE_TIMEOUT_SECONDS" || {
    err "OFFSITE_TIMEOUT_SECONDS inválido ('$OFFSITE_TIMEOUT_SECONDS'): use um número inteiro de segundos, no mínimo 1"
    return 1
  }

  if [[ -z $BACKUP_AGE_RECIPIENT ]]; then
    err "BACKUP_AGE_RECIPIENT não está definida: a cópia externa só sai cifrada, com a chave PÚBLICA do age (age1...)"
    return 1
  fi
  if [[ $BACKUP_AGE_RECIPIENT == *AGE-SECRET-KEY* ]]; then
    err "BACKUP_AGE_RECIPIENT contém uma chave PRIVADA do age. Só a chave pública (age1...) fica no servidor: apague a linha do .env, gere outro par de chaves e guarde a privada fora daqui"
    return 1
  fi
  AGE_ARGS=()
  IFS=', ' read -ra recipients <<<"$BACKUP_AGE_RECIPIENT"
  for entry in "${recipients[@]}"; do
    [[ -n $entry ]] || continue
    [[ $entry =~ ^age1[0-9a-z]{20,}$ ]] || {
      err "BACKUP_AGE_RECIPIENT inválido: cada chave pública do age começa com age1 (separe várias por vírgula)"
      return 1
    }
    AGE_ARGS+=(--recipient "$entry")
  done
  ((${#AGE_ARGS[@]} > 0)) || {
    err "BACKUP_AGE_RECIPIENT não tem nenhuma chave pública do age (age1...)"
    return 1
  }

  [[ -f $conf && -r $conf ]] || {
    err "não consigo ler a configuração do rclone em $conf: aponte BACKUP_RCLONE_CONFIG, no .env, para um arquivo do servidor com modo 600"
    return 1
  }
  [[ -s $conf ]] || {
    err "a configuração do rclone ($conf) está vazia: crie o remote com rclone config (veja docs/deploy.md)"
    return 1
  }
  perm=$(stat -c %a "$conf")
  if (((8#$perm & 8#077) != 0)); then
    err "a configuração do rclone tem modo $perm e guarda credenciais: use chmod 600 no arquivo do servidor"
    return 1
  fi
  return 0
}

# rclone refreshes the Google token and tries to write it back into the config file. The mounted file is read-only on
# purpose, so rclone works on a private copy in /tmp (RAM) and the original is never touched.
run_rclone() { RCLONE_CONFIG="$RCLONE_CONF_COPY" timeout "$OFFSITE_TIMEOUT_SECONDS" rclone "$@"; }

offsite_cleanup() {
  if [[ -n ${OFFSITE_ENCRYPTED:-} ]]; then
    rm -f -- "$OFFSITE_ENCRYPTED"
    OFFSITE_ENCRYPTED=""
  fi
  if [[ -n ${RCLONE_CONF_COPY:-} ]]; then
    rm -f -- "$RCLONE_CONF_COPY"
    RCLONE_CONF_COPY=""
  fi
}
# A stop signal during an upload leaves through exit, so the EXIT trap also clears the credentials copy and the
# encrypted file when the run is interrupted halfway. "once" has no trap of its own, and a bare EXIT trap does not
# run on TERM/INT, so those signals also clean up and leave with the conventional exit status.
trap offsite_cleanup EXIT
trap 'offsite_cleanup; exit 143' TERM
trap 'offsite_cleanup; exit 130' INT

# Encrypts a dump, uploads the encrypted copy and applies the remote retention. Status 1 = it did not go through.
offsite_push() { # <dump file>
  local dump=$1 name remote_dir encrypted output size listed deleted entry
  name="$(basename "$dump").age"
  encrypted="$WORK_DIR/$name"
  OFFSITE_ENCRYPTED=$encrypted

  validate_offsite || return 1
  remote_dir=$OFFSITE_REMOTE_DIR
  (umask 077 && mkdir -p "$WORK_DIR") 2>/dev/null || {
    err "não consegui criar $WORK_DIR para a cópia cifrada"
    return 1
  }

  log "cópia externa: cifrando $(basename "$dump") com age para $((${#AGE_ARGS[@]} / 2)) chave(s) pública(s)"
  if ! age --encrypt "${AGE_ARGS[@]}" --output "$encrypted" "$dump"; then
    err "o age não conseguiu cifrar $(basename "$dump")"
    offsite_cleanup
    return 1
  fi
  # Only an age file may ever be uploaded; anything else would be the plain dump or an empty file
  if [[ $(head -c 21 "$encrypted") != "age-encryption.org/v1" ]]; then
    err "o arquivo cifrado não tem o cabeçalho do age; nada foi enviado"
    offsite_cleanup
    return 1
  fi
  size=$(stat -c %s "$encrypted")

  RCLONE_CONF_COPY=$(mktemp /tmp/rclone-conf.XXXXXX) || {
    err "não consegui criar a cópia privada da configuração do rclone em /tmp"
    offsite_cleanup
    return 1
  }
  if ! cp "$BACKUP_RCLONE_CONFIG_FILE" "$RCLONE_CONF_COPY" || ! chmod 600 "$RCLONE_CONF_COPY"; then
    err "não consegui copiar a configuração do rclone"
    offsite_cleanup
    return 1
  fi

  log "cópia externa: enviando $name ($size bytes) para $remote_dir"
  if ! output=$(run_rclone copyto "$encrypted" "$remote_dir/$name" --retries 3 --low-level-retries 5 --contimeout 30s --timeout 5m --log-level ERROR 2>&1); then
    err "o rclone não conseguiu enviar para $remote_dir: $(tail -n 5 <<<"$output" | tr '\n' ' ')"
    offsite_cleanup
    return 1
  fi
  # What the destination holds must be the size of what was sent
  if ! listed=$(run_rclone lsf "$remote_dir" --files-only --max-depth 1 --include "$name" --format s 2>&1) || [[ $listed != "$size" ]]; then
    err "o envio de $name não confere no destino (esperava $size bytes, o destino respondeu: $(tr '\n' ' ' <<<"$listed"))"
    offsite_cleanup
    return 1
  fi

  # Retention of the remote: only this service's own uploads (hub-*.dump.age), only in this folder, only the old ones.
  # It runs after a good upload, so a remote that cannot be written to never loses what it already has.
  if ! output=$(run_rclone delete "$remote_dir" --min-age "${BACKUP_OFFSITE_RETENTION_DAYS}d" --include "$BACKUP_FILE_PREFIX-*.dump.age" --max-depth 1 --log-level INFO 2>&1); then
    err "o rclone não conseguiu aplicar a retenção de $BACKUP_OFFSITE_RETENTION_DAYS dias em $remote_dir: $(tail -n 5 <<<"$output" | tr '\n' ' ')"
    offsite_cleanup
    return 1
  fi
  deleted=$(sed -n 's/^.*: \([^ :]*\): Deleted$/\1/p' <<<"$output")
  while IFS= read -r entry; do
    [[ -n $entry ]] && log "cópia externa: removido do destino pela retenção de $BACKUP_OFFSITE_RETENTION_DAYS dias: $entry"
  done <<<"$deleted"

  offsite_cleanup
  log "cópia externa: concluída ($name em $remote_dir)"
}

# The upload of one dump, with the state the health check reads
offsite_stage() { # <dump file>
  if offsite_push "$1"; then
    write_state offsite-ok "$(now_epoch)"
    basename "$1" >"$STATE_DIR/offsite-pushed"
    clear_state offsite-failed
    return 0
  fi
  write_state offsite-failed "$(now_epoch)"
  err "cópia externa FALHOU: o backup local $(basename "$1") foi mantido e o envio será refeito"
  return 1
}

# The latest backup has not been uploaded yet (first start with the copy on, a failed upload, a restart)
offsite_pending() {
  local latest
  offsite_enabled || return 1
  latest=$(latest_dump)
  [[ -n $latest ]] || return 1
  [[ $(head -n 1 "$STATE_DIR/offsite-pushed" 2>/dev/null) != "$(basename "$latest")" ]]
}

offsite_only() {
  local dump
  dump=$(latest_dump)
  [[ -n $dump ]] || return 0
  offsite_stage "$dump" || return 2
}

# ---- one attempt, the lock, the loop -----------------------------------------------------------------------------

# One attempt: dump, record the outcome, apply the retention, then the off-site copy.
# Status 1 = the backup failed; 2 = it succeeded but the off-site copy did not.
do_backup() {
  if ! dump_database; then
    write_state backup-failed "$(now_epoch)"
    err "backup FALHOU: nenhum arquivo novo foi gravado e os anteriores continuam onde estão"
    return 1
  fi
  write_state backup-ok "$(now_epoch)"
  clear_state backup-failed
  prune_local
  if offsite_enabled; then offsite_stage "$LAST_DUMP" || return 2; fi
  return 0
}

# Only one backup at a time, even across containers that share the directory (a manual `once` while the daemon runs)
with_lock() { # <function> [args...]
  local status=0
  exec 9>"$STATE_DIR/lock" || return 1
  if ! flock -n 9; then
    warn "outro backup está em andamento; este foi ignorado"
    exec 9>&-
    return 3
  fi
  "$@" || status=$?
  exec 9>&-
  return "$status"
}
run_backup() { with_lock do_backup; }

# The loop looks at the clock every BACKUP_TICK_SECONDS: a backup when one is due (see backup_due in lib.sh), otherwise
# the upload of a backup that has not been copied off-site yet. After a failure it waits before trying again.
daemon() {
  validate_config
  prepare_dirs
  local retry_seconds=${BACKUP_RETRY_SECONDS:-$((BACKUP_RETRY_MINUTES * 60))}
  log "backup: serviço iniciado; diário às $BACKUP_TIME ($TZ), destino $BACKUP_DIR, retenção de $BACKUP_RETENTION_DAYS dias"
  if offsite_enabled; then
    log "backup: cópia externa cifrada LIGADA para $BACKUP_OFFSITE_REMOTE (retenção remota de $BACKUP_OFFSITE_RETENTION_DAYS dias)"
  else
    log "backup: cópia externa desligada (BACKUP_OFFSITE_REMOTE vazia)"
  fi
  trap 'log "backup: parada solicitada, encerrando"; exit 0' TERM INT

  local retry_after=0 now status last ran
  while true; do
    now=$(now_epoch)
    if ((now >= retry_after)); then
      ran=0
      status=0
      if backup_due "$now"; then
        last=$(read_epoch backup-ok)
        if ((last > 0)); then log "backup: devido (último sucesso em $(describe_epoch "$last"))"; else log "backup: devido (ainda não há backup)"; fi
        ran=1
        run_backup || status=$?
      elif offsite_pending; then
        log "cópia externa: o backup $(basename "$(latest_dump)") ainda não foi enviado"
        ran=1
        with_lock offsite_only || status=$?
      fi
      if ((ran == 1)); then
        if ((status == 0)); then
          retry_after=0
        else
          retry_after=$((now + retry_seconds))
          warn "nova tentativa em $((retry_seconds / 60)) minuto(s)"
        fi
      fi
    fi
    # Backgrounded sleep + wait: the trap above runs the moment a stop signal arrives instead of after the sleep
    sleep "$BACKUP_TICK_SECONDS" &
    wait $!
  done
}

once() { # [--print-name]
  local print_name=0 status=0
  case "${1:-}" in
    "") ;;
    --print-name) print_name=1 ;;
    *) die "opção desconhecida para once: '$1' (uso: backup.sh once [--print-name])" ;;
  esac
  validate_config
  prepare_dirs
  # The name goes to the original stdout (fd 3) and nothing else does: from here on the log goes to stderr
  if ((print_name)); then exec 3>&1 1>&2; fi
  run_backup || status=$?
  # LAST_DUMP is set only by a run that wrote a dump, so a failed or skipped run prints nothing
  if ((print_name)) && [[ -n ${LAST_DUMP:-} ]]; then basename "$LAST_DUMP" >&3; fi
  return "$status"
}

case "${1:-}" in
  daemon) daemon ;;
  once) once "${@:2}" ;;
  *)
    echo "Uso: backup.sh daemon | once [--print-name]" >&2
    exit 2
    ;;
esac
