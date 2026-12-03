#pragma once

#include <Arduino.h>

// AC mains presence, RMS voltage and frequency from a ZMPT101B module on
// PIN_AC_SENSE (ADC1). Samples for AC_SAMPLE_WINDOW_MS, removes the DC bias,
// computes the RMS and estimates frequency from interpolated rising
// zero-crossings. Optional UPS battery voltage on PIN_UPS_BATT.
struct AcReading {
  bool valid = false;       // false when the monitor is disabled
  float voltage_v = NAN;    // mains RMS volts
  float frequency_hz = NAN; // mains frequency (NAN if not measurable)
  bool ok = false;          // voltage in [AC_MIN_OK_V, AC_MAX_OK_V]
  float ups_batt_v = NAN;   // NAN when not fitted
};

class AcMonitor {
 public:
  void begin();
  AcReading sample(bool enabled, bool simulated);

 private:
  void measure(float& rms_mv, float& hz);
  float upsBatteryV();
  uint32_t rng_ = 0x1234567u;
};
