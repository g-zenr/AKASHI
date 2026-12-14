# Work packages

Exit gates are master plan section 10. Status lives in `EXECUTION_STATE.json`. Builder model for every lane: `opencode-go/muse-ember-1.1-free` (owner instruction, 2026-12-14). Claude does architecture, orchestration, verification and commits only.

| Lane | Packages | Owns | Depends on |
|---|---|---|---|
| A backend core | WP01–03 | `backend/`, `database/`, `compose.yaml`, `scripts/`, `infrastructure/`, `.env.example` | contract |
| B frontend core | WP01, WP06 shell | `frontend/` | contract |
| C domain API | WP04, 05, 07, 08, 09, 11 | `backend/`, `database/` | A |
| D domain UI | WP04, 05, 07, 08, 09, 11 | `frontend/` | B |
| E offline and PWA | WP10 | `frontend/`, sync routes | C, D |
| F qualification | WP12, 13 | tests, scripts, infrastructure, CI | E |
| G docs and report | WP14 | `docs/`, `README.md` | F |

Run steps (poteto autonomous-run): state the exit condition; each iteration makes the smallest change, verifies against it, commits if it advanced; log to `decisions.tsv`; continue past plateaus; never relax the condition. The `/loop` wake mechanism is replaced by OpenCode background-agent completion notices.
