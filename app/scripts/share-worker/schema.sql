-- Use a NEW database, never EdgeEver or the private note vault.
CREATE TABLE IF NOT EXISTS ink_shares (
  scope TEXT PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  alias TEXT UNIQUE,
  alias_digest TEXT,
  version TEXT NOT NULL,
  title TEXT NOT NULL,
  markdown TEXT NOT NULL,
  body TEXT NOT NULL,
  password TEXT,
  until_ms INTEGER NOT NULL,
  published_ms INTEGER NOT NULL,
  views INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ink_shares_expiry ON ink_shares(until_ms);
CREATE TABLE IF NOT EXISTS ink_nonces (nonce TEXT PRIMARY KEY, seen_ms INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ink_limits (subject TEXT PRIMARY KEY, attempts INTEGER NOT NULL, until_ms INTEGER NOT NULL);

-- An old reader's bookmarked short name must never resolve to a different
-- note. After revocation, rename or expiry retain only a one-way digest.
CREATE TABLE IF NOT EXISTS ink_retired_aliases (digest TEXT PRIMARY KEY);
CREATE TRIGGER IF NOT EXISTS ink_alias_revoke AFTER DELETE ON ink_shares
WHEN OLD.alias_digest IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO ink_retired_aliases(digest) VALUES (OLD.alias_digest);
END;
CREATE TRIGGER IF NOT EXISTS ink_alias_rename AFTER UPDATE OF alias_digest ON ink_shares
WHEN OLD.alias_digest IS NOT NULL AND OLD.alias_digest IS NOT NEW.alias_digest
BEGIN
  INSERT OR IGNORE INTO ink_retired_aliases(digest) VALUES (OLD.alias_digest);
END;
