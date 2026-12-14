# ADR-BOUNDARY-001: Akashi stands alone

Status: accepted (2026-12-14)

## Decision
Akashi is a standalone product. Memora is a separate platform. Dependencies may only go from Akashi to a published Memora contract, never the other way. `MEMORA_MODE=disabled` is the default and needs no Memora checkout, endpoint or credential.

## Alternatives
Copying MEMORA's Python graph app, or sharing its database. Rejected: the master plan prescribes Go and PostgreSQL and forbids shared repositories and schemas.

## Consequences
Search, links and graph are native. No connector ships until a real published contract passes BND-05 and BND-06, so the integration is DEFERRED.
