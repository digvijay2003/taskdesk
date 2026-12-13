-- One phone, several Taskdesk servers: each server signs the same push token up on its own (its own handle and
-- secret), so a token may now have several rows (at most 8, the relay's register() evicts the oldest by `last`).
-- SQLite cannot drop a UNIQUE constraint: rebuild the table, keep every row and the platform column.
CREATE TABLE devices_new (
  handle TEXT PRIMARY KEY,        -- random id the Taskdesk server sends with
  token TEXT NOT NULL,            -- the APNs or FCM token (needed to deliver); one row per server that signed it up
  env TEXT NOT NULL,              -- production | development
  secret_hash TEXT NOT NULL,      -- SHA-256 of the secret only the server knows
  created INTEGER NOT NULL,
  last INTEGER NOT NULL,          -- last send (rows unused for 90 days are deleted)
  platform TEXT NOT NULL DEFAULT 'apns' -- apns | fcm
);
INSERT INTO devices_new (handle, token, env, secret_hash, created, last, platform)
  SELECT handle, token, env, secret_hash, created, last, platform FROM devices;
DROP TABLE devices;
ALTER TABLE devices_new RENAME TO devices;
CREATE INDEX devices_token ON devices (token);
