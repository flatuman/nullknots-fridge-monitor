#include "ota.h"

#include "ca_bundle.h"
#include "config.h"
#include "hmac_auth.h"
#include "ota_pubkey.h"
#include "settings.h"
#include "watchdog.h"

#include "monocypher.h"
#include "monocypher-ed25519.h"

#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Update.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_system.h>
#include <esp_idf_version.h>
#include <mbedtls/sha256.h>
#include <Preferences.h>

#include <cstdio>
#include <cstring>

OtaClient g_ota;

namespace {

struct FwVer {
  int major = 0;
  int minor = 0;
  int patch = 0;
  bool dev = false;
  bool ok = false;
};

FwVer parseFw(const char* s) {
  FwVer v;
  if (s == nullptr || sscanf(s, "%d.%d.%d", &v.major, &v.minor, &v.patch) != 3) {
    return v;
  }
  if (v.major < 0 || v.minor < 0 || v.patch < 0) {
    return v;
  }
  v.dev = strstr(s, "-dev") != nullptr;
  v.ok = true;
  return v;
}

int cmpFw(const FwVer& a, const FwVer& b) {
  if (a.major != b.major) return a.major - b.major;
  if (a.minor != b.minor) return a.minor - b.minor;
  if (a.patch != b.patch) return a.patch - b.patch;
  if (a.dev == b.dev) return 0;
  return a.dev ? -1 : 1;
}

bool runningIsDev() { return strstr(FW_VERSION, "-dev") != nullptr; }

bool hexToBytes(const char* hex, uint8_t* out, size_t out_len) {
  if (hex == nullptr || strlen(hex) != out_len * 2) {
    return false;
  }
  for (size_t i = 0; i < out_len; i++) {
    unsigned int b = 0;
    if (sscanf(hex + i * 2, "%2x", &b) != 1) {
      return false;
    }
    out[i] = static_cast<uint8_t>(b);
  }
  return true;
}

void sha256Start(mbedtls_sha256_context* ctx) {
  mbedtls_sha256_init(ctx);
#if defined(MBEDTLS_SHA256_C)
#if ESP_IDF_VERSION_MAJOR >= 5
  mbedtls_sha256_starts(ctx, 0);
#else
  mbedtls_sha256_starts_ret(ctx, 0);
#endif
#endif
}

void sha256Update(mbedtls_sha256_context* ctx, const uint8_t* data, size_t len) {
#if ESP_IDF_VERSION_MAJOR >= 5
  mbedtls_sha256_update(ctx, data, len);
#else
  mbedtls_sha256_update_ret(ctx, data, len);
#endif
}

void sha256Finish(mbedtls_sha256_context* ctx, uint8_t out[32]) {
#if ESP_IDF_VERSION_MAJOR >= 5
  mbedtls_sha256_finish(ctx, out);
#else
  mbedtls_sha256_finish_ret(ctx, out);
#endif
  mbedtls_sha256_free(ctx);
}

}  // namespace

void OtaClient::loadPrefs() {
  Preferences p;
  if (!p.begin("fridge", true)) {
    return;
  }
  allow_dev_ = p.getUChar("ota_allow_dev", 0) != 0;
  pending_validate_ = p.getUChar("ota_pending", 0) != 0;
  p.end();
}

void OtaClient::saveAllowDev() {
  Preferences p;
  if (!p.begin("fridge", false)) {
    return;
  }
  p.putUChar("ota_allow_dev", allow_dev_ ? 1 : 0);
  p.end();
}

void OtaClient::setPending(bool pending) {
  pending_validate_ = pending;
  Preferences p;
  if (!p.begin("fridge", false)) {
    return;
  }
  p.putUChar("ota_pending", pending ? 1 : 0);
  p.end();
}

void OtaClient::begin(Settings* settings) {
  settings_ = settings;
  loadPrefs();
  contacted_ = false;
  attempted_this_boot_ = false;
  if (pending_validate_) {
    Serial.println(F("[ota] new image pending validation; must reach the Worker or it will roll back"));
  }
}

void OtaClient::setAllowDev(bool on) {
  allow_dev_ = on;
  saveAllowDev();
  Serial.print(F("[ota] allow-dev "));
  Serial.println(on ? "on" : "off");
}

void OtaClient::checkNow() {
  force_check_ = true;
  attempted_this_boot_ = false;
  Serial.println(F("[ota] will try an update check on the next loop"));
}

void OtaClient::offerFromConfigJson(const char* json) {
  if (json == nullptr) {
    return;
  }
  JsonDocument doc;
  if (deserializeJson(doc, json)) {
    return;
  }
  JsonVariantConst fw = doc["firmware"];
  if (fw.isNull() || !fw["version"].is<const char*>()) {
    offer_valid_ = false;
    return;
  }
  const char* ver = fw["version"].as<const char*>();
  const char* sha = fw["sha256"].is<const char*>() ? fw["sha256"].as<const char*>() : "";
  const char* sig = fw["signature"].is<const char*>() ? fw["signature"].as<const char*>() : "";
  if (!ver || ver[0] == '\0' || strlen(ver) >= sizeof(offer_version_) || strlen(sha) != 64 ||
      strlen(sig) != 128) {
    offer_valid_ = false;
    return;
  }
  strncpy(offer_version_, ver, sizeof(offer_version_) - 1);
  offer_version_[sizeof(offer_version_) - 1] = '\0';
  strncpy(offer_sha256_, sha, sizeof(offer_sha256_) - 1);
  offer_sha256_[sizeof(offer_sha256_) - 1] = '\0';
  strncpy(offer_signature_, sig, sizeof(offer_signature_) - 1);
  offer_signature_[sizeof(offer_signature_) - 1] = '\0';
  offer_size_ = fw["size"].is<uint32_t>() ? fw["size"].as<uint32_t>() : 0;
  auto_update_ = !fw["auto_update"].is<bool>() || fw["auto_update"].as<bool>();
  offer_valid_ = parseFw(offer_version_).ok;
}

void OtaClient::onWorkerContact() {
  contacted_ = true;
  if (pending_validate_) {
    setPending(false);
    Serial.println(F("[ota] Worker contact ok; new image marked valid"));
  }
}

bool OtaClient::isNewerThanRunning() const {
  const FwVer cur = parseFw(FW_VERSION);
  const FwVer av = parseFw(offer_version_);
  return cur.ok && av.ok && cmpFw(av, cur) > 0;
}

bool OtaClient::shouldAutoUpdate() const {
  if (!offer_valid_ || !isNewerThanRunning()) {
    return false;
  }
  if (!auto_update_) {
    return false;
  }
  if (runningIsDev() && !allow_dev_) {
    return false;
  }
  const FwVer av = parseFw(offer_version_);
  if (av.dev && !allow_dev_) {
    return false;
  }
  return true;
}

void OtaClient::printStatus() const {
  Serial.print(F("[ota] running="));
  Serial.print(FW_VERSION);
  Serial.print(F(" available="));
  Serial.print(offer_valid_ ? offer_version_ : "(none)");
  Serial.print(F(" auto="));
  Serial.print(auto_update_ ? "on" : "off");
  Serial.print(F(" allow-dev="));
  Serial.print(allow_dev_ ? "on" : "off");
  Serial.print(F(" pending-validate="));
  Serial.println(pending_validate_ ? "yes" : "no");
}

void OtaClient::rollbackIfNeeded(uint32_t now_ms) {
  if (!pending_validate_ || contacted_) {
    return;
  }
  if (now_ms < OTA_VALIDATE_TIMEOUT_MS) {
    return;
  }
  Serial.println(F("[ota] no Worker contact in time; rolling back"));
  setPending(false);
  if (Update.canRollBack()) {
    if (!Update.rollBack()) {
      Serial.println(F("[ota] rollback failed"));
      return;
    }
    delay(200);
    ESP.restart();
  } else {
    Serial.println(F("[ota] no previous slot to roll back to; staying on this image"));
  }
}

void OtaClient::loop(uint32_t now_ms) {
  rollbackIfNeeded(now_ms);
  if (pending_validate_) {
    return;  // do not start another update until this image is validated
  }
  if (settings_ == nullptr || !settings_->netEnabled() || WiFi.status() != WL_CONNECTED) {
    return;
  }
  const bool want = force_check_ ? (offer_valid_ && isNewerThanRunning()) : shouldAutoUpdate();
  if (!want || attempted_this_boot_) {
    return;
  }
  if (runningIsDev() && !allow_dev_ && !force_check_) {
    return;
  }
  attempted_this_boot_ = true;
  force_check_ = false;
  Serial.print(F("[ota] starting update to "));
  Serial.println(offer_version_);
  if (!performUpdate()) {
    Serial.println(F("[ota] update aborted"));
  }
}

bool OtaClient::performUpdate() {
  if (settings_ == nullptr || !settings_->hasApiKey() || !settings_->hasApiBaseUrl()) {
    Serial.println(F("[ota] missing url/key"));
    return false;
  }
  if (offer_size_ == 0 || offer_size_ > 1900000) {
    Serial.println(F("[ota] invalid size"));
    return false;
  }

  const char* path = "/api/device/firmware";
  char url[192];
  if (!settings_->buildUrl(path, url, sizeof(url))) {
    Serial.println(F("[ota] bad url"));
    return false;
  }

  const uint32_t ts = static_cast<uint32_t>(time(nullptr));
  if (ts < 1700000000) {
    Serial.println(F("[ota] clock not synced"));
    return false;
  }
  char nonce[33];
  randomNonceHex(nonce);
  char sig[65];
  if (!buildSignature(settings_->apiKey(), "GET", path, ts, nonce, "", 0, sig)) {
    Serial.println(F("[ota] sign fail"));
    return false;
  }

  Watchdog::feed();
  WiFiClientSecure client;
  client.setCACert(CA_BUNDLE_PEM);
  client.setHandshakeTimeout(10);

  HTTPClient http;
  http.setConnectTimeout(15000);
  http.setTimeout(60000);
  http.useHTTP10(true);  // avoid chunked responses that stall WiFiClientSecure reads
  client.setTimeout(60);
  if (!http.begin(client, url)) {
    Serial.println(F("[ota] http.begin failed"));
    return false;
  }
  http.addHeader("X-Device-Id", settings_->deviceId());
  char ts_buf[16];
  snprintf(ts_buf, sizeof(ts_buf), "%lu", (unsigned long)ts);
  http.addHeader("X-Timestamp", ts_buf);
  http.addHeader("X-Nonce", nonce);
  http.addHeader("X-Signature", sig);

  const int code = http.GET();
  Watchdog::feed();
  if (code != 200) {
    Serial.print(F("[ota] HTTP "));
    Serial.println(code);
    http.end();
    return false;
  }

  int len = http.getSize();
  if (len <= 0) {
    len = static_cast<int>(offer_size_);
  }
  if (len != static_cast<int>(offer_size_)) {
    Serial.println(F("[ota] size mismatch"));
    http.end();
    return false;
  }
  if (!Update.begin(static_cast<size_t>(len))) {
    Serial.print(F("[ota] Update.begin failed: "));
    Serial.println(Update.errorString());
    http.end();
    return false;
  }

  mbedtls_sha256_context sha;
  sha256Start(&sha);
  WiFiClient* stream = http.getStreamPtr();
  uint8_t buf[1024];
  int remaining = len;
  uint32_t idle_ms = 0;
  while (remaining > 0) {
    Watchdog::feed();
    if (stream->available() <= 0) {
      delay(50);
      idle_ms += 50;
      if (idle_ms > 60000) {
        Serial.print(F("[ota] download stalled, remaining="));
        Serial.println(remaining);
        Update.abort();
        http.end();
        return false;
      }
      continue;
    }
    idle_ms = 0;
    const int chunk = remaining > static_cast<int>(sizeof(buf)) ? static_cast<int>(sizeof(buf)) : remaining;
    const int n = stream->readBytes(buf, chunk);
    if (n <= 0) {
      Serial.print(F("[ota] download stalled, remaining="));
      Serial.println(remaining);
      Update.abort();
      http.end();
      return false;
    }
    if (Update.write(buf, static_cast<size_t>(n)) != static_cast<size_t>(n)) {
      Serial.println(F("[ota] flash write failed"));
      Update.abort();
      http.end();
      return false;
    }
    sha256Update(&sha, buf, static_cast<size_t>(n));
    remaining -= n;
  }
  http.end();

  uint8_t digest[32];
  sha256Finish(&sha, digest);
  uint8_t expected[32];
  uint8_t signature[64];
  if (!hexToBytes(offer_sha256_, expected, 32) || !hexToBytes(offer_signature_, signature, 64)) {
    Serial.println(F("[ota] bad hash/signature encoding"));
    Update.abort();
    return false;
  }
  if (memcmp(digest, expected, 32) != 0) {
    Serial.println(F("[ota] SHA-256 mismatch; aborting"));
    Update.abort();
    return false;
  }
  if (crypto_ed25519_check(signature, OTA_PUBLIC_KEY, digest, 32) != 0) {
    Serial.println(F("[ota] signature invalid; aborting"));
    Update.abort();
    return false;
  }

  setPending(true);
  if (!Update.end(true)) {
    Serial.print(F("[ota] Update.end failed: "));
    Serial.println(Update.errorString());
    setPending(false);
    return false;
  }
  Serial.println(F("[ota] image written and verified; rebooting"));
  delay(300);
  ESP.restart();
  return true;
}
