# Backup and restore

How the database of the MSM QC Inspection System is backed up, where the files
are, and how to bring a backup back. For IT staff. Everything here describes
what the three scripts in `deploy/backup` do: `backup.sh`, `backup-loop.sh` and
`restore.sh`. Commands are for the Docker Compose set-up.

## What is backed up

One backup is one file: a complete dump of the `qc` database in PostgreSQL's
custom format (`pg_dump --format=custom`, compressed, restored with
`pg_restore`). It contains **everything in the database**: inspection entries,
plans, master data, limit sets, settings, the audit log, and the user accounts
with their password hashes.

Not in the backup, and to be kept safe separately:

| Item | Where it is | Why it matters |
| --- | --- | --- |
| `.env` | Application directory on the server | Database passwords and settings |
| Certificates and keys | Volume `caddy-data`; `deploy/certs` with `QC_TLS=files` | HTTPS; with `QC_TLS=internal` also the local authority the devices trust |
| The application version in use | The release files | To rebuild the same version |

Because a backup holds password hashes and the whole audit trail, a copy of a
backup deserves the same protection as the database itself.

## Schedule and retention

- The `backup` service takes **one backup a day** at `BACKUP_TIME` (default
  `01:30`, 24-hour clock, in the containers' time zone `TZ`, default
  `Asia/Muscat`).
- Backups older than `BACKUP_KEEP_DAYS` (default `30`) are deleted, **but only
  after a backup has succeeded**. A series of failed nights therefore never
  removes the last good backups. `0` keeps every backup.
- A failed night is logged and recorded; the next attempt is the following
  night. Nothing retries in between: after a failure, take a backup by hand
  once the cause is fixed.

Both settings are in `.env`; apply a change with `docker compose up -d`.

## Where the files are

- Volume `backups` of the Compose project, mounted at `/backups` in the
  `backup` container (read and write) and in the `db` container (read only, for
  the restore script).
- File names: `qc-<UTC date and time>.dump`, for example
  `qc-20261210T213000Z.dump`. The time in the name is UTC, not plant time.
- Files are created readable by their owner only.
- A file being written is called `.partial-qc-....dump` and is renamed only
  after it has been checked, so every `qc-*.dump` is a complete backup.

## What a backup run does

1. Takes a lock so that two backups never run at once.
2. Records the start in the table `backup_run` (any earlier run still marked
   as running is closed as "Interrupted").
3. Writes the dump to a partial file and reads its table of contents back with
   `pg_restore --list` to prove the archive is complete.
4. Renames the file, records the size and the result, and deletes backups past
   the retention period.

The job signs in to the database as `qc_app`, the same restricted role as the
application: enough to read every table and to add its own run record.

The application shows the runs under **Administration ▾ → Settings →
Database and backups**: the time of the last successful backup and a table of
the last 30 runs (started, finished, file, size, result **Completed**,
**Failed** or **Running**, with the error text for a failed run).

One limit to know: if the database cannot be reached at all, the job cannot
record its failure there. The only trace is then the container log, and the
Settings screen simply shows no new run.

## Copy the backups off the machine

The `backups` volume is on the same server as the database. A failed disk or a
lost server takes both. **Copy the backup files to another machine or site on a
schedule**; this is not done by the supplied scripts.

Copy the current files out of the volume into a directory on the host:

```bash
mkdir -p backups
```

```bash
docker compose cp backup:/backups/. ./backups/
```

and send that directory on with the plant's usual tool (file-server copy,
`rsync`, backup agent). Keep the copied files as private as the originals. The
directory `backups/` in the application directory is ignored by version
control. Alternatively, mount a network share in place of
the `backups` volume in `docker-compose.yml`, so that the files are written
there directly.

Whichever way is chosen, check from time to time that the newest file at the
other location is from last night.

## Back up now

```bash
docker compose exec backup sh /opt/qc/backup.sh
```

The last line is `[backup] ... ok: qc-<time>.dump (<size> bytes)` on success or
`[backup] ... FAILED: <reason>` on failure. Take a backup by hand before every
upgrade and before any maintenance on the server.

## List the backups

```bash
docker compose exec db sh /opt/qc/restore.sh
```

Without a file name the script changes nothing: it prints its usage and the
backups in the volume, newest first, with their sizes.

## Restore a backup

The restore script is built so that a mistake cannot destroy data:

- it restores into a **new** database next to the live one;
- the live database is touched only at the very end, and only after its name
  has been typed;
- the previous live database is then **renamed and kept**, never dropped;
- the script never drops or overwrites a database that holds data.

### Step 1: restore into a new database

```bash
docker compose exec db sh /opt/qc/restore.sh qc-20261210T213000Z.dump
```

The script checks that the file is a complete archive, shows when and from
which database and PostgreSQL version it was taken, and names the new
database (`qc_restore_<UTC date>_<time>`, or the name given with `--name`). It
then asks:

```
Type "restore" to create qc_restore_... from this backup:
```

After the word `restore` it creates the database, owned by `qc_owner`, and
loads the backup in a single transaction. If loading fails, the script removes
the new, still empty database and nothing else has changed.

When it has finished it prints what the restored copy holds: number of users,
rolling plans, inspections (with the time of the latest one), audit log lines
(with the time of the latest) and the schema version. **Read this summary
before going on.** Everything entered after the backup was taken is not in it.

### Step 2: put it into service (switch-over)

The script now prints the three steps and waits:

```
Type the name of the live database (qc) to switch now, or press Enter to leave it as it is:
```

1. In a second terminal, stop the application and the backup job, so that
   nobody is connected to the database:

   ```bash
   docker compose stop app backup
   ```

2. In the first terminal type the live database's name, `qc`, and press Enter.
   The live database is renamed to `qc_replaced_<UTC date>_<time>` and the
   restored one becomes `qc`. Both renames happen together or not at all.
3. Start the services again:

   ```bash
   docker compose start app backup
   ```

Pressing Enter without typing the name leaves everything as it is; the restored
copy stays available under its own name.

If connections to the database are still open, the script does not switch. It
lists the connections and prints the two `alter database ... rename to ...`
statements, so that a database administrator can finish the switch by hand
once the application and the backup job are stopped.

### Step 3: afterwards

- Sign in and check the latest entries and the audit log.
- If the backup was taken with an older version of the application than the
  one installed, bring its schema up to date before use:

  ```bash
  docker compose run --rm migrate
  ```

- Tell the users which period has to be entered again.
- The previous database is still on the server as `qc_replaced_...`. When it is
  certain that it is no longer needed, a database administrator can drop it.
  Until then it uses disk space.

### Options

| Option | Effect |
| --- | --- |
| `--name NAME` | Name of the new database. Lower-case letters, digits and underscores, not starting with a digit, at most 63 characters. Must not exist yet |
| `--yes` | Creates the new database without asking. **Never switches**: the switch-over is only ever done after the live name is typed at a terminal |

The script's own variables, rarely needed: `QC_DATABASE` (live database, default
`qc`), `QC_OWNER_ROLE` (`qc_owner`), `QC_APP_ROLE` (`qc_app`), `BACKUP_DIR`
(`/backups`). The roles must exist before a restore; on the Compose set-up they
always do.

### Restoring on another server

After a lost server: install the system on the new server as in the deployment
guide (this creates the roles and an empty database), copy the backup file into
the backups volume, then restore and switch as above.

```bash
docker compose cp ./qc-20261210T213000Z.dump backup:/backups/
```

The script also runs outside Docker against any PostgreSQL server: set the
standard `PGHOST`, `PGUSER` and `PGPASSWORD` variables to a superuser
connection and give the path of the dump. The backup must be restored into the
same or a newer PostgreSQL major version than it was taken from.

## Restore drill

A backup that has never been restored is a hope, not a backup. **Run a drill
after installation and then at least every three months**, and after every
upgrade of PostgreSQL:

```bash
docker compose exec db sh /opt/qc/restore.sh --yes --name qc_drill qc-20261210T213000Z.dump
```

This restores into `qc_drill` without touching the live system and prints the
summary. Compare the counts and the latest times with what the application
shows, then remove the drill copy:

```bash
docker compose exec db dropdb -U postgres qc_drill
```

Record the date, the file used and the result of each drill. A drill with a
file fetched back from the off-machine copy tests that copy as well.

## When the last backup failed

1. Find the reason. Settings → **Database and backups** shows the error text of
   a failed run; the same is in the log:

   ```bash
   docker compose logs --tail 50 backup
   ```

2. Usual causes:

   | Message | Cause and action |
   | --- | --- |
   | `FAILED: cannot record the backup in the database` | The database was not reachable. Check `docker compose ps` and the `db` log |
   | `FAILED:` followed by a `pg_dump` error | Most often a full disk. Check free space in the backups volume and on the server |
   | `Interrupted: the backup job stopped before it finished.` (shown on an older run) | The container or the server stopped during a backup. The next run closes the record; no action if later runs completed |
   | `another backup is still running; nothing done` | A backup by hand overlapped the nightly one. Wait and repeat |
   | `BACKUP_TIME must be HH:MM (24-hour clock)` | The setting in `.env` is malformed, so the job does not run at all. Correct it and run `docker compose up -d` |
   | No new run listed and nothing in the log | The `backup` container is not running. `docker compose ps`, then `docker compose up -d` |

3. Take a backup by hand and confirm that it completes:

   ```bash
   docker compose exec backup sh /opt/qc/backup.sh
   ```

4. If the cause was disk space, do not delete backup files by hand before a new
   backup has succeeded, unless there is no other way to make room; reduce
   `BACKUP_KEEP_DAYS` instead and let the next successful run clear the old
   files.

The application does not raise an alarm by itself when backups stop. Include
"last successful backup is from last night" in the daily or weekly checks, or
watch it from the plant's monitoring.
