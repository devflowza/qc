# Security

What protects the MSM QC Inspection System and its records, with the actual
values from the code. For IT staff and auditors. File names in brackets say
where each control is implemented.

## Summary

| Area | Control |
| --- | --- |
| Identity | One named account per person; no shared or anonymous entry |
| Passwords | scrypt hashes; configurable rules; lockout; temporary passwords must be changed |
| Sessions | Random token in an `HttpOnly`, `Secure`, `SameSite=Lax` cookie; idle and absolute limits enforced by the server |
| Request forgery | Custom request header on every API call plus a same-origin check on every change |
| Access control | Five user levels; one permission matrix checked on the server for every request |
| Database | Application signs in with a restricted role; the audit log cannot be changed or deleted |
| Transport | HTTPS only, terminated by the reverse proxy; the database is not reachable from outside the host |
| Traceability of actions | Every sign-in, change, approval, correction and export is in the audit log |

## Sign-in

`src/core/auth.ts`

- Usernames are 3 to 32 characters (lower-case letters, digits, dot, dash,
  underscore) and are compared without regard to case.
- A wrong username and a wrong password give the same answer, "Incorrect
  username or password." For an unknown username the server still computes a
  password hash, so the response time does not reveal whether the account
  exists.
- **Account lockout.** After 5 wrong passwords in a row (setting, 3 to 20) the
  account is locked for 15 minutes (setting, 1 to 1440). The user sees "This
  account is locked after too many failed attempts. Try again after 15 minutes
  or ask the administrator to unlock it." An administrator can unlock it at
  once. A successful sign-in resets the count.
- **Throttling by device.** 20 failed sign-ins from one client address within 15
  minutes block further attempts from that address ("Too many failed sign-in
  attempts from this device. Wait a few minutes and try again."). This applies
  only where the client address is known, see "Client address" below.
- A deactivated account is refused: "This account has been deactivated. Contact
  the system administrator."
- Every sign-in, failed sign-in, lockout and sign-out is written to the audit
  log with the client address.

## Passwords

### Storage

`src/server/platform.ts`

Passwords are hashed with **scrypt**: N = 65 536 (2^16), r = 8, p = 2, about
64 MB of memory per hash, a random 16-byte salt per password and a 32-byte
result. The password is Unicode-normalised (NFKC) first. The stored value is
`scrypt$N$r$p$salt$hash`; because the parameters are stored with each hash they
can be raised later without resetting anyone's password. Comparison is
constant-time. Passwords are never stored or logged in clear text.

### Rules

Checked whenever a password is set (by the user, by an administrator, or from
the server console). The values are settings; defaults in brackets.

| Rule | Default | Range |
| --- | --- | --- |
| Minimum length | 10 characters | 8 to 64 |
| Maximum length | 128 characters | fixed |
| Upper- and lower-case letters | required | on / off |
| A digit | required | on / off |
| A symbol | not required | on / off |
| Must not contain the username | always | fixed |
| Must differ from the current password | always, when the user changes it | fixed |

### Temporary passwords

A new account, a password reset by the administrator and a reset from the
server console all set a temporary password. Until the user has replaced it,
the server refuses everything except the account screen and sign-out
("Change your temporary password to continue."), and the interface shows only
the **My account** screen. A reset also unlocks the account and ends that
user's sessions. When a user changes their own password, their sessions on
other devices end.

## Sessions

`src/core/auth.ts`, `src/server/http.ts`, `src/ui/session.tsx`

- The session token is 32 random bytes. The database stores only its SHA-256,
  so a copy of the database does not contain usable session tokens.
- Cookie: `__Host-qc_session`, with `Path=/; HttpOnly; SameSite=Lax; Secure` and
  no expiry date, so the browser drops it when it closes. The `__Host-` prefix
  makes browsers accept it only over HTTPS and only for this exact host.
- **Absolute limit:** a session ends 12 hours after sign-in (setting
  **Longest session (hours)**, 1 to 24), whatever the activity.
- **Idle limit:** a session ends after 30 minutes without activity (setting
  **Automatic sign-out after (minutes idle)**, 5 to 240). The server enforces
  it; the browser warns 60 seconds before and then signs out. The background
  check for new alerts does not count as activity.
- Sessions end at once when the user signs out, when the account is
  deactivated or its user level is changed, and when its password is reset.
- The session is not bound to a network address, so a tablet that moves between
  access points stays signed in.

`QC_INSECURE_COOKIES=1` drops the `Secure` flag and the `__Host-` prefix (the
cookie is then called `qc_session`). It exists for trials over plain HTTP and
for the demonstration mode and must never be set in production.

## Request forgery (CSRF)

`src/server/http.ts`

1. Every `/api` request except the health check must carry the header
   `x-qc-request: 1`, which the application's own pages add. A page on another
   site cannot add a custom header without a cross-origin permission that this
   server never grants. Without it the answer is 403, "This request was not
   sent by the application."
2. Every request that changes data (POST, PUT, PATCH, DELETE) must also come
   from the application's own origin: the browser's `Sec-Fetch-Site` header must
   be `same-origin`; for browsers that do not send it, the `Origin` host must
   equal the request's `Host`, the proxy's `X-Forwarded-Host` (only when a proxy
   is trusted) or a host listed in `QC_PUBLIC_ORIGIN`.
3. The cookie is `SameSite=Lax`.

Request bodies must be JSON and at most 1 MB (the reverse proxy refuses
anything above 10 MB before it reaches the application). The server sends no
cross-origin permission headers at all.

## Security headers

`next.config.ts`, on every response:

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'` |
| `Strict-Transport-Security` | `max-age=31536000` |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `same-origin` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=()` |

The application loads no script, style, font or image from another site.
Inline script is allowed because the framework writes its page data that way;
the development server additionally allows `'unsafe-eval'`, the production
build does not. The `X-Powered-By` header is switched off and pages are marked
not to be indexed. The reverse proxy adds `Strict-Transport-Security`,
`X-Content-Type-Options`, `X-Frame-Options` and `Referrer-Policy` to any
response that lacks them and removes its own `Server` header.

API answers carry `cache-control: no-store`. Unexpected errors are logged on
the server and answered with a general message; no internal detail is sent to
the browser.

## Access control

`src/domain/permissions.ts`, `src/core/api.ts`

There are five user levels. Each API route names the function and level it
needs, and the server checks the signed-in user's level against the matrix
below on every request. The menus are built from the same matrix, but hiding a
menu is never the control: a request the level does not allow is answered with
403, "Your user level does not allow this action." The matrix is shown in the
application under **Administration ▾ → Access matrix**.

✓ = full access, View = read only, – = no access.

| Function | Admin | QC Manager | Inspector | Production | Viewer |
| --- | :-: | :-: | :-: | :-: | :-: |
| Manage Users & Access Levels | ✓ | – | – | – | – |
| Master Data Management | ✓ | ✓ | View | View | – |
| Approve Tolerance Limits | – | ✓ | – | – | – |
| Production Plans | ✓ | ✓ | View | ✓ | View |
| In-Process Inspection | View | ✓ | ✓ | View | View |
| Final Inspection | View | ✓ | ✓ | – | View |
| Correct Inspection Decision | – | ✓ | – | – | – |
| Review Inspections ¹ | – | ✓ | – | – | – |
| Feedback to Production | – | ✓ | ✓ | View | – |
| Acknowledge QC Alerts ¹ | – | – | – | ✓ | – |
| Reports & Exports | ✓ | ✓ | ✓ | ✓ | ✓ |
| Traceability Search | ✓ | ✓ | ✓ | ✓ | ✓ |
| Audit Log | ✓ | ✓ | – | – | – |
| System Settings & Backups ¹ | ✓ | – | – | – | – |

¹ Rows added during the build to the matrix of the proposal, to be confirmed
with the QC team: reviewing is workflow step 5 of the QC Manager;
acknowledging lets Production confirm an alert and record the action taken
without changing any inspection result; settings come from the Administrator
responsibilities.

Full names of the levels: Administrator, QC Manager, QC Inspector, Production /
Planner, Viewer (Management).

Further rules enforced by the server:

- The Administrator manages accounts and settings but cannot record, correct or
  review inspections and cannot approve limits.
- An administrator cannot change their own level or deactivate their own
  account, and the last active administrator cannot be removed.
- Only the QC Manager can approve, reject or retire inspection limits, mark an
  entry reviewed or correct a decision; a correction needs a written reason and
  keeps the original decision.
- Accounts are deactivated, never deleted, so past entries keep their author.

## Database

`deploy/postgres-init/01-roles.sh`, `src/server/pg/migrate.ts`,
`src/server/pg/migrations/0001_initial.ts`

| Role | Used by | May do |
| --- | --- | --- |
| `qc_owner` | Migration step, restore | Owns the tables; creates and alters the schema |
| `qc_app` | Application, backup job | Read and write rows. No schema changes. On `audit_log`: read and add only |
| `postgres` (superuser) | Database administrator, restore script | Everything; never used by the application |

After each migration run the application role is granted select, insert,
update and delete on the tables, and update, delete and truncate on
`audit_log` are revoked from it again. Independently of privileges, triggers
on `audit_log` raise an error on any update, delete or truncate, also for the
owner. Removing audit entries therefore takes a deliberate act by a database
superuser (dropping the trigger), which is outside the application.

In the Docker Compose set-up the database listens only on an internal network
with no route from outside the host; its port is not published. Values
supplied by users reach SQL only as bound parameters. The application's
statements are cancelled after 30 seconds.

## Client address and proxies

`src/server/http.ts`

The client address written to the audit log and used for throttling is taken
from `X-Forwarded-For` only when `QC_TRUST_PROXY` says how many reverse proxies
stand in front of the application (1 in the Compose set-up, where the proxy is
the only way in). It is read that many places from the end of the header, so a
value forged by the client is ignored. Without the setting the address is left
empty, and throttling by device is not applied. Set it only when the proxies
are the only route to the application.

## Data at rest and exports

- **Backups contain everything**, including the password hashes and the audit
  log. Backup files are written readable by their owner only; treat copies with
  the same care as the database (see [backup-restore.md](backup-restore.md)).
- `.env` holds the database passwords and, until removed, the first
  administrator's password: keep it readable only by the account that runs the
  system (`chmod 600 .env`) and out of version control.
- Encryption of the disk or volume is not provided by the application; use the
  server's own disk encryption if the plant's policy asks for it.
- CSV exports are available to every user level (Reports & Exports). Each
  export is recorded in the audit log with the filters used. Cells that begin
  with `=`, `+`, `-` or `@` and are not numbers are prefixed with an apostrophe
  so that a spreadsheet does not run them as formulas.
- Unsaved entries are kept as a draft in the browser's local storage on the
  device, per user and stage, until saved or discarded. Shared tablets should
  be signed out of when handed over; the draft of one user is not shown to
  another.

## Deliberately not included

| Not included | Consequence |
| --- | --- |
| Two-factor authentication, single sign-on, directory (LDAP / Active Directory) integration | Accounts and passwords are managed inside the system |
| E-mail or SMS | No "forgot password" link: an administrator resets passwords. No notification outside the application |
| Self-registration | Only an administrator creates accounts |
| Password expiry and password history | A password stays valid until changed or reset; only re-use of the current one is refused |
| Electronic signatures | Review and approval are recorded against the signed-in account, without a second password entry |
| A screen for deleting inspection entries | Entries are corrected with a reason, not deleted |
| Retention or purge of the audit log | The log grows for the life of the system |
| Encryption at rest | See above |

## Go-live hardening checklist

- [ ] HTTPS in place with a certificate the client devices trust; plain HTTP
      only redirects.
- [ ] `QC_INSECURE_COOKIES` and `QC_STORAGE` are **not** set.
- [ ] Three different long random database passwords; `.env` is mode 600.
- [ ] First administrator signed in and changed the password; `QC_ADMIN_*`
      lines removed from `.env`.
- [ ] A second administrator account exists, so one locked or absent
      administrator does not block user management.
- [ ] One named account per person; no shared accounts on the tablets.
- [ ] Password, lockout and sign-out settings reviewed against the plant's
      policy (Settings → Sign-in security).
- [ ] Only ports 80 and 443 of the server are reachable from the plant network;
      the database port is not.
- [ ] `QC_TRUST_PROXY` matches the real number of proxies (1 with the supplied
      Compose file).
- [ ] Backups are copied to another machine or site, and one restore drill has
      been carried out.
- [ ] Host firewall, operating system updates and time synchronisation are
      set up on the server.
- [ ] The procedure for the console password reset is known to IT and access
      to the server console is restricted.
