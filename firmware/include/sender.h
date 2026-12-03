#pragma once

#include <Arduino.h>
#include "config.h"
#include "payload_builder.h"
#include "settings.h"

// Signed HTTPS sender + NTP + config GET + offline ring buffer.
// Does nothing while settings.netEnabled() is false.
// Samples are queued every sample_interval_ms and POSTed as one batch about
// every POST_INTERVAL_MS (sooner when the queue reaches OFFLINE_BATCH_MAX).

class HttpsSender {
 public:
  void begin(Settings* settings, RuntimeConfig* cfg);

  void loop(uint32_t now_ms);
  void enqueue(const SampleSnapshot& sample);

  bool timeSynced() const { return time_synced_; }
  bool wifiConnected() const;
  uint64_t epochMs() const;
  const char* lastError() const { return last_error_; }
  size_t queued() const;

  // Try NTP if Wi-Fi is up. Returns true when the clock is already valid.
  bool syncTime();

 private:
  bool flush();
  bool postBatch(const SampleSnapshot* samples, size_t count);
  bool fetchConfig();
  bool signedRequest(const char* method, const char* path, const char* body,
                     size_t body_len, int& http_code, char* resp, size_t resp_len);
  void setError(const char* msg);
  void tryReconnect(uint32_t now_ms);

  Settings* settings_ = nullptr;
  RuntimeConfig* cfg_ = nullptr;
  SampleSnapshot ring_[OFFLINE_RING_CAPACITY];
  size_t head_ = 0;
  size_t tail_ = 0;
  size_t count_ = 0;
  bool time_synced_ = false;
  uint32_t last_ntp_attempt_ms_ = 0;
  uint32_t last_config_fetch_ms_ = 0;
  uint32_t last_flush_ms_ = 0;     // last POST attempt
  uint32_t last_post_ok_ms_ = 0;   // last successful POST
  bool last_post_failed_ = false;
  bool refetch_config_ = false;
  uint32_t last_reconnect_ms_ = 0;
  char last_error_[96] = {0};
};
