#pragma once

#include <Arduino.h>

// Persistent settings in NVS (Preferences). Wi-Fi credentials are also stored
// by WiFiManager in its own namespace; this holds device_id, Worker URL,
// API key, the network-enable flag, and the remote config cache.

class Settings {
 public:
  void begin();

  const char* deviceId() const { return device_id_; }
  const char* apiBaseUrl() const { return api_base_url_; }
  const char* apiKey() const { return api_key_; }
  bool netEnabled() const { return net_enabled_; }

  void setDeviceId(const char* v);
  void setApiBaseUrl(const char* v);
  void setApiKey(const char* v);
  void setNetEnabled(bool v);

  // Compile-time Wi-Fi fallback from include/secrets.h (WIFI_SSID /
  // WIFI_PASSWORD). Empty strings when not provided. Used only if no Wi-Fi
  // credentials have been stored by the SoftAP portal.
  static const char* compiledWifiSsid();
  static const char* compiledWifiPassword();

  // Full URL: base (no trailing slash) + path (with leading slash).
  bool buildUrl(const char* path, char* out, size_t out_len) const;

  bool hasApiKey() const { return api_key_[0] != '\0'; }
  bool hasApiBaseUrl() const { return api_base_url_[0] != '\0'; }

 private:
  void load();
  void saveCore();

  char device_id_[32] = {0};
  char api_base_url_[128] = {0};
  char api_key_[80] = {0};
  bool net_enabled_ = false;
};

// Normalize the base URL (strip spaces and a trailing slash).
void normalizeBaseUrl(char* url);
