CREATE TABLE movements (
  id TEXT PRIMARY KEY NOT NULL,
  date TEXT NOT NULL,
  merchant TEXT NOT NULL,
  method TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount <> 0),
  category TEXT NOT NULL,
  CHECK ((amount > 0) = (category = 'Ingreso'))
) STRICT;
CREATE INDEX movements_date ON movements(date DESC);

-- Store only provider IDs until the import logic is configured.
CREATE TABLE inbox (
  email_id TEXT PRIMARY KEY NOT NULL,
  received_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
