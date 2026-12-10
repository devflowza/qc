#!/bin/sh
# Keeps the backup container running and takes one backup a day (backup.sh) at
# BACKUP_TIME: HH:MM in the container's time zone (TZ), default 01:30.
# Needs GNU date, as in the Debian-based postgres image (not the alpine one).
set -u

BACKUP_TIME=${BACKUP_TIME:-01:30}
case $BACKUP_TIME in
  [01][0-9]:[0-5][0-9] | 2[0-3]:[0-5][0-9]) ;;
  *)
    echo "[backup] BACKUP_TIME must be HH:MM (24-hour clock); got \"$BACKUP_TIME\"" >&2
    exit 1
    ;;
esac

here=$(dirname "$0")
waiting=''
trap 'if [ -n "$waiting" ]; then kill "$waiting" 2>/dev/null; fi; exit 0' TERM INT

echo "[backup] one backup a day at $BACKUP_TIME $(date +%Z); kept ${BACKUP_KEEP_DAYS:-30} days in ${BACKUP_DIR:-/backups}"

while :; do
  now=$(date +%s)
  next=$(date -d "today $BACKUP_TIME" +%s)
  if [ "$next" -le "$now" ]; then next=$(date -d "tomorrow $BACKUP_TIME" +%s); fi
  # In the background, so that a stop signal ends the wait at once.
  sleep $((next - now)) &
  waiting=$!
  wait "$waiting"
  waiting=''
  # A failure is logged and recorded by backup.sh; the next night is tried again.
  sh "$here/backup.sh" || true
done
