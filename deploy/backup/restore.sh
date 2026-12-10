#!/bin/sh
# Restores a backup into a NEW database, next to the live one.
#
# The live database is not touched by the restore. Only at the end, and only
# after you type its name, is the restored database put into service; the
# previous live database is then renamed and kept. This script never drops or
# overwrites a database that holds data.
#
# In the Docker Compose deployment, inside the db container (it connects as the
# PostgreSQL superuser over the local socket):
#   docker compose exec db sh /opt/qc/restore.sh                            lists the backups
#   docker compose exec db sh /opt/qc/restore.sh qc-20261210T213000Z.dump   restores one
#
# On another PostgreSQL server: set the PG* variables (PGHOST, PGUSER,
# PGPASSWORD) to a superuser connection and give the path of the dump. The
# roles named below must exist there (see deploy/postgres-init/01-roles.sh).
#
# Options:
#   --yes        create the new database without asking (restore drills). The
#                switch-over is never done without a typed confirmation.
#   --name NAME  name for the new database (default <live>_restore_<UTC time>)
#
# Variables: QC_DATABASE (live database, default qc), QC_OWNER_ROLE (qc_owner),
# QC_APP_ROLE (qc_app), BACKUP_DIR (/backups).
set -u

LIVE=${QC_DATABASE:-qc}
OWNER=${QC_OWNER_ROLE:-qc_owner}
APP=${QC_APP_ROLE:-qc_app}
BACKUP_DIR=${BACKUP_DIR:-/backups}
PGUSER=${PGUSER:-${POSTGRES_USER:-postgres}}
export PGUSER

say() {
  printf '%s\n' "$*"
}

fail() {
  printf 'restore: %s\n' "$*" >&2
  exit 1
}

usage() {
  say "Usage: restore.sh [--yes] [--name NEW_DATABASE] BACKUP_FILE"
  say "       BACKUP_FILE is a path, or the name of a file in $BACKUP_DIR."
}

# Runs the SQL on standard input in the maintenance database; arguments are psql options.
sql() {
  psql -X -q -At -v ON_ERROR_STOP=1 -d postgres "$@"
}

assume_yes=0
name=''
dump=''
while [ $# -gt 0 ]; do
  case $1 in
    --yes) assume_yes=1 ;;
    --name)
      shift
      [ $# -gt 0 ] || fail "--name needs a value"
      name=$1
      ;;
    -h | --help)
      usage
      exit 0
      ;;
    -*) fail "unknown option $1" ;;
    *)
      [ -z "$dump" ] || fail "give one backup file"
      dump=$1
      ;;
  esac
  shift
done

if [ -z "$dump" ]; then
  usage
  say ""
  say "Backups in $BACKUP_DIR, newest first:"
  # shellcheck disable=SC2012  # the names are our own qc-<timestamp>.dump
  ls -lht "$BACKUP_DIR"/qc-*.dump 2>/dev/null | awk '{ print "  " $NF "  " $5 }' | sed "s|$BACKUP_DIR/||"
  exit 0
fi

case $dump in
  */*) ;;
  *) dump="$BACKUP_DIR/$dump" ;;
esac
if [ ! -f "$dump" ] || [ ! -r "$dump" ]; then fail "cannot read $dump"; fi

toc=$(pg_restore --list "$dump" 2>&1) || fail "$dump is not a complete pg_dump archive: $(printf '%s' "$toc" | head -n 1)"
taken=$(printf '%s\n' "$toc" | sed -n 's/^; Archive created at //p')
source_db=$(printf '%s\n' "$toc" | sed -n 's/^; *dbname: //p')
source_version=$(printf '%s\n' "$toc" | sed -n 's/^; *Dumped from database version: //p')

[ -n "$name" ] || name="${LIVE}_restore_$(date -u +%Y%m%d_%H%M%S)"
case $name in
  '' | [!a-z_]* | *[!a-z0-9_]*) fail "database name \"$name\": use lower-case letters, digits and underscores, not starting with a digit" ;;
esac
[ "${#name}" -le 63 ] || fail "database name \"$name\" is longer than 63 characters"

sql -c 'select 1' >/dev/null 2>&1 || fail "cannot connect to PostgreSQL as $PGUSER"

roles=$(
  sql -v owner="$OWNER" -v app="$APP" <<'SQL'
select count(*) from pg_roles where rolname in (:'owner', :'app');
SQL
) || fail "cannot read the list of roles"
[ "$roles" = 2 ] || fail "the roles $OWNER and $APP must exist before a restore (see deploy/postgres-init/01-roles.sh)"

exists=$(
  sql -v name="$name" <<'SQL'
select count(*) from pg_database where datname = :'name';
SQL
) || fail "cannot read the list of databases"
[ "$exists" = 0 ] || fail "a database named $name already exists; choose another name with --name"

say "Backup:        $dump"
say "               taken $taken from database \"$source_db\" (PostgreSQL $source_version)"
say "New database:  $name (owner $OWNER)"
say "Live database: $LIVE - not changed by this step"
say ""
if [ "$assume_yes" -ne 1 ]; then
  [ -t 0 ] || fail "no terminal to confirm on; add --yes to restore into the new database without asking"
  printf 'Type "restore" to create %s from this backup: ' "$name"
  read -r reply || reply=''
  [ "$reply" = restore ] || fail "not confirmed; nothing was changed"
fi

createdb --owner="$OWNER" "$name" || fail "could not create database $name; nothing was changed"
if ! pg_restore --exit-on-error --single-transaction --dbname="$name" "$dump"; then
  # Only the database created a moment ago by this run; it holds nothing.
  dropdb --if-exists "$name"
  fail "the restore failed; the empty database $name was removed and nothing else was changed"
fi

sql -v name="$name" -v app="$APP" <<'SQL' || fail "restored, but could not set who may connect to $name"
revoke all on database :"name" from public;
grant connect on database :"name" to :"app";
SQL

say ""
say "Restored into $name:"
psql -X -q -At -v ON_ERROR_STOP=1 -d "$name" <<'SQL' || say "  (could not read the summary; check the database by hand)"
select '  users:           ' || count(*) from app_user;
select '  rolling plans:   ' || count(*) from plan;
select '  inspections:     ' || count(*) ||
       coalesce(', latest saved ' || to_char(max(saved_at) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', '')
from inspection;
select '  audit log lines: ' || count(*) ||
       coalesce(', latest ' || to_char(max(occurred_at) at time zone 'UTC', 'YYYY-MM-DD HH24:MI') || ' UTC', '')
from audit_log;
select '  schema version:  ' || coalesce(max(id), 'none') from schema_migration;
SQL

replaced="${LIVE}_replaced_$(date -u +%Y%m%d_%H%M%S)"
live_exists=$(
  sql -v live="$LIVE" <<'SQL'
select count(*) from pg_database where datname = :'live';
SQL
) || live_exists=1

say ""
say "The live database $LIVE has not been changed."
if [ "$assume_yes" -eq 1 ] || [ ! -t 0 ]; then
  say "To inspect the restored copy: psql -d $name"
  exit 0
fi

say "To put the restored database into service:"
say "  1. stop the application and the backup job:  docker compose stop app backup"
if [ "$live_exists" != 0 ]; then
  say "  2. confirm below: $LIVE is renamed to $replaced (kept, not deleted)"
  say "     and $name becomes $LIVE"
else
  say "  2. confirm below: $name becomes $LIVE"
fi
say "  3. start them again:                         docker compose start app backup"
say ""
printf 'Type the name of the live database (%s) to switch now, or press Enter to leave it as it is: ' "$LIVE"
read -r reply || reply=''
if [ "$reply" != "$LIVE" ]; then
  say "Not switched. The restored copy stays available as $name."
  exit 0
fi

busy=$(
  sql -v live="$LIVE" -v name="$name" <<'SQL'
select coalesce(string_agg('  ' || usename || ' (' || coalesce(nullif(application_name, ''), 'no name') || ') from ' ||
                           coalesce(host(client_addr), 'this server'), E'\n'), '')
from pg_stat_activity
where datname in (:'live', :'name') and pid <> pg_backend_pid();
SQL
) || fail "could not check who is connected; not switched. The restored copy stays available as $name."
if [ -n "$busy" ]; then
  say "Not switched: these connections are still open."
  say "$busy"
  say "The restored copy stays available as $name. Stop the application and the backup job,"
  say "then finish the switch as the superuser (for example with: psql -d postgres):"
  [ "$live_exists" = 0 ] || say "  alter database \"$LIVE\" rename to \"$replaced\";"
  say "  alter database \"$name\" rename to \"$LIVE\";"
  exit 1
fi

if [ "$live_exists" != 0 ]; then
  sql -v live="$LIVE" -v name="$name" -v replaced="$replaced" <<'SQL' || fail "the switch failed; nothing was renamed. The restored copy stays available as $name."
begin;
alter database :"live" rename to :"replaced";
alter database :"name" rename to :"live";
commit;
SQL
  say "Switched. $LIVE is now the restored database; the previous one is kept as $replaced."
  say "When it is certain that the previous one is no longer needed, a database administrator can drop it."
else
  sql -v live="$LIVE" -v name="$name" <<'SQL' || fail "the switch failed; nothing was renamed. The restored copy stays available as $name."
alter database :"name" rename to :"live";
SQL
  say "Switched. $LIVE is now the restored database."
fi
say "Start the application and the backup job again: docker compose start app backup"
