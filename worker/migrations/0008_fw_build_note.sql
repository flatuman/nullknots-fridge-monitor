-- Optional short note reported by the firmware, shown next to the version in Settings.
ALTER TABLE devices ADD COLUMN fw_build_note TEXT;
