-- +goose Up
CREATE TABLE links (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL,
  source_id    uuid NOT NULL,
  target_id    uuid NOT NULL,
  relation     text NOT NULL CHECK (relation IN ('related','references','depends_on','supersedes','attachment')),
  label        text CHECK (label IS NULL OR char_length(label) <= 200),
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT links_workspace_unique UNIQUE (workspace_id, id),
  CONSTRAINT links_source_fk FOREIGN KEY (workspace_id, source_id)
    REFERENCES items(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT links_target_fk FOREIGN KEY (workspace_id, target_id)
    REFERENCES items(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT links_not_self CHECK (source_id <> target_id),
  CONSTRAINT links_unique_edge UNIQUE (workspace_id, source_id, target_id, relation)
);

CREATE TABLE tags (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  normalized text NOT NULL CHECK (char_length(normalized) BETWEEN 1 AND 100),
  CONSTRAINT tags_workspace_id_unique UNIQUE (workspace_id, id),
  CONSTRAINT tags_workspace_normalized_unique UNIQUE (workspace_id, normalized)
);

CREATE TABLE item_tags (
  workspace_id uuid NOT NULL,
  item_id      uuid NOT NULL,
  tag_id       uuid NOT NULL,
  PRIMARY KEY (workspace_id, item_id, tag_id),
  CONSTRAINT item_tags_item_fk FOREIGN KEY (workspace_id, item_id)
    REFERENCES items(workspace_id, id) ON DELETE CASCADE,
  CONSTRAINT item_tags_tag_fk FOREIGN KEY (workspace_id, tag_id)
    REFERENCES tags(workspace_id, id) ON DELETE CASCADE
);

-- +goose Down
DROP TABLE item_tags;
DROP TABLE tags;
DROP TABLE links;
