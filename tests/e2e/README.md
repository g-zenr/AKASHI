# Akashi browser E2E tests

Real-stack Playwright tests against the Docker Compose app
(`http://127.0.0.1:8080`, Go API serving the built frontend). No mocks:
the `authed` fixture creates a fresh workspace per test through the real
API and drives the real UI with synthetic data. Owner credentials are read
from the repo-root `.env` at runtime and are never printed.

## Run

From this directory (root-independent; no repo-root install needed):

```sh
npm ci
npm run install-browsers   # playwright install chromium firefox webkit
npm test                   # all configured projects
npm run test:chromium
npm run test:iphone
npm run screenshots        # writes docs/screenshots/*.png (desktop + mobile + 320px)
```

The stack must be running first (`docker compose up -d --build api` from
the repo root, plus `docker compose run --rm migrate up` after migrations
land — see `docs/execution/BACKEND_DEFECTS.md` BD-02).

## Projects

- `chromium` — Desktop Chrome. On Windows it uses the signed system Chrome
  (`channel: 'chrome'`) because Windows Application Control blocks
  Playwright's unsigned bundled Chromium on the QA host; other platforms
  use the bundled build.
- `iphone` — iPhone-sized profile (390x844, touch, iPhone UA) on Chromium.
  This is viewport emulation, not a real iPhone/WebKit run.
- `firefox` / `webkit` — standard Playwright projects. On the QA Windows
  host they currently cannot launch (Application Control blocks the
  unsigned custom browser binaries; Playwright reports missing DLLs that
  are present next to the executables). They should run on a standard
  Linux/macOS host or a Windows host without that policy.

Each browser project depends on a `*-setup` project that signs in once and
saves a storage state (`auth-*.json`, git-ignored), because the API
rate-limits password sign-ins per IP. Tests that need a fresh sign-in
(sign-in journey, login axe check) use an explicit empty storage state.

## Layout

- `helpers.ts` — API client (workspace/token), dates, axe injection via
  same-origin route fulfilment (the app CSP blocks inline injection),
  `authed` fixture with non-local-request recording.
- `journeys.spec.ts` — one create-and-reload journey per screen F01–F20,
  plus the sign-in form journey.
- `e2e.spec.ts` — master-plan scenarios E2E-01, 02, 03, 04, 05, 07, 08,
  09 (export/import part), 10, 13, plus the BD-01 regression test
  (dashboard buckets contain only tasks; see `docs/execution/BACKEND_DEFECTS.md`).
- `gaps.spec.ts` — E2E-06 access boundary, E2E-11 resilience, E2E-12 release
  checks, and the 320px viewport journey.
- `axe.spec.ts` — axe checks and horizontal-overflow checks on every route.
- `setup.spec.ts` — the per-browser `*-setup` projects: sign in once and save
  the `auth-*.json` storage state the other projects reuse.
- `screenshots.spec.ts` — seeded screenshots to `docs/screenshots/`.
