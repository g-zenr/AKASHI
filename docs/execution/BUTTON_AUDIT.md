# Button and control audit

Every button and control on every screen, checked against the running stack
(API on `docker compose`, Playwright Chromium + iPhone suites, Vitest unit
suites with a mock API mirroring the server contract, and Go unit/integration
suites with PostgreSQL). Audit performed last, after the Task board, Projects,
Calendar and Theme switch work, so it covers the finished screens.

**Provenance of the verification claims in this file.** Rows describe code as
at this session’s working tree (`57cea0d` plus the uncommitted layout-fix
patch). Run **this session** (2026-12-15): frontend Vitest **126 passed**,
Playwright Chromium **47 passed + 1 skipped** and iPhone **47 passed +
1 skipped** (exit 0 each; the skips are the desktop-only phone test and the
phone-only cross-column drag test), screenshots regenerated, lint/typecheck/
builds/bundle PASS — details in [EVIDENCE.md](EVIDENCE.md) §[S]. Claims
labelled earlier below (Go unit/integration, Firefox/WebKit, scans) were
**not** re-run this session; their commits are stated in
[FINAL_ACCEPTANCE_REPORT.md](FINAL_ACCEPTANCE_REPORT.md). GitHub CI succeeded
at `225260e` and `0654fec` (orchestrator-supplied); it is **not verified**
for the current working tree.

**Persisted after reload** — `Yes` = effect is on the server (survives reload
and a new browser session); `Device` = only this browser (localStorage /
IndexedDB, survives reload here but not a new device/session); `Queued` =
written to the offline queue on this device first, then `Yes` once synced;
`No` = view state only, reset on reload; `n/a` = pure navigation/dialog action
with no data of its own (the destination, if any, is listed).

**Sensible next step** — `Yes` = the control visibly answers and leads
somewhere sensible (selection, toast, dialog, the opened item); `Partial` =
works but leads nowhere further or only in some conditions (see Notes);
`No` = does nothing useful (all such cases were fixed; none remain).

## Fixes applied during this audit

| # | Screen / control | Was | Fix |
|---|---|---|---|
| 1 | Goals, Bookmarks, Documents, Learning — LinkManager **Open** | `onOpenItem={() => undefined}`: clicking did nothing | Navigates to the linked item (`routeForItemObject`); targets expanded (Bookmarks: projects+tasks+notes; Goals: +notes+goals) |
| 2 | Journal, Decisions — LinkManager **Open** | `setSelectedId(id)` on the host screen: wrong-type targets silently selected nothing | Navigates to the target's own screen with `?open=` |
| 3 | Notes, Projects — LinkManager **Open** | Worked, but milestone/session targets opened the wrong selection | Parent-aware routing (milestone → its goal, session → its learning item) via `routeForItemObject` |
| 4 | Graph — **Open** on a node | Milestone/session opens landed on an unselected list | Graph API now returns `parentId`; Open uses it |
| 5 | Search — **Type** filter | Only task/note/project/inbox offered, though the API supports all types | All registry types offered |
| 6 | Activity — **Open** | Milestone/session/milestone-parent targets opened unselected lists | Activity API now returns `parentId`; Open is parent-aware |
| 7 | Calendar — arriving with `?open=<event/task/...>` | Parameter ignored; no selection | Matching entry is selected on load |
| 8 | Inbox — list after **Convert** | Converted (`processed`) items stayed in the inbox list with a working Convert button | List now filters `status=captured`; capture form no longer offers `processed` |
| 9 | Inbox — delete **Undo** | Restored with a guessed `version + 1` | Restores with the deleted item's actual returned version |
| 10 | Notes — project assignment | Notes could never get a `projectId` from the UI, so Projects → "Notes in this project" was always empty | Project select on the create form and in the note detail (Save project) |
| 11 | Command palette — **Theme** action | Applied locally only, not saved to the account like Settings/sidebar | Also PATCHes `/me` theme |
| 12 | Task board cards — sr-only Move/Project labels | Title text duplicated in labels broke exact-text locators and risked confusion | `aria-label` on the selects instead of visible/sr-only text nodes |
| 13 | Task board cards — clutter and cut-off titles | Two always-visible selects per card; titles truncated to one line ("Screenshot overd…") | Titles wrap to 3 lines (`line-clamp-3`); selects replaced by one 44px **More actions** menu button per card holding Move to and Project (`menu`/`menuitemradio`, Arrow/Home/End/Escape, focus returned) |
| 14 | Calendar — default view | Opened in Week (Day on small screens) and forgot the choice | Opens in **Month** by default; Day/Week/Month choice is remembered on the device |
| 15 | Calendar — FullCalendar styling, 07:00 start, holidays | Library-default buttons/grid/entries (one blue for every type); week/day opened at 00:00; holidays not marked on the month grid | Buttons, grid and entries use the app zinc/amber tokens in both themes; each entry type has a distinct fill with ≥4.5:1 text plus its icon and type label; week/day start at 07:00 (`slotMinTime`/`scrollTime`); holiday day cells are tinted in Month view and holiday entries are dashed chips |
| 16 | Settings — Locale | Stored on the account but changed nothing | Account locale drives `Intl` date, time and number/money formatting app-wide (explicit-locale and account-locale tests) |
| 17 | Notes — editor **Add link** | Used `window.prompt` | App `Dialog` with a URL field; only http(s) URLs are applied (unsafe schemes rejected inline) |
| 18 | Journal — Template select with existing text | Picking a template changed nothing visible when the entry had text | Template is appended below the existing text (never overwrites) with an **Undo** that restores the prior text |
| 19 | Calendar (Month) — busy day | A day with many entries stretched its grid row | `dayMaxEvents={3}` in Month view only; overflow is a **+N more** link whose handler opens the existing day panel (no FullCalendar popover) |
| 20 | Calendar (phones) — type filters | Ten checkboxes + holiday notes pushed the grid far down the phone screen | Filters (and holiday source notes) collapse behind one **Types** button (`aria-expanded`, <768px only); desktop always shows them |
| 21 | Project detail — task board vs edit form | The edit `ItemForm` came before the project task board, hiding the workflow | Project task board now renders above the form; form + Archive/Delete sit in a collapsed **Edit details** section (`aria-expanded`, resets when the selected project changes) |
| 22 | Task board (Tasks + Projects) — squeezed columns | Five columns flex-shrunk into the container (~141px at 1024px on Tasks, ~120px in the project detail pane): titles, tags and project chips wrapped a letter or two per line and the quick-add input had no width; the horizontal scroll region was not keyboard-focusable | Columns keep a 240px minimum (`md:min-w-[240px]`, `md:flex-[1_0_240px]` so they grow to fill wider containers) inside a labelled, focusable scroll region (`role="region"`, `tabIndex={0}`); priority/project/tag chips truncate (`max-w-full` + inner `truncate`, full text in `title`) and never break mid-word; quick-add input flexes. Projects keeps the DESIGN list+detail panes and the board scrolls within the detail pane. Playwright asserts every column ≥220px at 1024px and 1440px on both Tasks and Projects |

## Shell (every screen)

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Shell sidebar | Nav links (Today…Settings) | Navigate | n/a | Yes |
| Shell sidebar | Collapse/Expand sidebar | Collapses sidebar to icons | Device | Yes |
| Shell sidebar | Theme Dark/Light/System buttons (or cycle button when collapsed) | Applies theme now and saves to account | Yes (+Device) | Yes |
| Shell sidebar | Workspace switcher select | Switches active workspace | Device | Yes |
| Shell sidebar | Capture button | Opens Quick capture dialog | n/a | Yes |
| Shell sidebar | Commands button | Opens command palette | n/a | Yes |
| Shell sidebar | Sign out | Signs out (asks first if unsynced changes exist) | n/a (session) | Yes |
| Mobile top bar | Workspace select | Switches workspace | Device | Yes |
| Mobile top bar | Theme cycle button | Dark → Light → System | Yes (+Device) | Yes |
| Mobile top bar | Search (palette) button | Opens command palette | n/a | Yes |
| Mobile bottom bar | Today/Inbox/Tasks/Search links, More button | Navigate / open More sheet | n/a | Yes |
| Mobile More sheet | All-destination links, Quick capture, Command palette, Sign out | Navigate / open dialogs | n/a | Yes |
| Mobile | Floating capture (FAB) | Opens Quick capture | n/a | Yes |
| Sync banner | Sync now | Replays queued offline mutations | Queued→Yes | Yes |
| Sync banner | Review conflicts link | Goes to Offline settings conflicts | n/a | Yes |
| Sync banner | Dismiss (revoked notice) | Hides the notice | No | Yes |
| Keyboard | Ctrl/Cmd+K, C (capture), Esc | Palette / capture / close dialog | n/a | Yes |

## Quick capture & command palette

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Quick capture | Title, Details, Save-as type, URL (bookmark) | Form fields for the new item | n/a until submit | Yes |
| Quick capture | Capture (submit) | Creates the item (offline queue when opted in) | Yes / Queued | Yes |
| Quick capture | Open item | Goes to the created item (`?open=`) | n/a | Yes |
| Quick capture | Capture another | Resets the form | No | Yes |
| Quick capture | Undo | Soft-deletes the just-created item | Yes | Yes |
| Quick capture | Done / Cancel | Closes dialog | n/a | Yes |
| Command palette | Search input + result buttons | Jump to screens/actions; arrows + Enter work | n/a | Yes |
| Command palette | Theme action | Cycles theme and saves to account | Yes | Yes |

## Shared components (used across screens)

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| ItemForm (Tasks, Notes create, Projects, Inbox, Journal n/a, Bookmarks, Decisions, Habits, Goals, Learning) | Title / Body / Status / Priority / Due date / Start date / Tags / Pinned / Recurrence (+interval) / Project (where shown) / Submit | Creates or saves the item with version check | Yes (Queued where offline applies) | Yes |
| ItemList row | Title button | Selects the item (detail pane/drawer) | No (selection is local; `?open=` arrivals survive reload via the URL) | Yes |
| ItemList row | Complete/Reopen checkbox (tasks) | Completes or reopens via the task endpoints | Yes | Yes |
| ItemList row | Pin/Unpin button (notes) | Toggles pinned | Yes | Yes |
| LinkManager | Link target select, Relation select, Label input, Add link/Add dependency | Creates a typed link (cycle-checked server-side) | Yes | Yes |
| LinkManager | Open (outgoing/backlink) | Goes to the linked item | n/a | Yes (fixed, see #1–#3) |
| LinkManager | Remove | Deletes the link | Yes | Yes |
| Dialog / ConfirmDialog | Close (X), Cancel, Confirm action | Closes, or runs the confirmed action (delete, purge, complete-blocked, …) | Confirm: Yes | Yes |
| Toast | Undo | Reverses the last delete/complete/move/status change | Yes | Yes |
| Toast | Dismiss | Hides the toast | No | Yes |
| States | Retry (ErrorState), Go to Settings (NoWorkspace), Back (ListDetail) | Refetch / navigate / return to list | n/a | Yes |
| VersionConflictBanner | Keep my draft and save / Use server version | Saves draft at the server version / discards the draft | Yes / draft discarded | Yes |

## Today

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Today | Task row title | Opens the task | n/a | Yes |
| Today | Task row complete checkbox | Completes/reopens; toast with Undo | Yes | Yes |
| Today | Project / pinned-note row links | Open the item | n/a | Yes |
| Today | "View all …" links, Open inbox link | Go to Tasks/Projects/Notes/Inbox | n/a | Yes |

## Inbox

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Inbox | Capture / Close capture button | Toggles the capture form | No | Yes |
| Inbox | Convert-to select + Convert | Converts to a task/note/project/journal/decision/habit/goal/learning; item leaves the captured list; toast links to it | Yes | Yes |
| Inbox | Delete | Soft-deletes; toast Undo restores (actual deleted version) | Yes | Yes |
| Inbox | Capture form submit | Creates a captured inbox item | Yes | Yes |

## Tasks (list + board + drawer)

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Tasks | New task / Close | Toggles the create form (all six statuses available) | n/a | Yes |
| Tasks | Search, Status, Project (incl. **No project**), Priority, Tag filters | Filter list and board | No | Yes |
| Tasks | List / Board view buttons | Switch view; choice remembered | Device | Yes |
| Tasks list | Row select, complete checkbox | Select / complete-reopen (see shared) | Yes for checkbox | Yes |
| Tasks board | Drag handle (mouse/touch) | Drags card between/within columns (dnd-kit, lazy chunk) | Yes (PATCH status+position) | Yes |
| Tasks board | Card title | Opens the detail drawer over the board | No | Yes |
| Tasks board | Card complete checkbox | Completes/reopens | Yes | Yes |
| Tasks board | More actions button on every card (44px touch target) | Opens the card menu (keyboard: arrows/Home/End, Escape closes and refocuses; screen reader: `menu`/`menuitemradio` with current status/project checked) | n/a | Yes |
| Tasks board | Card menu — Move to (any status) | Moves to any status (done = completes; out of done = reopens) | Yes / Queued | Yes |
| Tasks board | Card menu — Project (incl. No project) | Sets/changes/clears the project (hidden on a project page, where the project is fixed) | Yes / Queued | Yes |
| Tasks board | Alt+Arrow keys on a focused card | Left/Right changes column, Up/Down reorders in-column | Yes / Queued | Yes |
| Tasks board | Column add input + Add (Enter) | Creates a task at the top of that column in that status | Yes / Queued | Yes |
| Tasks board | Show cancelled checkbox | Reveals the Cancelled column | No | Yes |
| Tasks board | Mobile Column select | Shows one column at a time on phones | No | Yes |
| Tasks drawer | Close button / Esc | Closes the drawer, board remains | n/a | Yes |
| Tasks drawer | ItemForm (incl. Project = No project, Status incl. backlog/in_review), Save changes | Edits the task with version check | Yes / Queued | Yes |
| Tasks drawer | Complete task / Reopen task, Delete task (confirm) | Complete/reopen; soft-delete with Undo | Yes | Yes |
| Tasks drawer | Subtask checkbox, subtask title button, New subtask input + Add | Toggle subtask; jump to subtask; create subtask in this task's project | Yes | Yes |
| Tasks drawer | Dependencies: Blocked-by select + Add dependency, Open, Remove | depends_on links; drives the Blocked marker/board confirm | Yes | Yes |
| Tasks board move | Blocked → Done confirmation dialog | "Complete a blocked task?" Move to done anyway / Cancel | Confirm: Yes | Yes |

Notes: moving into `done` by drag/menu/form goes through the same command
service, so completion time and recurrence spawning match the Complete
button. New tasks start in `todo`. On phones the board shows one column, so
cross-column moves use the card's More actions menu (drag between columns is a
desktop interaction).

## Notes

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Notes | New note / Close; create form (Title, Status, Priority, Project, Tags, Pinned) + Create note | Creates the note, then opens it to write | Yes / Queued | Yes |
| Notes | Search input, Pinned-only checkbox | Filter the list | No | Yes |
| Notes | Row pin button | Pin/unpin | Yes | Yes |
| Notes detail | Title input, Body editor (autosaves) | Edits with draft recovery and version-conflict handling | Yes / Queued (draft on device until saved) | Yes |
| Note editor toolbar | Bold, Italic, Heading, Bullet list, Ordered list | Formatting toggles in the draft | Yes after autosave | Yes |
| Note editor toolbar | Add link | Opens the app Dialog; a validated http(s) URL then becomes the link mark in the draft (unsafe schemes rejected inline) | Yes after autosave | Yes |
| Notes detail | Recovered draft: Keep recovered draft / Discard draft | Keep editing the recovered draft / revert to saved note | Device / discards device draft | Yes |
| Notes detail | Pin note button, Delete note (confirm, Undo via toast) | Pin/unpin; soft-delete | Yes | Yes |
| Notes detail | Tags input + Save tags | Replaces tags | Yes | Yes |
| Notes detail | Project select + Save project | Sets/clears the note's project (feeds Projects page) | Yes | Yes |
| Notes detail | Revision Restore (with confirm) | Restores an old revision as a new version | Yes | Yes |
| Notes detail | LinkManager (see shared) | Link/open/remove | Yes | Yes |

## Projects

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Projects | New project / Close; create form + Create project | Creates in `planning` | Yes | Yes |
| Projects | Row select | Opens the project detail/page | No | Yes |
| Projects detail | Workflow buttons: Start, Put on hold, Resume, Complete project, Reopen project, Cancel project | Moves along `planning → active → completed`, `on_hold`, `cancelled`; toast Undo restores the previous status | Yes | Yes |
| Projects detail | Complete-with-unfinished confirmation | States how many tasks are unfinished before completing | Confirm: Yes | Yes |
| Projects detail | Project task board: drag handle, card title, checkbox, More actions menu (Move to), column add — **shown above the edit form**, under the workflow/progress, so the workflow is visible first | Same board as Tasks, scoped to this project (no Project section in the menu); card title opens the task in Tasks; column add fills the project | Yes / Queued | Yes |
| Projects detail | **Edit details** button (`aria-expanded`/`aria-controls`) | Expands/collapses the edit section below the board; collapsed by default and reset per selected project | No (view state) | Yes |
| Projects detail | ItemForm + Save changes (incl. Status, dates) — inside Edit details | Edits the project | Yes | Yes |
| Projects detail | Archive project (confirm) / Delete project (confirm) — inside Edit details | Sets archivedAt (Undo unarchives) / soft-delete (Undo restores) | Yes | Yes |
| Projects detail | Blocked → Done confirmation on its board | Same guard as the main board | Confirm: Yes | Yes |
| Projects detail | Linked notes / documents rows | Open the note/document | n/a | Yes |
| Projects detail | LinkManager | Link/open/remove | Yes | Yes |

## Calendar

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Calendar | New event button | Opens the create-event dialog (timed/all-day/recurrence) | n/a | Yes |
| Calendar | Day / Week / Month buttons | Switches FullCalendar view; **Month is the default** and the choice is remembered | Device | Yes |
| Calendar (week/day) | First visible hour | Week and day views open at 07:00 (not 00:00) | n/a | Yes |
| Calendar (month) | Holiday day cells | Holiday dates are tinted in the month grid (and holiday entries are dashed chips), unless holidays are switched off or a project filter is active | n/a | Yes |
| Calendar (month) | **+N more** link on a busy day | Month view caps each day at 3 visible events (`dayMaxEvents`); the link opens the **existing day panel** for that date (all types that day) instead of FullCalendar’s popover, so a busy day cannot stretch the grid | No | Yes |
| Calendar (phones) | **Types** button (`aria-expanded`/`aria-controls`, <768px only) | Collapses/expands the type checkboxes and holiday source notes; collapsed by default on phones so the grid is near the top. On desktop the button is hidden and the filters always show | No (view state) | Yes |
| Calendar | Type checkboxes (Event…Holiday, icon + label) — behind Types on phones | Show/hide each dated type | Device | Yes |
| Calendar | Project filter (All / No project / named) | Filters entries by resolved project; hides holidays while a project filter is active | Device | Yes |
| Calendar | Holiday source note links | Open the proclamation (external, new tab) | n/a | Yes |
| Calendar | FullCalendar prev/next/today buttons | Move the visible range | No | Yes |
| Calendar | Date-cell click | Opens the day panel (all types that day, spans included) | No | Yes |
| Calendar day panel | Close day | Closes the panel | No | Yes |
| Calendar day panel | Entry rows | Select the entry (details below) | No | Yes |
| Calendar day panel | Task title input + Add task | Creates a task due that day | Yes / Queued | Yes |
| Calendar day panel | Add event on (date) | Opens the create dialog pre-filled all-day | n/a | Yes |
| Calendar selected | Edit series / Edit this occurrence only / Skip this occurrence | Event series edit / override / exdate skip | Yes | Yes |
| Calendar selected | Open task/event/journal/goal/… button | Goes to the item's screen (`?open=`, parent-aware for milestone/session) | n/a | Yes |
| Calendar selected | Move-to-date input + Reschedule | Keyboard-accessible reschedule (same path as drag) with Undo | Yes | Yes |
| Calendar | Drag a task/event to another day | Reschedules (task dates shifted; event times/dates shifted; recurring = occurrence override) with Undo | Yes | Yes |
| Calendar agenda | Entry rows | Select the entry | No | Yes |
| Calendar dialog | Title, All day, Starts/Ends or Start/End date, Repeat, Every, Create event/Save changes, Cancel | Creates/edits events and occurrences | Yes | Yes |

Holidays: shipped with the app (no runtime calls) — 2026 from Proclamation
No. 1006 plus Eid'l Fitr No. 1189 and Eid'l Adha No. 1264; 2027 from
Proclamation No. 1427 with Eid dates excluded because they had not been
proclaimed as at Dec 2026 (stated in the UI note). Each entry carries its
proclamation number and source URL in the data and the note under the toolbar
(behind the Types button on phones). The 2026/2027 dates were checked by the
orchestrator against Proclamations No. 1006, 1427, 1189 and 1264 on
lawphil.net and matched, 2027 having no Eid dates (orchestrator-supplied
fact for this session; the in-repo holiday unit tests ran this session inside
the frontend suite, 126 passed).

Styling: FullCalendar buttons, grid and entries use the app's zinc/amber
tokens in both themes (not the library defaults). Each entry type has a
distinct fill keeping ≥4.5:1 text contrast, and keeps its icon and type
label in the grid, day panel and agenda — colour is never the only signal.

## Journal / Bookmarks / Documents / Decisions

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Journal | New entry / Close; form (date, status, title, template, entry) + Save entry | Creates the entry (one per day enforced server-side) | Yes | Yes |
| Journal | Template select | Fills an **empty** body with the template; with text already present, appends the template **below** the text (never overwrites) and offers **Undo** to restore the prior text | No (until Save) | Yes |
| Journal | Search input | Filters entries locally | No | Yes |
| Journal detail | Save changes, Delete entry (confirm + Undo), LinkManager | Edit / delete / link | Yes | Yes |
| Bookmarks | New bookmark / Close; form + URL + Save bookmark | Creates (duplicate URLs warn first) | Yes | Yes |
| Bookmarks | Save anyway / Cancel (duplicate warning) | Saves the duplicate / abandons | Yes / n/a | Yes |
| Bookmarks | Search input | Filters locally | No | Yes |
| Bookmarks | Row Open link (external) | Opens the URL in a new tab | n/a (URL itself persisted on the bookmark) | Yes |
| Bookmarks detail | Edit form (incl. URL, Project) + Save changes, Delete bookmark, LinkManager | Edit / delete / link-open | Yes | Yes |
| Documents | File input, Title, Project, Upload document (+progress) | Uploads to the private bucket with type/size checks | Yes | Yes |
| Documents | Show trash checkbox | Lists trashed documents | No | Yes |
| Documents row/detail | Download | Downloads the blob (server audit-logged) | n/a | Yes |
| Documents row/detail | Trash / Move to trash, Restore (toast Undo) | Soft-delete / restore | Yes | Yes |
| Documents detail | DocumentProjectForm: Project select + Save project | Links/unlinks the document's project | Yes | Yes |
| Documents detail | LinkManager | Link/open/remove | Yes | Yes |
| Decisions | New decision / Close; editor (alternatives, rationale, outcome, review date, project) + Record decision | Creates with required rationale/alternatives | Yes | Yes |
| Decisions detail | Supersede… form (title, outcome, rationale) + Create replacement decision / Cancel | Creates the replacement, links `supersedes`, marks the old `superseded` | Yes | Yes |
| Decisions detail | Save changes, Delete decision (confirm + Undo), LinkManager | Edit / delete / link-open | Yes | Yes |

## Habits / Goals / Learning / Expenses

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Habits | New habit / Close; editor (+ Schedule frequency) + Create habit | Creates the habit | Yes | Yes |
| Habits detail | Day buttons (cycle done → skip → clear) | Logs/clears a day; skip neither breaks nor extends streaks | Yes | Yes |
| Habits detail | Save changes, Delete habit (confirm + Undo) | Edit / delete | Yes | Yes |
| Goals | New goal / Close; editor (+ Progress %) + Create goal | Creates the goal | Yes | Yes |
| Goals detail | Milestone checkbox, Delete (per milestone), New milestone title/due + Add milestone | Complete/reopen, delete (Undo), add under the goal | Yes | Yes |
| Goals detail | Progress bar (derived from milestones when present) | Display only | n/a | Yes (explained by the milestone count text) |
| Goals detail | Save changes, Delete goal (confirm + Undo), LinkManager | Edit / delete / link-open | Yes | Yes |
| Learning | New learning item / Close; editor (+ kind, progress) + Create item | Creates | Yes | Yes |
| Learning detail | Session form (title, date, minutes) + Record session | Logs a session; totals update | Yes | Yes |
| Learning detail | Delete (per session, Undo) | Soft-deletes the session | Yes | Yes |
| Learning detail | Save changes, Delete item (confirm + Undo), LinkManager | Edit / delete / link-open | Yes | Yes |
| Expenses | New entry / Close; form (kind, amount, currency, date, category, tags) + Save entry | Creates income/expense with exact minor units | Yes | Yes |
| Expenses | Export CSV | Downloads the filtered CSV (disabled while the filtered list is empty) | n/a | Yes |
| Expenses | Type / Category / Currency / Month filters | Filter + summaries recompute | No | Yes (empty month ⇒ Export disabled, month control is right there) |
| Expenses detail | Save changes, Delete entry (confirm + Undo) | Edit / delete | Yes | Yes |

## Graph / Search / Analytics / Activity / Trash

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Graph | Graph / List view buttons | Visual (Cytoscape) or accessible list | No | Yes |
| Graph | Root item, Depth, Item type, Relation selects | Filter/expand the graph | No | Yes |
| Graph | Node tap (canvas) | Selects the node (list below duplicates this) | No | Partial — canvas itself is pointer-only; the list beside it is the keyboard path |
| Graph list | Item title button (select), Expand, Open | Select / re-root depth-1 around it / open the item | No / n/a | Yes |
| Graph | Create-link form (From, relation, To, Create link) | Creates a typed link | Yes | Yes |
| Search | Query, Type (all types), Tag inputs | Full-text search with excerpts | No | Yes |
| Search | Result button | Opens the item (`?open=`, parent-aware) | n/a | Yes |
| Analytics | From/To dates + Apply range | Sets the reporting range (validated ≤366 days) | No | Yes |
| Analytics chart | (no controls; scrollable region) | Responsive chart; table below carries the same numbers | n/a | Yes |
| Activity | Module select, From/To dates | Filter the feed | No | Yes |
| Activity | Open link (non-deleted rows) | Opens the item (parent-aware) | n/a | Yes |
| Activity | Load older activity / Back to newest | Cursor paging | No | Yes |
| Trash | Restore | Restores the item to its collection | Yes | Yes |
| Trash | Delete permanently (confirm: "cannot be undone") | Purges the item and its blob/references | Yes | Yes |

## Settings / Offline settings / Login

| Screen | Control | What it does | Persisted | Next step |
|---|---|---|---|---|
| Login | Email, Password, Sign in | Signs in via GoTrue; errors shown inline | Session token on device | Yes |
| Settings | Theme radios (Dark/Light/System) | Applies now + saves to account | Yes | Yes |
| Settings | Locale input + Save locale | Stores the preference on the account; date, time and number/money formatting across the app use it via `Intl` (invalid tags fall back) | Yes | Yes |
| Settings | Workspace timezone select + Save timezone | Changes date interpretation workspace-wide | Yes | Yes |
| Settings | Switch / Make default (per workspace) | Activates / sets the default workspace | Device / Yes | Yes |
| Settings | New workspace form (name, kind, timezone, currency) + Create workspace | Creates and activates it | Yes | Yes |
| Settings | Export workspace | Downloads the workspace ZIP | n/a (audit-logged) | Yes |
| Settings | Import file + Import workspace (confirm) | Imports items/links/documents; duplicates skipped (idempotent) | Yes | Yes |
| Settings | Open offline settings link | Goes to Offline settings | n/a | Yes |
| Settings | Clear cached data (confirm), Sign out (confirm) | Clears device caches / signs out (unsynced work warned) | Device (by design) | Yes |
| Offline | Sync now | Replays the queue now | Queued→Yes | Yes |
| Offline | Install Akashi (when installable) | Browser install prompt; otherwise on-device guidance text | n/a | Yes |
| Offline | Per-workspace offline checkbox | Opts that workspace into offline caching | Device | Yes |
| Offline | No-cache mode checkbox (confirm) | Stores nothing locally; clears existing cache | Device | Yes |
| Offline | Conflict: Keep mine / Use server version / Merge versions | Resolves each conflict | Yes | Yes |
| Offline | Clear cached offline data (confirm) | Wipes local cache/queue/conflicts | Device (by design) | Yes |

## Verification basis

- **This session (2026-12-15, `57cea0d` + layout patch) — run and passing:**
  Vitest 19 files / **126 tests** (`npm --prefix frontend run test`, exit 0),
  including the three new behaviour tests (Month cap + “+N more” → day panel
  with no FullCalendar popover, phone Types collapse, project board above
  collapsed Edit details) alongside the earlier board/project/calendar/locale/
  theme suites. Playwright on the real stack after
  `docker compose up -d --build api` (exit 0): Chromium **47 passed +
  1 skipped**, iPhone **47 passed + 1 skipped** (exit 0 each), including the
  board spec (real mouse drag on desktop, keyboard move + reload, blocked
  confirmation, busy-day “+N more” opens the day panel, phone Types collapse,
  calendar types + holiday toggle), journeys F05 (Edit details expansion) and
  F07 (theme), and axe on every route in dark, light and 320px. Lint,
  typecheck, root + frontend builds and `test-bundle` (initial JS gzip
  172.0 KiB / critical 180.0 KiB, budgets 250/350) all exit 0. Screenshots
  regenerated this session (4 tests passed).
- **Earlier, not re-run this session:** Go unit + integration for the task
  board statuses/DB constraint (migration 00013), calendar generic dated
  types, board PATCH/sync semantics and export/import round-trip were
  verified in the `225260e` era — GitHub CI run 49416966411 succeeded on
  `225260e` and run 49397489128 on `0654fec` (orchestrator-supplied; backend
  unchanged since `225260e`). Firefox/WebKit Playwright and the security
  scans were last run in the `ac4b703`[CI] pass. None of those are claimed
  as re-run this session.
- Follow-up fixes (#13–#18, earlier pass): card **More actions** menu, calendar
  Month default + remembered view + holiday day cells + 07:00 week/day start +
  distinct per-type fills, account locale in `Intl` formatting, note-link
  Dialog validation, journal template append-below-text with Undo. This
  session’s Vitest/Playwright runs above cover them again as regression;
  their original pass was earlier (see final report provenance).
- Screenshots regenerated this session from the running stack with synthetic
  data including a task in every board column; month-calendar,
  project-detail and task-drawer captures are in `docs/screenshots/` in dark
  and light, desktop and mobile. Light-theme screenshots of every screen are
  in `docs/screenshots/*-light-*.png`.
- Not covered by automation (manual reasoning only): graph canvas pointer
  selection (keyboard equivalent is the list beside it).
