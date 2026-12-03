#include <Arduino.h>
#include <WiFi.h>
#include "ac_monitor.h"
#include "alarm_evaluator.h"
#include "config.h"
#include "payload_builder.h"
#include "provisioning.h"
#include "sender.h"
#include "settings.h"
#include "probes.h"
#include "simulated_sensor.h"
#include "watchdog.h"
#include "ota.h"

static Settings g_settings;
static RuntimeConfig g_cfg;
static AlarmEvaluator g_alarms;
static HttpsSender g_sender;
static Provisioning g_portal;
static ProbeBank g_probes;
static AcMonitor g_ac;

// Last configuration applied to the probes (detects Worker changes).
static uint32_t g_applied_version = UINT32_MAX;
static size_t g_applied_count = SIZE_MAX;
static bool g_applied_sim = false;

static SampleSnapshot g_last;
static bool g_has_last = false;
static uint32_t g_last_sample_ms = 0;
static char g_line[160];
static size_t g_line_len = 0;

static const char* deviceId() { return g_settings.deviceId(); }

static void fillSnapshot(SampleSnapshot& s, uint32_t now_ms) {
  s.time_synced = g_sender.timeSynced();
  s.ts_ms = s.time_synced ? g_sender.epochMs() : 0;
  s.uptime_s = now_ms / 1000;
  s.count = static_cast<uint8_t>(g_cfg.fridgeCount());
  g_probes.readAll(g_cfg, s.readings);
  for (size_t i = 0; i < s.count; ++i) {
    strncpy(s.ids[i], g_cfg.fridgeAt(i).id, sizeof(s.ids[i]) - 1);
    s.ids[i][sizeof(s.ids[i]) - 1] = '\0';
    const AlarmResult r = g_alarms.evaluate(i, s.readings[i], now_ms, g_cfg);
    s.states[i] = r.state;
  }
  s.ac = g_ac.sample(g_cfg.ac_monitor_enabled, g_cfg.simulation_mode);
}

static void printTable(const SampleSnapshot& s) {
  Serial.println();
  Serial.print(F("---- up="));
  Serial.print(s.uptime_s);
  Serial.print(F("s  net="));
  Serial.print(g_settings.netEnabled() ? "on" : "off");
  Serial.print(F("  wifi="));
  if (!g_settings.netEnabled()) {
    Serial.print(F("idle"));
  } else {
    Serial.print(g_sender.wifiConnected() ? "up" : "down");
  }
  Serial.print(F("  ntp="));
  Serial.print(s.time_synced ? "ok" : "no");
  Serial.print(F("  queue="));
  Serial.print(static_cast<unsigned>(g_sender.queued()));
  Serial.print(F("  mode="));
  Serial.print(g_cfg.simulation_mode ? "sim" : "real");
  if (s.ac.valid) {
    Serial.print(F("  ac="));
    if (isnan(s.ac.voltage_v)) {
      Serial.print(F("---"));
    } else {
      Serial.print(s.ac.voltage_v, 0);
    }
    Serial.print(s.ac.ok ? "V ok" : "V LOST");
    if (!isnan(s.ac.frequency_hz)) {
      Serial.print(F(" "));
      Serial.print(s.ac.frequency_hz, 1);
      Serial.print(F("Hz"));
    }
  }
  if (g_settings.netEnabled() && g_sender.lastError()[0] != '\0') {
    Serial.print(F("  err="));
    Serial.print(g_sender.lastError());
  }
  Serial.println(F(" ----"));
  Serial.println(F("ch gpio id          name                   temp  status       fault"));
  for (size_t i = 0; i < s.count; ++i) {
    const FridgeConfig& f = g_cfg.fridgeAt(i);
    char temp[12] = "---";
    if (readingIsValid(s.readings[i])) {
      snprintf(temp, sizeof(temp), "%8.4f", s.readings[i].temp_c);
    }
    char row[128];
    SimulatedSensor* sim = g_probes.sim(i);
    snprintf(row, sizeof(row), "%2u %4d %-11s %-18s %8s  %-12s %s", f.channel,
             channelPin(f.channel), f.id, f.name, temp,
             alarmStateToStatus(s.states[i], s.readings[i].status),
             g_cfg.simulation_mode && sim ? faultScenarioName(sim->faultScenario()) : "-");
    Serial.println(row);
  }
  static char json[1600];
  if (PayloadBuilder::buildSampleJson(json, sizeof(json), deviceId(), s, g_cfg)) {
    Serial.println(json);
  } else {
    Serial.println(F("{\"error\":\"json overflow\"}"));
  }
}

static void takeSample(uint32_t now_ms) {
  fillSnapshot(g_last, now_ms);
  g_has_last = true;
  g_last_sample_ms = now_ms;
  printTable(g_last);
  // The contract requires a real UTC timestamp: samples taken before NTP sync
  // (ts_ms = 0) are shown locally but never queued for the Worker.
  if (g_settings.netEnabled() && g_last.time_synced && g_last.ts_ms > 0) {
    g_sender.enqueue(g_last);
  }
}

static void printHelp() {
  Serial.println(F("Commands (line + Enter):"));
  Serial.println(F("  help                         this help"));
  Serial.println(F("  status                       print table + JSON now"));
  Serial.println(F("  fault <id|all> <none|warm|disc>"));
  Serial.println(F("  reset                        clear injected faults and local alarms"));
  Serial.println(F("  net on | net off             enable/disable the network stack (NVS)"));
  Serial.println(F("  portal                       open the configuration SoftAP"));
  Serial.println(F("  ota                          show firmware / OTA status"));
  Serial.println(F("  ota check                    try an update now (including -dev builds)"));
  Serial.println(F("  ota allow-dev on|off         allow auto-update on -dev builds (NVS)"));
}

static void cmdFault(const char* id, const char* scen) {
  FaultScenario fs;
  if (!faultScenarioFromName(scen, fs)) {
    Serial.println(F("Usage: fault <id|all> <none|warm|disc>"));
    return;
  }
  if (!g_cfg.simulation_mode) {
    Serial.println(F("Faults can only be injected in simulation mode."));
    return;
  }
  if (strcasecmp(id, "all") == 0) {
    for (size_t i = 0; i < g_cfg.fridgeCount(); ++i) {
      g_probes.sim(i)->setFaultScenario(fs);
    }
    Serial.print(F("Fault applied to all channels: "));
    Serial.println(faultScenarioName(fs));
    return;
  }
  const int idx = g_cfg.indexOfId(id);
  if (idx < 0) {
    Serial.println(F("Unknown id (see the table for the active channels)"));
    return;
  }
  g_probes.sim(static_cast<size_t>(idx))->setFaultScenario(fs);
  Serial.print(F("Fault "));
  Serial.print(id);
  Serial.print(F(" = "));
  Serial.println(faultScenarioName(fs));
}

static void handleLine(char* line) {
  while (*line == ' ' || *line == '\t') {
    ++line;
  }
  char* end = line + strlen(line);
  while (end > line && (end[-1] == ' ' || end[-1] == '\t' || end[-1] == '\r')) {
    *--end = '\0';
  }
  if (line[0] == '\0') {
    return;
  }

  char* a = strtok(line, " \t");
  char* b = strtok(nullptr, " \t");
  char* c = strtok(nullptr, " \t");
  if (a == nullptr) {
    return;
  }

  if (strcasecmp(a, "help") == 0 || strcasecmp(a, "?") == 0) {
    printHelp();
  } else if (strcasecmp(a, "status") == 0) {
    if (g_has_last) {
      printTable(g_last);
    } else {
      takeSample(millis());
    }
  } else if (strcasecmp(a, "fault") == 0) {
    if (b == nullptr || c == nullptr) {
      Serial.println(F("Usage: fault <id|all> <none|warm|disc>"));
    } else {
      cmdFault(b, c);
    }
  } else if (strcasecmp(a, "reset") == 0) {
    g_alarms.resetAll();
    for (size_t i = 0; i < g_cfg.fridgeCount(); ++i) {
      g_probes.sim(i)->setFaultScenario(FaultScenario::None);
      g_probes.sim(i)->resetSimulation();
    }
    Serial.println(F("Local alarms and injected faults have been reset."));
  } else if (strcasecmp(a, "net") == 0) {
    if (b != nullptr && strcasecmp(b, "on") == 0) {
      g_settings.setNetEnabled(true);
      g_sender.begin(&g_settings, &g_cfg);
      Serial.println(F("Network ENABLED (NVS). Will try Wi-Fi, NTP and the Worker."));
    } else if (b != nullptr && strcasecmp(b, "off") == 0) {
      g_settings.setNetEnabled(false);
      WiFi.disconnect(false, false);
      Serial.println(F("Network DISABLED (NVS). Local simulation continues."));
    } else {
      Serial.print(F("net is "));
      Serial.println(g_settings.netEnabled() ? "on" : "off");
    }
  } else if (strcasecmp(a, "portal") == 0) {
    g_portal.openPortal();
  } else if (strcasecmp(a, "ota") == 0) {
    if (b == nullptr) {
      g_ota.printStatus();
    } else if (strcasecmp(b, "check") == 0) {
      g_ota.checkNow();
    } else if (strcasecmp(b, "allow-dev") == 0) {
      if (c != nullptr && strcasecmp(c, "on") == 0) g_ota.setAllowDev(true);
      else if (c != nullptr && strcasecmp(c, "off") == 0) g_ota.setAllowDev(false);
      else Serial.println(F("Usage: ota allow-dev on|off"));
    } else {
      Serial.println(F("Usage: ota | ota check | ota allow-dev on|off"));
    }
  } else {
    Serial.print(F("Unknown command: "));
    Serial.println(a);
    printHelp();
  }
}

static void pollSerial() {
  while (Serial.available() > 0) {
    const char ch = static_cast<char>(Serial.read());
    if (ch == '\n') {
      g_line[g_line_len] = '\0';
      handleLine(g_line);
      g_line_len = 0;
    } else if (ch != '\r') {
      if (g_line_len + 1 < sizeof(g_line)) {
        g_line[g_line_len++] = ch;
      }
    }
  }
}

// Re-apply the probe setup when the Worker changes channels or the mode.
static void applyConfigIfChanged() {
  if (g_cfg.config_version == g_applied_version && g_cfg.fridgeCount() == g_applied_count &&
      g_cfg.simulation_mode == g_applied_sim) {
    return;
  }
  const bool first = g_applied_version == UINT32_MAX;
  g_applied_version = g_cfg.config_version;
  g_applied_count = g_cfg.fridgeCount();
  g_applied_sim = g_cfg.simulation_mode;
  g_probes.reconfigure(g_cfg);
  g_alarms.resetAll();
  Serial.printf("[cfg] %s: version %lu, %u channel(s), mode=%s, ac_monitor=%s\n",
                first ? "Config" : "Config updated", static_cast<unsigned long>(g_cfg.config_version),
                static_cast<unsigned>(g_cfg.fridgeCount()), g_cfg.simulation_mode ? "simulation" : "real",
                g_cfg.ac_monitor_enabled ? "on" : "off");
}

void setup() {
  Serial.begin(115200);
  delay(800);
  Serial.println();
  Serial.println(F("=============================================="));
  Serial.println(F(" Fridge monitor (ESP32) v" FW_VERSION));
  Serial.print(F(" Build note: "));
  Serial.println(F(FW_BUILD_NOTE));
  Serial.println(F(" Up to " "10" " DS18B20 channels; network ON by default"));
  Serial.println(F("=============================================="));
  Serial.print(F("reset_reason="));
  Serial.println(Watchdog::resetReason());
  Watchdog::begin(WDT_TIMEOUT_S);

  pinMode(PIN_STATUS_LED, OUTPUT);
  digitalWrite(PIN_STATUS_LED, LOW);
  g_ac.begin();

  g_settings.begin();
  g_ota.begin(&g_settings);
  g_cfg.loadCompiledDefaults();
  if (g_cfg.loadCacheFromNvs()) {
    Serial.print(F("Cached remote config (version "));
    Serial.print(g_cfg.config_version);
    Serial.println(F(")."));
  } else {
    Serial.println(F("Using compiled default channels and thresholds."));
  }
  applyConfigIfChanged();

  g_alarms.resetAll();
  g_portal.begin(&g_settings);
  g_sender.begin(&g_settings, &g_cfg);

  Serial.print(F("device_id="));
  Serial.println(deviceId());
  Serial.print(F("sample_interval_ms="));
  Serial.println(g_cfg.sample_interval_ms);
  Serial.print(F("net_enabled="));
  Serial.println(g_settings.netEnabled() ? "on" : "off");
  Serial.print(F("api_url="));
  Serial.println(g_settings.apiBaseUrl());
  Serial.print(F("api_key="));
  Serial.println(g_settings.hasApiKey() ? "set (hidden)" : "MISSING");
  Serial.print(F("wifi="));
  Serial.println(g_settings.netEnabled() ? (g_sender.wifiConnected() ? "up" : "connecting") : "idle");
  Serial.println(F("Long-press BOOT (~5 s) to open the SoftAP portal."));
  printHelp();

  Watchdog::feed();
  g_last_sample_ms = millis();
  takeSample(g_last_sample_ms);
}

void loop() {
  Watchdog::feed();
  const uint32_t now = millis();
  pollSerial();
  g_portal.loop(now, g_settings.netEnabled(), g_sender.wifiConnected());
  g_sender.loop(now);
  g_ota.loop(now);
  applyConfigIfChanged();

  // Status LED: solid when Wi-Fi + NTP are up, slow blink otherwise.
  const bool healthy = g_settings.netEnabled() && g_sender.wifiConnected() && g_sender.timeSynced();
  digitalWrite(PIN_STATUS_LED, healthy ? HIGH : ((now / 500) % 2 ? HIGH : LOW));

  if (now - g_last_sample_ms >= g_cfg.sample_interval_ms) {
    takeSample(now);
  }
}
