CREATE TABLE IF NOT EXISTS facebook_groups (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  towns_json TEXT NOT NULL DEFAULT '[]',
  deal TEXT NOT NULL DEFAULT '' CHECK (deal IN ('','sale','rent')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS facebook_group_posts (
  id TEXT PRIMARY KEY NOT NULL,
  group_id TEXT NOT NULL REFERENCES facebook_groups(id),
  property_id TEXT NOT NULL REFERENCES office_properties(id),
  at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS facebook_group_posts_pair ON facebook_group_posts (property_id, group_id, at);
