#pragma once

#include <Arduino.h>
#include <cstddef>
#include <cstdint>

#ifndef FW_VERSION
#define FW_VERSION "1.0.0-dev"
#endif

#ifndef FW_BUILD_NOTE
#define FW_BUILD_NOTE ""
#endif

// ---------------------------------------------------------------------------
// Hardware pin map (ESP32-WROOM-32D). See README.md "Pin map".
//
// Temperature probes: one DS18B20 per dedicated GPIO (one 1-Wire bus each, so
// channel n always maps to the same physical probe without ROM addresses).
// Chosen pins are not strapping pins (0, 2, 5, 12, 15), not flash (6-11),
// not input-only (34-39) and not UART0 (1, 3). Each needs a 4.7 kOhm pull-up
// to 3.3 V.
#define HW_MAX_CHANNELS 10
#define CHANNEL_PINS {4, 13, 16, 17, 18, 19, 21, 22, 23, 27}

// AC mains monitor (ZMPT101B module output) on ADC1 (works with Wi-Fi on;
// ADC2 does not). GPIO34/35 are input-only, no internal pull-ups.
#define PIN_AC_SENSE 34
// Optional UPS battery voltage through a resistor divider (ADC1).
#define PIN_UPS_BATT 35
// Status LED (on-board LED of most DevKitC boards; strapping pin, output only
// after boot, so it is safe). Buzzer is optional (-1 = not fitted).
#define PIN_STATUS_LED 2
#ifndef PIN_BUZZER
#define PIN_BUZZER -1
#endif

// Array capacity for per-channel state. The active count comes from the
// Worker config (1..HW_MAX_CHANNELS) and is cached in NVS.
#define FRIDGE_COUNT HW_MAX_CHANNELS

// Automatic simulated events (door-open warm spikes that usually raise a
// temperature alarm). They are scheduled for the whole bank, not per channel:
// one event every SIM_EVENT_MIN_MS..SIM_EVENT_MAX_MS on a random active
// channel, i.e. ~1 per hour = 2 every 2 hours. Manual `fault` commands are
// independent of this.
#ifndef SIM_EVENT_MIN_MS
#define SIM_EVENT_MIN_MS (45UL * 60UL * 1000UL)
#endif
#ifndef SIM_EVENT_MAX_MS
#define SIM_EVENT_MAX_MS (75UL * 60UL * 1000UL)
#endif
#ifndef SIM_EVENT_FIRST_MS
#define SIM_EVENT_FIRST_MS (10UL * 60UL * 1000UL)  // first one ~10-40 min after boot
#endif

// Defaults until the Worker says otherwise (cached in NVS).
#ifndef DEFAULT_SIMULATION_MODE
#define DEFAULT_SIMULATION_MODE 1
#endif
#ifndef DEFAULT_AC_MONITOR_ENABLED
#define DEFAULT_AC_MONITOR_ENABLED 0
#endif

// AC monitor calibration: mains volts RMS per millivolt RMS measured at the
// ADC pin. Trim the ZMPT101B potentiometer and this factor against a meter.
#ifndef AC_CAL_V_PER_MV
#define AC_CAL_V_PER_MV 0.33f
#endif
#ifndef AC_MIN_OK_V
#define AC_MIN_OK_V 180.0f
#endif
#ifndef AC_MAX_OK_V
#define AC_MAX_OK_V 260.0f
#endif
#ifndef AC_SAMPLE_WINDOW_MS
#define AC_SAMPLE_WINDOW_MS 200  // 10 cycles at 50 Hz
#endif
#ifndef AC_NOM_HZ
#define AC_NOM_HZ 50.0f
#endif
// UPS divider: battery volts = pin volts * ratio (e.g. 100k/33k -> 4.03).
#ifndef UPS_BATT_ENABLED
#define UPS_BATT_ENABLED 0
#endif
#ifndef UPS_DIVIDER_RATIO
#define UPS_DIVIDER_RATIO 4.03f
#endif

// Task watchdog: a hang longer than this resets the MCU (panic + reboot).
// Every blocking network step is bounded well below it and feeds the WDT.
#ifndef WDT_TIMEOUT_S
#define WDT_TIMEOUT_S 40
#endif

// After an OTA reboot the new image must contact the Worker within this
// window or it rolls back to the previous slot.
#ifndef OTA_VALIDATE_TIMEOUT_MS
#define OTA_VALIDATE_TIMEOUT_MS 180000
#endif

#ifndef DEFAULT_SAMPLE_INTERVAL_MS
#define DEFAULT_SAMPLE_INTERVAL_MS 15000
#endif

#ifndef DEFAULT_DEVICE_ID
#define DEFAULT_DEVICE_ID "fridge-monitor-01"
#endif

// Production Worker. Seeded into NVS on first boot (see DEFAULTS_SEED_REV);
// include/secrets.h may override it with API_BASE_URL.
#ifndef DEFAULT_API_BASE_URL
#define DEFAULT_API_BASE_URL ""
#endif

// Network stack enabled by default (can still be toggled with `net on|off`,
// which is persisted in NVS).
#ifndef DEFAULT_NET_ENABLED
#define DEFAULT_NET_ENABLED 1
#endif

// Bump to re-apply the compiled defaults (device_id, URL, API key from
// secrets.h, net flag) over whatever is stored in NVS, once, on next boot.
#ifndef DEFAULTS_SEED_REV
#define DEFAULTS_SEED_REV 1
#endif

// POST /api/readings cadence: samples are queued every sample_interval_ms and
// sent as one batch roughly every POST_INTERVAL_MS (or sooner if the queue
// reaches OFFLINE_BATCH_MAX). After a failure, retry every POST_RETRY_MS.
#ifndef POST_INTERVAL_MS
#define POST_INTERVAL_MS 60000
#endif
#ifndef POST_RETRY_MS
#define POST_RETRY_MS 15000
#endif

// Decimals sent in temp_c. DS18B20 12-bit resolution is 0.0625 degC, which is
// exactly representable with 4 decimals.
#ifndef TEMP_JSON_DECIMALS
#define TEMP_JSON_DECIMALS 4
#endif

#ifndef DEFAULT_NTP_SERVER
#define DEFAULT_NTP_SERVER "pool.ntp.org"
#endif

#ifndef DEFAULT_ALARM_PERSIST_SAMPLES
#define DEFAULT_ALARM_PERSIST_SAMPLES 4
#endif

#ifndef DEFAULT_ALARM_PERSIST_MS
#define DEFAULT_ALARM_PERSIST_MS 60000
#endif

#ifndef DEFAULT_ALARM_CLEAR_SAMPLES
#define DEFAULT_ALARM_CLEAR_SAMPLES 2
#endif

#ifndef CONFIG_FETCH_INTERVAL_MS
#define CONFIG_FETCH_INTERVAL_MS 600000
#endif

#ifndef BOOT_BUTTON_PIN
#define BOOT_BUTTON_PIN 0
#endif

#ifndef BOOT_LONG_PRESS_MS
#define BOOT_LONG_PRESS_MS 5000
#endif

// Configuration SoftAP name and password (WPA2, at least 8 characters).
#ifndef PORTAL_AP_SSID
#define PORTAL_AP_SSID "FridgeMonitor"
#endif
#ifndef PORTAL_AP_PASSWORD
#define PORTAL_AP_PASSWORD "nullknots-setup"
#endif

#ifndef PORTAL_TIMEOUT_S
#define PORTAL_TIMEOUT_S 300
#endif

// 0 = disabled (portal reopens only via BOOT). If > 0 and net_enabled,
// the portal reopens after that many minutes without joining the saved Wi-Fi.
#ifndef PORTAL_ON_WIFI_FAIL_MINUTES
#define PORTAL_ON_WIFI_FAIL_MINUTES 0
#endif

#ifndef OFFLINE_RING_CAPACITY
#define OFFLINE_RING_CAPACITY 32
#endif

#ifndef OFFLINE_BATCH_MAX
#define OFFLINE_BATCH_MAX 8
#endif

#ifndef HMAC_SKEW_SECONDS
#define HMAC_SKEW_SECONDS 300
#endif

enum class FridgeType : uint8_t {
  Chiller = 0,
  Freezer = 1,
};

struct FridgeConfig {
  char id[24];
  char name[40];
  FridgeType type;
  uint8_t channel;  // 1..HW_MAX_CHANNELS (probe GPIO slot)
  float nominal_min_c;
  float nominal_max_c;
  float alarm_min_c;
  float alarm_max_c;
  float clear_min_c;
  float clear_max_c;
};

struct RuntimeConfig {
  char device_id[32];
  char ntp_server[64];
  uint32_t sample_interval_ms;
  uint32_t alarm_persist_samples;
  uint32_t alarm_persist_ms;
  uint32_t alarm_clear_samples;
  uint32_t config_version;
  bool simulation_mode;
  bool ac_monitor_enabled;
  size_t fridge_count;  // active channels (enabled fridges from the Worker)
  FridgeConfig fridges[FRIDGE_COUNT];

  void loadCompiledDefaults();
  bool loadCacheFromNvs();
  bool saveCacheToNvs() const;
  // Apply JSON from GET /api/device/config. Returns true if anything changed.
  bool applyRemoteJson(const char* json, size_t len);
  const FridgeConfig& fridgeAt(size_t index) const;
  FridgeConfig& fridgeAt(size_t index);
  const FridgeConfig* fridgeById(const char* id) const;
  FridgeConfig* fridgeById(const char* id);
  size_t fridgeCount() const { return fridge_count; }
  int indexOfId(const char* id) const;
};

const char* fridgeTypeToString(FridgeType t);
// GPIO for a 1-based channel, or -1 if out of range.
int channelPin(uint8_t channel);
bool fridgeTypeFromString(const char* s, FridgeType& out);
