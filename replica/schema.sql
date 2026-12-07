-- SQLite schema for Anonymous E2EE Chat & Secret Messages
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'chat' CHECK (kind IN ('chat', 'secret')),
  salt TEXT NOT NULL,
  auth_verifier_hash TEXT NOT NULL,
  creator_token_hash TEXT NOT NULL,
  encrypted_title TEXT,
  title_iv TEXT,
  max_views INTEGER,
  view_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rooms_expires_at ON rooms (expires_at);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  msg_type TEXT NOT NULL DEFAULT 'text' CHECK (msg_type IN ('text', 'file', 'system')),
  ciphertext TEXT NOT NULL,
  iv TEXT NOT NULL,
  sender_cipher TEXT NOT NULL,
  sender_iv TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_messages_room_created ON messages (room_id, created_at ASC);
