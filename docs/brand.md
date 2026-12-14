# Akashi brand

Source: Master Plan §19 + the shipped assets/tokens in `frontend/src/components/Brand.tsx`, `frontend/index.html`, `frontend/vite.config.ts` (manifest), `frontend/public/` (icons, `theme-init.js`), and `frontend/src/index.css`. Naming/domain/trademark availability was not pre-verified (plan §19.1) — this page records shipped usage only.

## Identity

- **Display name:** Akashi. **Wordmark:** `AKASHI` (bold, `tracking-[0.22em]`). **Slug:** `akashi` (machine-safe; used in package names, service names, Dexie database `akashi-offline`, storage keys).
- **Descriptor:** Personal knowledge and productivity workspace. **Tagline:** *Everything worth remembering.* (HTML description, manifest description, login lockup.) Secondary line *Capture. Connect. Preserve.* is plan copy, not rendered in the shipped UI — do not claim it appears on screen.
- **Concept:** durable archive of experience (Akashic Records as inspiration only). No franchise characters, emblems, artwork, fonts, or implied affiliation. Akashi is a brand name, not a claim about the Japanese word's meaning.
- **Mark:** original geometric SVG (`LogoMark`): upward triangle + mirrored downward triangle (reduced opacity) with a ringed amber centre dot (`#d97706`). Used in the sidebar/top bar, login, PWA icons (`icon.svg`, `icon-192.png`, `icon-512.png` incl. maskable variant), and `favicon`. No "Powered by Memora" anywhere; Memora is not mentioned in product UI (integration is deferred — see [memora-integration.md](memora-integration.md)).

## Surfaces, type, motion

- Neutral graphite/zinc surfaces (`zinc-50`/`zinc-950` bodies, white/`zinc-900` cards), amber accent (`amber-700/800` primary actions, `#d97706` focus ring and mark dot). No gradients, no anime artwork, no decorative clutter.
- Typography: system stack only (`ui-sans-serif, system-ui, …` via Tailwind `@theme`) — nothing downloaded, no webfont licensing surface.
- **Dark is the first-visit theme** (`ThemeContext` default `dark`; `theme-init.js` applies it pre-paint, defaulting dark when unset). Light/system options persist in `localStorage` (`akashi-theme`) and sync via `PATCH /me`. `color-scheme` follows the class; `prefers-reduced-motion` collapses animation durations.
- Manifest: `name: Akashi`, `short_name: AKASHI`, `display: standalone`, `theme_color/background_color: #09090b`.

## Interface behaviour (brand as experienced)

Desktop collapsible sidebar (workspace switcher first) → mobile top bar + bottom bar (Today, Inbox, Tasks, Search, More) with a floating capture button; command palette (`Ctrl/Cmd+K`) and `C` quick capture; visible focus states (`:focus-visible` amber outline); pending/synced/conflict/offline status always explicit; list skeletons only while loading; optimistic UI only when recoverable (offline queue/conflict preservation). Screens in [ui-ux.md](ui-ux.md) and [screenshots/](screenshots/) show the brand in situ — screenshots are from the running app with synthetic content, never concept art.

## Consistency checklist (verified in this tree)

HTML `<title>Akashi</title>` + meta description; manifest name/short_name; `BrandLockup` wordmark + tagline on login/boot/sidebar; `GET /api/v1/config` returns `appName: "Akashi"`; Docker image `akashi-api:0.1.0`; Compose network `akashi-net`, volumes `akashi-pgdata`/`akashi-miniodata`; export manifest `App: "Akashi"`. Repository target `g-zenr/AKASHI` (plan §19.1) — remote state was not re-verified in this documentation pass.
