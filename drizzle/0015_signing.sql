CREATE TABLE IF NOT EXISTS office_sign_settings (
  id INTEGER PRIMARY KEY CHECK (id=1),
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS office_sign_requests (
  serial INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('seller','landlord','exclusive','buyer','renter')),
  test INTEGER NOT NULL CHECK (test IN (0,1)),
  status TEXT NOT NULL CHECK (status IN ('sent','signed','cancelled')),
  token_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  body TEXT NOT NULL,
  lead_id TEXT REFERENCES office_leads(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  opened_at TEXT,
  signed_at TEXT,
  ends_on TEXT,
  book TEXT NOT NULL CHECK (book IN ('owner','exclusive','client')),
  number INTEGER
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS sign_book_number ON office_sign_requests(book,number);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS office_sign_items (
  request_id TEXT NOT NULL REFERENCES office_sign_requests(id),
  property_id TEXT NOT NULL REFERENCES office_properties(id),
  PRIMARY KEY (request_id,property_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS sign_items_property ON office_sign_items(property_id);
