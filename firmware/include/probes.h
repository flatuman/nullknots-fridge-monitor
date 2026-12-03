#pragma once

#include "config.h"
#include "sensor.h"
#include "simulated_sensor.h"

class OneWire;
class DallasTemperature;

// Temperature source for every active channel: simulated sensors or real
// DS18B20 probes (one per GPIO in CHANNEL_PINS), chosen by
// RuntimeConfig::simulation_mode. Call reconfigure() whenever the channel
// list or the mode changes.
class ProbeBank {
 public:
  void reconfigure(RuntimeConfig& cfg);
  // Reads cfg.fridgeCount() channels into out[]. Real mode blocks for one
  // 12-bit conversion (~750 ms) for all buses in parallel, feeding the WDT.
  void readAll(const RuntimeConfig& cfg, SensorReading* out);

  SimulatedSensor* sim(size_t index);
  bool realMode() const { return real_; }

 private:
  struct Bus {
    OneWire* wire = nullptr;
    DallasTemperature* dt = nullptr;
    bool present = false;
    bool first_read = true;
  };
  bool ensureBus(uint8_t channel);
  void probeBus(Bus& b);

  void scheduleNextEvent(uint32_t now_ms, uint32_t min_ms, uint32_t max_ms);
  void maybeFireEvent(const RuntimeConfig& cfg);
  uint32_t rnd();

  SimulatedSensor* sim_[FRIDGE_COUNT] = {nullptr};
  uint32_t next_event_ms_ = 0;
  bool event_scheduled_ = false;
  uint32_t rng_ = 0x9E3779B9u;
  Bus bus_[HW_MAX_CHANNELS];
  bool real_ = false;
};
