#include "sender.h"

#include "ca_bundle.h"
#include "hmac_auth.h"
#include "watchdog.h"
#include "ota.h"

#include <ArduinoJson.h>

#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_wifi.h>
#include <esp_task_wdt.h>
#include <sys/time.h>
#include <ctime>
#include <cstring>

// Network steps are bounded (connect 8 s, TLS handshake 10 s, response 10 s)
// so each stays well under WDT_TIMEOUT_S; the WDT is fed between steps.
static void pauseWdt() { Watchdog::feed(); }
static void resumeWdt() { Watchdog::feed(); }

void HttpsSender::begin(Settings* settings, RuntimeConfig* cfg) {
  settings_ = settings;
  cfg_ = cfg;
  head_ = tail_ = count_ = 0;
  time_synced_ = false;
  last_error_[0] = '\0';
  if (settings_ == nullptr || !settings_->netEnabled()) {
    return;
  }
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.persistent(true);
  last_post_ok_ms_ = 0;
  last_post_failed_ = false;
  last_flush_ms_ = 0;
  last_config_fetch_ms_ = 0;
  last_ntp_attempt_ms_ = 0;

  // Prefer credentials stored by the SoftAP portal (WiFiManager); fall back to
  // the optional compile-time WIFI_SSID/WIFI_PASSWORD from secrets.h.
  wifi_config_t conf;
  memset(&conf, 0, sizeof(conf));
  const bool has_stored = esp_wifi_get_config(WIFI_IF_STA, &conf) == ESP_OK &&
                          conf.sta.ssid[0] != 0;
  const char* ssid = Settings::compiledWifiSsid();
  if (!has_stored && ssid[0] != '\0') {
    Serial.println(F("[net] Wi-Fi: using compiled credentials from secrets.h"));
    WiFi.begin(ssid, Settings::compiledWifiPassword());
  } else if (has_stored) {
    Serial.print(F("[net] Wi-Fi: using stored SSID \""));
    Serial.print(reinterpret_cast<const char*>(conf.sta.ssid));
    Serial.println(F("\""));
    WiFi.begin();
  } else {
    Serial.println(F("[net] Wi-Fi: no credentials (long-press BOOT or `portal`)"));
    WiFi.begin();
  }
}

bool HttpsSender::wifiConnected() const {
  return WiFi.status() == WL_CONNECTED;
}

size_t HttpsSender::queued() const { return count_; }

void HttpsSender::setError(const char* msg) {
  strncpy(last_error_, msg ? msg : "", sizeof(last_error_) - 1);
  last_error_[sizeof(last_error_) - 1] = '\0';
}

uint64_t HttpsSender::epochMs() const {
  if (!time_synced_) {
    return 0;
  }
  struct timeval tv;
  gettimeofday(&tv, nullptr);
  return static_cast<uint64_t>(tv.tv_sec) * 1000ULL +
         static_cast<uint64_t>(tv.tv_usec / 1000);
}

bool HttpsSender::syncTime() {
  if (time_synced_) {
    time_t now = time(nullptr);
    if (now > 1700000000) {
      return true;
    }
    time_synced_ = false;
  }
  if (!wifiConnected() || cfg_ == nullptr) {
    return false;
  }
  const char* ntp = cfg_->ntp_server[0] ? cfg_->ntp_server : DEFAULT_NTP_SERVER;
  configTime(0, 0, ntp, "time.cloudflare.com", "pool.ntp.org");
  for (int i = 0; i < 20; ++i) {
    delay(200);
    Watchdog::feed();
    if (time(nullptr) > 1700000000) {
      time_synced_ = true;
      setError("");
      Serial.print(F("[net] NTP synced, epoch="));
      Serial.println(static_cast<unsigned long>(time(nullptr)));
      return true;
    }
  }
  setError("ntp timeout");
  return false;
}

void HttpsSender::tryReconnect(uint32_t now_ms) {
  if (wifiConnected()) {
    return;
  }
  if (last_reconnect_ms_ != 0 && now_ms - last_reconnect_ms_ < 15000) {
    return;
  }
  last_reconnect_ms_ = now_ms;
  WiFi.reconnect();
  setError("wifi reconnect");
}

void HttpsSender::enqueue(const SampleSnapshot& sample) {
  if (!sample.time_synced || sample.ts_ms == 0) {
    return;  // never send samples without a valid UTC timestamp
  }
  if (count_ == OFFLINE_RING_CAPACITY) {
    tail_ = (tail_ + 1) % OFFLINE_RING_CAPACITY;
    count_--;
  }
  ring_[head_] = sample;
  head_ = (head_ + 1) % OFFLINE_RING_CAPACITY;
  count_++;
}

void HttpsSender::loop(uint32_t now_ms) {
  if (settings_ == nullptr || !settings_->netEnabled()) {
    return;
  }
  tryReconnect(now_ms);

  if (wifiConnected() && !time_synced_) {
    if (last_ntp_attempt_ms_ == 0 || now_ms - last_ntp_attempt_ms_ > 20000) {
      last_ntp_attempt_ms_ = now_ms;
      pauseWdt();
      syncTime();
      resumeWdt();
    }
  }

  if (wifiConnected() && time_synced_) {
    if (refetch_config_ || last_config_fetch_ms_ == 0 ||
        now_ms - last_config_fetch_ms_ >= CONFIG_FETCH_INTERVAL_MS) {
      refetch_config_ = false;
      last_config_fetch_ms_ = now_ms;
      pauseWdt();
      fetchConfig();
      resumeWdt();
    }
    // Batch cadence: first POST as soon as possible, then every
    // POST_INTERVAL_MS; drain a backlog quickly; back off after a failure.
    const bool due = last_post_ok_ms_ == 0 || now_ms - last_post_ok_ms_ >= POST_INTERVAL_MS;
    const bool backlog = count_ >= OFFLINE_BATCH_MAX;
    const uint32_t gap = last_post_failed_ ? POST_RETRY_MS : 2000;
    const bool can_try = last_flush_ms_ == 0 || now_ms - last_flush_ms_ >= gap;
    if (count_ > 0 && (due || backlog) && can_try) {
      last_flush_ms_ = now_ms;
      pauseWdt();
      const bool ok = flush();
      resumeWdt();
      last_post_failed_ = !ok;
      if (ok) {
        last_post_ok_ms_ = now_ms == 0 ? 1 : now_ms;
      }
    }
  }
}

bool HttpsSender::signedRequest(const char* method, const char* path, const char* body,
                                size_t body_len, int& http_code, char* resp, size_t resp_len) {
  http_code = 0;
  if (settings_ == nullptr || !settings_->netEnabled()) {
    setError("net off");
    return false;
  }
  if (!wifiConnected()) {
    setError("wifi down");
    return false;
  }
  if (!time_synced_) {
    setError("ntp pending");
    return false;
  }
  if (!settings_->hasApiKey() || !settings_->hasApiBaseUrl()) {
    setError("missing url/key");
    return false;
  }

  char url[192];
  if (!settings_->buildUrl(path, url, sizeof(url))) {
    setError("bad url");
    return false;
  }

  const uint32_t ts = static_cast<uint32_t>(time(nullptr));
  char nonce[33];
  randomNonceHex(nonce);
  char sig[65];
  if (!buildSignature(settings_->apiKey(), method, path, ts, nonce, body, body_len, sig)) {
    setError("sign fail");
    return false;
  }

  Watchdog::feed();
  WiFiClientSecure client;
  client.setCACert(CA_BUNDLE_PEM);
  // Never call setInsecure().
  client.setHandshakeTimeout(10);  // seconds; the default (120 s) would trip the WDT

  HTTPClient http;
  http.setConnectTimeout(8000);
  http.setTimeout(10000);
  if (!http.begin(client, url)) {
    setError("http.begin");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("X-Device-Id", settings_->deviceId());
  char ts_buf[16];
  snprintf(ts_buf, sizeof(ts_buf), "%lu", (unsigned long)ts);
  http.addHeader("X-Timestamp", ts_buf);
  http.addHeader("X-Nonce", nonce);
  http.addHeader("X-Signature", sig);

  if (strcmp(method, "GET") == 0) {
    http_code = http.GET();
  } else {
    http_code = http.POST(reinterpret_cast<uint8_t*>(const_cast<char*>(body ? body : "")),
                          body_len);
  }

  Watchdog::feed();
  if (resp != nullptr && resp_len > 0) {
    const String r = http.getString();
    strncpy(resp, r.c_str(), resp_len - 1);
    resp[resp_len - 1] = '\0';
  }
  http.end();

  // Never log the key or the signature.
  Serial.print(F("[net] "));
  Serial.print(method);
  Serial.print(' ');
  Serial.print(path);
  Serial.print(F(" -> "));
  Serial.print(http_code);
  if (http_code < 0) {
    Serial.print(F(" ("));
    Serial.print(HTTPClient::errorToString(http_code));
    Serial.print(')');
  }
  Serial.print(F(" body="));
  Serial.print(static_cast<unsigned>(body_len));
  Serial.println(F("B"));

  if (http_code >= 200 && http_code < 300) {
    setError("");
    return true;
  }
  char err[96];
  snprintf(err, sizeof(err), "http %d", http_code);
  setError(err);
  return false;
}

bool HttpsSender::fetchConfig() {
  int code = 0;
  char resp[3072];
  resp[0] = '\0';
  if (!signedRequest("GET", "/api/device/config", "", 0, code, resp, sizeof(resp))) {
    return false;
  }
  if (cfg_ == nullptr) {
    return false;
  }
  if (cfg_->applyRemoteJson(resp, strlen(resp))) {
    cfg_->saveCacheToNvs();
  }
  g_ota.offerFromConfigJson(resp);
  g_ota.onWorkerContact();
  return true;
}

bool HttpsSender::postBatch(const SampleSnapshot* samples, size_t n) {
  if (cfg_ == nullptr || settings_ == nullptr) {
    return false;
  }
  static char body[8192];  // 8 samples x 10 channels fits comfortably
  if (!PayloadBuilder::buildBatchJson(body, sizeof(body), settings_->deviceId(), samples, n,
                                      *cfg_)) {
    setError("batch json");
    return false;
  }
  int code = 0;
  char resp[256];
  resp[0] = '\0';
  const bool ok =
      signedRequest("POST", "/api/readings", body, strlen(body), code, resp, sizeof(resp));
  Serial.print(F("[net] batch samples="));
  Serial.print(static_cast<unsigned>(n));
  Serial.print(F(" resp="));
  Serial.println(resp);
  if (ok) {
    g_ota.onWorkerContact();
    // The Worker returns its config_version: re-fetch the config right away
    // when it changed (simulation mode, channels, thresholds...).
    JsonDocument rd;
    if (!deserializeJson(rd, resp) && rd["config_version"].is<uint32_t>() &&
        rd["config_version"].as<uint32_t>() != cfg_->config_version) {
      Serial.println(F("[net] config changed on the Worker; fetching it now"));
      refetch_config_ = true;
    }
  }
  if (!ok && (code == 400 || code == 413)) {
    // The Worker rejected the payload itself: retrying the same batch would
    // block the queue forever, so drop it (auth/replay/5xx/network errors
    // are kept and retried).
    Serial.println(F("[net] batch rejected as invalid; dropping it"));
    return true;
  }
  return ok;
}

bool HttpsSender::flush() {
  if (count_ == 0) {
    return true;
  }
  SampleSnapshot tmp[OFFLINE_BATCH_MAX];
  const size_t n = count_ < OFFLINE_BATCH_MAX ? count_ : OFFLINE_BATCH_MAX;
  for (size_t i = 0; i < n; ++i) {
    tmp[i] = ring_[(tail_ + i) % OFFLINE_RING_CAPACITY];
  }
  if (!postBatch(tmp, n)) {
    return false;
  }
  tail_ = (tail_ + n) % OFFLINE_RING_CAPACITY;
  count_ -= n;
  return true;
}
