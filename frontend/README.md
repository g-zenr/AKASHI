# Akashi frontend

React + TypeScript (strict) + Vite PWA shell for Akashi — "Everything worth remembering."
Private personal knowledge and productivity workspace. No AI/LLM dependency anywhere.

## Run

Requires Node 20+ (developed on Node 26 / npm 11, Windows 11 + Git Bash).

```bash
npm ci            # reproducible install from package-lock.json
npm run dev       # http://localhost:5173 — proxies /api and /auth to http://localhost:8080
```

The Go API (port 8080) serves sign-in config at `GET /api/v1/config`; the browser then
talks to Supabase Auth (GoTrue) directly/`/auth` via `@supabase/auth-js` (`GoTrueClient`).
Sign-up is disabled server-side; the owner account is provisioned by the backend scripts.

## Checks

```bash
npm run lint        # ESLint (flat config, jsx-a11y + react-hooks)
npm run typecheck   # tsc strict, app + node configs
npm test            # Vitest + Testing Library + axe (contract fetch mock, no backend needed)
npm run build       # typecheck + production build to dist/
npm run preview     # serve dist/ locally (same /api + /auth proxy)
```

## What's here

- **Brand**: original geometric mark (upward + downward triangles, ringed centre dot),
  AKASHI wordmark, tagline in HTML/manifest/login. Dark theme first visit; light/system in
  `localStorage` + `PATCH /me`. System font stack only — nothing downloaded.
- **Shell**: collapsible desktop sidebar with workspace switcher; mobile top bar and bottom
  bar (Today, Inbox, Tasks, Search, More) with safe-area insets; floating quick-capture
  button; command palette (`Ctrl/Cmd+K`); quick capture shortcut `C` when not typing;
  accessible dialogs (Esc, focus containment); loading/empty/error states; lazy routes.
- **Screens** (all backed by the real API contract in `docs/architecture.md`): Today
  dashboard, Inbox (+convert to task/note/project, undo), Tasks (list + board, filters,
  Alt+arrows/button keyboard move, subtasks, `depends_on` dependencies, recurrence in
  `data.recurrence.rrule` — the server creates the next occurrence on complete), Notes (Tiptap
  editor lazy-loaded per note, 900ms debounced autosave storing editor JSON in
  `data.content`/`data.format:"tiptap"` with the plain-text `body` projection, tags, pin,
  links/backlinks, revisions + restore; version conflicts preserve the local draft in
  `localStorage` and offer keep-mine/use-server), Projects (linked tasks/notes, progress =
  completed ÷ total linked tasks), Search, Settings (profile, theme, locale, workspace
  timezone, workspace create/switch/default, cache clear, sign-out), Trash (restore/purge),
  plus dedicated screens for Calendar, Journal, Bookmarks, Documents, Graph, Decisions,
  Habits, Goals, Expenses, Learning, Analytics and Activity — every destination is a lazy
  route in `src/App.tsx` with a sidebar nav entry in `src/shell/AppShell.tsx`, all backed
  by the real API contract.
- **Type registry** (`src/views/registry.ts`): entries for all 15 item types (`task`,
  `note`, `project`, `inbox`, `event`, `journal`, `bookmark`, `document`, `decision`,
  `habit`, `goal`, `milestone`, `expense`, `learning`, `session`) drive the shared
  list/form/detail components. Calendar, graph and analytics have dedicated screens
  instead of the generic list/detail view.
- **API client** (`src/api/client.ts`): typed per the contract, `Idempotency-Key` on
  mutations, `version` on PATCH/DELETE, structured `ApiError` with `version_conflict`
  current-item support. Response normalizers tolerate wrapped envelopes, but the plain
  contract shapes are what tests exercise.
- **Offline/sync** (`src/offline`, `/settings/offline`): vite-plugin-pwa service worker caches
  the app shell only (`/api` and `/auth` are NetworkOnly). Per-workspace opt-in caches tasks/notes
  in Dexie; create/edit queues durable contract `Mutation`s in order, replayed idempotently on
  launch/focus/reconnect/manual sync, then a change-cursor pull applies tombstones. Conflicts keep
  both versions with keep-mine/use-server/merge. No-cache mode (off by default) stores nothing.
  Logout/account switch clears offline data, warning first when unsynced edits would be lost.
  Build note: the `rollup` devDependency aliases `@rollup/wasm-node` (build-time only, for
  workbox SW generation) because the native Rollup binary is blocked by Windows Application
  Control on the dev machine; the app itself bundles with Rolldown.
- **Tests** (`src/__tests__`): capture, task completion + board keyboard move, note
  autosave conflict preservation, login via a mocked `@supabase/auth-js`, shell navigation
  + command palette, documents, decisions, graph, calendar, journal, bookmarks, habits,
  goals, expenses, learning, analytics and settings suites, domain-lib unit tests
  (money, dates, URLs, CSV, habit streaks), offline UI + offline engine tests, and axe
  checks — all against an in-memory fetch mock (`src/test/mockApi.ts`) implementing the
  contract (version conflicts, convert idempotency, recurrence on complete,
  soft-delete/restore/purge, links, revisions).

## Bundle

Route-level code splitting keeps Tiptap (notes editor) out of the initial route.
Measured initial-bundle sizes are recorded in [`docs/performance.md`](../docs/performance.md) (PERF-09).
