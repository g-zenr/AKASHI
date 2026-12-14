-- +goose Up
-- Grants for security-hardening writes: revision retention pruning deletes
-- old snapshots, and purge scrubs stored mutation receipts in place.
GRANT DELETE ON revisions TO akashi_app;
GRANT UPDATE ON mutation_receipts TO akashi_app;

-- +goose Down
REVOKE UPDATE ON mutation_receipts FROM akashi_app;
REVOKE DELETE ON revisions FROM akashi_app;
