#include "simulated_sensor.h"

#include <cmath>
#include <cstring>

static constexpr float kPi = 3.14159265f;

const char* faultScenarioName(FaultScenario s) {
  switch (s) {
    case FaultScenario::SlowWarming:
      return "warm";
    case FaultScenario::Disconnected:
      return "disc";
    case FaultScenario::None:
    default:
      return "none";
  }
}

bool faultScenarioFromName(const char* s, FaultScenario& out) {
  if (s == nullptr) {
    return false;
  }
  if (strcasecmp(s, "none") == 0) {
    out = FaultScenario::None;
    return true;
  }
  if (strcasecmp(s, "warm") == 0 || strcasecmp(s, "slow") == 0 ||
      strcasecmp(s, "slowwarming") == 0) {
    out = FaultScenario::SlowWarming;
    return true;
  }
  if (strcasecmp(s, "disc") == 0 || strcasecmp(s, "disconnected") == 0 ||
      strcasecmp(s, "nan") == 0) {
    out = FaultScenario::Disconnected;
    return true;
  }
  return false;
}

SimulatedSensor::SimulatedSensor(FridgeConfig& cfg) : cfg_(&cfg) {}

const char* SimulatedSensor::id() const {
  return cfg_ ? cfg_->id : "unknown";
}

uint32_t SimulatedSensor::hashId() const {
  uint32_t h = 2166136261u;
  if (cfg_ == nullptr) {
    return h;
  }
  for (const char* p = cfg_->id; *p; ++p) {
    h ^= static_cast<uint8_t>(*p);
    h *= 16777619u;
  }
  return h;
}

float SimulatedSensor::noise() {
  rng_ ^= rng_ << 13;
  rng_ ^= rng_ >> 17;
  rng_ ^= rng_ << 5;
  const float u = static_cast<float>(rng_ & 0x00FFFFFF) / static_cast<float>(0x00FFFFFF);
  return (u - 0.5f) * 0.16f;
}

void SimulatedSensor::begin() {
  resetSimulation();
  started_ = true;
}

void SimulatedSensor::resetSimulation() {
  const uint32_t h = hashId();
  rng_ = h ^ 0xA5A55A5Au;
  if (rng_ == 0) {
    rng_ = 1;
  }
  const float mid = 0.5f * (cfg_->nominal_min_c + cfg_->nominal_max_c);
  temp_c_ = mid + noise() * 0.5f;
  compressor_phase_ = static_cast<float>(h % 360) * kPi / 180.0f;
  compressor_period_s_ = 480.0f + static_cast<float>(h % 180);
  compressor_amp_c_ = (cfg_->type == FridgeType::Freezer) ? 0.7f : 0.45f;
  door_open_ = false;
  door_until_ms_ = 0;
  const uint32_t now = millis();
  last_read_ms_ = now;
}

void SimulatedSensor::triggerDoorOpen(uint32_t duration_ms) {
  door_open_ = true;
  door_until_ms_ = millis() + duration_ms;
}

void SimulatedSensor::setFaultScenario(FaultScenario scenario) {
  fault_ = scenario;
}

SensorReading SimulatedSensor::read() {
  if (!started_) {
    begin();
  }
  if (fault_ == FaultScenario::Disconnected) {
    SensorReading r;
    r.temp_c = NAN;
    r.status = SensorStatus::Disconnected;
    last_read_ms_ = millis();
    return r;
  }

  const uint32_t now = millis();
  float dt = (last_read_ms_ == 0 || now <= last_read_ms_)
                 ? 15.0f
                 : static_cast<float>(now - last_read_ms_) / 1000.0f;
  if (dt > 60.0f) {
    dt = 60.0f;
  }
  last_read_ms_ = now;

  const float mid = 0.5f * (cfg_->nominal_min_c + cfg_->nominal_max_c);
  compressor_phase_ += 2.0f * kPi * dt / compressor_period_s_;
  const float cycle = sinf(compressor_phase_) * compressor_amp_c_;
  float target = mid + cycle;

  if (fault_ == FaultScenario::SlowWarming) {
    target = cfg_->alarm_max_c + 4.0f;
  } else {
    // Door events are scheduled bank-wide by ProbeBank (triggerDoorOpen).
    if (door_open_) {
      if (now >= door_until_ms_) {
        door_open_ = false;
      } else {
        target += (cfg_->type == FridgeType::Freezer) ? 6.0f : 3.5f;
      }
    }
  }

  float tau = 40.0f;
  if (door_open_) {
    tau = 20.0f;
  }
  if (fault_ == FaultScenario::SlowWarming) {
    tau = 90.0f;
  }
  float a = dt / tau;
  if (a > 1.0f) {
    a = 1.0f;
  }
  temp_c_ += (target - temp_c_) * a + noise();

  SensorReading r;
  // Quantize like a DS18B20 at 12-bit resolution (0.0625 degC steps).
  r.temp_c = roundf(temp_c_ * 16.0f) / 16.0f;
  r.status = SensorStatus::Ok;
  return r;
}
