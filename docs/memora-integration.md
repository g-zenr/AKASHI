# Memora integration — deferred

**Plain statement: no Memora connector was built. Integration is DEFERRED. Akashi never calls Memora.**

- There is no Memora client, adapter, endpoint configuration, credential, or feature flag in `backend/`, `frontend/src/`, `database/`, `compose.yaml`, or `.env.example`. A case-insensitive search for `memora` across those trees during this documentation pass returned no matches in code or configuration.
- Akashi builds, runs, tests, exports, backs up, and recovers with Memora entirely absent. Native PostgreSQL-backed links, backlinks, graph, and full-text search are the mandatory, authoritative knowledge features (see [data-model.md](data-model.md) and the `/graph` + `/search` routes in [api-guide.md](api-guide.md)).
- The Memora repository was not modified, forked, vendored, or used as a dependency (no submodule, no shared schema, no cross-database SQL). Dependency direction, if an integration is ever built, is Akashi → a published, versioned Memora contract only (`docs/adr/ADR-BOUNDARY-001.md`).

## Why deferred

The master plan (§5.1, BND gates) allows an optional external provider only after a real published contract passes isolation and non-AI compatibility tests (BND-05/BND-06). No such verified contract was available to this build, so per the plan the connector stays disabled/absent and standalone completion is unaffected. Contract stubs or invented endpoints would prove nothing and are therefore not shipped.

## Boundary evidence in this tree (bonus, not a connector)

- **BND-01 equivalent:** the full native journey runs against the local Compose stack with no Memora service present; Playwright scenario E2E-13 ("native journey records zero non-local requests") additionally asserts the browser journey makes no non-local requests. The detailed BND verdicts live in [TRACEABILITY](execution/TRACEABILITY.md).
- **BND-02 equivalent:** `compose.yaml`, migrations, and Dockerfiles reference only Akashi-owned services (PostgreSQL, GoTrue, MinIO, API) — no Memora checkout, image, or credential.

## If integration is built later

It must be a separate, opt-in, disabled-by-default adapter behind Akashi-owned ports: explicit owner-selected data categories/workspaces only, backend-only least-privilege credentials, HTTPS allowlisted endpoints, idempotent outbox projection with tombstones, reauthorization before delivery, and independent backup/restore either way. Until a real contract passes BND-05/BND-06, treat any "Memora sync" UI or config as non-existent — there is none.
