ALTER TABLE inbox ADD COLUMN status TEXT NOT NULL DEFAULT 'received'
  CHECK (status IN ('received','review','unsupported','imported','dismissed'));
ALTER TABLE inbox ADD COLUMN merchant TEXT;
ALTER TABLE inbox ADD COLUMN date TEXT;
ALTER TABLE inbox ADD COLUMN amount INTEGER;
ALTER TABLE inbox ADD COLUMN method TEXT;
ALTER TABLE inbox ADD COLUMN category TEXT;
ALTER TABLE inbox ADD COLUMN reason TEXT;
CREATE INDEX inbox_status_time ON inbox(status, received_at DESC);
ALTER TABLE inbox ADD COLUMN purchase_time TEXT;
ALTER TABLE movements ADD COLUMN purchase_time TEXT;
CREATE TABLE merchant_categories (
 merchant TEXT PRIMARY KEY NOT NULL COLLATE NOCASE,
 category TEXT NOT NULL
) STRICT;
