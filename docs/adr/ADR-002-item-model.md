# ADR-002: One item table with a type registry

Status: accepted (2026-12-14)

## Decision
All user records are rows in `items` with promoted columns for queried fields and `data jsonb` for type detail, served by one command service.

## Alternatives
A table and repository per module (about 20). Rejected: links, search, graph, trash, sync, activity and export would each need polymorphic joins and twenty copies of authorization.

## Consequences
One authorization path, one sync path and one search index. Type rules live in the Go registry plus per-type `CHECK` constraints, so those need negative tests. A type that outgrows JSONB gets its own table by migration.
