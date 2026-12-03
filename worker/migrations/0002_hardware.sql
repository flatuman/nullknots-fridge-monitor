-- Hardware options: probe channel per fridge, simulation/real mode, AC mains monitor,
-- device metadata (firmware, reset reason) and a new 'power' alert type.

ALTER TABLE fridges ADD COLUMN channel INTEGER;  -- 1..HW_MAX_CHANNELS (DS18B20 GPIO slot)
UPDATE fridges SET channel = sort_order WHERE channel IS NULL AND sort_order BETWEEN 1 AND 10;
CREATE UNIQUE INDEX idx_fridges_channel ON fridges(channel) WHERE channel IS NOT NULL;

ALTER TABLE devices ADD COLUMN fw_version TEXT;
ALTER TABLE devices ADD COLUMN reset_reason TEXT;
ALTER TABLE devices ADD COLUMN sim_mode INTEGER;
ALTER TABLE devices ADD COLUMN ac_voltage_v REAL;
ALTER TABLE devices ADD COLUMN ac_ok INTEGER;
ALTER TABLE devices ADD COLUMN ac_seen_at INTEGER;
ALTER TABLE devices ADD COLUMN ac_lost_since INTEGER;
ALTER TABLE devices ADD COLUMN ups_batt_v REAL;

-- SQLite cannot alter a CHECK constraint: rebuild alerts with 'power' allowed.
PRAGMA defer_foreign_keys = true;
CREATE TABLE alerts_new (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  type             TEXT    NOT NULL CHECK (type IN ('temp','sensor','no_data','power')),
  subject          TEXT    NOT NULL,
  tag              TEXT    NOT NULL,
  title            TEXT    NOT NULL,
  message          TEXT    NOT NULL,
  value_c          REAL,
  started_at       INTEGER NOT NULL,
  ended_at         INTEGER,
  acknowledged_by  INTEGER REFERENCES users(id),
  acknowledged_at  INTEGER,
  last_notified_at INTEGER,
  notify_count     INTEGER NOT NULL DEFAULT 0,
  recovery_notified INTEGER NOT NULL DEFAULT 0
);
INSERT INTO alerts_new SELECT id, type, subject, tag, title, message, value_c, started_at, ended_at, acknowledged_by,
  acknowledged_at, last_notified_at, notify_count, recovery_notified FROM alerts;
DROP TABLE alerts;
ALTER TABLE alerts_new RENAME TO alerts;
CREATE INDEX idx_alerts_open ON alerts(type, subject, ended_at);
CREATE INDEX idx_alerts_started ON alerts(started_at);

INSERT INTO settings (key, value) VALUES
  ('simulation_mode', 'true'),
  ('ac_monitor_enabled', 'false'),
  ('ac_outage_alert_min', '5')
ON CONFLICT(key) DO NOTHING;
UPDATE settings SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT) WHERE key = 'config_version';
