# Akashi product specification

Source: Master Plan v4.0 sections 3, 4, and 16 (`docs/execution/MASTER_PLAN.md`). Status column reflects the code in this tree at commit `14ec6bd`; see [TRACEABILITY](execution/TRACEABILITY.md) for code/test/evidence per row. Priorities are the plan's P0 (first daily-use release), P1 (broader second brain), and P2 (broader productivity). All 20 modules below are implemented as screens + API in this tree unless marked otherwise; "implemented" is not the same as "performance-verified" (see [capacity-and-slo.md](capacity-and-slo.md)).

## Product in one paragraph

Akashi is a private personal knowledge and productivity workspace for one owner across laptop and iPhone: capture anything fast, complete tasks, write notes, run projects, keep a journal, save bookmarks and private documents, record decisions, follow typed links between everything, and find it all again by search or graph — without any AI runtime. PostgreSQL is authoritative; the native links/graph/search are mandatory, not a workaround.

## Scope by module (F01–F20)

| ID | Module (route) | Priority | Required capability (plan §16) | Status in this tree |
|---|---|---|---|---|
| F01 | Today `/today` | P0 | Local-date tasks, overdue, upcoming, inbox count, active projects, pinned notes; empty state, quick capture, workspace switch without stale leaks | Implemented (`frontend/src/screens/Today.tsx`, `GET …/dashboard`). Known defect BD-01: date buckets include dated items of any type, not only tasks. |
| F02 | Inbox `/inbox` | P0 | Capture text/task/idea/URL from any screen; process into a typed object once; undo/restore; mobile capture | Implemented. Quick Capture dialog (`frontend/src/shell/CaptureDialog.tsx`) + Inbox convert to task/note/project (server rejects other targets); undo moves to Trash. |
| F03 | Tasks `/tasks` | P0 | CRUD, schedule, prioritise, search, filter, complete/reopen, archive/restore; subtasks, dependency cycles, recurrence, list/board, keyboard move | Implemented (list + board, `Alt+Arrow` and buttons move cards, recurrence spawns next occurrence once on complete). |
| F04 | Notes `/notes` | P0 | Rich note, autosave, reload, tag, pin, link, backlinks, revise/restore; safe rendering, conflicts preserved | Implemented (Tiptap editor, 900 ms debounced autosave, revisions newest-100, version-conflict draft preservation). |
| F05 | Projects `/projects` | P0 | Create/archive; attach tasks, notes, decisions, resources; documented progress; details + graph navigation | Implemented. Progress = completed ÷ total linked tasks (see user guide). |
| F06 | Search `/search` | P0 | Authorized full-text search with query, tag/type filters, pagination, excerpts; deletion/revisions update results | Implemented (`GET …/search`, `plainto_tsquery('simple')`, `ts_headline` excerpts; frontend strips highlight tags). |
| F07 | Account/workspaces `/settings` | P0 | Owner onboarding, login/logout, create/select workspace, settings, timezone/theme, session/cache controls, export; deny unauthorized access | Implemented. Sign-up disabled; only `AKASHI_OWNER_EMAIL` provisioned. |
| F08 | Graph `/graph` | P1 | Typed link + reciprocal backlink; navigate node, filter type/relation, bounded neighbourhood; accessible list on mobile/keyboard | Implemented. Bounded to 200 nodes / 500 edges / depth 3; small screens default to the list. |
| F09 | Calendar `/calendar` | P1 | Day/week/month, timed + all-day events, task due dates, recurrence exceptions, timezone conversion, mobile drill-down | Implemented (FullCalendar + agenda list; recurrence expanded server-side in event timezone). |
| F10 | Journal `/journal` | P1 | Local-date entry, edit, history, link task/note, template if offered; midnight boundary correct | Implemented. One entry per workspace per local date (partial unique index); template prompt for empty entries. |
| F11 | Bookmarks `/library/bookmarks` | P1 | Save URL/tags/collections, edit metadata, find duplicates, open safe URL, link to project; no automatic fetch | Implemented. http(s) only, duplicate warning with confirm, new-tab `noopener`; the app never fetches bookmark pages. |
| F12 | Documents `/library/documents` | P1 | Upload with size checks + progress, authorized download, link, trash/restore, integrity verified | Implemented. 25 MiB, sniffed-type allowlist, sha256, `Content-Disposition: attachment` always. |
| F13 | Decisions `/decisions` | P1 | Alternatives + rationale, chosen outcome, review date, supersede without rewriting history, link to project | Implemented. Supersede creates a new decision linked via `supersedes`. |
| F14 | Timeline `/activity` | P1 | Authorized change history filtered by module/date, navigate existing objects, handle deleted targets, no raw content in logs | Implemented. Activity stores metadata only (no content); deleted targets shown without links. |
| F15 | Offline/PWA `/settings/offline` | P1 | Installable app, cache opt-in, offline note/task create/edit, reload, reconnect, duplicate replay, conflict UI, logout cleanup | Implemented. Shell-only service worker; per-workspace Dexie opt-in for tasks/notes; durable queue; WebKit/real-iPhone behaviour not device-verified. |
| F16 | Habits `/habits` | P2 | Schedule, log complete/skip, history, deterministic streak across local days | Implemented. Skip neither breaks nor extends a streak; missing day breaks it. |
| F17 | Goals `/goals` | P2 | Measurable goal, milestones, progress, linked projects/tasks, complete/archive | Implemented. Progress from milestones (done/total) when they exist, else stored `data.progress`. |
| F18 | Expenses `/expenses` | P2 | Manual income/expense, categories, exact minor units, month/category filters, per-currency summaries, CSV export | Implemented. Integer `amountMinor` (non-negative; `data.kind` income/expense carries the sign) + 3-letter currency; currencies never summed together; formula-safe CSV. |
| F19 | Learning `/learning` | P2 | Skills/resources, sessions and durations, progress, linked notes/projects/bookmarks | Implemented. Session minutes are `data.minutes` (integer ≥ 0); totals are exact sums. |
| F20 | Analytics `/analytics` | P2 | Date-range metrics from actual records, documented denominators, accessible chart/table, empty states; no AI prediction | Implemented. `completionRate` = completed ÷ created in range, `null` when none created. |

Supporting UX (plan §4/§16): desktop collapsible sidebar, mobile bottom bar (Today, Inbox, Tasks, Search, More), command palette (`Ctrl/Cmd+K`), quick capture (`C` when not typing, plus visible buttons/FAB), workspace switcher, sync state, Trash, Settings, shared loading/empty/error states and destructive confirmations. No placeholder controls: every nav destination loads a real screen (see [ui-ux.md](ui-ux.md)).

## Explicit exclusions (plan §3.1)

No LLM/chat assistant; no AI summaries or recommendations; no embeddings or mandatory vector database; no model downloads or GPU; no scraping of private services or reading of work email/files; no bank credentials/connectivity; no mandatory third-party integration; no MCP server in this product. Bookmark metadata is entered manually — Akashi never fetches arbitrary URLs (no SSRF surface). Money is integer minor units per currency; currencies are never converted or summed across codes.

## Boundaries and assumptions

- Single designated owner. GoTrue sign-up is disabled; `AKASHI_OWNER_EMAIL` is the only provisioned account. Additional workspace members are possible in schema/RLS (`workspace_members.role`) and covered by integration tests, but owner onboarding is the shipped path.
- Default workspace timezone `Asia/Manila`, currency `PHP`, locale `en` — editable defaults, not assumptions baked into entries.
- Memora is an independent external platform. Integration is **deferred**: no connector exists, Akashi never calls Memora, and standalone operation needs no Memora checkout, endpoint, or credential ([memora-integration.md](memora-integration.md)).
- Production hosting is not provisioned in this tree. The deployable shape is: static frontend + Go API container (`STATIC_DIR`) same-origin, PostgreSQL, private S3 bucket (MinIO locally), GoTrue. See [development.md](development.md).
