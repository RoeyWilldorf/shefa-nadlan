CREATE TABLE IF NOT EXISTS office_workers (
  id TEXT PRIMARY KEY NOT NULL,
  mode TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS office_outbox (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  person TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  lead_id TEXT,
  listing_token TEXT,
  property_id TEXT,
  thread_id TEXT,
  text TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'waiting',
  error TEXT NOT NULL DEFAULT '',
  external_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS office_outbox_once ON office_outbox (person) WHERE kind IN ('client','owner');
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS office_outbox_status ON office_outbox (status,created_at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS office_threads (
  id TEXT PRIMARY KEY NOT NULL,
  channel TEXT NOT NULL,
  contact TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'auto',
  needs_person TEXT NOT NULL DEFAULT '',
  last_in_at TEXT,
  updated_at TEXT NOT NULL,
  UNIQUE (channel,contact)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS office_messages (
  id TEXT PRIMARY KEY NOT NULL,
  thread_id TEXT NOT NULL,
  author TEXT NOT NULL,
  text TEXT NOT NULL,
  external_id TEXT UNIQUE,
  error TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS office_messages_thread ON office_messages (thread_id,at);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS office_optouts (
  person TEXT PRIMARY KEY NOT NULL,
  at TEXT NOT NULL
);
