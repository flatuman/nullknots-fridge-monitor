#include "settings.h"

#include "config.h"

#include <Preferences.h>
#include <cstring>
#include <cctype>

// Optional, gitignored compile-time defaults (see include/secrets.h.template).
// Only this translation unit includes it, so the key is not spread around.
#if __has_include("secrets.h")
#include "secrets.h"
#endif

#ifndef API_BASE_URL
#define API_BASE_URL DEFAULT_API_BASE_URL
#endif
#ifndef API_KEY
#ifdef API_TOKEN
#define API_KEY API_TOKEN
#else
#define API_KEY ""
#endif
#endif
#ifndef DEVICE_ID
#define DEVICE_ID DEFAULT_DEVICE_ID
#endif
#ifndef WIFI_SSID
#define WIFI_SSID ""
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD ""
#endif

static bool isPlaceholder(const char* v) {
  return v == nullptr || v[0] == '\0' || strstr(v, "YOUR_") == v ||
         strstr(v, "change-this") == v || strstr(v, "example") != nullptr;
}

const char* Settings::compiledWifiSsid() {
  return isPlaceholder(WIFI_SSID) ? "" : WIFI_SSID;
}

const char* Settings::compiledWifiPassword() {
  return isPlaceholder(WIFI_SSID) ? "" : WIFI_PASSWORD;
}

// Apply compiled defaults to NVS once per DEFAULTS_SEED_REV, so a fresh flash
// works without serial commands. Later changes (net on|off, portal) persist.
static void seedDefaultsOnce() {
  Preferences prefs;
  if (!prefs.begin("fridge", false)) {
    return;
  }
  const uint32_t rev = prefs.getUInt("seed_rev", 0);
  if (rev < static_cast<uint32_t>(DEFAULTS_SEED_REV)) {
    if (!isPlaceholder(DEVICE_ID)) {
      prefs.putString("device_id", DEVICE_ID);
    }
    if (!isPlaceholder(API_BASE_URL)) {
      prefs.putString("api_url", API_BASE_URL);
    }
    // Only accept a real key (the Worker issues 64 hex characters).
    if (!isPlaceholder(API_KEY) && strlen(API_KEY) >= 32) {
      prefs.putString("api_key", API_KEY);
    }
    prefs.putBool("net_en", DEFAULT_NET_ENABLED != 0);
    prefs.putUInt("seed_rev", static_cast<uint32_t>(DEFAULTS_SEED_REV));
    Serial.println(F("[settings] Compiled defaults applied to NVS."));
  }
  prefs.end();
}

void normalizeBaseUrl(char* url) {
  if (url == nullptr) {
    return;
  }
  // trim leading spaces
  char* start = url;
  while (*start && isspace(static_cast<unsigned char>(*start))) {
    ++start;
  }
  if (start != url) {
    memmove(url, start, strlen(start) + 1);
  }
  // trim trailing spaces and slashes
  size_t n = strlen(url);
  while (n > 0 && (isspace(static_cast<unsigned char>(url[n - 1])) || url[n - 1] == '/')) {
    url[--n] = '\0';
  }
}

void Settings::begin() {
  load();
}

void Settings::load() {
  seedDefaultsOnce();
  Preferences prefs;
  prefs.begin("fridge", true);
  String id = prefs.getString("device_id", DEVICE_ID);
  String url = prefs.getString("api_url", API_BASE_URL);
  String key = prefs.getString("api_key", "");
  net_enabled_ = prefs.getBool("net_en", DEFAULT_NET_ENABLED != 0);
  prefs.end();

  strncpy(device_id_, id.c_str(), sizeof(device_id_) - 1);
  device_id_[sizeof(device_id_) - 1] = '\0';
  strncpy(api_base_url_, url.c_str(), sizeof(api_base_url_) - 1);
  api_base_url_[sizeof(api_base_url_) - 1] = '\0';
  normalizeBaseUrl(api_base_url_);
  strncpy(api_key_, key.c_str(), sizeof(api_key_) - 1);
  api_key_[sizeof(api_key_) - 1] = '\0';
  if (device_id_[0] == '\0') {
    strncpy(device_id_, DEFAULT_DEVICE_ID, sizeof(device_id_) - 1);
  }
}

void Settings::saveCore() {
  Preferences prefs;
  prefs.begin("fridge", false);
  prefs.putString("device_id", device_id_);
  prefs.putString("api_url", api_base_url_);
  prefs.putString("api_key", api_key_);
  prefs.putBool("net_en", net_enabled_);
  prefs.end();
}

void Settings::setDeviceId(const char* v) {
  if (v == nullptr || v[0] == '\0') {
    return;
  }
  strncpy(device_id_, v, sizeof(device_id_) - 1);
  device_id_[sizeof(device_id_) - 1] = '\0';
  saveCore();
}

void Settings::setApiBaseUrl(const char* v) {
  if (v == nullptr) {
    return;
  }
  strncpy(api_base_url_, v, sizeof(api_base_url_) - 1);
  api_base_url_[sizeof(api_base_url_) - 1] = '\0';
  normalizeBaseUrl(api_base_url_);
  saveCore();
}

void Settings::setApiKey(const char* v) {
  if (v == nullptr) {
    return;
  }
  strncpy(api_key_, v, sizeof(api_key_) - 1);
  api_key_[sizeof(api_key_) - 1] = '\0';
  saveCore();
}

void Settings::setNetEnabled(bool v) {
  net_enabled_ = v;
  saveCore();
}

bool Settings::buildUrl(const char* path, char* out, size_t out_len) const {
  if (out == nullptr || out_len < 8 || api_base_url_[0] == '\0' || path == nullptr) {
    return false;
  }
  const int n = snprintf(out, out_len, "%s%s", api_base_url_, path);
  return n > 0 && static_cast<size_t>(n) < out_len;
}
