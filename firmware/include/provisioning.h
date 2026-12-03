#pragma once

#include <Arduino.h>
#include "settings.h"

// Password-protected SoftAP captive portal (WiFiManager).
// Opens only on a long press of BOOT/GPIO0 (~5 s) or, if
// PORTAL_ON_WIFI_FAIL_MINUTES > 0 and the network is enabled, after N
// minutes without connecting. It shuts down once the device has saved
// settings and connected.

class Provisioning {
 public:
  void begin(Settings* settings);
  // Call often from loop (button + optional timeout).
  void loop(uint32_t now_ms, bool net_enabled, bool wifi_connected);
  void openPortal();

 private:
  Settings* settings_ = nullptr;
  uint32_t press_started_ms_ = 0;
  bool press_fired_ = false;
  uint32_t wifi_down_since_ms_ = 0;
};
