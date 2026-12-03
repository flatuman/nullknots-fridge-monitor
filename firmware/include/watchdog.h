#pragma once

#include <Arduino.h>

// ESP32 Task Watchdog (TWDT) for loopTask. A hang longer than WDT_TIMEOUT_S
// triggers a panic and a full hardware reset. Long but legitimate blocking
// steps (TLS, NTP, sensor conversion) call Watchdog::feed() between steps;
// the SoftAP portal (up to PORTAL_TIMEOUT_S) suspends it explicitly.
namespace Watchdog {
void begin(uint32_t timeout_s);
void feed();
void suspend();
void resume();

// Short name of esp_reset_reason() for this boot, e.g. "POWERON", "TASK_WDT".
const char* resetReason();
}  // namespace Watchdog
