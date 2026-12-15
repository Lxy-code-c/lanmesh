import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { config } from './config.js';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { seedDatabase } from './seed.js';

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  password_hash TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  hostname      TEXT NOT NULL DEFAULT '',
  ip            TEXT NOT NULL UNIQUE,
  mac           TEXT NOT NULL DEFAULT '',
  os            TEXT NOT NULL DEFAULT '',
  kind          TEXT NOT NULL DEFAULT 'desktop'
                CHECK (kind IN ('desktop','laptop','server','router','nas','phone','printer','camera','iot','tv','other')),
  status        TEXT NOT NULL DEFAULT 'unknown' CHECK (status IN ('online','offline','unknown')),
  dns_name      TEXT NOT NULL DEFAULT '',
  tags          TEXT NOT NULL DEFAULT '[]',
  notes         TEXT NOT NULL DEFAULT '',
  services      TEXT NOT NULL DEFAULT '[]',
  is_exit_node  INTEGER NOT NULL DEFAULT 0,
  subnet_routes TEXT NOT NULL DEFAULT '[]',
  latency_ms    INTEGER,
  source        TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','scan','demo')),
  last_seen     TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS acls (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  action     TEXT NOT NULL DEFAULT 'accept' CHECK (action IN ('accept','drop')),
  src        TEXT NOT NULL DEFAULT '*',
  dst        TEXT NOT NULL DEFAULT '*',
  proto      TEXT NOT NULL DEFAULT 'tcp' CHECK (proto IN ('tcp','udp','icmp','any')),
  ports      TEXT NOT NULL DEFAULT '',
  enabled    INTEGER NOT NULL DEFAULT 1,
  priority   INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activity (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT,
  detail     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_devices_status ON devices(status);
CREATE INDEX IF NOT EXISTS idx_devices_kind   ON devices(kind);
CREATE INDEX IF NOT EXISTS idx_devices_updated ON devices(updated_at);
CREATE INDEX IF NOT EXISTS idx_acls_priority  ON acls(priority);
CREATE INDEX IF NOT EXISTS idx_activity_time  ON activity(created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user  ON sessions(user_id);
`;

let db = null;

export function openDb(dbPath) {
  if (db) return db;
  if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
  db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  const { count } = db.prepare('SELECT COUNT(*) AS count FROM users').get();
  if (count === 0) {
    let adminPassword = config.adminPassword;
    if (!adminPassword) {
      if (config.demoMode) adminPassword = 'Admin@12345';
      else {
        adminPassword = randomBytes(12).toString('base64url');
        config.generatedAdminPassword = adminPassword;
      }
    }
    seedDatabase(db, adminPassword);
  }
  return db;
}

export function logActivity(database, actorId, action, entity, entityId, detail = '') {
  database
    .prepare('INSERT INTO activity (actor_id, action, entity, entity_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(actorId ?? null, action, entity, String(entityId ?? ''), detail, new Date().toISOString());
}

export function publicUser(row) {
  if (!row) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role, createdAt: row.created_at };
}
