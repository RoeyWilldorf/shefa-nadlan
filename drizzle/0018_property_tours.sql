CREATE TABLE IF NOT EXISTS property_tours (
  property_id TEXT PRIMARY KEY NOT NULL REFERENCES office_properties(id),
  scenes_json TEXT NOT NULL DEFAULT '[]',
  published INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS property_tour_files (
  id TEXT PRIMARY KEY NOT NULL,
  property_id TEXT NOT NULL REFERENCES office_properties(id),
  object_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS property_tour_files_property ON property_tour_files (property_id);
