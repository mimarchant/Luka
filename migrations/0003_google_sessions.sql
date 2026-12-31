CREATE TABLE google_sessions (
  id_hash TEXT PRIMARY KEY NOT NULL,
  nonce TEXT UNIQUE NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1))
) STRICT;
