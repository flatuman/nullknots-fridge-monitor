#include "probes.h"

#include <DallasTemperature.h>
#include <OneWire.h>
#include <esp_system.h>

#include "watchdog.h"

static constexpr uint32_t kConversionMs = 760;  // 12-bit DS18B20 conversion

uint32_t ProbeBank::rnd() {
  rng_ ^= rng_ << 13;
  rng_ ^= rng_ >> 17;
  rng_ ^= rng_ << 5;
  return rng_;
}

void ProbeBank::scheduleNextEvent(uint32_t now_ms, uint32_t min_ms, uint32_t max_ms) {
  next_event_ms_ = now_ms + min_ms + (max_ms > min_ms ? rnd() % (max_ms - min_ms) : 0);
  event_scheduled_ = true;
}

// One automatic door-open spike for the whole bank about every hour
// (SIM_EVENT_MIN_MS..SIM_EVENT_MAX_MS), on a random active channel.
void ProbeBank::maybeFireEvent(const RuntimeConfig& cfg) {
  const uint32_t now = millis();
  if (!event_scheduled_) {
    rng_ ^= esp_random();
    scheduleNextEvent(now, SIM_EVENT_FIRST_MS, SIM_EVENT_FIRST_MS + 30UL * 60UL * 1000UL);
    return;
  }
  if (static_cast<int32_t>(now - next_event_ms_) < 0 || cfg.fridgeCount() == 0) {
    return;
  }
  const size_t idx = rnd() % cfg.fridgeCount();
  const uint32_t duration = 60000UL + rnd() % 30000UL;  // 60-90 s: enough to confirm an alarm
  if (sim_[idx] != nullptr && sim_[idx]->faultScenario() == FaultScenario::None) {
    sim_[idx]->triggerDoorOpen(duration);
    Serial.printf("[sim] door-open event on %s for %lu s\n", cfg.fridgeAt(idx).id,
                  static_cast<unsigned long>(duration / 1000));
  }
  scheduleNextEvent(now, SIM_EVENT_MIN_MS, SIM_EVENT_MAX_MS);
}

void ProbeBank::reconfigure(RuntimeConfig& cfg) {
  real_ = !cfg.simulation_mode;
  for (size_t i = 0; i < FRIDGE_COUNT; ++i) {
    if (sim_[i] == nullptr) {
      sim_[i] = new SimulatedSensor(cfg.fridges[i]);  // slots are stable
    }
    if (i < cfg.fridgeCount()) {
      sim_[i]->setFaultScenario(FaultScenario::None);
      sim_[i]->resetSimulation();
    }
  }
  if (real_) {
    for (size_t i = 0; i < cfg.fridgeCount(); ++i) {
      const uint8_t ch = cfg.fridgeAt(i).channel;
      if (ensureBus(ch)) {
        Bus& b = bus_[ch - 1];
        probeBus(b);
        Serial.printf("[probe] channel %u (GPIO%d) %s: %s\n", ch, channelPin(ch),
                      cfg.fridgeAt(i).id, b.present ? "DS18B20 found" : "no probe");
      }
    }
  }
}

SimulatedSensor* ProbeBank::sim(size_t index) {
  return index < FRIDGE_COUNT ? sim_[index] : nullptr;
}

bool ProbeBank::ensureBus(uint8_t channel) {
  const int pin = channelPin(channel);
  if (pin < 0) {
    return false;
  }
  Bus& b = bus_[channel - 1];
  if (b.wire == nullptr) {
    b.wire = new OneWire(static_cast<uint8_t>(pin));
    b.dt = new DallasTemperature(b.wire);
  }
  return true;
}

void ProbeBank::probeBus(Bus& b) {
  b.dt->begin();
  b.present = b.dt->getDeviceCount() > 0;
  if (b.present) {
    b.dt->setResolution(12);
    b.dt->setWaitForConversion(false);
    b.first_read = true;
  }
}

void ProbeBank::readAll(const RuntimeConfig& cfg, SensorReading* out) {
  const size_t n = cfg.fridgeCount();
  if (!real_) {
    maybeFireEvent(cfg);
    for (size_t i = 0; i < n; ++i) {
      out[i] = sim_[i] ? sim_[i]->read() : SensorReading{NAN, SensorStatus::Fault};
    }
    return;
  }

  // Start a conversion on every bus, wait once, then read them all.
  for (size_t i = 0; i < n; ++i) {
    const uint8_t ch = cfg.fridgeAt(i).channel;
    if (!ensureBus(ch)) {
      continue;
    }
    Bus& b = bus_[ch - 1];
    if (!b.present) {
      probeBus(b);  // hot-plug: look for the probe again
    }
    if (b.present) {
      b.dt->requestTemperatures();
    }
  }
  const uint32_t t0 = millis();
  while (millis() - t0 < kConversionMs) {
    Watchdog::feed();
    delay(20);
  }
  for (size_t i = 0; i < n; ++i) {
    const uint8_t ch = cfg.fridgeAt(i).channel;
    SensorReading r{NAN, SensorStatus::Disconnected};
    if (channelPin(ch) >= 0) {
      Bus& b = bus_[ch - 1];
      if (b.present && b.dt != nullptr) {
        const float t = b.dt->getTempCByIndex(0);
        if (t == DEVICE_DISCONNECTED_C) {
          b.present = false;  // re-scan next time
        } else if (t == 85.0f && b.first_read) {
          r.status = SensorStatus::Fault;  // power-on reset value, not a reading
        } else if (t < -55.0f || t > 125.0f) {
          r.status = SensorStatus::Fault;
        } else {
          r.temp_c = t;
          r.status = SensorStatus::Ok;
        }
        b.first_read = false;
      }
    }
    out[i] = r;
  }
}
