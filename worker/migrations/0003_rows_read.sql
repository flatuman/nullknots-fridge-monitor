-- Keep D1 rows_read low: the cron and the PWA poll filter alerts by
-- acknowledged_at / ended_at, which scanned the whole table.
-- (readings needs no new index: its PRIMARY KEY (fridge_id, ts) already serves
-- every query once they filter by fridge_id; see housekeeping in alerts.ts.)
CREATE INDEX IF NOT EXISTS idx_alerts_ack ON alerts(acknowledged_at);
CREATE INDEX IF NOT EXISTS idx_alerts_ended ON alerts(ended_at);
