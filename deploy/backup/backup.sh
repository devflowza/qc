#!/bin/sh
# Database backup: one pg_dump in custom format (compressed; restored with
# pg_restore, see restore.sh), recorded in the backup_run table so that the
# application can show when the last backup ran and how it went.
#
# The backup container runs this every night (backup-loop.sh). On demand:
#   docker compose exec backup sh /opt/qc/backup.sh
#
# Connection: the standard PG* variables (PGHOST, PGPORT, PGDATABASE, PGUSER,
# PGPASSWORD). The application role is enough: it can read every table and add
# rows to backup_run.
#
#   BACKUP_DIR        where the dumps are written (default /backups)
#   BACKUP_KEEP_DAYS  dumps older than this many days are deleted, but only
#                     after a successful backup (default 30; 0 keeps everything)
#
# The dumps hold everything, including password hashes: keep the backup
# directory private, and copy it to another machine or site regularly.
set -u

BACKUP_DIR=${BACKUP_DIR:-/backups}
KEEP_DAYS=${BACKUP_KEEP_DAYS:-30}
umask 077

log() {
  echo "[backup] $(date '+%Y-%m-%d %H:%M:%S') $*"
}

# Runs the SQL on standard input; arguments are psql options such as -v name=value.
sql() {
  psql -X -q -At --no-password -v ON_ERROR_STOP=1 "$@"
}

# An error output as one short line of plain characters, fit for a table column.
brief() {
  tr '\n' ' ' | tr -cd '\11\40-\176' | cut -c1-500
}

mkdir -p "$BACKUP_DIR" || {
  log "FAILED: cannot create $BACKUP_DIR"
  exit 1
}

# One backup at a time.
exec 9>"$BACKUP_DIR/.lock"
flock -n 9 || {
  log "another backup is still running; nothing done"
  exit 1
}

stamp=$(date -u +%Y%m%dT%H%M%SZ)
file="qc-$stamp.dump"
partial="$BACKUP_DIR/.partial-$file"
errors=$(mktemp)
trap 'rm -f "$errors" "$partial"' EXIT

# Left-overs of a run that was cut short (container stopped, power lost).
find "$BACKUP_DIR" -maxdepth 1 -type f -name '.partial-qc-*.dump' -mmin +60 -delete

# Record the start. Without the database there is nothing to back up, and
# nowhere to record it: the container log is the only trace then.
id=$(
  sql -v file="$file" 2>"$errors" <<'SQL'
update backup_run
set status = 'failed', finished_at = now(), message = 'Interrupted: the backup job stopped before it finished.'
where status = 'running';
insert into backup_run (id, started_at, file_name, status, message)
values (gen_random_uuid()::text, now(), :'file', 'running', '')
returning id;
SQL
) || {
  log "FAILED: cannot record the backup in the database: $(brief <"$errors")"
  exit 1
}

# finish <status> <size in bytes, or empty> <message>
finish() {
  sql -v id="$id" -v status="$1" -v size="$2" -v message="$3" >/dev/null 2>&1 <<'SQL'
update backup_run
set status = :'status', finished_at = now(), size_bytes = nullif(:'size', '')::bigint, message = :'message'
where id = :'id';
SQL
}

# The archive's table of contents is read back as a check that the file is complete.
if pg_dump --format=custom --no-password --file="$partial" 2>"$errors" &&
  pg_restore --list "$partial" >/dev/null 2>>"$errors"; then
  mv "$partial" "$BACKUP_DIR/$file"
  size=$(stat -c %s "$BACKUP_DIR/$file")
  finish ok "$size" '' || log "warning: the backup is good, but its result could not be recorded in backup_run"
  log "ok: $file ($size bytes)"
else
  message=$(brief <"$errors")
  finish failed '' "$message"
  log "FAILED: $message"
  exit 1
fi

case $KEEP_DAYS in
  '' | *[!0-9]*)
    log "BACKUP_KEEP_DAYS=\"$KEEP_DAYS\" is not a whole number: no old backup was deleted"
    ;;
  0) ;;
  *)
    removed=$(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'qc-*.dump' -mtime "+$KEEP_DAYS" -print -delete | wc -l)
    if [ "$removed" -gt 0 ]; then log "deleted $removed backup(s) older than $KEEP_DAYS days"; fi
    ;;
esac
