-- Initial schema of the fridge monitor.
-- Times are epoch milliseconds (UTC). Temperatures in °C, REAL, unrounded.

CREATE TABLE users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT    NOT NULL,
  role          TEXT    NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user')),
  pw_hash       TEXT    NOT NULL,          -- base64url(PBKDF2-SHA256)
  pw_salt       TEXT    NOT NULL,          -- base64url(16 bytes)
  pw_iter       INTEGER NOT NULL,
  failed_count  INTEGER NOT NULL DEFAULT 0,
  locked_until  INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE sessions (
  id_hash      TEXT    PRIMARY KEY,       -- SHA-256 hex del token de la cookie
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token   TEXT    NOT NULL,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  user_agent   TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

-- Login attempt rate limiting per IP (simple sliding window).
CREATE TABLE login_attempts (
  ip           TEXT    PRIMARY KEY,
  count        INTEGER NOT NULL,
  window_start INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE devices (
  id           TEXT    PRIMARY KEY,       -- device_id, p. ej. fridge-monitor-01
  name         TEXT    NOT NULL,
  key_salt     TEXT,                      -- sal aleatoria de la clave vigente (base64url)
  key_hash     TEXT,                      -- SHA-256 hex de la clave vigente (nunca la clave)
  key_hint     TEXT,                      -- últimos 4 caracteres, solo para identificarla
  key_created_at INTEGER,
  prev_key_salt  TEXT,                    -- clave anterior, válida solo durante la ventana de gracia
  prev_key_hash  TEXT,
  prev_key_expires_at INTEGER,
  revoked_at   INTEGER,
  enabled      INTEGER NOT NULL DEFAULT 1,
  last_seen_at INTEGER,
  last_ip      TEXT,
  last_uptime_s INTEGER,
  created_at   INTEGER NOT NULL
);

-- Anti-replay protection: nonces seen in the last few minutes.
CREATE TABLE device_nonces (
  device_id TEXT    NOT NULL,
  nonce     TEXT    NOT NULL,
  seen_at   INTEGER NOT NULL,
  PRIMARY KEY (device_id, nonce)
) WITHOUT ROWID;
CREATE INDEX idx_nonces_seen ON device_nonces(seen_at);

CREATE TABLE fridges (
  id              TEXT    PRIMARY KEY,    -- chiller-1 … freezer-2 (id estable del firmware)
  name            TEXT    NOT NULL,
  type            TEXT    NOT NULL CHECK (type IN ('chiller','freezer')),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  enabled         INTEGER NOT NULL DEFAULT 1,
  alarm_min_c     REAL,                   -- NULL = sin límite inferior
  alarm_max_c     REAL,                   -- NULL = sin límite superior
  clear_min_c     REAL,                   -- histéresis: vuelta a OK
  clear_max_c     REAL,
  nominal_min_c   REAL,                   -- banda nominal (verde en el gauge)
  nominal_max_c   REAL,
  calib_offset_c  REAL    NOT NULL DEFAULT 0,
  gauge_min_c     REAL    NOT NULL,
  gauge_max_c     REAL    NOT NULL,
  photo_key       TEXT,
  photo_type      TEXT,
  photo_updated_at INTEGER,
  -- Server-side evaluation state
  temp_state      TEXT    NOT NULL DEFAULT 'unknown',  -- unknown|ok|pending|alarm
  out_count       INTEGER NOT NULL DEFAULT 0,
  out_since       INTEGER,
  in_count        INTEGER NOT NULL DEFAULT 0,
  sensor_state    TEXT    NOT NULL DEFAULT 'ok',       -- ok|pending|fault
  fault_count     INTEGER NOT NULL DEFAULT 0,
  fault_since     INTEGER,
  last_temp_c     REAL,                   -- ya corregida con calib_offset_c
  last_raw_c      REAL,
  last_status     TEXT,                   -- status enviado por el firmware
  last_seen_at    INTEGER,
  last_device_id  TEXT,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE readings (
  fridge_id TEXT    NOT NULL,
  ts        INTEGER NOT NULL,
  raw_c     REAL,                         -- valor tal cual lo manda la sonda (NULL si inválido)
  temp_c    REAL,                         -- raw_c + calib_offset_c vigente al recibirla
  status    TEXT    NOT NULL,
  PRIMARY KEY (fridge_id, ts)
) WITHOUT ROWID;

CREATE TABLE readings_hourly (
  fridge_id TEXT    NOT NULL,
  hour_ts   INTEGER NOT NULL,
  min_c     REAL,
  max_c     REAL,
  avg_c     REAL,
  n         INTEGER NOT NULL,
  PRIMARY KEY (fridge_id, hour_ts)
) WITHOUT ROWID;

CREATE TABLE alerts (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  type             TEXT    NOT NULL CHECK (type IN ('temp','sensor','no_data')),
  subject          TEXT    NOT NULL,      -- fridge id o device:<id>
  tag              TEXT    NOT NULL,      -- tag estable de la notificación (único por alerta)
  title            TEXT    NOT NULL,
  message          TEXT    NOT NULL,
  value_c          REAL,
  started_at       INTEGER NOT NULL,
  ended_at         INTEGER,               -- condición resuelta
  acknowledged_by  INTEGER REFERENCES users(id),
  acknowledged_at  INTEGER,
  last_notified_at INTEGER,
  notify_count     INTEGER NOT NULL DEFAULT 0,
  recovery_notified INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_alerts_open ON alerts(type, subject, ended_at);
CREATE INDEX idx_alerts_started ON alerts(started_at);

CREATE TABLE push_subscriptions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint    TEXT    NOT NULL UNIQUE,
  p256dh      TEXT    NOT NULL,
  auth        TEXT    NOT NULL,
  user_agent  TEXT,
  created_at  INTEGER NOT NULL,
  last_ok_at  INTEGER,
  fail_count  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL                     -- JSON
);

-- Starting values.
INSERT INTO settings (key, value) VALUES
  ('no_data_timeout_s', '300'),
  ('push_resend_interval_s', '60'),
  ('notify_recovery', 'true'),
  ('raw_retention_days', '30'),
  ('hourly_retention_days', '730'),
  ('display_step_c', '0.5'),
  ('sample_interval_ms', '15000'),
  ('ntp_server', '"pool.ntp.org"'),
  ('alarm_persist_samples', '4'),
  ('alarm_persist_ms', '60000'),
  ('alarm_clear_samples', '2'),
  ('config_version', '1');

INSERT INTO fridges (id, name, type, sort_order, nominal_min_c, nominal_max_c, alarm_min_c, alarm_max_c, clear_min_c, clear_max_c, gauge_min_c, gauge_max_c, updated_at) VALUES
  ('chiller-1', 'Cámara fría 1', 'chiller', 1,   0,   4,  -1,   5,  -0.5,  4.5,  -5, 12, 0),
  ('chiller-2', 'Cámara fría 2', 'chiller', 2,   0,   4,  -1,   5,  -0.5,  4.5,  -5, 12, 0),
  ('chiller-3', 'Cámara fría 3', 'chiller', 3,   0,   4,  -1,   5,  -0.5,  4.5,  -5, 12, 0),
  ('freezer-1', 'Congelador 1',  'freezer', 4, -22, -18, -30, -15, -29,  -16,  -35,  0, 0),
  ('freezer-2', 'Congelador 2',  'freezer', 5, -22, -18, -30, -15, -29,  -16,  -35,  0, 0);
