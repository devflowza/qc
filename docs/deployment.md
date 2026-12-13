# Deployment guide

Installing, upgrading and watching the MSM QC Inspection System on a single
server. For IT staff. The examples use `qc.example.com`; replace it with the
address chosen for the plant.

## What is installed

`docker-compose.yml` (project name `msm-qc`) runs five services:

| Service | Image | Purpose |
| --- | --- | --- |
| `db` | `postgres:16` | The database. Not published outside the host |
| `migrate` | the application image | Runs at every start, then exits: brings the schema up to date as `qc_owner`, fills the master data, creates the first administrator |
| `app` | the application image | The application, port 3000 inside the Compose network; signs in to the database as `qc_app` |
| `caddy` | `caddy:2` | HTTPS for `QC_DOMAIN` on ports 80 and 443; HTTP is redirected to HTTPS |
| `backup` | `postgres:16` | One database backup a night into the `backups` volume |

Data lives in four named volumes: `db-data` (database), `backups` (backup
files), `caddy-data` (certificates and their keys) and `caddy-config`. Two
networks separate the traffic: `frontend` (proxy to application) and `backend`
(application, migration and backup to database), the latter internal with no
route to or from outside the host.

## Prerequisites

- A 64-bit Linux server with Docker Engine and the Compose plugin (the
  `docker compose` command). The image build uses BuildKit cache mounts,
  standard in current Docker releases.
- A DNS name for the system that the client devices resolve to the server.
- Ports 80 and 443 open from the plant network to the server (443/udp as well
  if HTTP/3 is wanted). No other port needs to be reachable.
- During installation: access to the image registry and the npm registry, or a
  company registry that mirrors them (see `QC_IMAGE`, `POSTGRES_IMAGE` and
  `CADDY_IMAGE` below).
- A place on another machine or site for copies of the backups.
- Correct time on the server (NTP).

### Sizing

A recommendation for one mill with a handful of tablets and office users, to be
reviewed against real use after the first months. It is not a measured limit.

| Resource | Recommended | What drives it |
| --- | --- | --- |
| CPU | 2 cores | Each sign-in computes one password hash; reports are built in the database |
| Memory | 4 GB | Each password hash uses about 64 MB for a moment; the database container is given 256 MB of shared memory; the application opens at most 10 database connections |
| Disk | 40 GB, on storage that survives a server failure where possible | Database, 30 days of nightly backups by default, container logs (at most 50 MB per service) |

The **Database and backups** panel of the Settings screen shows the current
database size and the size of each backup; use it to follow growth.

## First start with Docker Compose

### 1. Put the files on the server

Copy the repository (or the release archive) to a directory such as
`/opt/msm-qc` and work in that directory.

### 2. Create `.env`

```bash
cp .env.example .env
```

```bash
chmod 600 .env
```

`.env` holds passwords. Keep it out of version control and readable only by the
account that runs the system. Set at least:

| Setting | Value |
| --- | --- |
| `QC_DOMAIN` | The address users open, for example `qc.example.com` |
| `QC_TLS` | `auto`, `internal` or `files` (next step) |
| `POSTGRES_PASSWORD`, `POSTGRES_OWNER_PASSWORD`, `POSTGRES_APP_PASSWORD` | Three different long random values, letters and digits only |
| `QC_ADMIN_USERNAME`, `QC_ADMIN_PASSWORD`, `QC_ADMIN_NAME` | The first administrator |

A suitable password generator, run once per password:

```bash
openssl rand -hex 24
```

The database passwords are applied when the database volume is first created.
Changing them later needs `ALTER ROLE` in the database as well as the new value
in `.env`. Letters and digits only, because they are placed inside connection
addresses.

### 3. Choose where the certificate comes from

| `QC_TLS` | Certificate | Needs |
| --- | --- | --- |
| `auto` (default) | Public certificate from Let's Encrypt, obtained and renewed automatically | A public DNS record for the domain and ports 80 and 443 reachable from the internet |
| `internal` | Issued by the proxy's own local authority | The authority's root certificate installed on every client device |
| `files` | Issued by the company's certificate authority | `deploy/certs/qc.crt` (certificate and chain) and `deploy/certs/qc.key` (private key) |

For a plant network without a route from the internet use `internal` or
`files`.

With `internal`, export the root certificate after the first start and install
it on the tablets and PCs:

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt qc-root.crt
```

With `files`, renew by replacing the two files and restarting the proxy:

```bash
docker compose restart caddy
```

Files placed in `deploy/certs` are ignored by version control and are not
copied into the application image.

### 4. First administrator

`QC_ADMIN_PASSWORD` must meet the password rules (by default at least 10
characters with upper- and lower-case letters and a number, and it must not
contain the username). It is a temporary password: the administrator has to
change it at the first sign-in. The three `QC_ADMIN_*` values are read only
while the system has no user at all.

### 5. Start

```bash
docker compose up -d --build
```

This builds the application image, creates the volumes, starts the database,
runs the migration step and then starts the application, the proxy and the
backup job. The first build downloads the base images and the dependencies,
which can take several minutes.

### 6. Check

```bash
docker compose ps
```

Expected: `db` and `app` healthy, `caddy` and `backup` running, `migrate`
exited with code 0.

```bash
docker compose logs migrate
```

Expected lines include `[db:migrate] applied 0001_initial`, `[db:migrate]
granted row access to qc_app (audit_log: select and insert only)`, `[db:seed]
master data: 880 sections, 19 grades, 22 defects added` and `[db:seed] first
administrator "admin" created; the password must be changed at first sign-in`.

If the migration step failed, the application does not start. The usual causes
on a first start are an empty `QC_ADMIN_PASSWORD` (`no user exists yet. Set
QC_ADMIN_USERNAME and QC_ADMIN_PASSWORD and run again.`) or one that does not
meet the rules (`QC_ADMIN_PASSWORD: ...`). Correct `.env` and run the start
command again.

Then open `https://qc.example.com`, sign in as the first administrator and
choose a new password when asked.

### 7. Afterwards

- Remove the three `QC_ADMIN_*` lines from `.env`.
- Create a second administrator account and the users' accounts (administrator
  guide).
- Review **Administration ▾ → Settings**: organisation name, plant time zone,
  sign-in security.
- Take a first backup by hand and arrange the off-machine copy
  ([backup-restore.md](backup-restore.md)).
- Work through the hardening checklist in [security.md](security.md) and the
  first-install checklist at the end of this guide.

## Everyday commands

| Task | Command |
| --- | --- |
| State and health | `docker compose ps` |
| Application log | `docker compose logs -f app` |
| Proxy (access) log | `docker compose logs -f caddy` |
| Backup log | `docker compose logs backup` |
| Back up now | `docker compose exec backup sh /opt/qc/backup.sh` |
| List backups / restore one | `docker compose exec db sh /opt/qc/restore.sh` |
| Pending schema changes | `docker compose run --rm migrate node tools/db-migrate.cjs --status` |
| Console password reset | `docker compose run --rm migrate node tools/user-reset-password.cjs USERNAME --generate` |
| Stop everything (data is kept) | `docker compose down` |
| Start again | `docker compose up -d` |

Never add `-v` to `docker compose down`: it deletes the volumes, and with them
the database and the backups.

## Upgrade

1. Take a backup and confirm it completed:

   ```bash
   docker compose exec backup sh /opt/qc/backup.sh
   ```

2. Replace the application files with the new version. Keep `.env` and
   `deploy/certs`.
3. Rebuild and restart:

   ```bash
   docker compose up -d --build
   ```

   The migration step runs before the new application starts. If it fails, the
   new application is not started; read `docker compose logs migrate`.
4. Check `docker compose ps` and sign in.

Schema migrations only go forward. To return to the previous version after a
migration has changed the schema, start the previous version's files and
restore the backup taken in step 1.

Base images receive security fixes only when they are pulled again. Rebuild
with fresh images on a regular schedule, for example monthly:

```bash
docker compose build --pull
```

```bash
docker compose pull db caddy
```

```bash
docker compose up -d
```

## Monitoring and health

- **Health address.** `GET https://qc.example.com/api/health` answers
  `{"ok":true,"time":"..."}` with status 200 when the application can read
  from the database. It needs no sign-in and no special header, and reveals
  nothing else. Any other status means the system is not usable.

  ```bash
  curl -fsS https://qc.example.com/api/health
  ```

- **Container health.** The application container checks the same address every
  30 seconds; the database container checks that PostgreSQL accepts
  connections. `docker compose ps` shows both.
- **While the application starts or is being replaced** the proxy answers 503
  with `Retry-After: 15` and a short message.
- **Start-up messages** in the application log: `[qc] database ready`, or the
  reason it is not: `DATABASE_URL is not set`, `the database schema is not up
  to date ... Run: npm run db:migrate`, `the database has no users yet`, `the
  database cannot be reached`.
- **Errors.** Unexpected server errors are logged with the prefix `[api]`;
  users see only a general message.
- **Backups.** Settings → **Database and backups** lists the last 30 backup
  runs with their result. A failed run is also in `docker compose logs backup`
  as a line containing `FAILED`.
- **Logs** use Docker's `json-file` driver, limited to five files of 10 MB per
  service. The proxy writes one JSON line per request.

Worth alerting on from the plant's monitoring: the health address not
answering 200, no successful backup in the last 26 hours, and free disk space.

## Running without Docker

The application is an ordinary Node.js server; Docker is a convenience, not a
requirement.

1. **Software:** Node.js 22 or later, PostgreSQL 15 or later, a reverse proxy
   that terminates HTTPS.
2. **Database:** create the roles and the database with the five statements in
   `deploy/postgres-init/01-roles.sh` (as a database superuser).
3. **Build**, as an unprivileged user in the application directory:

   ```bash
   npm ci
   ```

   ```bash
   npm run build
   ```

   The result is a self-contained server in `.next/standalone`. It also needs
   the static files copied beside it (this is what `npm run start:standalone`
   does before it starts the server):

   ```bash
   mkdir -p .next/standalone/.next public && cp -r .next/static .next/standalone/.next/ && cp -r public .next/standalone/
   ```
4. **Schema and first administrator**, with the variables exported in the shell
   (these commands do not read `.env`):

   ```bash
   DATABASE_MIGRATE_URL='postgres://qc_owner:PASSWORD@127.0.0.1:5432/qc' npm run db:migrate
   ```

   ```bash
   DATABASE_URL='postgres://qc_app:PASSWORD@127.0.0.1:5432/qc' QC_ADMIN_USERNAME=admin QC_ADMIN_PASSWORD='...' npm run db:seed
   ```

   Run `db:migrate` again at every upgrade, before starting the new build.
5. **Service.** Outline of a systemd unit (adapt paths and user):

   ```ini
   [Service]
   User=msmqc
   WorkingDirectory=/opt/msm-qc/.next/standalone
   EnvironmentFile=/etc/msm-qc/env
   ExecStart=/usr/bin/node server.js
   Restart=on-failure
   ```

   with, in the environment file (mode 600): `NODE_ENV=production`,
   `PORT=3000`, `HOSTNAME=127.0.0.1`, `DATABASE_URL=...` (the `qc_app` role),
   `QC_TRUST_PROXY=1` and, if the proxy rewrites the `Host` header,
   `QC_PUBLIC_ORIGIN=https://qc.example.com`.
6. **Reverse proxy requirements:**
   - serve HTTPS only and redirect HTTP; without HTTPS the browsers will not
     keep the session cookie;
   - pass the browser's `Host` header on unchanged, or set `QC_PUBLIC_ORIGIN`;
   - set `X-Forwarded-For` itself and discard any value sent by the client;
   - be the only way to reach the application: let the application listen on
     the loopback address or block its port with a firewall. Only then is
     `QC_TRUST_PROXY=1` correct;
   - limit request bodies (the supplied proxy configuration uses 10 MB; the
     application itself accepts 1 MB).
7. **Backups:** `deploy/backup/backup.sh` works outside Docker too. It needs
   the PostgreSQL client programs and reads the standard `PG*` variables and
   `BACKUP_DIR`; run it from the system's scheduler.

A caution about `.env` in this mode: the framework's build copies a `.env` file
it finds in the project into `.next/standalone`, where the server reads it as
default values. Either build without a `.env` in the directory and give the
service its settings through the environment file above, or treat
`.next/standalone/.env` as the secret it then is.

## Settings reference

### Docker Compose (`.env`, read by `docker-compose.yml`)

| Variable | Default | Read by | Meaning |
| --- | --- | --- | --- |
| `QC_DOMAIN` | none, required | proxy, application | Address the users open. HTTPS is served for this name, and changes are accepted only from its pages |
| `QC_TLS` | `auto` | proxy (`deploy/Caddyfile`) | `auto`, `internal` or `files`, see above |
| `POSTGRES_PASSWORD` | none, required | database | PostgreSQL superuser, for a database administrator only; never used by the application |
| `POSTGRES_OWNER_PASSWORD` | none, required | database init script, migration step | Password of `qc_owner` |
| `POSTGRES_APP_PASSWORD` | none, required | database init script, application, backup job | Password of `qc_app` |
| `QC_ADMIN_USERNAME` | `admin` in the template | migration step (`db-seed`) | First administrator; read only while no user exists |
| `QC_ADMIN_PASSWORD` | none | migration step | Temporary password of the first administrator |
| `QC_ADMIN_NAME` | `System Administrator` in the template | migration step | Full name of the first administrator |
| `BACKUP_TIME` | `01:30` | backup job | Time of the nightly backup, `HH:MM` in the containers' time zone |
| `BACKUP_KEEP_DAYS` | `30` | backup job | Backups older than this are deleted after a successful backup; `0` keeps all |
| `TZ` | `Asia/Muscat` | database, migration, application, backup containers | Time zone of log times and of the backup schedule. The plant time zone for dates in the application is a setting in the application |
| `QC_IMAGE` | `msm-qc:local`, built on the server | Compose | Use an application image built elsewhere |
| `POSTGRES_IMAGE` | `postgres:16` | Compose | Take the database image from a company registry. Stay on major version 16 and on the Debian-based image, not `-alpine` (the backup job relies on its tools) |
| `CADDY_IMAGE` | `caddy:2` | Compose | Take the proxy image from a company registry |

### Application (set by Compose itself; set them by hand without Docker)

| Variable | Default | Read by | Meaning |
| --- | --- | --- | --- |
| `DATABASE_URL` | none | `src/server/pg/pool.ts`, maintenance commands | The application's connection (role `qc_app`) |
| `DATABASE_MIGRATE_URL` | falls back to `DATABASE_URL` | `src/server/pg/cli.ts` | The owner's connection, used by `db:migrate` |
| `QC_APP_ROLE` | `qc_app` | `src/server/pg/migrate.ts` | Role granted row access after each migration |
| `QC_DB_POOL_MAX` | `10` | `src/server/pg/pool.ts` | Largest number of database connections |
| `QC_TRUST_PROXY` | unset | `src/server/http.ts` | Number of reverse proxies in front of the application. Unset: the client address is left empty |
| `QC_PUBLIC_ORIGIN` | unset | `src/server/http.ts` | The application's address(es) as typed in the browser, comma-separated; needed only when a proxy does not pass the `Host` header on |
| `QC_INSECURE_COOKIES` | unset | `src/server/http.ts` | `1` sends the session cookie without `Secure`, for a trial over plain HTTP. Never in production |
| `QC_STORAGE` | unset (PostgreSQL) | `src/server/app.ts` | `memory` runs on demonstration data without a database. Never in production |
| `PORT`, `HOSTNAME` | `3000`, set to `0.0.0.0` in the image | the standalone server | Where the application listens |
| `QC_NEW_PASSWORD` | unset | `scripts/user-reset-password.ts` | New password for the console password reset, instead of a prompt |

### Tests (developers only)

| Variable | Default | Meaning |
| --- | --- | --- |
| `QC_TEST_PG` | unset | `1` runs the storage and API suites against PostgreSQL |
| `QC_TEST_DATABASE_URL` | `postgres://qc_test:qc_test@127.0.0.1:5432/qc_test` | Throw-away database; its name must contain `test` |
| `QC_TEST_APP_ROLE` | `qc_test_app` | Role used by the grants test |
| `E2E_BASE_URL` | unset | Run the browser tests against a server that is already running |

The restore script has its own variables (`QC_DATABASE`, `QC_OWNER_ROLE`,
`QC_APP_ROLE`, `BACKUP_DIR`), described in [backup-restore.md](backup-restore.md).

## Lifecycle

| Component | In use | End of support by its makers | Action |
| --- | --- | --- | --- |
| Node.js | 26 (image `node:26-bookworm-slim`); all test suites also pass on 22 | 30 April 2029 | Plan the move to the next long-term-support release before that date |
| PostgreSQL | 16 | November 2028 | Plan a major-version upgrade (dump and restore into the new version) before that date |
| Proxy | `caddy:2` | follows the 2.x line | Pull the image regularly |

A major PostgreSQL upgrade is not a change of the image tag: the data volume
belongs to its major version. Restore a backup into the new version on a test
machine first.

## First-install checklist: not yet verified on a Docker host

The build environment had no Docker daemon, so the image build and `docker
compose up` have not been executed there. What was done instead: every step of
the `Dockerfile` was carried out by hand (build without a database, bundling
of the maintenance commands, migration and seed run twice, standalone server
started as the restricted database role with health check, sign-in and
request checks), `docker compose config` accepts the Compose file, the proxy
configuration validates, and the backup and restore scripts were run against
a local PostgreSQL 16. Confirm the remaining points on the first installation:

- [ ] `docker compose up -d --build` builds the image and completes.
- [ ] `docker compose ps`: `db` and `app` healthy, `migrate` exited 0, `caddy`
      and `backup` running.
- [ ] The database init script created the roles: `docker compose exec db psql
      -U postgres -c '\du'` lists `qc_owner` and `qc_app`.
- [ ] The application runs as the unprivileged `node` user with all
      capabilities dropped (as configured) and still answers the health check.
- [ ] The certificate is obtained in the chosen `QC_TLS` mode and the browsers
      of the tablets accept it.
- [ ] First administrator signs in and is made to change the password.
- [ ] The audit log shows the client address of that sign-in (confirms
      `QC_TRUST_PROXY`).
- [ ] A backup taken by hand appears in the `backups` volume and under
      Settings → **Database and backups**.
- [ ] The backup job logs its schedule line (`one backup a day at ...`) and the
      first nightly backup arrives.
- [ ] The copy of the backups to another machine works as set up.
- [ ] A restore drill succeeds ([backup-restore.md](backup-restore.md)).
