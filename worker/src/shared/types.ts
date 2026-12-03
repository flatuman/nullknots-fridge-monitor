// Shared types for the Worker and the PWA.

export type FridgeType = 'chiller' | 'freezer';
export type TempState = 'unknown' | 'ok' | 'pending' | 'alarm';
export type SensorState = 'ok' | 'pending' | 'fault';
export type AlertType = 'temp' | 'sensor' | 'no_data' | 'power';
export type FirmwareStatus = 'ok' | 'pending' | 'alarm' | 'disconnected' | 'fault';

export interface FridgeConfig {
  id: string;
  name: string;
  type: FridgeType;
  sort_order: number;
  enabled: boolean;
  channel: number | null;
  nominal_min_c: number | null;
  nominal_max_c: number | null;
  alarm_min_c: number | null;
  alarm_max_c: number | null;
  clear_min_c: number | null;
  clear_max_c: number | null;
  calib_offset_c: number;
  gauge_min_c: number;
  gauge_max_c: number;
}

export interface FridgeStatus extends FridgeConfig {
  temp_state: TempState;
  sensor_state: SensorState;
  last_temp_c: number | null;
  last_raw_c: number | null;
  last_status: string | null;
  last_seen_at: number | null;
  stale: boolean;
  photo_url: string | null;
  open_alert_id: number | null;
}

export interface AlertRow {
  id: number;
  type: AlertType;
  subject: string;
  tag: string;
  title: string;
  message: string;
  code: string | null;
  params: string | null;
  value_c: number | null;
  started_at: number;
  ended_at: number | null;
  acknowledged_by: number | null;
  acknowledged_by_name: string | null;
  acknowledged_at: number | null;
  notify_count: number;
}

export interface Settings {
  no_data_timeout_s: number;
  push_resend_interval_s: number;
  notify_recovery: boolean;
  raw_retention_days: number;
  hourly_retention_days: number;
  display_step_c: number;
  sample_interval_ms: number;
  ntp_server: string;
  alarm_persist_samples: number;
  alarm_persist_ms: number;
  alarm_clear_samples: number;
  simulation_mode: boolean;
  ac_monitor_enabled: boolean;
  ac_outage_alert_min: number;
  ac_nominal_v: number;
  ac_outage_v: number;
  ac_sag_v: number;
  ac_surge_v: number;
  ac_freq_min: number;
  ac_freq_max: number;
  ac_sample_retention_days: number;
  ac_event_retention_days: number;
  app_name: string;
  app_short_name: string;
  theme_color: string;
  theme_bg: string;
  has_custom_logo: boolean;
  fw_latest_version: string;
  fw_sha256: string;
  fw_size: number;
  fw_signature: string;
  fw_auto_update: boolean;
  fw_uploaded_at: number;
  config_version: number;
}

export const DEFAULT_SETTINGS: Settings = {
  no_data_timeout_s: 300,
  push_resend_interval_s: 60,
  notify_recovery: true,
  raw_retention_days: 30,
  hourly_retention_days: 730,
  display_step_c: 0.5,
  sample_interval_ms: 15000,
  ntp_server: 'pool.ntp.org',
  alarm_persist_samples: 4,
  alarm_persist_ms: 60000,
  alarm_clear_samples: 2,
  simulation_mode: true,
  ac_monitor_enabled: false,
  ac_outage_alert_min: 5,
  ac_nominal_v: 230,
  ac_outage_v: 80,
  ac_sag_v: 207,
  ac_surge_v: 253,
  ac_freq_min: 49,
  ac_freq_max: 51,
  ac_sample_retention_days: 14,
  ac_event_retention_days: 730,
  app_name: 'Fridge Monitor',
  app_short_name: 'Fridges',
  theme_color: '#0A0A0A',
  theme_bg: '#F4F4F2',
  has_custom_logo: false,
  fw_latest_version: '',
  fw_sha256: '',
  fw_size: 0,
  fw_signature: '',
  fw_auto_update: true,
  fw_uploaded_at: 0,
  config_version: 1,
};

export interface DeviceInfo {
  id: string;
  name: string;
  enabled: boolean;
  revoked_at: number | null;
  key_hint: string | null;
  key_created_at: number | null;
  prev_key_expires_at: number | null;
  last_seen_at: number | null;
  last_ip: string | null;
  last_uptime_s: number | null;
  fw_version: string | null;
  fw_build_note: string | null;
  reset_reason: string | null;
  sim_mode: boolean | null;
  created_at: number;
}

/**
 * Hardware limit of the ESP32-WROOM-32D firmware: one DS18B20 per dedicated GPIO.
 * Channel n (1-based) uses CHANNEL_GPIO[n-1]. Must match include/config.h in the firmware.
 */
export const HW_MAX_CHANNELS = 10;
export const CHANNEL_GPIO = [4, 13, 16, 17, 18, 19, 21, 22, 23, 27] as const;
export const AC_SENSE_GPIO = 34;
export const UPS_BATT_GPIO = 35;

export interface AcStatus {
  device_id: string;
  ac_voltage_v: number | null;
  ac_frequency_hz: number | null;
  ac_ok: boolean | null;
  ac_seen_at: number | null;
  ac_lost_since: number | null;
  ups_batt_v: number | null;
}

export type AcFaultType = 'outage' | 'sag' | 'surge' | 'freq_low' | 'freq_high';

export interface AcEventRow {
  id: number;
  device_id: string;
  type: AcFaultType;
  started_at: number;
  ended_at: number | null;
  duration_ms: number | null;
  min_v: number | null;
  max_v: number | null;
  min_hz: number | null;
  max_hz: number | null;
}

export interface AcSampleRow {
  ts: number;
  voltage_v: number | null;
  frequency_hz: number | null;
}

export interface AcPeaks {
  min_v: number | null;
  max_v: number | null;
  min_hz: number | null;
  max_hz: number | null;
}


export interface UserInfo {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'user';
  created_at: number;
  push_devices: number;
}

/** DS18B20 datasheet: ±0.5 °C from -10 to +85 °C; 12-bit resolution = 0.0625 °C. */
export const SENSOR_ACCURACY_C = 0.5;
export const SENSOR_RESOLUTION_C = 0.0625;
