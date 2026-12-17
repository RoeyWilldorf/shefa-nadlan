CREATE TABLE IF NOT EXISTS site_places (
  query TEXT PRIMARY KEY NOT NULL,
  lat REAL,
  lng REAL,
  kind TEXT,
  at TEXT NOT NULL
);
