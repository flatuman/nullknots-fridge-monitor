#pragma once

#include <Arduino.h>
#include <cmath>

enum class SensorStatus : uint8_t {
  Ok = 0,
  Disconnected = 1,
  Fault = 2,
};

struct SensorReading {
  float temp_c;  // NAN if the reading is invalid
  SensorStatus status;
};

class ITemperatureSensor {
 public:
  virtual ~ITemperatureSensor() = default;
  virtual const char* id() const = 0;
  virtual void begin() = 0;
  virtual SensorReading read() = 0;
};

inline bool readingIsValid(const SensorReading& r) {
  return r.status == SensorStatus::Ok && !isnan(r.temp_c) && !isinf(r.temp_c);
}
