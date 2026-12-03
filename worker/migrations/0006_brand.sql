-- White-label branding (name, theme colours, custom logo flag).
-- Defaults are the generic NullKnots look; a given deployment may overwrite
-- these values after first boot (they are not baked into application code).
INSERT INTO settings (key, value) VALUES
  ('app_name', '"Fridge Monitor"'),
  ('app_short_name', '"Fridges"'),
  ('theme_color', '"#0A0A0A"'),
  ('theme_bg', '"#F4F4F2"'),
  ('has_custom_logo', 'false')
ON CONFLICT(key) DO NOTHING;
