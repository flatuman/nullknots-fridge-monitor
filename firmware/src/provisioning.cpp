#include "provisioning.h"

#include "config.h"
#include "watchdog.h"

#include <WiFi.h>
#include <WiFiManager.h>
#include <cstring>

void Provisioning::begin(Settings* settings) {
  settings_ = settings;
  pinMode(BOOT_BUTTON_PIN, INPUT_PULLUP);
  press_started_ms_ = 0;
  press_fired_ = false;
  wifi_down_since_ms_ = 0;
}

void Provisioning::openPortal() {
  if (settings_ == nullptr) {
    return;
  }
  Watchdog::suspend();  // the portal may block for PORTAL_TIMEOUT_S
  Serial.println(F("[portal] Opening configuration SoftAP..."));
  Serial.print(F("[portal] SSID="));
  Serial.print(PORTAL_AP_SSID);
  Serial.print(F("  (password is in the README)"));
  Serial.println();

  WiFiManager wm;
  wm.setDebugOutput(false);
  wm.setConfigPortalTimeout(PORTAL_TIMEOUT_S);
  wm.setTitle("Fridge monitor");
  wm.setHostname("fridge-monitor");

  char id_buf[32];
  char url_buf[128];
  char key_buf[80];
  char net_buf[8];
  strncpy(id_buf, settings_->deviceId(), sizeof(id_buf) - 1);
  id_buf[sizeof(id_buf) - 1] = '\0';
  strncpy(url_buf, settings_->apiBaseUrl(), sizeof(url_buf) - 1);
  url_buf[sizeof(url_buf) - 1] = '\0';
  // Do not pre-fill the API key in the form (do not expose it in HTML).
  key_buf[0] = '\0';
  snprintf(net_buf, sizeof(net_buf), "%s", settings_->netEnabled() ? "1" : "0");

  WiFiManagerParameter p_id("device_id", "Device ID", id_buf, 31);
  WiFiManagerParameter p_url("api_url", "Worker URL (https://...)", url_buf, 127);
  WiFiManagerParameter p_key("api_key", "HMAC API key (leave blank to keep current)", key_buf, 79);
  WiFiManagerParameter p_net("net_en", "Network enabled 0/1 (leave 0 until the Worker exists)", net_buf, 7);
  wm.addParameter(&p_id);
  wm.addParameter(&p_url);
  wm.addParameter(&p_key);
  wm.addParameter(&p_net);

  const bool ok = wm.startConfigPortal(PORTAL_AP_SSID, PORTAL_AP_PASSWORD);
  settings_->setDeviceId(p_id.getValue());
  settings_->setApiBaseUrl(p_url.getValue());
  if (p_key.getValue() != nullptr && p_key.getValue()[0] != '\0') {
    settings_->setApiKey(p_key.getValue());
  }
  const char* nv = p_net.getValue();
  if (nv != nullptr && nv[0] == '1') {
    settings_->setNetEnabled(true);
  } else if (nv != nullptr && nv[0] == '0') {
    settings_->setNetEnabled(false);
  }

  WiFi.mode(WIFI_STA);
  if (settings_->netEnabled()) {
    WiFi.setAutoReconnect(true);
    WiFi.begin();
  } else {
    WiFi.disconnect(false, false);
  }

  Serial.print(F("[portal] Done (ok="));
  Serial.print(ok ? "yes" : "no/timeout");
  Serial.print(F(" net="));
  Serial.print(settings_->netEnabled() ? "on" : "off");
  Serial.println(F(")"));
  Watchdog::resume();
}

void Provisioning::loop(uint32_t now_ms, bool net_enabled, bool wifi_connected) {
  const bool pressed = digitalRead(BOOT_BUTTON_PIN) == LOW;
  if (pressed) {
    if (press_started_ms_ == 0) {
      press_started_ms_ = now_ms == 0 ? 1 : now_ms;
    } else if (!press_fired_ && (now_ms - press_started_ms_) >= BOOT_LONG_PRESS_MS) {
      press_fired_ = true;
      openPortal();
    }
  } else {
    press_started_ms_ = 0;
    press_fired_ = false;
  }

  if (net_enabled && PORTAL_ON_WIFI_FAIL_MINUTES > 0) {
    if (!wifi_connected) {
      if (wifi_down_since_ms_ == 0) {
        wifi_down_since_ms_ = now_ms == 0 ? 1 : now_ms;
      } else if ((now_ms - wifi_down_since_ms_) >=
                 (static_cast<uint32_t>(PORTAL_ON_WIFI_FAIL_MINUTES) * 60000UL)) {
        wifi_down_since_ms_ = now_ms;
        openPortal();
      }
    } else {
      wifi_down_since_ms_ = 0;
    }
  }
}
