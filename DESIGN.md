# Akashi design standard

Every screen follows this file. It is a set of rules to check against, not a mood board. Brand identity is in `docs/brand.md`; where the two disagree about layout or components, this file wins.

## Principles

1. **Visual hierarchy.** One primary action per screen. The thing the user came for is visible first, without scrolling.
2. **Clarity.** Plain labels. No developer words in the UI (`integer minor units`, `baseVersion`, `materialized`). No paragraph that explains how the software works.
3. **Consistency.** The same job looks and behaves the same everywhere. Use the shared primitives; do not restyle per screen.
4. **Feedback and control.** Every action answers visibly. Destructive actions can be undone, or ask first when they cannot.
5. **Accessibility.** WCAG 2.1 AA as the target. Keyboard, screen reader and touch are all first class.
6. **No wasted space.** Content fills the available area. Large blank regions are a defect.

## Layout

### Shell
- Desktop: fixed sidebar (240px, collapsed 64px) plus a main area that uses the full remaining width. No centred `max-w` column around the whole page. Page padding 16px (24px from 1280px).
- Sidebar: every destination is visible at 1440x900 without a cut-off item. Group them under small headings: **Daily** (Today, Inbox, Tasks, Calendar, Journal), **Knowledge** (Notes, Projects, Bookmarks, Documents, Graph, Decisions, Search), **Life** (Habits, Goals, Learning, Expenses), **System** (Analytics, Activity, Trash, Settings). Rows are 32px. If height is short the list scrolls and shows that it does.
- One capture control per breakpoint: the sidebar button on desktop, the floating button on mobile. Never both.
- Mobile (<768px): top bar, content, bottom bar. The floating button never covers a row's action; content has bottom padding equal to the bar plus the button.

### Page anatomy (every screen, in this order)
1. Header: title on the left, actions on the right, one line. A description only when it tells the user something they can act on, one short sentence.
2. Toolbar: search, filters, view switch in one row (wraps on mobile). Filter labels are inside or beside the control, not a second stacked row on desktop.
3. Content.

### Content patterns
- **List + detail** (Tasks, Notes, Projects, Journal, Bookmarks, Documents, Decisions, Habits, Goals, Learning, Expenses, Inbox, Trash): from 1024px, two panes that both reach the bottom of the viewport: list `minmax(320px, 2fr)`, detail `3fr`. Each pane scrolls on its own. With nothing selected, the list takes the **full width**; no empty placeholder pane. Below 1024px, detail replaces the list with a Back control.
- **Dashboard** (Today, Analytics): a grid that packs without ragged holes. Today: a main column (Overdue, Today, Upcoming) and a side column (Active projects, Pinned notes, Inbox). Sections with nothing in them collapse to a one-line row.
- **Canvas** (Calendar, Graph): fill the remaining viewport height.
- **Forms** (Settings): sections in a two-column grid from 1024px; a single field group is at most 640px wide so lines stay readable.

### Density and spacing
- Spacing scale: 4, 8, 12, 16, 24. Nothing else.
- List rows, not tall cards: 8px vertical and 12px horizontal padding, title and metadata on **one line** from 768px (title left, badges and dates right). Rows are separated by a 1px divider inside one bordered container, not by gaps between separate cards. Body preview is one truncated line, only where it helps choose a row.
- Touch targets are at least 44px on touch devices even when the row looks compact.

## Type
- System font stack. Page title 20px/600. Section heading 13px/600. Body and rows 14px. Metadata 12px.
- Sentence case everywhere. Numbers and money are right aligned in tables, tabular figures.

## Colour
- Zinc surfaces, amber accent. Dark is the default; light must be equally finished.
- Amber = primary action, current location, focus. Red = destructive or overdue. Green = done or success. Never colour alone: pair it with text or an icon.
- Text contrast at least 4.5:1 (3:1 for large text and control borders).

## Components
Shared primitives live in `frontend/src/components/`. Screens compose these:

| Need | Use | Rule |
|---|---|---|
| Primary action | `btnPrimary` | One per screen, amber in both themes |
| Secondary action | `btnGhost` | |
| Destructive | `btnDanger` | Never beside the primary button without a gap |
| Header | `PageHeader` | Every screen |
| Filters | `Toolbar` | One row on desktop |
| Lists | `ItemList` rows | One row style for all item types |
| Status | `badgeCls` | Only when it says something: hide default states such as `recorded` |
| Empty | `EmptyState` | Says what goes here and offers the action that adds it; compact, not a huge dashed box |
| Loading | `LoadingState` | Skeleton shaped like the rows |
| Error | `ErrorState` | What happened, and Retry |
| Feedback | `Toast` | Bottom of screen, `role="status"` |

## Feedback and control
- Create, edit, complete, delete, restore, archive: show a result within 100ms (optimistic state or spinner on the control).
- Delete, complete and archive show a toast with **Undo** for 8 seconds. The toast is reachable by keyboard and does not steal focus.
- Permanent delete (purge) asks for confirmation and says it cannot be undone.
- A button that is working shows it and cannot be pressed twice.
- Pending-sync and conflict states are visible on the row itself.

## Accessibility checklist
- Visible focus on every control. Logical tab order. Dialogs trap and return focus.
- Every input has a label (visually hidden is fine). Icon buttons have names.
- One `h1` per screen; headings in order; landmarks for nav and main.
- Anything that scrolls is reachable by keyboard.
- No horizontal page scroll at 320px, including with very long words and URLs.
- `prefers-reduced-motion` respected.

## Done means
At 1440x900, 1024x768, 390x844 and 320x700, in dark and light:
- no blank region larger than about a third of the content area while there is content to show;
- no cut-off, overlapped or duplicated controls;
- the primary action is obvious;
- axe reports no violations and the browser tests pass;
- fresh screenshots are saved in `docs/screenshots/`.
