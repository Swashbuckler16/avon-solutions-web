ALTER TABLE users ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0,1));
ALTER TABLE users ADD COLUMN access_revision INTEGER NOT NULL DEFAULT 1;

CREATE TABLE session_scopes (
  token_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id)
);
CREATE TABLE access_links (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  purpose TEXT NOT NULL CHECK(purpose IN ('invite','reset')),
  expires_at INTEGER NOT NULL
);
CREATE TABLE access_history (
  id INTEGER PRIMARY KEY,
  actor_id TEXT NOT NULL REFERENCES users(id),
  target_id TEXT NOT NULL REFERENCES users(id),
  customer_id TEXT REFERENCES customers(id),
  action TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
ALTER TABLE report_definitions ADD COLUMN scope_customer_id TEXT REFERENCES customers(id);
UPDATE report_definitions SET scope_customer_id=(SELECT customer_id FROM users WHERE id=user_id);

CREATE TRIGGER revoke_user_access AFTER UPDATE OF enabled, role, customer_id, password_hash, email ON users
WHEN OLD.enabled<>NEW.enabled OR OLD.role<>NEW.role OR OLD.customer_id IS NOT NEW.customer_id
  OR OLD.password_hash<>NEW.password_hash OR OLD.email<>NEW.email
BEGIN
  DELETE FROM sessions WHERE user_id=NEW.id;
  DELETE FROM access_links WHERE user_id=NEW.id;
  UPDATE users SET access_revision=OLD.access_revision+1 WHERE id=NEW.id;
  UPDATE report_definitions SET interval_hours=0,next_run=0,revision=revision+1
    WHERE user_id=NEW.id AND (OLD.role<>NEW.role OR NEW.enabled=0 OR OLD.customer_id IS NOT NEW.customer_id);
END;

CREATE TRIGGER revoke_customer_access AFTER UPDATE OF active ON customers
WHEN NEW.active=0 AND OLD.active=1
BEGIN
  DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE customer_id=NEW.id)
    OR token_hash IN (SELECT token_hash FROM session_scopes WHERE customer_id=NEW.id);
  DELETE FROM access_links WHERE user_id IN (SELECT id FROM users WHERE customer_id=NEW.id);
END;
