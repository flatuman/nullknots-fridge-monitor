-- AC mains voltage/frequency log: time-series samples, hourly aggregates and
-- fault events (outage, sag, surge, out-of-range frequency). Every query must
-- filter by device_id so SQLite uses the composite primary key / indexes
-- (no full-table scans — see 0003_rows_read.sql comments).

ALTER TABLE devices ADD COLUMN ac_frequency_hz REAL;

CREATE TABLE ac_samples (
  device_id TEXT    NOT NULL,
  ts        INTEGER NOT NULL,
  voltage_v REAL,
  frequency_hz REAL,
  ok        INTEGER,
  PRIMARY KEY (device_id, ts)
);

CREATE TABLE ac_hourly (
  device_id TEXT    NOT NULL,
  hour_ts   INTEGER NOT NULL,
  min_v     REAL,
  max_v     REAL,
  avg_v     REAL,
  min_hz    REAL,
  max_hz    REAL,
  avg_hz    REAL,
  n         INTEGER NOT NULL,
  PRIMARY KEY (device_id, hour_ts)
);

CREATE TABLE ac_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id  TEXT    NOT NULL,
  type       TEXT    NOT NULL CHECK (type IN ('outage','sag','surge','freq_low','freq_high')),
  started_at INTEGER NOT NULL,
  ended_at   INTEGER,
  duration_ms INTEGER,
  min_v      REAL,
  max_v      REAL,
  min_hz     REAL,
  max_hz     REAL
);
CREATE INDEX idx_ac_events_device_started ON ac_events(device_id, started_at);
CREATE INDEX idx_ac_events_open ON ac_events(device_id, type, ended_at);

INSERT INTO settings (key, value) VALUES
  ('ac_nominal_v', '230'),
  ('ac_outage_v', '80'),
  ('ac_sag_v', '207'),
  ('ac_surge_v', '253'),
  ('ac_freq_min', '49'),
  ('ac_freq_max', '51'),
  ('ac_sample_retention_days', '14'),
  ('ac_event_retention_days', '730')
ON CONFLICT(key) DO NOTHING;
