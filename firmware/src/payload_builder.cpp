#include "payload_builder.h"

#include <ArduinoJson.h>

#include "watchdog.h"
#include <cmath>
#include <cstdio>
#include <cstring>

// Full sensor precision (DS18B20: 0.0625 degC steps), trailing zeros trimmed.
static String formatTemp(float t) {
  char buf[24];
  snprintf(buf, sizeof(buf), "%.*f", TEMP_JSON_DECIMALS, static_cast<double>(t));
  size_t n = strlen(buf);
  while (n > 0 && buf[n - 1] == '0') {
    buf[--n] = '\0';
  }
  if (n > 0 && buf[n - 1] == '.') {
    buf[n++] = '0';
    buf[n] = '\0';
  }
  if (strcmp(buf, "-0.0") == 0) {
    return String("0.0");
  }
  return String(buf);
}

static const char* statusOf(const SensorReading& r, AlarmState st) {
  return alarmStateToStatus(st, r.status);
}

static void addReading(JsonArray arr, const char* id, const SensorReading& r, AlarmState st) {
  JsonObject o = arr.add<JsonObject>();
  o["id"] = id;
  if (readingIsValid(r)) {
    o["temp_c"] = serialized(formatTemp(r.temp_c));
  } else {
    o["temp_c"] = nullptr;
  }
  o["status"] = statusOf(r, st);
}

static void addAc(JsonObject obj, const AcReading& ac) {
  if (!ac.valid) {
    return;
  }
  if (std::isnan(ac.voltage_v)) {
    obj["ac_voltage_v"] = nullptr;
  } else {
    obj["ac_voltage_v"] = serialized(String(ac.voltage_v, 1));
  }
  obj["ac_ok"] = ac.ok;
  if (std::isnan(ac.frequency_hz)) {
    obj["ac_frequency_hz"] = nullptr;
  } else {
    obj["ac_frequency_hz"] = serialized(String(ac.frequency_hz, 2));
  }
  if (!std::isnan(ac.ups_batt_v)) {
    obj["ups_batt_v"] = serialized(String(ac.ups_batt_v, 2));
  }
}

static void fillSample(JsonObject sample, const SampleSnapshot& s) {
  sample["ts_ms"] = s.ts_ms;
  sample["uptime_s"] = s.uptime_s;
  sample["time_synced"] = s.time_synced;
  addAc(sample, s.ac);
  JsonArray readings = sample["readings"].to<JsonArray>();
  for (size_t i = 0; i < s.count && i < FRIDGE_COUNT; ++i) {
    addReading(readings, s.ids[i], s.readings[i], s.states[i]);
  }
}

bool PayloadBuilder::buildSampleJson(char* out, size_t out_len, const char* device_id,
                                     const SampleSnapshot& sample, const RuntimeConfig& cfg) {
  (void)cfg;
  if (out == nullptr || out_len < 8) {
    return false;
  }
  JsonDocument doc;
  doc["device_id"] = device_id ? device_id : "";
  fillSample(doc.to<JsonObject>(), sample);
  doc["device_id"] = device_id ? device_id : "";
  const size_t n = serializeJson(doc, out, out_len);
  return n > 0 && n < out_len;
}

bool PayloadBuilder::buildBatchJson(char* out, size_t out_len, const char* device_id,
                                    const SampleSnapshot* samples, size_t count,
                                    const RuntimeConfig& cfg) {
  if (out == nullptr || out_len < 8 || samples == nullptr) {
    return false;
  }
  JsonDocument doc;
  doc["device_id"] = device_id ? device_id : "";
  JsonObject meta = doc["meta"].to<JsonObject>();
  meta["fw"] = FW_VERSION;
  meta["build_note"] = FW_BUILD_NOTE;
  meta["reset_reason"] = Watchdog::resetReason();
  meta["sim"] = cfg.simulation_mode;
  JsonArray batch = doc["batch"].to<JsonArray>();
  for (size_t i = 0; i < count; ++i) {
    JsonObject sample = batch.add<JsonObject>();
    fillSample(sample, samples[i]);
  }
  const size_t n = serializeJson(doc, out, out_len);
  return n > 0 && n < out_len;
}
