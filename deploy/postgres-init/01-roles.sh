#!/bin/sh
# Runs once, when the database volume is first initialised (the official
# postgres image runs the scripts in /docker-entrypoint-initdb.d as the
# superuser). It does not run again on later starts.
#
# Creates the database and the two roles the system uses:
#   qc_owner  owns the tables; used only to migrate the schema and to restore
#   qc_app    the application's login: reads and writes rows, cannot change the
#             schema and cannot change or delete audit log entries
#
# On a PostgreSQL server that is not run from docker-compose.yml, a database
# administrator runs the same five statements by hand.

# In a subshell, so that the options below never leak into the image's entrypoint.
(
  set -eu
  : "${POSTGRES_OWNER_PASSWORD:?POSTGRES_OWNER_PASSWORD is not set}"
  : "${POSTGRES_APP_PASSWORD:?POSTGRES_APP_PASSWORD is not set}"

  psql -X -v ON_ERROR_STOP=1 --username "${POSTGRES_USER:-postgres}" --dbname postgres \
    -v owner_password="$POSTGRES_OWNER_PASSWORD" \
    -v app_password="$POSTGRES_APP_PASSWORD" <<'SQL'
create role qc_owner login password :'owner_password';
create role qc_app login password :'app_password';
create database qc owner qc_owner;
revoke all on database qc from public;
grant connect on database qc to qc_app;
SQL
)
