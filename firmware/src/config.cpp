#include "config.h"

#include <ArduinoJson.h>
#include <Preferences.h>
#include <cstring>

static void copyStr(char* dst, size_t n, const char* src) {
  if (dst == nullptr || n == 0) {
    return;
  }
  if (src == nullptr) {
    dst[0] = '\0';
    return;
  }
  strncpy(dst, src, n - 1);
  dst[n - 1] = '\0';
}

int channelPin(uint8_t channel) {
  static const int kPins[HW_MAX_CHANNELS] = CHANNEL_PINS;
  return (channel >= 1 && channel <= HW_MAX_CHANNELS) ? kPins[channel - 1] : -1;
}

// Thresholds by type, used for new channels before the Worker values apply.
static void typeDefaults(FridgeConfig& f) {
  if (f.type == FridgeType::Freezer) {
    f.nominal_min_c = -22; f.nominal_max_c = -18; f.alarm_min_c = -30;
    f.alarm_max_c = -15; f.clear_min_c = -29; f.clear_max_c = -16;
  } else {
    f.nominal_min_c = 0; f.nominal_max_c = 4; f.alarm_min_c = -1;
    f.alarm_max_c = 5; f.clear_min_c = -0.5f; f.clear_max_c = 4.5f;
  }
}

// JSON number -> float; null means "no limit" (use a far-away bound).
static float limitOr(JsonVariantConst v, float none, float fallback) {
  if (v.isNull()) {
    return none;
  }
  return v.is<float>() ? v.as<float>() : fallback;
}

const char* fridgeTypeToString(FridgeType t) {
  return t == FridgeType::Freezer ? "freezer" : "chiller";
}

bool fridgeTypeFromString(const char* s, FridgeType& out) {
  if (s == nullptr) {
    return false;
  }
  if (strcasecmp(s, "freezer") == 0) {
    out = FridgeType::Freezer;
    return true;
  }
  if (strcasecmp(s, "chiller") == 0) {
    out = FridgeType::Chiller;
    return true;
  }
  return false;
}

void RuntimeConfig::loadCompiledDefaults() {
  copyStr(device_id, sizeof(device_id), DEFAULT_DEVICE_ID);
  copyStr(ntp_server, sizeof(ntp_server), DEFAULT_NTP_SERVER);
  sample_interval_ms = DEFAULT_SAMPLE_INTERVAL_MS;
  alarm_persist_samples = DEFAULT_ALARM_PERSIST_SAMPLES;
  alarm_persist_ms = DEFAULT_ALARM_PERSIST_MS;
  alarm_clear_samples = DEFAULT_ALARM_CLEAR_SAMPLES;
  config_version = 0;
  simulation_mode = DEFAULT_SIMULATION_MODE != 0;
  ac_monitor_enabled = DEFAULT_AC_MONITOR_ENABLED != 0;
  fridge_count = 5;
  memset(fridges, 0, sizeof(fridges));

  auto set = [&](size_t i, const char* id, const char* name, FridgeType type, float nmin,
                 float nmax, float amin, float amax, float cmin, float cmax) {
    copyStr(fridges[i].id, sizeof(fridges[i].id), id);
    copyStr(fridges[i].name, sizeof(fridges[i].name), name);
    fridges[i].type = type;
    fridges[i].channel = static_cast<uint8_t>(i + 1);
    fridges[i].nominal_min_c = nmin;
    fridges[i].nominal_max_c = nmax;
    fridges[i].alarm_min_c = amin;
    fridges[i].alarm_max_c = amax;
    fridges[i].clear_min_c = cmin;
    fridges[i].clear_max_c = cmax;
  };

  set(0, "chiller-1", "Chiller 1", FridgeType::Chiller, 0, 4, -1, 5, -0.5f, 4.5f);
  set(1, "chiller-2", "Chiller 2", FridgeType::Chiller, 0, 4, -1, 5, -0.5f, 4.5f);
  set(2, "chiller-3", "Chiller 3", FridgeType::Chiller, 0, 4, -1, 5, -0.5f, 4.5f);
  set(3, "freezer-1", "Freezer 1", FridgeType::Freezer, -22, -18, -30, -15, -29, -16);
  set(4, "freezer-2", "Freezer 2", FridgeType::Freezer, -22, -18, -30, -15, -29, -16);
}

const FridgeConfig& RuntimeConfig::fridgeAt(size_t index) const {
  return fridges[index < fridge_count ? index : 0];
}

FridgeConfig& RuntimeConfig::fridgeAt(size_t index) {
  return fridges[index < fridge_count ? index : 0];
}

int RuntimeConfig::indexOfId(const char* id) const {
  if (id == nullptr) {
    return -1;
  }
  for (size_t i = 0; i < fridge_count; ++i) {
    if (strcmp(fridges[i].id, id) == 0) {
      return static_cast<int>(i);
    }
  }
  return -1;
}

const FridgeConfig* RuntimeConfig::fridgeById(const char* id) const {
  const int i = indexOfId(id);
  return i < 0 ? nullptr : &fridges[i];
}

FridgeConfig* RuntimeConfig::fridgeById(const char* id) {
  const int i = indexOfId(id);
  return i < 0 ? nullptr : &fridges[i];
}

bool RuntimeConfig::applyRemoteJson(const char* json, size_t len) {
  if (json == nullptr || len == 0) {
    return false;
  }
  JsonDocument doc;
  const DeserializationError err = deserializeJson(doc, json, len);
  if (err) {
    return false;
  }

  bool changed = false;
  if (doc["device_id"].is<const char*>()) {
    copyStr(device_id, sizeof(device_id), doc["device_id"].as<const char*>());
    changed = true;
  }
  if (doc["ntp_server"].is<const char*>()) {
    copyStr(ntp_server, sizeof(ntp_server), doc["ntp_server"].as<const char*>());
    changed = true;
  }
  if (doc["sample_interval_ms"].is<uint32_t>()) {
    uint32_t v = doc["sample_interval_ms"].as<uint32_t>();
    if (v < 2000) {
      v = 2000;
    }
    if (v > 300000) {
      v = 300000;
    }
    sample_interval_ms = v;
    changed = true;
  }
  if (doc["alarm_persist_samples"].is<uint32_t>()) {
    alarm_persist_samples = doc["alarm_persist_samples"].as<uint32_t>();
    changed = true;
  }
  if (doc["alarm_persist_ms"].is<uint32_t>()) {
    alarm_persist_ms = doc["alarm_persist_ms"].as<uint32_t>();
    changed = true;
  }
  if (doc["alarm_clear_samples"].is<uint32_t>()) {
    alarm_clear_samples = doc["alarm_clear_samples"].as<uint32_t>();
    changed = true;
  }
  if (doc["config_version"].is<uint32_t>()) {
    config_version = doc["config_version"].as<uint32_t>();
    changed = true;
  }

  if (doc["simulation_mode"].is<bool>()) {
    simulation_mode = doc["simulation_mode"].as<bool>();
    changed = true;
  }
  if (doc["ac_monitor_enabled"].is<bool>()) {
    ac_monitor_enabled = doc["ac_monitor_enabled"].as<bool>();
    changed = true;
  }

  // The Worker sends the enabled fridges only; the list replaces ours.
  // Entries without a valid channel are skipped (no probe pin to read).
  JsonArrayConst arr = doc["fridges"].as<JsonArrayConst>();
  if (!arr.isNull()) {
    FridgeConfig next[FRIDGE_COUNT];
    memset(next, 0, sizeof(next));
    size_t n = 0;
    for (JsonObjectConst o : arr) {
      if (n >= FRIDGE_COUNT) {
        break;
      }
      const char* id = o["id"].as<const char*>();
      const int ch = o["channel"].is<int>() ? o["channel"].as<int>() : static_cast<int>(n + 1);
      if (id == nullptr || id[0] == '\0' || channelPin(static_cast<uint8_t>(ch)) < 0) {
        continue;
      }
      if (o["enabled"].is<bool>() && !o["enabled"].as<bool>()) {
        continue;
      }
      FridgeConfig& f = next[n];
      copyStr(f.id, sizeof(f.id), id);
      copyStr(f.name, sizeof(f.name), o["name"].is<const char*>() ? o["name"].as<const char*>() : id);
      FridgeType t = FridgeType::Chiller;
      if (o["type"].is<const char*>()) {
        fridgeTypeFromString(o["type"].as<const char*>(), t);
      }
      f.type = t;
      f.channel = static_cast<uint8_t>(ch);
      typeDefaults(f);
      f.nominal_min_c = limitOr(o["nominal_min_c"], f.nominal_min_c, f.nominal_min_c);
      f.nominal_max_c = limitOr(o["nominal_max_c"], f.nominal_max_c, f.nominal_max_c);
      f.alarm_min_c = limitOr(o["alarm_min_c"], -1000.0f, f.alarm_min_c);
      f.alarm_max_c = limitOr(o["alarm_max_c"], 1000.0f, f.alarm_max_c);
      f.clear_min_c = limitOr(o["clear_min_c"], f.alarm_min_c, f.clear_min_c);
      f.clear_max_c = limitOr(o["clear_max_c"], f.alarm_max_c, f.clear_max_c);
      ++n;
    }
    memcpy(fridges, next, sizeof(fridges));
    fridge_count = n;
    changed = true;
  }
  return changed;
}

bool RuntimeConfig::saveCacheToNvs() const {
  JsonDocument doc;
  doc["device_id"] = device_id;
  doc["ntp_server"] = ntp_server;
  doc["sample_interval_ms"] = sample_interval_ms;
  doc["alarm_persist_samples"] = alarm_persist_samples;
  doc["alarm_persist_ms"] = alarm_persist_ms;
  doc["alarm_clear_samples"] = alarm_clear_samples;
  doc["config_version"] = config_version;
  doc["simulation_mode"] = simulation_mode;
  doc["ac_monitor_enabled"] = ac_monitor_enabled;
  JsonArray arr = doc["fridges"].to<JsonArray>();
  for (size_t i = 0; i < fridge_count; ++i) {
    JsonObject o = arr.add<JsonObject>();
    o["id"] = fridges[i].id;
    o["name"] = fridges[i].name;
    o["type"] = fridgeTypeToString(fridges[i].type);
    o["channel"] = fridges[i].channel;
    o["nominal_min_c"] = fridges[i].nominal_min_c;
    o["nominal_max_c"] = fridges[i].nominal_max_c;
    o["alarm_min_c"] = fridges[i].alarm_min_c;
    o["alarm_max_c"] = fridges[i].alarm_max_c;
    o["clear_min_c"] = fridges[i].clear_min_c;
    o["clear_max_c"] = fridges[i].clear_max_c;
  }
  String out;
  serializeJson(doc, out);
  Preferences prefs;
  if (!prefs.begin("fridge", false)) {
    return false;
  }
  const bool ok = prefs.putString("cfgjson", out) > 0;
  prefs.end();
  return ok;
}

bool RuntimeConfig::loadCacheFromNvs() {
  Preferences prefs;
  if (!prefs.begin("fridge", true)) {
    return false;
  }
  const String json = prefs.getString("cfgjson", "");
  prefs.end();
  if (json.isEmpty()) {
    return false;
  }
  return applyRemoteJson(json.c_str(), json.length());
}
