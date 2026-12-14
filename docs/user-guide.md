# Akashi user guide (owner)

This guide describes what the shipped screens actually do. Sign-up is disabled: the owner account is created by `npm run setup` (see [development.md](development.md)); you sign in with the email/password it generated into your `.env`. Workspaces isolate everything — switch workspace in the sidebar (desktop) or top bar (mobile) before capturing.

## Sign in and first workspace

Open `/login`, enter the owner email and password. On success you land on Today. `Settings → Workspaces` creates additional workspaces (name, kind personal/work/other, timezone default `Asia/Manila`, currency default `PHP`) and sets the default. Theme (dark/light/system — dark on first visit), locale, and workspace timezone/currency are in Settings and save to your profile.

## Daily workflow

- **Morning (Today):** review Overdue → Today → Upcoming (next 7 days), inbox count, active projects, and pinned notes. The date buckets are computed in the workspace timezone at your local midnight. *Known quirk (BD-01):* the three date buckets currently include any dated item (events, expenses, journal entries), not only tasks, even though the headings say "tasks" — complete/reopen controls appear only on real tasks.
- **Quick capture (any screen):** press `C`, tap `+`, or use the command palette (`Ctrl/Cmd+K`). Title (required) + optional details; choose "Save as" (Inbox = classify later, or task/note/project/journal/… directly; bookmarks get a URL field). After capture you can Open the item, Capture another, or Undo (moves it to Trash). Offline-enabled workspaces queue the capture durably and say "Saved on this device — pending sync".
- **Inbox:** capture with the form, then pick a target type (task, note, or project) and Convert. Converting twice to the same type returns the same item; converting to a different type is rejected. Undo/restore via Trash.

## Tasks, notes, projects

- **Tasks** (`/tasks`): list or board view. Create with title, body, status, priority (0–3), due/start/end dates, project, parent (subtask), tags, and optional recurrence (e.g. weekly). Checking complete on a recurring task spawns the next occurrence once. Board cards move with `Alt+←/→` when focused, or the ◀ ▶ buttons. Dependencies are `depends_on` links; cycles are rejected. The detail panel manages subtasks and links.
- **Notes** (`/notes`): rich-text editor (headings, lists, links, quotes) with debounced autosave ("Saved …"). Tag, pin, link to projects/tasks, and follow backlinks in the detail panel. Revision history lists snapshots (newest first, newest 100 kept); Restore creates a new revision with the old content. If the note changed elsewhere, your draft is preserved with keep-mine / use-server choices — nothing is silently overwritten.
- **Projects** (`/projects`): create with status/dates; attach tasks and notes via the Project field or links. Progress = completed ÷ total linked tasks (shown as a percentage bar; "no linked tasks yet" when empty). Archive from the detail panel.

## Find things: Search, Graph, Activity

- **Search** (`/search`): type any word; results show excerpts ranked by the server. Filter by type and tag. Deleted items never appear. Highlight marks are display-only.
- **Graph** (`/graph`): pick filters (type, relation, root item, depth ≤3), then explore. On small screens you get the accessible list by default ("Items" + "Typed links"); on larger screens the visual graph. Expand a node's neighbourhood or open the item. Create typed links from any item's detail panel (relations: related, references, depends_on, supersedes, attachment) — the reciprocal backlink appears on the target.
- **Activity** (`/activity`): change history by module and date range. Deleted targets are shown without links. Activity never contains note bodies or document content.

## Calendar, journal, library

- **Calendar** (`/calendar`): day/week/month views plus an agenda list; timezone shown in the header. Create timed or all-day events, edit one occurrence of a recurring series without touching the rest (or edit the whole series). Dated tasks appear alongside events. Clicking a day starts a new event.
- **Journal** (`/journal`): one entry per day (local date in the workspace timezone; the form defaults to today and offers a template prompt for empty entries). Edit, publish, link, delete.
- **Bookmarks** (`/library/bookmarks`): save http(s) URLs with title/description/tags/project. Duplicates warn before saving (confirm to save anyway). "Open" uses a new tab with `noopener`. Akashi never fetches the page for you.
- **Documents** (`/library/documents`): upload files up to 25 MiB (PDF, text, Markdown, CSV, PNG/JPEG/GIF/WebP only) with progress; the list shows a short sha256 badge. Download always saves as a file (never inline preview). Move to Trash, restore, or purge; purging deletes the stored blob via a background job.
- **Decisions** (`/decisions`): record context, alternatives, rationale, outcome, and review date. Superseding creates a new decision linked to the old one — history is never rewritten.

## Habits, goals, expenses, learning, analytics

- **Habits** (`/habits`): create with a frequency (daily/weekdays/weekends/weekly) and log each day done or skip from the last-14-days grid. A skip neither breaks nor extends the streak; a missing day breaks it. Streak counts are computed over your full history in the workspace timezone.
- **Goals** (`/goals`): set a target/progress, then add milestones (each with its own status). When milestones exist, progress is done ÷ total milestones; otherwise the percentage you set is shown.
- **Expenses** (`/expenses`): income/expense entries with category, date, exact amount (minor units per currency — e.g. `1,250.50` PHP stores `125050`), and note. Summaries are per currency; currencies are never mixed. Export CSV from the screen or `GET …/expenses/export.csv`.
- **Learning** (`/learning`): skills/resources with progress and linked study sessions (minutes ≥ 0, integers). Totals are exact sums of session minutes.
- **Analytics** (`/analytics`): pick a date range (≤366 days; defaults to the last 30 days). Tasks created/completed per day (chart + exact table), journal days, habit done/skipped counts, learning minutes, and per-currency income/expense. Completion rate = completed ÷ created in range (blank when nothing was created). No predictions.

## Trash, export/import, offline, sign-out

- **Trash** (`/trash`): restore items or purge permanently (confirmation required). Purging is irreversible and also deletes document blobs and scrubs stored receipts.
- **Export/import** (Settings): Export downloads a zip (`manifest.json` with sha256 checksums, `items.json`, `links.json`, `notes/*.md`, `files/*`). Import verifies every checksum before writing anything; importing the same export twice changes nothing (second import reports skips). Large workspaces (>100000 items) cannot be exported in one archive.
- **Offline** (`/settings/offline`): opt in per workspace to cache tasks/notes on this device; queue, conflicts, and sync status live here (see [mobile-pwa.md](mobile-pwa.md)). Changing your mind asks before clearing queued edits.
- **Sign out:** if unsynced/conflicted edits exist you are warned they will be lost, because local caches are cleared for the account. "Clear cached data" in Settings does the same without signing out.
- **Keyboard:** `C` quick capture, `Ctrl/Cmd+K` palette, `Alt+←/→` board move, `↑↓`/`Enter`/`Esc` in dialogs and the palette. Focus outlines are always visible.
