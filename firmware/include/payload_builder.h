#pragma once

#include <Arduino.h>
#include <cstddef>
#include <cstdint>

#include "ac_monitor.h"
#include "alarm_evaluator.h"
#include "config.h"
#include "sensor.h"

struct SampleSnapshot {
  uint64_t ts_ms = 0;  // epoch ms if time_synced, otherwise 0
  uint32_t uptime_s = 0;
  bool time_synced = false;
  // Channel ids are copied at sampling time so queued samples stay correct
  // even if the Worker changes the channel list before they are sent.
  uint8_t count = 0;
  char ids[FRIDGE_COUNT][24] = {};
  SensorReading readings[FRIDGE_COUNT];
  AlarmState states[FRIDGE_COUNT];
  AcReading ac;
};

class PayloadBuilder {
 public:
  // Single-sample document (serial output; this is not the POST body).
  static bool buildSampleJson(char* out, size_t out_len, const char* device_id,
                              const SampleSnapshot& sample, const RuntimeConfig& cfg);

  // POST /api/readings body with a batch of samples.
  static bool buildBatchJson(char* out, size_t out_len, const char* device_id,
                             const SampleSnapshot* samples, size_t count,
                             const RuntimeConfig& cfg);
};
