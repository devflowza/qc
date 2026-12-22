---
paths:
  - "src/core/**"
  - "src/domain/**"
  - "src/server/http.ts"
  - "src/app/api/**"
  - "src/platform/**"
  - "demo/platform/**"
  - "tests/api.test.ts"
---

# API, services and domain rules

- **One route table.** Every operation is one row of `ROUTES` in
  `src/core/api.ts`: method, path, required access, handler. Access is
  `'public'`, `'user'`, or `[function, level]` pairs from the permission matrix
  (`need('masterData', 'full')`). Do not check permissions anywhere else.
- **The permission matrix** is in `src/domain/permissions.ts`. `tests/api.test.ts`
  walks the route table to prove each user level reaches exactly what the matrix
  grants, so a new route or a changed level needs that test to agree.
- Routes marked `always` stay usable while a temporary password must be changed;
  everything else answers `password_change_required`. Only sign-out and
  own-account routes belong there.
- **The API is framework-free**: it takes a plain request object and returns a
  plain response object. Cookies, the `x-qc-request` header and origin check, and
  the 1 MB JSON body limit belong in `src/server/http.ts`.
- **Services write their own audit entries** through the one `audit` helper, with
  values before and after for changes. A new state-changing operation without an
  audit entry is a bug.
- **`src/domain/` has no I/O.** No database, no `fetch`, no framework import, no
  `Date.now()` it was not handed. The browser and the server run the same code.
- **Stored results never change.** An inspection keeps a snapshot of the limits it
  was judged against; do not recompute a stored decision from current limits.
- Saves are idempotent on `clientRef`; saving an entry, approving a limit set and
  correcting a decision each run in one transaction (`Repo` transactions).
- **Tolerance changes are checked against the prototype.**
  `tests/prototype-parity.test.ts` compares `src/domain/limits.ts` with
  `tests/fixtures/prototype-engine.json.gz` for every catalogue section. The
  fixture is rebuilt only from a new prototype revision
  (`scripts/make-parity-fixture.mjs`); intended differences are listed in
  `docs/prototype-parity.md`.
- **A new API call used by a screen needs a demonstration counterpart.** The
  single-file demonstration replaces `src/platform/api.ts` and `nav.tsx` with
  `demo/platform/`; run `npm run demo:build` after touching either side.
