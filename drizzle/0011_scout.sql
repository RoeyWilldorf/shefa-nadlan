CREATE TABLE IF NOT EXISTS scout_listings (
  token TEXT PRIMARY KEY NOT NULL,
  source TEXT NOT NULL DEFAULT 'yad2',
  url TEXT NOT NULL DEFAULT '',
  match_key TEXT NOT NULL DEFAULT '',
  dup_of TEXT,
  deal TEXT NOT NULL,
  ad_type TEXT NOT NULL DEFAULT 'private',
  city TEXT NOT NULL DEFAULT '',
  neighborhood TEXT NOT NULL DEFAULT '',
  street TEXT NOT NULL DEFAULT '',
  house TEXT NOT NULL DEFAULT '',
  floor INTEGER,
  kind TEXT NOT NULL DEFAULT '',
  rooms REAL,
  area INTEGER,
  price INTEGER,
  prev_price INTEGER,
  first_price INTEGER,
  image TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  posted_at TEXT,
  detailed INTEGER NOT NULL DEFAULT 0,
  baseline INTEGER NOT NULL DEFAULT 0,
  first_seen TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  price_changed_at TEXT,
  stage TEXT NOT NULL DEFAULT 'new',
  phone TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  contacted_at TEXT,
  followup_at TEXT,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS scout_listings_seen ON scout_listings (first_seen);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS scout_state (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS scout_listings_match ON scout_listings (match_key);
