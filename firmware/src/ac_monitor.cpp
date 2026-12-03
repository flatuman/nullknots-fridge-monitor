#include "ac_monitor.h"

#include <cmath>

#include "config.h"
#include "watchdog.h"

// ~2 kHz over 200 ms ≈ 400 samples; 512 leaves headroom.
static const uint16_t AC_MAX_SAMPLES = 512;

void AcMonitor::begin() {
  analogReadResolution(12);
  analogSetPinAttenuation(PIN_AC_SENSE, ADC_11db);  // full 0..3.1 V range
#if UPS_BATT_ENABLED
  analogSetPinAttenuation(PIN_UPS_BATT, ADC_11db);
#endif
}

void AcMonitor::measure(float& rms_mv, float& hz) {
  rms_mv = NAN;
  hz = NAN;
  uint16_t buf[AC_MAX_SAMPLES];
  const uint32_t t0 = micros();
  uint16_t n = 0;
  while (n < AC_MAX_SAMPLES && (micros() - t0) < static_cast<uint32_t>(AC_SAMPLE_WINDOW_MS) * 1000UL) {
    const int mv = analogReadMilliVolts(PIN_AC_SENSE);
    buf[n++] = static_cast<uint16_t>(mv < 0 ? 0 : mv);
    delayMicroseconds(400);
  }
  const uint32_t elapsed_us = micros() - t0;
  Watchdog::feed();
  if (n < 50 || elapsed_us < 1000) {
    return;
  }
  double sum = 0;
  for (uint16_t i = 0; i < n; ++i) {
    sum += buf[i];
  }
  const double mean = sum / n;
  double sum_sq = 0;
  for (uint16_t i = 0; i < n; ++i) {
    const double d = static_cast<double>(buf[i]) - mean;
    sum_sq += d * d;
  }
  const double var = sum_sq / n;
  rms_mv = var > 0 ? static_cast<float>(sqrt(var)) : 0.0f;

  // Frequency from interpolated rising zero-crossings of the AC-coupled signal.
  // Ignore tiny residual noise (empty socket / unconnected pin).
  if (rms_mv < 15.0f) {
    return;
  }
  const double dt_s = static_cast<double>(elapsed_us) / 1e6 / n;
  double first_t = 0;
  double last_t = 0;
  uint32_t crossings = 0;
  double prev = static_cast<double>(buf[0]) - mean;
  for (uint16_t i = 1; i < n; ++i) {
    const double cur = static_cast<double>(buf[i]) - mean;
    if (prev <= 0.0 && cur > 0.0) {
      const double denom = cur - prev;
      const double frac = denom != 0.0 ? (-prev / denom) : 0.0;
      const double t = (static_cast<double>(i - 1) + frac) * dt_s;
      if (crossings == 0) {
        first_t = t;
      } else {
        last_t = t;
      }
      ++crossings;
    }
    prev = cur;
  }
  if (crossings >= 3 && last_t > first_t) {
    const float f = static_cast<float>(static_cast<double>(crossings - 1) / (last_t - first_t));
    if (f >= 20.0f && f <= 80.0f) {
      hz = f;
    }
  }
}

float AcMonitor::upsBatteryV() {
#if UPS_BATT_ENABLED
  uint32_t acc = 0;
  for (int i = 0; i < 16; ++i) {
    acc += analogReadMilliVolts(PIN_UPS_BATT);
  }
  return (acc / 16.0f) / 1000.0f * UPS_DIVIDER_RATIO;
#else
  return NAN;
#endif
}

AcReading AcMonitor::sample(bool enabled, bool simulated) {
  AcReading r;
  if (!enabled) {
    return r;
  }
  r.valid = true;
  if (simulated) {
    rng_ = rng_ * 1664525u + 1013904223u;
    r.voltage_v = 230.0f + (static_cast<float>((rng_ >> 8) & 0xFFFF) / 65535.0f - 0.5f) * 6.0f;
    rng_ = rng_ * 1664525u + 1013904223u;
    r.frequency_hz = AC_NOM_HZ + (static_cast<float>((rng_ >> 8) & 0xFFFF) / 65535.0f - 0.5f) * 0.3f;
    r.ok = true;
    return r;
  }
  float rms_mv = NAN;
  float hz = NAN;
  measure(rms_mv, hz);
  r.voltage_v = std::isnan(rms_mv) ? NAN : rms_mv * AC_CAL_V_PER_MV;
  r.frequency_hz = hz;
  r.ok = !std::isnan(r.voltage_v) && r.voltage_v >= AC_MIN_OK_V && r.voltage_v <= AC_MAX_OK_V;
  r.ups_batt_v = upsBatteryV();
  return r;
}
