CREATE TABLE IF NOT EXISTS photo_folders (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  property_id TEXT REFERENCES office_properties(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS folder_photos (
  id TEXT PRIMARY KEY NOT NULL,
  folder_id TEXT NOT NULL REFERENCES photo_folders(id),
  object_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS folder_photos_folder ON folder_photos (folder_id, created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS folder_photo_thumbs (
  photo_id TEXT PRIMARY KEY NOT NULL,
  jpeg TEXT NOT NULL
);
