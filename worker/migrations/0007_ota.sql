-- OTA firmware metadata. Official images live in R2 under firmware/;
-- these settings describe the latest published build. ON CONFLICT DO NOTHING
-- so a live deployment is not overwritten by the migration.
INSERT INTO settings (key, value) VALUES
  ('fw_latest_version', '""'),
  ('fw_sha256', '""'),
  ('fw_size', '0'),
  ('fw_signature', '""'),
  ('fw_auto_update', 'true'),
  ('fw_uploaded_at', '0')
ON CONFLICT(key) DO NOTHING;
