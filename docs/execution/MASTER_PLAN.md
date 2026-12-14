# AKASHI — Personal Knowledge and Productivity Workspace
## Master architecture, product specification and end-to-end implementation plan for Claude

**Version:** 4.0 — standalone Akashi, independent multi-application Memora integration, complete enterprise implementation specification
**Status:** Execution brief for engineering work; not proof of existing code, owner approval of costs, or live deployment authorization  
**Independent external knowledge platform (optional):** https://github.com/g-zenr/Memora  
**Confirmed application repository:** https://github.com/g-zenr/AKASHI (public; default branch `main`; metadata check on 2026-12-14 reported size 0 KB and read/write/admin permissions; recheck actual state and the executing agent’s permissions before writing)  
**Product type:** Private, web-hosted personal knowledge and productivity workspace  
**Primary user:** One owner accessing the application from a personal laptop, company laptop (subject to company policy), and iPhone  
**Non-negotiable constraint:** No AI runtime, model, embedding model, LLM API, inference server, or paid AI dependency in the product.

---

## How to use this document

This is the single master input for Claude Code or another coding agent with repository, terminal and test access. Copy this file to the application repository (retain original), then use section 24 to launch. Read the complete document before implementation. Sections 1–14 define scope, architecture, delivery and gates; sections 15–18 add mandatory documentation, detailed acceptance and autonomous execution. If requirements overlap, apply the more specific rule without weakening security or evidence requirements. Provider costs, real-device access, remote repository changes and deployment remain subject to actual permissions.

**Navigation:** 1 Execution contract · 2 Product vision · 3 Scope · 4 UX · 5 Architecture/stack · 6 Data/API · 7 Offline/sync · 8 Security/backup · 9 Repository · 10 Work packages · 11 Testing · 12 Hosting · 13 Execution state · 14 Definition of done · 15 Documentation/handover · 16 UI/feature acceptance · 17 Automation/E2E · 18 Final checklist · 19 Brand and interface · 20 Performance engineering · 21 Enterprise security and operations · 22 Delivery automation and reliability · 23 Final qualification gates · 24 Launch prompt.

# 1. Instructions to Claude — execution contract

You are the principal engineer, product architect, security engineer, QA lead, and release engineer for Akashi. Execute this specification as an end-to-end implementation, not merely an architectural recommendation. Work through discovery, design, implementation, testing, integration, deployment preparation, and verification. Maintain an explicit record of progress and evidence so work can resume across context resets.

The owner wants a usable, maintainable daily application rather than a demo. Prefer simple, reliable solutions over unnecessary microservices or speculative complexity. Use available repository, terminal, browser, and testing tools only within their actual permissions. Do not claim to have performed work you cannot verify. If a capability, credential, hosting account, or repository is unavailable, document the exact blocker, continue independent work, and provide a minimal recovery procedure.

## 1.1 Execution rules

1. Read this entire file before editing code. Inspect existing repositories, local working trees, current branch, remote, permissions, and existing documentation. Do not assume an empty repository or overwrite existing work.
2. Create a concrete work breakdown with dependencies, acceptance criteria, tests, and a persistent state ledger before major implementation.
3. Work autonomously through all non-blocked tasks. Do not stop just because a plan is finished, a milestone is reached, or a test fails. Diagnose, fix, rerun, and continue. Do not promise execution beyond actual tool or session limits.
4. If a failure persists after three evidence-based remediation attempts, record the failure and diagnostic evidence; isolate it, pursue a safe alternative, and continue other work. Never silently weaken a security or quality gate to obtain a passing result.
5. Use small, coherent commits with tests and explanations. Do not force-push, rewrite unrelated history, delete data, or merge/deploy without satisfying applicable permissions and release gates. Never create paid resources or expose a private application publicly without owner authorization.
6. Memora is an independent multi-application platform, not Akashi infrastructure. Do not write to, fork, vendor, rename, restructure or deploy Memora as part of this execution. Read its documented public contract if available. Any upstream change requires separate owner authorization and a separate workstream. Akashi must build, test, deploy, operate, export and recover with Memora entirely absent. Do not make optional integration a release prerequisite.
7. Never hardcode credentials or include secrets, personal data, or company confidential content in commits, logs, sample fixtures, screenshots, or reports. Use synthetic data for testing. Do not access company resources unless explicitly authorized.
8. Use lockfiles and reproducible builds. Verify library versions, licenses, current maintenance, security advisories, and compatibility before adoption. The baseline stack in section 5.2 is the default implementation decision. Change it only for a demonstrated compatibility, security, licensing, or operational reason and record an ADR, replacement verification, and impact. Pin resolved compatible versions in manifests and lockfiles; do not silently substitute frameworks.
9. Persist progress in the repository after each work package. Read the ledger when resuming. Do not mark an item VERIFIED based solely on a generated implementation or a passing mock.
10. Produce a final acceptance report distinguishing implementation, locally tested, integration tested, deployed, live verified, deferred, and blocked functionality. Do not label a local demo production-ready.

## 1.2 Scope and assumptions

The product is a personal second brain without built-in AI. The owner wants convenient cross-device access, persistent personal knowledge, daily planning, notes, projects, research, decisions, and a knowledge graph. A browser-first PWA is the intended delivery mechanism. It must work without an external AI service even if Memora itself has optional AI integrations.

Memora is intended to serve multiple independent applications, including but not limited to Akashi. Its implementation and contract are not verified. Discover its published interface read-only if available, without waiting for upstream work. The native Akashi knowledge model, links, backlinks and full-text search are mandatory, not a temporary workaround. External Memora integration is optional, disabled by default, and separately qualified; defer it when the contract is absent, incompatible, AI-dependent or insecure. PostgreSQL remains authoritative for Akashi domain data. Do not invent upstream APIs or create a competing shared memory platform inside Akashi.

The owner has not selected a hosting provider, paid plan, public domain, or deployment credentials. Build a deployable application, provide a local environment and documented deployment options, and only provision or activate services when authorized. The initial deployment is private and single-owner; the schema should allow workspace isolation without requiring a full enterprise IAM system.

# 2. Product vision

Akashi is a personal knowledge and productivity workspace: one place to capture, organize, retrieve, connect, and revisit the information that matters in everyday life. It combines a task manager, notes, personal project tracker, journal, resource library, and knowledge graph. It should be useful every day without a model or an AI chat interface.

The application should borrow useful interaction patterns from Notion (workspace organization), Obsidian and Logseq (backlinks and connected knowledge), Todoist (fast task capture), Linear (project tracking), Raindrop (bookmarks), Day One (journaling), and Anytype (linked objects). These are inspirations, not requirements to copy proprietary interfaces or code.

The key distinction is connected information. A project called Distributed AI Computing could be linked to hardware notes, research papers, benchmarking tasks, network-design decisions, GitHub repositories, and lessons learned. Open the project and see its relevant context immediately, or search and navigate through the graph. Links are explicit and user-controlled; tags, backlinks, shared projects and deterministic queries make relationships useful without AI.

## 2.1 Everyday workflow

| Moment | Device | Experience |
|---|---|---|
| Morning | iPhone | Review Today, deadlines, habits when available, and choose priorities. |
| Start of work | Laptop | Review project tasks and record authorized decisions and notes. |
| Throughout the day | Any device | Quick-capture an idea, link, task, research resource, or observation. |
| End of work | Laptop | Complete tasks, record outcomes and lessons, reschedule unfinished work. |
| Evening | Personal laptop | Work on personal projects, research and learning. |
| Before sleep | iPhone | Review the journal, daily accomplishments and tomorrow's plan. |

All times are illustrative; never impose a schedule on the user. Use a configurable timezone, initially Asia/Manila, and locale-aware formatting.

# 3. Product scope and priorities

P0 is the first daily-use release. P1 completes the broader second brain. P2 expands into broader personal productivity. The target is all specified phases, but finish and validate each increment before expanding; do not let optional features delay a usable core. Explicitly record any P2 item deferred by real constraints.

| Priority | Module | Required capability |
|---|---|---|
| P0 | Dashboard | Today, overdue, upcoming, pinned notes, active projects, inbox, quick actions |
| P0 | Quick Capture / Inbox | Rapid task, note, link, idea capture; classify later; keyboard and mobile access |
| P0 | Tasks | CRUD, status, priority, dates, subtasks, dependencies, recurring tasks, list/board views, filters |
| P0 | Notes | Markdown/rich text, autosave, tags, pinning, links, backlinks, revision history |
| P0 | Projects | Status, description, goals, tasks, notes, linked resources, progress, archive |
| P0 | Global Search | Authorized full-text search, filters, ranking, excerpts, exact/tag search |
| P0 | Account / Workspaces | Private authentication, personal/work boundaries, settings, export, deletion controls |
| P1 | Knowledge Graph | Typed nodes and edges, backlinks, filters, neighborhood exploration, accessible list equivalent |
| P1 | Calendar | Daily/weekly/monthly views, tasks and events, timezone handling, recurring events |
| P1 | Journal | Daily entries, timeline, linked notes/tasks, optional templates |
| P1 | Bookmarks | URL, title, description, collections, tags, manual metadata, deduplication suggestions |
| P1 | Document Library | Private upload/download, attachment metadata, previews for safe types, links and quotas |
| P1 | Decision Log | Decision, context, alternatives, rationale, outcome, review date, supersession links |
| P1 | Activity Timeline | Relevant history of changes, filters, restoration where supported |
| P1 | Offline PWA | Read selected cached data; capture/edit tasks and notes; queued sync and conflict UI |
| P2 | Habit Tracker | Schedules, completion, history, streaks with timezone-aware day boundaries |
| P2 | Goal Tracker | Goals, milestones, progress, linked projects and tasks |
| P2 | Expense Tracker | Manual income/expense entries, categories, currency, summaries, CSV export; no bank integration |
| P2 | Learning Tracker | Skills, learning resources, study sessions, progress and linked research |
| P2 | Analytics | Deterministic productivity, task completion, trends and activity summaries |

## 3.1 Deliberate exclusions

No LLM or chat assistant; no AI-generated summaries or recommendations; no embeddings or mandatory vector database; no model downloads or GPU; no automatic surveillance, scraping of private services, or reading of work emails/files; no bank credentials or bank connectivity; no mandatory third-party integration. Do not add an MCP server in the initial product. A future optional integration may allow authorized external assistants to read selected information, but it is not a current requirement and must be separately enabled and audited.

# 4. User experience and design

Design a calm, fast, responsive workspace, not a collection of disconnected admin pages. Implement light/dark/system themes, accessible colors, responsive navigation, keyboard shortcuts, useful empty/error/loading states and clear feedback. A mobile-first quick capture flow is essential. Avoid placeholder buttons and decorative metrics without real data.

Desktop: collapsible sidebar for Today, Inbox, Tasks, Notes, Projects, Calendar, Journal, Library, Graph, Decisions, Goals, Habits, Learning, Expenses and Settings as modules become available. Provide a global command/search entry and quick-create menu. Mobile: bottom navigation for Today, Inbox, Tasks, Search and More, with an easily reachable capture button. Adapt calendar and graph views for small screens. Use consistent typography, spacing, components and accessible touch targets.

Core workflows: create and complete a task; capture a note offline then sync; create a project and link a note, task, decision and resource; search across authorized content; follow backlinks; review today's work; recover a deleted note; export personal data; log out and remove private cached content. Every workflow must have an E2E test.

# 5. Proposed technical architecture

```mermaid
flowchart TD
    D[Personal laptop / authorized work laptop / iPhone] --> W[Responsive React PWA over HTTPS]
    W --> A[Go application API]
    W <--> L[IndexedDB offline cache and pending mutations]
    A --> Auth[Authentication and workspace authorization]
    A --> DB[(PostgreSQL authoritative app data)]
    A --> O[(Private object storage)]
    A --> K[Knowledge adapter]
    K --> N[Native links and full-text search]
    K -. opt-in versioned contract .-> M[Independent Memora platform]
    X[Other independent applications] -. own scoped contracts .-> M
    A --> Q[Transactional outbox / indexing / reminder jobs]
    Q --> DB
```

Prefer a modular monolith: one API, one frontend, one database, one private object store, and a small worker if needed. Do not introduce Kafka, Kubernetes, Redis, a separate vector database, or a microservice per feature unless a measured requirement justifies it.

| Layer | Proposed technology / direction |
|---|---|
| Frontend | React, TypeScript, Vite, responsive PWA |
| UI | Tailwind CSS, shadcn/ui or equivalent accessible primitives |
| Editor | Tiptap or an accessible Markdown-first editor; canonical format documented and exportable |
| Graph visualization | Cytoscape.js with a non-graph fallback |
| Calendar | FullCalendar or suitable open-source equivalent; verify feature licensing |
| Drag/drop | dnd-kit or maintained equivalent, with keyboard-accessible alternatives |
| Backend | Go, conventional REST JSON API, modular service/repository layers |
| Database | PostgreSQL, versioned migrations, native full-text search and indexed relations |
| Auth | Supabase Auth or compatible existing SSO if verified; no custom password crypto |
| Files | Supabase Storage or S3-compatible private object storage |
| Offline | Service worker, web app manifest, IndexedDB via Dexie.js |
| Integration | Native knowledge provider required; optional external Memora adapter using verified versioned contract |
| Hosting | Cloudflare Pages or comparable static hosting; container-capable API host; managed PostgreSQL and storage optional |
| Local development | Docker Compose for app dependencies; documented one-command startup and teardown without deleting volumes |
| Tests | Go tests, frontend unit/component tests, Playwright E2E, PostgreSQL integration tests |
| CI | GitHub Actions with minimal permissions, reproducible checks, dependency/security scanning |

Make the frontend and backend deployable independently if needed. Prefer same-origin routing or explicitly restricted CORS. Validate auth token issuer, audience, expiry, algorithm and signing keys; enforce authorization server-side, never solely in the browser. Choose exact versions at implementation time and record architectural decisions.

## 5.1 Independent knowledge platform and application boundary

**ADR-BOUNDARY-001 (mandatory):** Akashi is a standalone product and Memora is an independently owned, versioned, deployed, reusable knowledge platform. Dependency direction is Akashi → optional public Memora contract; never Memora → Akashi. No shared repository, required git submodule, private module import, cross-database SQL, common migration chain, common release cadence, shared privileged credentials or mandatory co-deployment. Do not modify Memora during this project. Other applications must be able to adopt Memora without installing or knowing about Akashi.

| Responsibility | Akashi | Memora (external; proposed interface expectations, not asserted existing features) |
|---|---|---|
| Domain records, permissions, files, UI, calendar, tasks, notes, journal | Owns and operates | No ownership or dependency |
| Native search, backlinks and graph | Mandatory, PostgreSQL-backed and always available when required local dependencies are healthy | Not required |
| Shared knowledge capabilities | Opt-in client of a documented contract | Independently maintained and reusable by unrelated applications |
| Identity and access | Own owner/workspace authorization; least-privilege server credentials | Independently validates scoped app identity and namespace access |
| Releases, database, deployment, backup and recovery | Independent | Independent |

### Integration design and lifecycle

- Default `MEMORA_MODE=disabled`; no Memora service, package checkout, credential, DNS, health dependency or AI runtime is required to run any Akashi feature. Native graph/search is always implemented, tested and authoritative for Akashi user-facing operations. An enabled external provider supplements rather than replaces local functionality.
- Discover actual published interfaces, license, version, capability negotiation and compatibility. Use an official supported client or a small typed transport adapter inside Akashi, never private upstream imports. Define Akashi-owned ports for optional projection and retrieval; do not assert example capabilities are existing Memora endpoints. Record compatibility matrix and supported versions. Unsupported or AI-only features are not enabled.
- Keep each client's identity, environment, tenant/workspace and data namespace isolated. Use least-privilege credentials per application/environment with rotation and revocation; the server derives scope from verified identity, not caller-provided untrusted headers. Never allow Akashi credentials to read another application's records, or another application's credentials to access Akashi. Any intentional cross-app sharing is a separate explicit owner-authorized grant with independent enforcement and audit. If upstream cannot demonstrate these boundaries, do not enable the connector.
- No automatic export of notes, journals, financial data, documents or confidential work content. Default deny all external projections; require explicit owner selection of eligible data categories/workspaces and record provenance, source ID, permitted purpose and deletion policy. Do not send raw credentials, attachments or private record bodies by default. Never sync personal data merely to test.
- Akashi owns mutable records in PostgreSQL. Use a bounded transactional outbox for authorized, rebuildable external projections, stable namespaced IDs, idempotent replay, revision ordering and deletion tombstones. Handle duplicate, stale and reordered events, retries, dead letters, reconciliation, export and revocation/deletion requests. Reauthorize before delivering queued data; prevent stale jobs from exporting revoked records. Enforce workspace-scoped reads, timeouts, bounded retries and circuit breaking. No external calls on the critical capture/edit path.
- Integration credentials are backend-only, secrets are never logged, and the endpoint is restricted to explicitly configured HTTPS destinations (local isolated test endpoint permitted). External records are untrusted input; validate schema, sanitize rendered content, enforce payload limits and do not execute embedded instructions. No AI, embeddings, AI API or model dependency may enter Akashi through an adapter.
- Owner controls: enable/disable, scope selection, sync status, last successful projection, pending/failed counts, revoke credentials, request deletion and rebuild. Disabling must stop new transfers immediately and preserve native data. Distinguish local deletion from confirmed external deletion; show unresolved remote cleanup truthfully. Do not silently delete data from another application. Document independent backup and restore; no recovery requires another app's backup.
- Optional integration may be released only after real contract and isolation tests against a compatible authorized Memora instance. Contract stubs prove client behavior only. If unavailable, ship standalone Akashi and report the optional integration as DEFERRED/BLOCKED separately, without treating it as a blocker for standalone completion.

### Multi-application isolation and independent lifecycle acceptance (mandatory)

| ID | Verification |
|---|---|
| BND-01 | Fresh checkout of AKASHI alone; build and run with no Memora checkout, endpoint, credentials or service. Complete all mandatory native feature flows, search, graph, export/import, backup/restore and release tests. Inspect runtime/network/dependency evidence to prove no Memora calls in disabled mode. |
| BND-02 | CI, container images, migrations, deployment and rollback independently operate without access to the Memora repo. Verify Git remotes, manifests, pipelines and documentation; prove no upstream mutation or required submodule. |
| BND-03 | Test client-side connector failures (DNS, timeout, 401/403, 429, 5xx, incompatible version, malformed response), bounded retries and recovery. Native functionality stays available; no false sync status or data loss. Stub results are labeled client-only. |
| BND-04 | Test owner opt-in, category/workspace allowlist, revoke, queued-event reauthorization, secret redaction and no external traffic when disabled. Use synthetic data and recording transport. |
| BND-05 (optional real integration) | Against a real authorized upstream instance, create two synthetic independent application identities, multiple workspaces/environments and independent namespaces. Verify read/write/search/delete/replay isolation in both directions, non-AI behavior, version compatibility, credential revocation and confirmed deletion. If any fail or upstream is unavailable, keep connector disabled and report the separate integration verdict. |
| BND-06 (optional real integration) | Upgrade/stop/restart the compatible test Memora instance, replay/reconcile and independently release/restore Akashi while upstream is unavailable. No changes to production or unrelated apps. |

BND-01–04 are release gates for standalone Akashi (BND-03/04 apply to any included connector scaffolding or transport; document N/A for no connector implementation). BND-05–06 are additional release gates only for the enabled Memora integration profile. Never grant an integrated verdict based on mocks. Record `docs/adr/ADR-BOUNDARY-001.md`, `docs/memora-integration.md` and test evidence. No optional integration requirement may hold up completion of the standalone application.

## 5.2 Prescriptive technology baseline and package responsibilities

Use these defaults unless WP00 demonstrates a real reason to deviate. Names below are proposed dependencies, not claims about their current versions or security. At discovery, verify each package through its official registry and upstream repository; record version, license, runtime compatibility, maintenance status, advisory result and reason for inclusion in `docs/technology-stack.md`. Prefer supported stable releases and lock them. Do not install speculative packages for features not implemented.

| Layer | Default choice | Responsibility / constraint |
|---|---|---|
| Frontend runtime | React + TypeScript strict mode | Component application; no untyped domain objects |
| Build | Vite, npm, package-lock.json | Use `npm ci` in CI; pin supported Node LTS and npm in project tooling |
| Routing | React Router | Authenticated routes and deep links |
| Data fetching | @tanstack/react-query | Server state, mutation invalidation, retries; offline durable queue is separate |
| Forms | react-hook-form + zod | Client validation and forms; server remains authoritative |
| UI | Tailwind CSS + shadcn/ui source components | Accessible primitives; consistent theme tokens; verify compatible versions |
| Icons | lucide-react | Consistent icon vocabulary |
| Editor | Tiptap open-source extensions | Store versioned editor JSON, plain-text projection, export to Markdown/HTML with documented loss limits |
| Markdown rendering | react-markdown + remark-gfm if needed | No unsafe HTML; sanitize rendered output |
| Graph | cytoscape | Bounded visual graph; accessible list fallback |
| Calendar | @fullcalendar/core, react, daygrid, timegrid, interaction | Only verified open-source features; no paid scheduler dependency |
| Drag/drop | dnd-kit compatible maintained packages | Keyboard and button alternatives; do not assume package API versions |
| Offline | dexie + service worker using vite-plugin-pwa if compatible | Durable IndexedDB mutation queue; cache shell only by default |
| Date/time | date-fns with timezone support or native Intl as appropriate | IANA timezone semantics; date-only fields remain dates |
| Charts | Recharts | Deterministic aggregate charts, accessible tables |
| Task domain | Native Go/PostgreSQL implementation | No external TODO service or coding-agent task manager as runtime dependency |
| Backend | Go, standard net/http + chi router if needed | Modular monolith; context deadlines; graceful shutdown |
| SQL driver | pgx/v5 | Parameterized queries, transactions, pool limits |
| SQL mapping | Explicit repository SQL; sqlc optional if justified | No hidden cross-workspace filters or implicit schema mutation |
| Migrations | goose (Go) or a documented equivalent | Separate migration role; versioned SQL; no auto schema resets |
| API | REST JSON + OpenAPI 3.x | Generated or checked TypeScript API types; consistent error contract |
| Auth | Supabase Auth + official JS client; server JWT verification via maintained JOSE/JWT library | Owner-only onboarding; validated JWKS/issuer/audience; session expiry and revocation strategy |
| Database | PostgreSQL on supported major | FTS, GIN indexes, constraints, RLS defense in depth; separate runtime/migrator roles |
| Files | Supabase Storage private buckets | No public bucket; signed URL or authenticated proxy; service key server-only |
| Background jobs | PostgreSQL transactional outbox + bounded Go worker | No mandatory Redis/Kafka; idempotent processing, retries, dead-letter visibility |
| Logging | Go log/slog structured JSON | Redact tokens, content, PII; request IDs; no external tracking by default |
| Metrics | Bounded health and operational metrics; optional Prometheus-compatible endpoint | No full monitoring stack required; protect metrics endpoint |
| Frontend tests | Vitest, Testing Library, axe-core integration | Component behavior and accessibility |
| Backend tests | Go testing, race detector, real PostgreSQL integration tests | Use disposable DB and test credentials only |
| Browser tests | @playwright/test | Chromium, Firefox, WebKit and responsive device profiles |
| Security tools | govulncheck, npm audit, secret scanner, image scanner if containerized | Document reviewed findings and exceptions; never hide failures |
| CI/CD | GitHub Actions | Least privilege, pinned actions, required checks, immutable build output, separate deploy permissions |
| Local runtime | Docker Compose | Reproducible local DB/auth/storage profile or clearly documented test substitutes |
| Hosting | Cloudflare Pages for frontend; authorized Go container host; Supabase for managed DB/auth/storage | Provider and cost remain subject to credentials and approval; local deployment works independently |
| Integration | Mandatory native provider; optional independent Memora client | No model inference, embeddings, MCP server, or mandatory vector search |

Do not create a new hosted service merely to satisfy a stack entry. Resolve Node, Go, PostgreSQL and package versions at implementation time against actual official documentation; record compatibility matrix and upgrade commands. Keep production dependencies minimal and separate test/build dependencies. Use standard library capabilities when sufficient. No AI feature hidden behind a default SDK, telemetry, external API, editor extension, or fallback.

## 5.3 Runtime boundaries and configuration

- Frontend owns presentation, accessibility, optimistic UI and local offline queue; it is not an authority for authorization, timestamps, task completion, or cross-workspace access.
- Go API owns validation, business rules, authorization, revisions, idempotency, persistence and audit metadata. Modules may communicate through typed interfaces or transactions, not loopback HTTP between internal modules.
- PostgreSQL owns mutable domain state. Object storage owns binary blobs. Native graph and search are deterministic projections. Memora is an optional external projection consumer, disabled by default, and never a second authoritative writer for Akashi. Its own data and other clients remain independent.
- Auth provider owns identities and credentials; the app owns user profiles and workspace memberships. Map issuer + subject to internal identity and prevent account substitution. A server-side auth strategy must handle expiration, revocation and logout; document token storage tradeoffs and verify chosen threat model.
- Secrets stay in server environment or secret store. Publishable auth settings may appear in the frontend; service-role keys, database credentials and signing material must never appear in static bundles.
- Document exact environment schema and validation, using illustrative names `APP_ENV`, `HTTP_ADDR`, `PUBLIC_APP_URL`, `DATABASE_URL`, `MIGRATION_DATABASE_URL`, `AUTH_ISSUER`, `AUTH_AUDIENCE`, `AUTH_JWKS_URL`, `STORAGE_BUCKET`, `STORAGE_ENDPOINT`, `MEMORA_MODE`, `MEMORA_ENDPOINT`, `ALLOWED_ORIGINS`, `LOG_LEVEL`. Use names that match the actual implementation, distinguish secrets, fail fast in production, and provide placeholder `.env.example`. Frontend variables must be explicitly allowlisted.
- Set owner default timezone Asia/Manila, currency PHP, locale configurable. These are editable defaults, not assumptions about all entries. Never convert currencies without an explicit rate; aggregate mixed currencies separately.

# 6. Data model and API

Use UUIDs (or documented comparable identifiers), foreign keys, explicit workspace scoping, UTC timestamps, user-configurable display timezone, and optimistic concurrency versions. Keep date-only values distinct from instants. Model private data with owner and workspace membership, and use composite constraints or equivalent mechanisms to prevent cross-workspace references. All queries and writes require authorization; use PostgreSQL RLS as defense in depth where suitable, with a restricted runtime role and a separate migration role.

Suggested entities: users/profiles, workspaces, workspace_members, projects, tasks, task_dependencies, recurrence_rules, notes, note_revisions, tags, objects or a stable typed-object registry, object_tags, object_links, inbox_items, journal_entries, calendar_events, bookmarks, documents, decisions, habits, habit_logs, goals, milestones, expenses, learning_items, learning_sessions, activity_events, reminders, mutation_receipts and outbox_events. A typed-object registry can unify backlinks and search without unsafe polymorphic references. Choose actual schema based on invariants; document it with an ERD.

Tasks support status, priority, due date/time, optional schedule, estimate, parent, project, order, and completion timestamp. Prevent dependency and parent cycles, duplicate links and unauthorized references. Notes support versioned content, autosave and meaningful revision restore. Documents store metadata and private object keys; binaries remain in object storage. Expenses use integer minor units or exact decimal and currency, never floating point money. Derived analytics are computed from authorized records.

Use soft deletion and trash/recovery for user content where appropriate; document retention and explicit permanent deletion behavior including files, indexes and backups. Audit activity without duplicating private note contents. Support portable full export and verified import with schema/version metadata.

Example API surface (adapt to actual implementation):

```text
GET    /healthz
GET    /readyz
GET    /api/v1/me
GET    /api/v1/workspaces
GET    /api/v1/workspaces/{id}/dashboard
GET|POST /api/v1/workspaces/{id}/tasks
GET|PATCH|DELETE /api/v1/workspaces/{id}/tasks/{taskId}
GET|POST /api/v1/workspaces/{id}/notes
GET|POST /api/v1/workspaces/{id}/projects
GET|POST /api/v1/workspaces/{id}/links
GET    /api/v1/workspaces/{id}/graph
GET    /api/v1/workspaces/{id}/search
GET|POST /api/v1/workspaces/{id}/inbox
POST   /api/v1/workspaces/{id}/sync/mutations
GET    /api/v1/workspaces/{id}/sync/changes
POST   /api/v1/workspaces/{id}/exports
```

Define OpenAPI, pagination, validation, consistent error codes, idempotency, version conflicts, and authorization for every route. Never expose arbitrary SQL or unbounded graph traversal.

## 6.1 Domain invariants and API contract checklist

All modules require scoped list/read/create/update/archive/delete as appropriate, pagination, documented permission rules and stable identifiers. For every entity document columns, types, defaults, nullability, unique constraints, FK/delete behavior, indexes, RLS policy and audit/retention. The following is the logical minimum, not a claim that migrations already exist.

| Domain | Required attributes and rules |
|---|---|
| Workspace | owner, name, kind, timezone, state; unique membership; no implicit access across workspaces |
| Object registry | stable object ID, workspace, type, source reference, title, version, timestamps, deletion state; enforce one valid underlying object per registry record |
| Task | title, description, status, priority, project, parent, due date/time, scheduled date/time, estimate, order, recurrence, completion, version; cycle prevention for parent and dependencies; completion and reopening are explicit |
| Note | title, canonical content, searchable text, format version, folder or collection, pinned, revision; autosave with concurrency guard; restore creates new revision |
| Project | title, description, lifecycle, start/target dates, linked goals; progress derived from defined eligible tasks, not arbitrary fabricated values |
| Inbox | capture kind, raw text/URL, capture time, processing state, resulting object; conversion idempotent |
| Link/tag | scoped endpoints, relationship type, direction, optional label, provenance; unique normalized tag per workspace; prevent dangling/cross-workspace edges |
| Calendar | title, start/end or date-only, timezone, recurrence rule and exception, linked object; validate end and all-day semantics |
| Journal | local entry date, content, optional mood label, linked objects; one daily entry per configured workspace/date unless multiple explicitly supported |
| Bookmark | normalized URL, title, description, collection, tags, timestamps; manual metadata; warn duplicates; restrict unsafe protocols |
| Document | object key, filename, content type, byte length, checksum, upload state, linked objects; private access; reconcile orphaned uploads |
| Decision | context, alternatives, rationale, chosen outcome, review date, supersession link; preserve historical record |
| Habit | schedule, start/end, completion records by local date; streak and skip rules documented |
| Goal/milestone | target, status, due date, progress rule, linked tasks/projects; validate ranges |
| Expense | exact amount, currency, income/expense kind, date, category, note; no bank credentials, no cross-currency sum |
| Learning | skill/topic, resource, status, session duration, date, linked project; reject negative duration |
| Activity | actor, action, target type/id, workspace, time, minimal metadata; no raw private content or secrets in logs |
| Sync | workspace, device, client mutation ID, expected version, result receipt, cursor/tombstone; retries cannot duplicate effects |
| Outbox | event ID, type, version, workspace, state, attempts, next attempt, last sanitized error; worker leases bounded; reconcile missing/stale projections |

API design: use `/api/v1/workspaces/{workspaceId}/...` for workspace domain routes, and a narrow `/api/v1/me` for account operations. Document all actual routes, including tasks, task dependencies, recurrence exceptions, notes/revisions, projects, inbox conversion, tags/links/backlinks/graph, search, calendar/events, journal, bookmarks, documents/upload/finalize/download, decisions, habits/logs, goals/milestones, expenses, learning/sessions, activity, analytics, reminders, trash/restore, sync, export/import, and account/session settings. Use command endpoints for transitions whose effects exceed a field patch; no destructive GET. Return `401` for unauthenticated, appropriate `403`/`404` without existence disclosure, `409` for version/dependency conflicts, `422` or consistent validation response, `429` for rate limits, sanitized `5xx`. Use structured problem responses including stable error code, request ID and safe field errors. Define request limits, cursor ordering, filter syntax and idempotency semantics. Keep OpenAPI synchronized with implementation; contract test frontend types and API response fixtures.

# 7. Offline, iPhone and synchronization

Deliver a responsive PWA with HTTPS, manifest, icons and service worker. Document Safari Add to Home Screen and desktop browser installation. iPhone users should not need an App Store release. Feature-test browser support instead of assuming uniform behavior, especially background sync and notifications.

Cache the app shell separately from private content. Use IndexedDB for explicitly enabled offline workspace content and a durable mutation queue. Each mutation has a unique ID, workspace, base version and deterministic order. Replay idempotently after reconnection; use server revisions and change cursors. Do not silently use last-write-wins for conflicting note edits: preserve both versions, surface conflict resolution, and let the user choose or merge. Handle retry, duplicate delivery, partial failures, deletion tombstones and permission revocation. Sync on app launch/focus/reconnect and manual refresh; do not depend solely on background sync. Show offline, pending, synced and conflicted states.

A logout, account switch or workspace revocation must clear appropriate local caches and pending data, with explicit warning if unsynced edits would be lost. On shared or company devices, offer a no-offline-cache mode. Do not imply browser storage is encrypted at rest by the app unless actually implemented and tested. The owner must understand local cache privacy tradeoffs and browser storage eviction; cloud storage remains authoritative after successful sync.

Reminders should have an in-app baseline. Optional web push requires permission, supported platform behavior, secure subscription storage and a documented fallback. Do not claim reminders fire reliably while the browser is closed unless verified on target devices.

# 8. Security, privacy, backup and recovery

Private-by-default; no public sign-up unless explicitly enabled. Support a designated owner, strong auth, session revocation and optional MFA through the chosen provider. Separate personal and authorized workspaces; do not assume a company-managed device is appropriate for private or confidential data. Never import company information without authorization.

Threat-model cross-workspace access, IDOR, XSS from notes or link metadata, SQL injection, CSRF, token theft, upload abuse, path traversal, malicious file previews, SSRF, sync replay, leaked caches, and backup exposure. Sanitize rich text and Markdown, disable raw HTML where feasible, use safe URL schemes, content security policy, secure cookies where applicable, explicit CORS and CSRF controls, rate limits and bounded request sizes. Do not automatically fetch arbitrary URLs for bookmark metadata in the initial release; if introduced, require SSRF protections and bounded network requests. Private files use authorization checks and short-lived signed URLs; validate type, size and extension, prevent executable inline previews, and use a safe download disposition for unknown types. Logs must not include tokens, private contents or credential payloads.

Back up PostgreSQL and file objects together with a versioned manifest, checksums, encryption and restricted access. Document RPO/RTO assumptions (initial target: daily backup, restore within four hours, subject to measured drills). Include automated backup verification, a restore into an isolated environment, and a sampled content/attachment integrity check. Test export/import independently of backup restore. Production migrations must be additive where practical, rehearsed on a test database, backed up, and reversible or have an explicit safe forward-repair procedure. Never drop production data to fix tests.

# 9. Repository structure

```text
Akashi/
  README.md
  LICENSE                      # choose only after owner/license review; keep private by default
  .env.example                 # placeholders only
  .gitignore
  compose.yaml
  frontend/                    # React PWA
  backend/                     # Go API and optional worker
  database/migrations/
  integrations/memora/         # optional external client and contract tests only
  tests/e2e/
  tests/fixtures/              # synthetic only
  infrastructure/              # deployment manifests and scripts
  scripts/                     # setup, verify, backup, restore
  docs/
    architecture.md
    product-spec.md
    data-model.md
    openapi.yaml
    security-threat-model.md
    deployment.md
    backup-restore.md
    user-guide.md
    adr/
    execution/
      MASTER_PLAN.md
      WORK_PACKAGES.md
      EXECUTION_STATE.json
      EVIDENCE.md
      BLOCKERS.md
      TRACEABILITY.md
      FINAL_ACCEPTANCE_REPORT.md
  .github/workflows/
```

Adapt to an existing layout instead of creating duplicates. Keep runtime-generated artifacts and secrets out of Git. Memora remains in its own repository and has independent release and deployment lifecycles. No upstream modification is authorized.

## 9.1 GitHub delivery rules

Canonical remote: `https://github.com/g-zenr/AKASHI.git`. Confirm `git remote -v`, current branch, clean or dirty worktree, remote refs and existing default branch before initialization. The reported repository size is zero but this is not proof it remains empty. If still empty, initialize only AKASHI with `main`; if populated, clone or reconcile through a normal feature branch and PR. Keep the master plan at `docs/execution/MASTER_PLAN.md`. Do not create a monorepo combining projects, use Memora as a submodule, change upstream remotes or push to `g-zenr/Memora`. No force-push, destructive history operations, credentials or real personal/company records in this public repository. Use synthetic evidence; application remains private behind authentication regardless of source visibility. Push verified work to AKASHI only when authenticated and permitted; report exact commit/branch/PR and remote verification. Do not bypass branch protections.

# 10. Work packages and execution sequence

For each package: discover prerequisites; create testable acceptance criteria; implement; test; review security/accessibility; record actual commands/results and changed files; commit when permitted; update ledger. Dependencies below are logical gates, not an instruction to stop independent work.

| WP | Work | Exit gate |
|---|---|---|
| 00 | AKASHI repository discovery, optional read-only upstream contract discovery, baseline, architecture decisions, work breakdown | Actual repo state, boundary ADR and native-first plan recorded; no upstream dependency or invented APIs |
| 01 | Scaffold, local environment, CI, lint, typed config, migrations, health endpoints | Fresh setup and reproducible build pass; no secrets |
| 02 | Auth, workspace isolation, account settings, API foundations | Unauthorized/cross-workspace tests pass with real DB |
| 03 | Shared object/link model, tags, activity, audit and search foundation | Constraints, pagination, authorized full-text queries and links verified |
| 04 | Tasks, inbox, quick capture and task views | CRUD, recurrence, dependency cycles, priority, mobile capture tests pass |
| 05 | Notes, editor, autosave, revisions, projects and backlinks | Create/link/search/restore E2E flows pass |
| 06 | Dashboard, navigation, command search, responsive P0 experience | P0 daily-use journey passes on desktop and mobile viewport |
| 07 | Native knowledge graph and search; optional external connector | Native mode passes BND gates; connector disabled unless real contract and isolation verified; separate integration verdict |
| 08 | Calendar, journal, decisions, bookmarks and timeline | Recurrence, timezone, link integrity and navigation tests pass |
| 09 | Private documents and resource library | Upload/download/authorization/limits/integrity tests pass |
| 10 | Installable PWA, offline queue, conflict handling and sync | Offline reload, replay, concurrent edits and logout cache tests pass |
| 11 | Habits, goals, learning, expenses and analytics | Deterministic calculations and isolated data tests pass; any deferral explicit |
| 12 | Security hardening, performance, accessibility, observability | No unresolved critical/high release-blocking findings; benchmark results recorded |
| 13 | Backup/restore, export/import, deployment packaging, runbooks | Isolated restore and import round-trip verified; deployment ready |
| 14 | Final integrated regression, cross-device QA, authorized deployment and acceptance | Report with evidence; live checks only if deployed; no false success |

Release checkpoints: P0 (WP00–06), P1 (WP07–10), P2 (WP11), production acceptance (WP12–14). Security and testing are continuous, not postponed until WP12.

# 11. End-to-end testing and release gates

Use real PostgreSQL and an object-storage test environment for integration tests; mocks may supplement unit tests but cannot establish production integration. Use synthetic seeded data and isolated test databases/volumes. Test clean install, upgrade, restart and failure recovery. Make CI runnable locally with a documented verification command.

| Area | Required verification |
|---|---|
| Auth and isolation | Anonymous rejection, expired/forged token, IDOR, cross-workspace list/read/write/search/graph/export/file access denial |
| Tasks | Create/update/complete, due dates, overdue, recurrence, subtasks, cycle rejection, drag/drop and keyboard alternative |
| Notes | Create/edit/autosave/reload, sanitization, revision restore, concurrent updates, backlinks |
| Projects | Linked tasks/notes/resources/decisions, progress, archive, restore where supported |
| Search and graph | Correct results, tag/phrase filters, authorization, deletion propagation, no dangling links, bounded queries |
| Dashboard and journal | Timezone boundaries, local dates, Today/overdue rules, journal entries and daily workflow |
| Calendar | Date-only vs timed events, recurrence, timezone conversion and DST test cases |
| Library | Upload/download, MIME/size rejection, unauthorized URLs, checksum, deletion and orphan cleanup |
| PWA and sync | Installability, offline capture/edit, reload, reconnect, idempotency, interrupted sync, conflict preservation, logout cache cleanup |
| Privacy and security | XSS, SQL injection, CSRF/CORS where relevant, SSRF if fetching introduced, secret scan, dependency audit, safe error logs |
| Accessibility | Keyboard, focus, accessible names, contrast, screen reader semantics, mobile touch, reduced motion; WCAG 2.2 AA target |
| Backup and export | Isolated restore of DB and files, manifest/checksums, portable export and reimport, link/reference integrity |
| Resilience | API restart, database outage, storage errors, failed migrations in disposable env, outbox retry and reconciliation |
| Browser coverage | Chromium, Firefox, WebKit; mobile viewport, touch emulation; real iPhone Safari/home-screen verification if available |
| P2 features | Habit day boundaries, goals, expense precision/currency, learning history, analytics consistency |

Playwright WebKit is not proof of real iPhone behavior; report actual physical-device testing separately. Do not use a real company account or private user data in CI.

Performance targets and release-blocking qualification are specified in section 20. Measure actual hardware, network, sample size, dataset, p50/p95/p99, errors, bundle size, query plans, memory, cold start and mobile behavior. Never relax a mandatory budget merely because it failed. Avoid indexing private data in external analytics.

Release gates: all mandatory tests passing, no exposed secrets, no unresolved release-blocking security issues, no unreviewed destructive migration, successful restore drill, verified build, private auth and workspace isolation, documented deployment and rollback. If hosting access is unavailable, finish local acceptance and mark live deployment BLOCKED, never COMPLETE.

# 12. Hosting and operation

Recommended starting configuration: static PWA hosting, one small Go API container, PostgreSQL and private storage. A managed auth/database/storage provider may reduce administration, while a self-hosted Compose profile offers portability. Compare actual provider limits, pricing, region, backup retention, resource sleep behavior, storage, egress, and privacy before selecting. Free tiers are not guaranteed and no cost commitment is authorized by this document.

Require HTTPS, restricted origins, private storage, health checks, structured redacted logs, resource limits, backup schedules, documented environment variables, and separate test/prod configurations. Use least-privilege CI credentials. Provide rollback steps for application release and a safe schema compatibility procedure. Deploy only to an authorized target; no automatic public exposure. Document owner onboarding, account recovery, PWA installation, export, and restoring backups. Include operational commands for status, logs, migration, backup and restore.

# 13. Persistent execution state and reporting

Maintain machine-readable state for every package and test gate. Example:

```json
{
  "project": "Akashi",
  "current_package": "WP-00",
  "packages": [{"id":"WP-00","status":"PENDING","dependencies":[],"acceptance":[],"evidence":[],"blockers":[],"next_action":"Inspect repositories"}],
  "release_gates": {},
  "last_verified_commit": null
}
```

Statuses: PENDING, IN_PROGRESS, IMPLEMENTED, VERIFIED, BLOCKED, DEFERRED. A package may be VERIFIED only after its relevant gates pass with evidence. Record failed attempts, actual command exit codes, test counts, skipped tests and reasons, environment details, commit hashes and sanitized logs or screenshots. Keep traceability from each requirement to its implementation and tests. On session restart, inspect current Git state, ledger, and latest results before resuming. Avoid two agents editing the same files simultaneously unless explicitly coordinated.

Final report must include: executive summary; scope and actual feature status; architecture and ADRs; standalone boundary evidence, optional Memora integration status and non-AI mode proof; repository/branch/commit status; test matrix and actual counts; security findings; performance measurements; backup/restore evidence; cross-device results; deployment URL only if verified and authorized; blockers, deviations, deferred features and recommended next actions; exact local start and release/rollback instructions.

# 14. Definition of done

Akashi is a daily-use private web application with working P0 and P1 functionality, a coherent and tested knowledge model, all feasible P2 modules implemented and verified or explicitly deferred, no AI runtime, and reliable data access across devices. It can run locally from documented instructions and is deployable to an authorized hosting target. Real Memora integration is separately qualified only when upstream contract and isolation tests pass. Native non-AI operation is mandatory and sufficient for standalone scope; optional integration does not block standalone completion. A production-ready verdict additionally requires all production gates, including real deployment and live smoke verification where authorized. No false claims, placeholder functionality, unreported blockers, or untested assumptions.

---

# 15. Mandatory complete documentation and handover

Documentation is a deliverable, not a future suggestion. Write it alongside the implementation, update it when behavior changes, and review it against the final checked-out commit. Do not leave template headings, TODO placeholders, invented commands, fake screenshots, or unverified endpoints in final documentation. For a blocked capability, explicitly state the blocker and how to verify after resolution. The following is the minimum set; consolidate only if a clear index maps all sections and no coverage is lost.

| Required file (relative to application repository) | Required contents and completion evidence |
|---|---|
| `README.md` | Product overview, screenshots from actual app, exact fresh-clone prerequisites, setup/test/build commands, demo vs production, documentation links |
| `docs/README.md` | Documentation index, audience, current release/commit, guide to owner review |
| `docs/product-spec.md` | All 20 scoped module requirements, priorities, explicit exclusions, actual statuses, acceptance IDs |
| `docs/technology-stack.md` | Actual versions, registry/upstream links, lockfiles, licenses, rationale, compatibility, dependency inventory and upgrade procedure |
| `docs/architecture.md` | Context/container/component, runtime/deployment, request/auth, offline and backup diagrams; ownership, trust boundaries, failure modes |
| `docs/adr/` | Numbered ADRs for stack, auth, hosting, DB/RLS, editor format, task recurrence, sync, Memora adapter, backups, privacy and deviations; decision/context/alternatives/consequences |
| `docs/data-model.md` | Actual ERD, data dictionary, constraints, indexes, RLS/roles, migration history, timezone/currency/version semantics, retention |
| `docs/openapi.yaml` | Complete implemented API contract, auth, schemas, routes, errors, examples and pagination; lint and contract test evidence |
| `docs/api-guide.md` | Real request/response examples with synthetic data, authentication, error handling, concurrency, rate limits |
| `docs/ui-ux.md` | Route map, desktop/mobile layouts, design tokens, component behavior, responsive/accessibility rules, real screenshots |
| `docs/user-guide.md` | Owner login, daily workflow, capture, tasks, notes, projects, links, every enabled feature, search, trash, export and account settings |
| `docs/mobile-pwa.md` | iPhone/Safari and desktop installation, actual offline coverage, sync indicators, conflicts, storage eviction, notification limits and troubleshooting |
| `docs/memora-integration.md` | Actual discovery findings, source/commit/contract, non-AI proof, ownership, adapter, failure modes, standalone mode, enable/disable, multi-app isolation and reconciliation |
| `docs/security-threat-model.md` | Threat model, trust boundaries, controls, findings, actual test evidence, residual risks and approval requirements |
| `docs/privacy-data-lifecycle.md` | Data inventory, personal/work separation, local cache, telemetry, exports, trash/permanent deletion, backup retention, provider data handling |
| `docs/development.md` | Toolchain, local setup, fixture seeding, modules, conventions, lint/test/debug, migration creation, safe reset of disposable test env only |
| `docs/testing.md` | Test strategy, exact commands, test IDs, fixtures, integration services, browser matrix, known limitations and CI artifacts |
| `docs/performance.md` | Actual baseline and final measurements, hardware/network/dataset, p50/p95, errors, bundle sizes, query plans, budgets, bottlenecks |
| `docs/configuration.md` | Every actual env variable, scope, required/default, secrecy, validation, examples, rotation and failure behavior |
| `docs/deployment.md` | Local and production topology, provider requirements, DNS/TLS, auth callback, storage, migration, deploy/rollback, verified vs planned URL |
| `docs/operations.md` | Health, logs, alerting, job reconciliation, troubleshooting, capacity, dependency updates, incident response |
| `docs/backup-restore.md` | Actual backup commands, scheduling, manifest/checksums, encryption, retention, restore to isolated target, measured recovery evidence |
| `docs/release-checklist.md` | Reproducible local and live gates, approvals, rollback triggers and sign-off criteria |
| `CHANGELOG.md` | Actual changes and release history; no fabricated releases |
| `docs/execution/MASTER_PLAN.md` | Copy of this specification, with version retained |
| `docs/execution/WORK_PACKAGES.md` | Dependencies, owners/agent lanes, status and acceptance criteria per package |
| `docs/execution/EXECUTION_STATE.json` | Durable machine-readable progress and resume state |
| `docs/execution/EVIDENCE.md` | Commands, exit codes, real evidence paths, commit hashes, timestamps, sanitized outputs |
| `docs/execution/BLOCKERS.md` | Exact failure, attempted remediation, impact, owner action and independent work continued |
| `docs/execution/TRACEABILITY.md` | Every requirement mapped to code, test IDs, evidence and actual status |
| `docs/execution/FINAL_ACCEPTANCE_REPORT.md` | One primary owner review document as specified below |

Additional required artifacts (V4, retaining V3 requirements): `docs/brand.md`, `docs/capacity-and-slo.md`, `docs/enterprise-readiness.md`, `docs/runbooks/incident-response.md`, `docs/runbooks/credential-rotation.md`, `docs/runbooks/release-rollback.md`, `docs/runbooks/restore-drill.md`, `docs/dependency-inventory.md` and machine-readable SBOMs for shipped artifacts, `docs/execution/RELEASE_EVIDENCE_MANIFEST.json`, `docs/execution/PERFORMANCE_RESULTS.md` and `docs/execution/RESUME.md`. Consolidation is allowed only with an explicit documentation map and equivalent content. Retain raw sanitized results in reproducible CI artifacts or a documented local evidence folder; never commit private exports, keys, tokens or production data.

## 15.1 Owner's final review — one entry point

The owner intends to review only when execution is finished or all independent work is exhausted. Put a prominent link to `docs/execution/FINAL_ACCEPTANCE_REPORT.md` at the top of the README. The report must be self-contained and written for the owner, with links to supporting evidence rather than requiring them to read every source file. Include:

1. Verdict: COMPLETE, PARTIAL/BLOCKED, or FAIL; separately label local readiness, production readiness, deployment and real-device verification. Date/time, branch, exact commit and environment.
2. What was actually built, what can be used immediately, and screenshots from the running desktop and mobile layouts. Use synthetic data only.
3. A module-by-module matrix (all 20 modules) with requirements, status, route, test evidence and limitations. Include standalone results and separately qualified optional Memora integration; list BND evidence and confirm no upstream changes.
4. Actual technology stack with exact versions, rationale and deviations. No AI runtime proof: dependency inventory review, config inspection and isolated run without model/API credentials, no required AI network calls.
5. Exact commands to start the application, log in securely, test it, back it up, restore it and deploy it. Do not place passwords in the report. Include actual authorized URL only if live smoke tests passed; otherwise state what credentials/action are missing.
6. Test results by suite: commands, exit codes, passed/failed/skipped counts, environment, evidence artifacts. Separate mock, integration, browser and physical-device tests. List every skipped or failed mandatory check.
7. Security findings with severity, remediation, retest, residual risk, dependency advisories, secret-scan result, and access-isolation proof. Do not claim zero vulnerabilities based on one scanner.
8. Performance before/after where measured, with actual p50/p95, error rates, resource usage, network/dataset and query/index evidence. If there is no prior baseline, say so.
9. Restore drill, data export/import round-trip, checksums, measured recovery time, observed limitations and backup schedule.
10. Git history, clean/dirty state, commit list, remote push status, CI run links if available, and explicit confirmation whether production resources were changed. No push/merge claims without remote evidence.
11. All blockers, deferred scope, technical debt, costs and required owner actions, ordered by impact. Provide minimal instructions and estimated resource requirements only when grounded; never ask owner to reconstruct execution state.
12. Signed-off checklist of every release gate with PASS/FAIL/BLOCKED/NOT APPLICABLE (reason and evidence for each). A failed mandatory gate prohibits a COMPLETE verdict for the affected scope.

## 15.2 Documentation verification gate

Before final report, run a docs validation step: check internal links, required file inventory, OpenAPI syntax/contract, commands on a fresh disposable checkout, diagram consistency with code and actual environment names. Verify screenshots are from a live local/test app. Cross-reference each traceability row to real test and evidence paths. Record the exact command and result in evidence. If an external link or physical device cannot be tested, record that limit; do not invent proof.

# 16. Detailed UI and functional acceptance specification

Implement all routes below with responsive layouts, actual data, explicit loading/empty/error states, validation feedback, keyboard access and permission enforcement. Route names are defaults; document any coherent replacement. Use a consistent UI rather than isolated sample pages. P0/P1 functionality is mandatory for full local acceptance; P2 is in scope and must be completed wherever feasible, never silently omitted.

| ID | Module / default route | Minimum functional acceptance journey |
|---|---|---|
| F01 | Today `/today` | Show local-date tasks, overdue, upcoming, inbox count, active projects and pinned notes; empty state and quick capture work; switch workspace without leaking stale results |
| F02 | Inbox `/inbox` | Capture text, task, idea or URL from any screen; process into a typed object once; undo/restore where applicable; mobile capture usable |
| F03 | Tasks `/tasks` | Create, edit, schedule, prioritize, search, filter, complete/reopen, archive/restore; subtasks, dependency cycles, recurrence, list/board, keyboard move; Today reflects edits |
| F04 | Notes `/notes` | Create rich note, autosave, reload, tag, pin, link, view backlinks, revise and restore; safe rendering and conflicting edits preserved |
| F05 | Projects `/projects` | Create and archive a project; attach tasks, notes, decisions, resources; progress calculation documented and verified; navigate details and graph |
| F06 | Search `/search` | Search authorized notes/tasks/projects/resources with query, tags/type filters, pagination, excerpts; deletion and revisions update results |
| F07 | Account/workspaces `/settings` | Owner onboarding and login/logout, create/select workspace, settings, timezone/theme, session/cache controls, export; deny unauthorized account access |
| F08 | Graph `/graph` | Create typed link and show reciprocal backlink; navigate node, filter type/relation, expand bounded neighborhood; accessible list on mobile and keyboard |
| F09 | Calendar `/calendar` | Day/week/month, create/edit timed and all-day events, task due dates, recurrence exceptions, timezone conversion; mobile view and event drill-down |
| F10 | Journal `/journal` | Create local-date entry, edit, browse history, link task/note, template if offered; midnight boundary correct |
| F11 | Bookmarks `/library/bookmarks` | Save URL, tags and collections, edit metadata, find duplicates, open safe URL, link to project; no automatic arbitrary URL fetch |
| F12 | Documents `/library/documents` | Upload supported file with size checks, display progress, download authorized content, link, trash, restore or delete according to policy; integrity verified |
| F13 | Decisions `/decisions` | Capture alternatives and rationale, chosen outcome, review date, supersede without rewriting history, link to project |
| F14 | Timeline `/activity` | View authorized change history filtered by module/date, navigate existing objects, handle deleted targets, no private raw content in operational logs |
| F15 | Offline/PWA `/settings/offline` | Installable app, cache opt-in, offline note/task creation, reload, reconnect, duplicate replay, conflict UI and logout cleanup |
| F16 | Habits `/habits` | Create schedule, log completion/skip, history and deterministic streak across local days |
| F17 | Goals `/goals` | Create measurable goal, milestones, progress, link projects/tasks, complete/archive |
| F18 | Expenses `/expenses` | Manual income/expense, categories, exact decimal/minor units, month/category filters, per-currency summaries and CSV export |
| F19 | Learning `/learning` | Track skills/resources, sessions and durations, progress, link notes/projects/bookmarks |
| F20 | Analytics `/analytics` | Date-range metrics calculated from actual records, documented denominators, accessible chart/table and empty states; no AI prediction |

Supporting UX: desktop sidebar, mobile bottom navigation, command palette, quick-add dialog, global search, workspace switcher, sync state, trash, settings, help and accessible notifications. Provide shared component patterns for forms, tables/lists, cards, dialogs, filters, error boundaries and destructive confirmation. No placeholder controls. Capture must be reachable in at most two interactions from main screens; implement a documented keyboard shortcut and mobile touch flow. Never sacrifice accessibility for graph or drag-and-drop aesthetics. Test narrow mobile width, tablet and desktop; test keyboard-only use and zoom. Use actual UI screenshots in documentation, not concept art.

# 17. Execution, testing and deployment automation contract

Create reproducible commands in `Makefile` or documented cross-platform scripts, with equivalent package commands when necessary. Actual names may vary only if README and CI use the same commands. Required logical commands: setup, dev, seed-test, lint, typecheck, test-unit, test-integration, test-e2e, test-security, test-performance, verify, build, migrate, backup, restore-test, docs-check and smoke. Avoid destructive default targets. Explicit test resets require disposable environment checks. Support Windows with WSL or Docker Desktop where available; do not require global root installs.

## 17.1 CI gates

- Pull request: reproducible dependencies, lint/typecheck, unit tests, migrations against clean and upgrade fixtures, real DB/storage/auth integration where supported, OpenAPI/docs checks, secret/dependency scans and browser E2E. Publish sanitized logs, JUnit and Playwright reports. Do not silently skip required tests on CI unavailable services.
- Protected release: build immutable frontend/API artifacts, record versions/checksums, verify configuration, test upgrade/rollback compatibility, and run staging smoke tests if staging is authorized. Do not deploy by overwriting unrelated services. Only promote the same tested artifacts. Hosting access and payment approval remain external gates.
- Production: private authentication, real TLS, migrations under separate role, backup verified, application readiness, owner workflow smoke with test account or authorized safe fixtures, rollback triggers and post-deploy health. Never use real personal/work data as test fixtures. If access is missing, mark deployment BLOCKED and deliver runnable local stack plus explicit runbook.

## 17.2 End-to-end scenario matrix

Give scenarios stable IDs and map to F01–F20, security and operational gates. At minimum run:

| Scenario | Real verification |
|---|---|
| E2E-01 owner day | Sign in, choose workspace, capture note/task, schedule task, complete, journal, verify Today and persisted reload |
| E2E-02 connected knowledge | Project + note + task + decision + bookmark + attachment, link/backlink/graph and authorized search |
| E2E-03 mobile | Capture, edit, complete, navigate and search at iPhone-sized viewport; inspect overflow, touch and accessibility |
| E2E-04 offline | Disconnect, create/edit, reload offline, reconnect, replay once, second device/browser sees correct state |
| E2E-05 conflict | Two independent sessions edit same note/task; server detects stale version; resolve without losing either note version |
| E2E-06 access boundary | Two synthetic owners/workspaces; attack every scoped route, graph, search, file URL, sync and export; no leakage |
| E2E-07 calendar and recurrence | Local midnight, DST test timezone, all-day/timed dates, recurring task/event, exception and completion |
| E2E-08 file lifecycle | Upload, download checksum, invalid type/size, unauthorized fetch, restore/delete and orphan cleanup |
| E2E-09 recovery | Delete/restore note, export/import to isolated workspace, verify references, restore DB and attachment backups into isolated target |
| E2E-10 P2 daily life | Habit, goal, expense, learning and analytics end-to-end with deterministic expected aggregates |
| E2E-11 resilience | API restart, DB outage, storage outage, worker retry, duplicate delivery, recovery without silent data loss |
| E2E-12 release | Fresh clone, documented setup, CI commands, production build, migration rehearsal, local or authorized live smoke and rollback rehearsal |

Browser coverage: Playwright Chromium, Firefox, WebKit. Use separate contexts for cross-device simulation; real iPhone testing requires actual device access and must never be inferred from WebKit emulation. Perform manual keyboard/accessibility checks if tools allow; automated axe tests are not comprehensive WCAG certification. Record blockers separately.

Add E2E-13: full native owner journey with Memora absent (BND-01), including graph/search, backup/export and restart; verify zero external integration traffic. Add E2E-14: if connector implemented, prove disabled-by-default, scoped opt-in, revocation and degraded behavior without blocking native work (BND-03–04). Optional real multi-app tests BND-05–06 must be separately reported.

## 17.3 Autonomous continuation and stop conditions

Use Claude's available coding environment and permissions. Persist state after each coherent change and before known context limits. At each iteration read the ledger, choose the highest-priority unblocked task, reproduce failure if any, implement minimum coherent fix, run targeted checks, run relevant regression, update traceability/evidence and commit when allowed. Parallelize only independent tasks with isolated branches/worktrees and controlled merge; one writer for migrations and shared contracts. Never spawn uncontrolled recursive agents or endless retry loops. If missing credentials or owner-only authorization blocks an action, do not circumvent it: record exact required action and continue independent work. Never treat user silence as permission to spend money, expose data, delete history or change unrelated infrastructure. Do not wait for a response just to choose routine engineering defaults already supplied here.

End only when all reachable work is verified, or actual session/tool limits or unresolved external blockers prevent further safe progress. In the latter case save a resume instruction and partial report; do not claim completion. This specification cannot override Claude's execution quotas, permissions, context limits, or provider controls. A later session must be able to resume from repository evidence without asking the owner to reconstruct context.

# 18. Final acceptance checklist (owner review template)

Populate status and evidence in the final report; unchecked items here are requirements, not present accomplishments.

- [ ] WP00–WP14 each recorded with exact status, dependencies, evidence and any blocker.
- [ ] F01–F20 traceability and feature acceptance status complete; no fake or placeholder features.
- [ ] Actual dependency versions, locks, license/advisory review and architecture decisions documented.
- [ ] No AI runtime, LLM/embedding dependency, required AI service, or mandatory vector database.
- [ ] Standalone knowledge graph/search and BND-01–04 pass; optional Memora profile separately verified or disabled/deferred; no upstream changes.
- [ ] Private authentication, workspace isolation, RLS/roles and file permissions verified with real integration tests.
- [ ] Responsive desktop/mobile UI, keyboard access and meaningful loading/error/empty states tested.
- [ ] PWA installability and offline mutation replay/conflict handling verified; real-device limitations disclosed.
- [ ] Unit, integration, E2E, security, performance, accessibility and migration tests executed with actual results.
- [ ] Backup/restore and export/import verified with checksums in isolated environment.
- [ ] Fresh-clone setup, reproducible build, CI and documented release/rollback checked.
- [ ] Documentation inventory, links, commands, API and screenshots reviewed against final commit.
- [ ] Authorized deployment and live smoke verified or explicitly marked BLOCKED; no unauthorized resources provisioned.
- [ ] Final report identifies commit, branch, repository status, actual URLs, all deviations/remaining actions and verdict.

# 19. Akashi brand and product experience (mandatory)

## 19.1 Identity

- Display name: **Akashi**; wordmark: **AKASHI**. Repository target: `g-zenr/AKASHI` (confirmed existing repository; verify executing agent access). Never rename or repurpose an existing remote repository without authorization.
- Product descriptor: Personal knowledge and productivity workspace. Tagline: **Everything worth remembering.** Optional secondary line: Capture. Connect. Preserve.
- Concept inspiration: Akashic Records and the idea of a durable archive of experience. This is inspiration only; do not use franchise characters, emblems, screenshots, fonts, artwork or imply affiliation. Akashi is a brand name, not a claim that the Japanese word literally means Akashic Records.
- Use a restrained, original geometric mark, neutral graphite surfaces, accessible contrast, subtle accent and typography (Geist or Inter, locally served or system fallback). Dark theme default on first visit, with light and system options and saved preferences. No anime-themed artwork, excessive gradients, gratuitous animation or decorative clutter. Respect reduced-motion settings.
- Use independent Akashi branding everywhere. Do not use “Powered by Memora” as the product identity or splash-screen tagline. Optional integration may be identified accurately in Settings only when verified and enabled. Keep Memora’s upstream name unchanged.
- Use Akashi consistently in HTML metadata, manifest name/short_name, app icons, login screen, settings, title, README, docs, environment examples, artifact tags and service names. Choose `akashi` as machine-safe slug. Scan source/config/docs for obsolete product names. Do not perform blind data migrations or rename existing database resources without migration planning. Domain, trademark and package-name availability are not preverified.

## 19.2 UI behavior and acceptance

Provide a cohesive interface, not a generic CRUD dashboard. Desktop sidebar with workspace switcher, Today, Inbox, Tasks, Notes, Projects, Calendar, Journal, Archive (bookmarks and documents), Graph, Decisions, Goals, Habits, Learning, Finance, Analytics, Settings. Mobile bottom bar: Today, Inbox, Tasks, Search, More. Quick capture remains visible or reachable in one interaction. Use command palette, predictable keyboard shortcuts, clear focus states, accessible dialogs, list skeletons only when loading, optimistic UI only when recoverable, and explicit pending/synced/conflict/offline states. Avoid loading all feature code on the dashboard. Test narrow 320px through wide desktop layouts, landscape and safe-area insets, touch and keyboard interactions, dark/light contrast, browser zoom and text scaling. Produce screenshots from actual running app using synthetic content. Target WCAG 2.2 AA for applicable criteria; automated and manual evidence is required, not a claim of certification.

# 20. Performance engineering and capacity contract

Speed is a release requirement, not a future optimization. Build a fast modular monolith suitable for a small private deployment, with clear evidence of where it can scale. The following budgets are engineering targets selected for this specification, not measured results or a purchased infrastructure commitment. Establish actual baselines during WP00/01, instrument during each feature, enforce at WP12 and rerun at WP14. Never label a failed or unmeasured mandatory budget PASS.

## 20.1 Reference environments and data

Document exact CPU model/vCPU quota, RAM, OS, container limits, versions, DB size, disk, cache state, process topology, region, browser, throttling and network RTT. Use a reference local Linux/WSL environment with an API container limited to 2 vCPU and 512 MiB memory, PostgreSQL separately limited to 2 vCPU and 2 GiB memory, and frontend served from a production build. Record actual deviations when the host cannot support those limits; do not pretend local laptop timings equal cloud timings. Measure API latency from a same-region/load-runner context separately from public internet/mobile UX. Measure cold boot and warm steady state separately. Tests must not target live personal/company data or shared production infrastructure.

| Fixture | Contents (synthetic, deterministic seed) | Purpose |
|---|---|---|
| Small | 100 tasks, 100 notes, 10 projects, 500 edges, 100 bookmarks | Fast PR smoke and reproducibility |
| Daily reference | 10,000 tasks, 10,000 notes, 250 projects, 25,000 edges, 5,000 bookmarks, 3,650 journal entries, 2,000 attachment metadata records, representative recurrence/revision histories | Main performance and end-to-end qualification |
| Scale | 100,000 mixed records, 250,000 edges, realistic skew, separate synthetic workspaces and nontrivial text | Growth, isolation and bottleneck characterization |

Use non-identifying seeded text and a mix of short/long notes, open/closed tasks, high-degree nodes and recent/old records. Add private synthetic attachment samples across allowed sizes and types. Preserve reproducible seeding commands, exact counts and generator version. Keep test databases separate and enforce disposable-environment checks before reset.

## 20.2 Mandatory initial release budgets

| ID | Workload / signal | Target in reference environment |
|---|---|---|
| PERF-01 | Authenticated task/note/project list and detail, server-side API end-to-end | p95 <= 200 ms, p99 <= 500 ms |
| PERF-02 | Quick capture and common mutations, including commit | p95 <= 300 ms, p99 <= 750 ms |
| PERF-03 | Today dashboard aggregate | p95 <= 300 ms |
| PERF-04 | Full-text search, first page, scoped and filtered | p95 <= 400 ms, p99 <= 1 s |
| PERF-05 | Bounded graph neighborhood (<= 200 nodes, <= 500 edges by default) | p95 <= 500 ms; no unbounded scans or recursive traversal |
| PERF-06 | Mixed workload, 20 concurrent authenticated synthetic sessions, at least 10 requests/sec for 10 min | Unexpected HTTP failures < 0.1%; read/write/search budgets maintained; no isolation failures or lost accepted writes |
| PERF-07 | Mobile browser lab, cold load of Today with 4x CPU slowdown, ~150 ms RTT, ~1.6 Mbps down / 750 Kbps up, 5+ runs | Median LCP <= 2.5 s; CLS <= 0.1; report worst run and blocking time. Report lab interaction measurements separately from real-user INP |
| PERF-08 | Warm navigation and capture interaction | Visible feedback <= 200 ms p95 in instrumented lab; pending indicator when awaiting durable commit; offline capture acknowledged only after IndexedDB commit |
| PERF-09 | Initial route JavaScript | <= 250 KiB compressed (state exact compression), total critical JS+CSS <= 350 KiB; editor/graph/calendar lazy-loaded |
| PERF-10 | Resource steady state under reference load | API RSS <= 384 MiB; no OOM, persistent goroutine/connection growth or worker backlog divergence; measure DB resources separately |
| PERF-11 | Offline replay of 100 queued mutations with valid session on reference network | <= 30 s, no duplicate effects or lost data; conflicts remain visible and recoverable |
| PERF-12 | Clean API startup with available dependencies | Ready <= 10 s excluding explicitly separate migrations/image pulls; clean shutdown within 30 s |

These are initial release targets, not contractual SLAs. PERF-07 is lab performance, not real-user Core Web Vitals certification. Live-user p75 INP <= 200 ms, LCP <= 2.5 s and CLS <= 0.1 are future field objectives only if measured with sufficient privacy-preserving observations. Test 5, 20 and 50 concurrent sessions; 50-session and scale-fixture tests are characterization rather than required latency SLAs, but correctness, bounded resources, error handling and isolation remain mandatory. Treat unapproved deviations as FAIL or BLOCKED with actual evidence, impact and proposed remedy. Never drop required operations from the sample or manipulate test data to pass.

## 20.3 Implementation and optimization rules

- Use route-level code splitting, lazy heavy editors and graph rendering, tree shaking, static asset compression, immutable hashed assets and shell-only service-worker caching. Avoid third-party scripts and excessive dependencies. Virtualize long lists when measurement supports it, preserve accessibility and keyboard selection. Abort stale requests and debounce search appropriately; prefetch only likely authorized data.
- Use paginated queries (default 50, maximum 100 unless documented); stable keyset ordering, scoped indexes, GIN full-text indexes, bounded graph traversal and explicit limits. Prevent N+1 calls. For expensive queries capture `EXPLAIN (ANALYZE, BUFFERS)` against synthetic data, compare plans, and justify indexes and write cost. Do not add an index on every column. Dashboard aggregates use efficient set-based SQL; consider incremental projections only if measured need and tested reconciliation.
- Go API: bounded connection pool sized to actual DB capacity and replicas; context cancellation; request body limits; timeouts; graceful shutdown; bounded workers and queues; avoid unnecessary goroutines, synchronous remote requests and JSON copies. Use idempotency and a transactional outbox for expensive side effects. Backpressure and rate limiting must reject overload predictably rather than exhaust memory. Keep Memora outage outside the critical capture path.
- Optimize direct uploads/downloads through private authorized signed URLs where appropriate, streaming with size bounds; never buffer arbitrary binaries. Verify content and integrity at finalization; handle orphan cleanup. Compress suitable responses without leaking secrets through unsafe compression patterns. Use no public shared cache for private content.
- Cache only when justified; define invalidation, scoping, TTL and correctness. No Redis, distributed cache, Kafka, Kubernetes or separate search service by default. Prioritize efficient SQL and browser state over infrastructure expansion.
- Benchmark Go hot paths and profile CPU/heap/goroutines when useful. Restrict diagnostic endpoints to local/admin access and never expose pprof publicly. Measure query counts, connection waits, response sizes, frontend bundle reports and memory; document the largest bottlenecks and before/after comparisons from identical fixtures.

## 20.4 Reproducible performance testing

Use k6 or an equivalent maintained load runner for authenticated mixed traffic (proposed k6: verify license/version and pin); use Go benchmarks and Playwright browser performance scripts; Lighthouse CLI or equivalent for repeatable mobile lab measurement. These are development/test dependencies, not mandatory runtime services. Add `test-performance-smoke`, `test-performance`, `test-soak` and `test-bundle` logical commands. Run smoke/bundle gates on each relevant PR, full profile before release, and an at-least-30-minute mixed-load soak with periodic resource/queue observations. Report p50/p95/p99, throughput, sample count, timeout and error categories, cache state, resource peaks and restart behavior. Save scripts, fixture seed, exact command and raw machine-readable results. Compare against previous qualifying build on matching environment; investigate >10% p95 regression even within budgets, document and require explicit acceptance for material regressions. Use bounded CI execution and do not spend hosted-runner minutes on repeated full suites when relevant targeted tests suffice during development. Full required suites still run for final acceptance.

# 21. Enterprise-grade security, privacy and operations

Enterprise-ready here means a secure, operable, documented and extensible private product, not an enterprise SaaS certification or a requirement to implement billing, multi-region HA, SAML, SCIM, Kubernetes or a large-scale IAM service. Initial onboarding remains owner-only. Schema and authorization must be ready for isolated workspaces and future authorized expansion. Document unsupported enterprise features separately. No claim of SOC 2, ISO 27001, PCI or other compliance certification.

## 21.1 Identity and security release gates

- Owner registration is closed by default; explicit provisioning/invite process. No default password, unrestricted signup or production test bypass. Use managed auth and verify support for MFA, recovery, session expiration and revocation; enable available MFA for owner or document a production blocker/risk requiring owner approval. Validate issuer, audience, expiry, subject, signature, permitted algorithm and JWKS rotation. Use same-origin sessions with Secure/HttpOnly/SameSite cookies where feasible, and CSRF defenses for cookie-authenticated mutations; if bearer-token architecture is chosen, document storage, XSS exposure, refresh and revocation strategy. Never put service-role credentials in browser code.
- Deny by default, validate membership and permission on each route, job, graph traversal, search query, sync cursor, export/import and object access. Map identity by verified issuer+subject. Separate app runtime, migrations, backups and deploy permissions; runtime cannot create roles, bypass RLS, own protected tables or alter schema. When RLS uses request-local identity, use transaction-scoped settings and test pooled connection reuse. Use composite scoped FKs or equivalent constraints. Test two isolated users/workspaces and negative requests on every domain, including guessed IDs, stale sessions, mixed batch entries and file keys.
- Apply explicit CORS allowlist, TLS, security headers and CSP; HSTS on confirmed HTTPS production domain with deliberate subdomain policy. Prevent XSS, SQL injection, CSRF, path traversal, SSRF, arbitrary redirects, unsafe file preview and open object access. Disable arbitrary remote metadata fetch by default; if added, allow only safe protocols, reject internal/loopback/link-local/metadata destinations, revalidate redirects and DNS, bound bytes and time. Sanitize HTML/editor rendering, block scriptable attachments or force safe download. Validate filenames, MIME/content, size, quotas and checksum; quarantine and malware-scan where supported, otherwise document allowed formats and residual risks. Never serve user HTML from authenticated app origin.
- Use rate limits for login-sensitive routes, capture, search, export, file operations and sync. Protect against request amplification and oversized payloads. Fail closed when authorization dependencies fail; return sanitized problem responses and request IDs. No stack traces or private content in client errors. Sensitive data encrypted in transit and at rest through verified providers; separately secure backups and key access. Do not claim end-to-end encryption unless actually implemented and verified.
- Test against relevant OWASP ASVS controls as a self-assessment using the current published version verified at implementation time. Map applicable controls, tests, gaps and exclusions in `docs/enterprise-readiness.md`. Include threat model for browser/offline, auth, data, storage, worker, CI and dependency boundaries. No unresolved critical/high exploitable release-blocking findings; do not hide scanner findings with broad ignore rules. Document medium/low risks and remediation owners. Do not conduct scans against unauthorized systems.
- Generate SPDX or CycloneDX SBOM for released frontend/backend/container artifacts using supported tooling, plus dependency/license inventory, exact versions, lockfiles, scan output, build provenance and checksums. Pin CI actions to verified immutable commits, use minimal permissions and no untrusted PR access to deployment secrets. Use short-lived deployment credentials/OIDC where supported; isolate environments. Verify no credentials in Git history within authorized scope, logs, bundles, images or artifacts. Signed release artifacts and attestations where tool/registry support them; record limitations rather than claiming signatures exist.

## 21.2 Reliability and operations

| Area | Engineering requirement and evidence |
|---|---|
| Health | `/healthz` liveness (no external dependencies) and `/readyz` readiness (required dependencies only); bounded checks, no sensitive output. Optional Memora failure affects only the connector health status, not application readiness. Disabled mode makes no upstream calls. |
| Logs | Structured JSON Go slog, levels DEBUG/INFO/WARN/ERROR, request/correlation IDs, module and event names, duration, outcome; redaction tests; no note content, passwords, access tokens, raw private URLs or file bytes. DEBUG disabled in production by default. |
| Metrics | Request rate/error/duration, DB pool saturation, worker backlog/age, sync conflicts, storage errors, backup age, resource usage; low-cardinality labels, protected endpoint; document collection and actual alerts or unavailable provider. |
| Audit | Record login/security and data lifecycle events with actor, workspace, action, target ID, timestamp and result; no private payload; restricted access and explicit retention; protect from runtime tampering where feasible, distinguish user activity from security audit. |
| Availability | Initial operational objective 99.5% monthly for authorized deployment; measure only when monitored over a real interval. Single API/DB baseline is not HA. Identify single points of failure and practical scale-up/restore path. |
| Recovery | Initial RPO <= 24 h and RTO <= 2 h for reference dataset. Encrypted daily DB + private blob backups with consistent manifest/checksums, separate authorized storage, retention proposal 7 daily / 4 weekly / 3 monthly subject to cost/privacy approval. Verify restore to isolated target, measure actual duration and newest recoverable point. Provider snapshot alone is insufficient unless attachment recovery is proved. |
| Alerting | Proposed triggers: readiness failure 5 min, sustained 5xx > 1% over 5 min with meaningful traffic, p95 latency above target for 10 min, queue age > 5 min, backup > 26 h old, DB/storage capacity > 80%; test signal delivery locally/staging when possible; avoid misleading alerts at low request volume. |
| Resilience | Timeouts, capped retry with jitter for transient failures only, idempotency, bounded worker leases, dead-letter/replay and reconciliation. No retry storm. Accepted writes are durable; pending offline writes are not falsely described as server-saved. |
| Data lifecycle | Export readable Markdown/JSON/CSV where applicable and original files with manifest; test import, trash/restore, purge and backup-retention consequences. Document account deletion and local cache cleanup. |
| Operations | Versioned configuration, secrets rotation drill in isolated env, migration rehearsal, rollback runbook, incident severity and triage, patch/update cadence, resource/cost visibility, status dashboard or operator commands. |

Validate backup consistency across database and objects (versioned object keys or a quiesced/consistent manifest, checksum verification and race handling). Never delete production data to test recovery. Test DB and storage outage/recovery, process kill/restart, Memora unavailability, duplicate jobs, expired tokens, network reconnect, failed upload, disk/quota pressure where safely reproducible, and rollback against a compatible schema. For provider outages, fail safely and preserve unsynced work only within documented local security boundaries. No production failover or destructive chaos tests without explicit authorization.

# 22. End-to-end execution, CI/CD and deployment qualification

## 22.1 Implementation order and efficient autonomous delivery

Keep WP00–WP14 from section 10 intact and incorporate the following subgates into their acceptance; do not postpone all tests/security until the end. The product has no AI runtime; Claude is only the external development tool. Prefer a small cohesive implementation over many speculative services. Build vertical feature slices through DB, API, UI, authorization, tests and documentation before calling a module implemented.

| Work package | V4 mandatory subgate |
|---|---|
| WP00–01 | Actual repository/tool discovery, dependency and license checks, original plan archived, branding ADR, baseline resource capture, reproducible tooling and CI skeleton. |
| WP02–03 | Schema/migration invariants, restricted roles, auth/workspace isolation, closed onboarding, threat model, real integration fixtures. |
| WP04–06 | Real task/note/project/dashboard workflows, mobile quick capture, route splitting, indexed query plans, P0 browser and latency smoke gates. |
| WP07–09 | Mandatory native graph/search, optional separately verified Memora client, BND gates, calendar/journal/decision/archive, private file lifecycle, security isolation tests. |
| WP10–11 | Offline sync/idempotency/conflicts, cross-device consistency, P2 deterministic business logic, mobile WebKit coverage and accessibility. |
| WP12 | Complete performance suite and optimization loop, security assessment, observability, load/soak, failure injection, dependency scans and SBOM. |
| WP13 | Encrypted DB/blob backup and restore rehearsal, deployment packaging, immutable artifacts, fresh clone docs and rollback validation. |
| WP14 | Final clean build, full suite, evidence verification, release qualification, authorized deploy/live smoke if possible, owner acceptance report. |

Execution ledger states: PENDING, IN_PROGRESS, IMPLEMENTED, VERIFIED, BLOCKED, FAILED, DEFERRED, NOT_APPLICABLE (justification mandatory). Store task ID, dependency IDs, branch/commit, owner/agent, acceptance ID, test commands, evidence paths, next action, timestamps and blockers. Preserve evidence of failing attempts as well as final success. Resume from ledger and actual Git state, not from chat memory. Save `RESUME.md` with exact next commands and incomplete tasks after each milestone and before stopping. Do not use fabricated task-completion tools or an external TODO package as the app's runtime; simple repository state files suffice for execution.

Parallelize only independent changes when tools and budget permit, using bounded concurrency and isolated worktrees. One migration/contracts owner at a time; integrate frequently and run regression tests. Prefer targeted tests during edits, cached reproducible builds keyed on lockfiles, incremental typechecking and clean final verification. Do not use stale cache results as proof. Retry transient failures within bounds, investigate persistent failures, continue other work, and never loop forever. Routine engineering decisions require no repeated owner clarification; payments, production changes, confidential data access and unauthorized external actions remain hard gates. Do not claim to run continuously beyond actual Claude session limits.

## 22.2 Reproducible release and hosting

- Repository identity `g-zenr/AKASHI` and default branch `main` were confirmed by GitHub metadata on 2026-12-14; executing agent must independently verify credentials, actual tree and branch rules. Inspect branch rules and remote first. Preserve history and existing work, use normal commits and authorized PRs; never force-push. Keep Memora separate. If remote does not exist or push is unauthorized, complete local repository and provide exact safe publish instructions. No secret or live personal fixture in Git.
- Provide production multi-stage Dockerfile for Go, non-root runtime, minimal image, read-only filesystem where feasible, healthcheck, explicit resource limits, pinned dependency/build inputs and verified immutable artifact digest. Static frontend build includes manifest/icons and runtime config strategy; no secret injected into static assets. Same-origin routing via authorized proxy/hosting where feasible; otherwise narrow CORS and tested auth callbacks. Docker Compose development and production-like rehearsal profiles must preserve volumes on routine stop/restart.
- Default target: Cloudflare Pages for static frontend, an authorized container host for Go, Supabase for DB/auth/private storage; verify actual provider capability, region, limits, sleep/cold starts, costs, backups, security and auth integration. Offer local Compose/portable compatible deployment alternative. No account creation, paid resource allocation, DNS changes, public exposure or deployment without permission. Application routes require authentication even when HTTPS endpoint is internet-accessible.
- PR gates: lint/typecheck, unit/race, real integration, RLS/negative tests, migration upgrade, E2E, security/dependency/secret scans, docs/OpenAPI and performance smoke. Release candidate: full browser suite, load/soak, bundle, security, backup/restore, SBOM/provenance and immutable build. Promote the same artifact digest through authorized staging to production; don't rebuild a different artifact and call it tested. Record commit and artifact checksums in evidence. Keep PR and deployment credentials distinct.
- Use forward-compatible expand/migrate/contract for schema changes, avoid destructive migration by default, separate migrator from app runtime, verify backup/recovery and schema compatibility first. If production deployment authorized, perform preflight, staging smoke, rollout, readiness and authenticated owner workflow smoke, verify data persists across restart/update, monitor initial error/latency and roll back application if gates fail. No automatic down migration that deletes data. Rehearse locally when no authorized target exists. Record actual deployment state and URL only if checked.

## 22.3 Verification scenarios beyond V2

| ID | Required evidence |
|---|---|
| ENT-01 | Owner-only onboarding, expired/wrong issuer/wrong audience/invalid signature, key rotation and MFA/recovery configuration proof where supported. |
| ENT-02 | Two-user workspace and object authorization matrix across every endpoint, search, graph, export, offline replay and jobs; pooled RLS context isolation. |
| ENT-03 | Injection, XSS/editor, CSRF where applicable, unsafe protocol/file, oversized body, rate limit, secrets and headers tests. |
| ENT-04 | Concurrent task dependency updates, optimistic write conflicts, lost-response idempotent replay, outbox crash after commit and duplicate job delivery. |
| ENT-05 | Database/storage/core outages, readiness/degraded behavior, bounded retries, restart and reconciliation without silent loss. |
| ENT-06 | Fresh clone clean setup, previous schema upgrade, immutable artifact build, backup/blob restore, rollback and documented recovery timings. |
| ENT-07 | Full PERF-01–12, load, scale characterization, soak and no-AI run with no model credentials/services. |
| ENT-08 | Actual Chromium/Firefox/WebKit E2E, responsive screenshots, mobile offline/install checks, keyboard and accessibility audit, real iPhone only if accessible. |
| ENT-09 | Build inventory, SBOM, secrets/dependency/image scan, release evidence manifest, sanitized structured logs and operational alert test. |
| ENT-10 | Authorized staging/production smoke and rollback readiness, or explicit external blocker plus verified production-like local rehearsal. |

# 23. Final release qualification — owner review only after completion

Create `docs/execution/FINAL_ACCEPTANCE_REPORT.md` as the primary review document, with section 15.1 contents plus a scoreless gate matrix: no averaging critical failures away. For every requirement (F01–F20, WP00–14, E2E, PERF, ENT, BND and documentation), record PASS/FAIL/BLOCKED/NOT_APPLICABLE, command, timestamp, tested commit, environment, artifact path and impact. Distinguish implemented from verified. Include screenshots, exact tech stack, deployment/run instructions, performance before/after and targets, resource sizing and actual/proposed costs, security findings, backup RPO/RTO measurements, operational limitations and required owner actions. A short owner summary comes first: verdict, what works today, how to open it, and anything preventing use. Never expose secrets or real personal data in reports.

| Qualification | Required verdict condition |
|---|---|
| Local functional COMPLETE | All required P0/P1 and specified P2 features verified; no silent omissions; explicit owner-approved scope change required for any exclusion from full-scope completeness. Native non-AI mode works. |
| Enterprise-ready build | Local functional COMPLETE; mandatory security, privacy, access, performance, backup/restore, accessibility, documentation, upgrade, observability and reproducible release gates PASS. If external provider-dependent gates cannot be tested, identify provisional qualification; do not claim unconditional readiness. |
| Optional Memora-integrated profile | BND-05–06 and actual non-AI upstream contract verified; standalone remains operational. Missing/incompatible upstream is a separate optional integration blocker and does not prevent standalone COMPLETE. |
| Production deployed / live verified | Authorized target, real HTTPS, private auth, storage/DB policies, migrations, backup, immutable release and live owner-flow smoke verified on actual deployment; no unresolved deployment blockers. |
| Real iPhone verified | Physical authorized device actually tested; WebKit emulation alone cannot satisfy this label. |
| Overall standalone COMPLETE | All required standalone scope and applicable gates including BND-01–04 verified; otherwise PARTIAL/BLOCKED or FAIL. Report optional integration, live deployment and physical-device verdicts separately; do not claim these passed if unverified. |

`RELEASE_EVIDENCE_MANIFEST.json` must identify release commit, artifact digests, test command/exit code/result and evidence path for each gate, environment/version and SHA-256 for retained evidence files. Validate references and hashes; do not imply cryptographic attestation unless verified. Final review is not a substitute for owner approval of external costs or deployment. If the agent stops due to quota/tool limits, save the current ledger and report and leave exact resume commands. Do not mark work complete merely because the agent stopped.

# 24. Copy-paste launch instruction for Claude

> Read `AKASHI_MASTER_IMPLEMENTATION_PLAN_V4.md` in its entirety. This is the single authoritative product, architecture, implementation, testing, performance, security, documentation and release contract for Akashi. Target https://github.com/g-zenr/AKASHI, default branch main, after verifying remote and permissions. Build Akashi as a standalone application; Memora is an independent reusable multi-app platform, optional and disabled by default. Do not modify or deploy Memora. Apply section 5.1 BND gates; do not wait for upstream or gate standalone completion on optional integration. Execute WP00–WP14 and all applicable F, E2E, PERF, ENT and BND acceptance requirements end to end. Build the real working application, not a plan, prototype, scaffolding or disconnected screens. Follow the prescribed React/TypeScript/Vite PWA + Go + PostgreSQL stack, with verified Supabase auth/private storage and mandatory standalone non-AI knowledge mode. Use Akashi branding consistently. No LLM, AI API, embeddings, model runtime or unnecessary services. Implement vertical slices with real integration and browser tests; measure and optimize against section 20 budgets; harden authorization, privacy, data integrity, recovery and operations; verify documentation and artifacts. Persist the execution ledger, evidence and resume state continuously. Work autonomously on all reachable tasks, investigate and remediate failures within bounded retries, and continue independent tasks if blocked. Never force-push, overwrite unrelated work, spend money, expose private data or deploy to unauthorized targets. No placeholders, fabricated tests, false completion or concealed failed gates. Prepare and verify deployable immutable artifacts; deploy and live-test only when authorized and credentials exist. Produce every documentation deliverable and the final `docs/execution/FINAL_ACCEPTANCE_REPORT.md` with actual evidence and clear local, enterprise-readiness, integration, deployment and real-device verdicts. I intend to review the project at the end; make routine engineering decisions independently and report all remaining blockers and exact owner actions. Begin actual execution now with the tools and permissions available; if interrupted, save resumable state and continue when a session is available.
