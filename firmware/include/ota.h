#pragma once

#include <Arduino.h>
#include <cstddef>
#include <cstdint>

class Settings;

// Over-the-air firmware updates. Official images are signed with Ed25519
// (signature is over the raw 32-byte SHA-256 of the .bin). The image is
// written to the inactive OTA slot and is only marked valid after the new
// build contacts the Worker; otherwise it rolls back. The task watchdog
// stays armed and is fed during the download.
class OtaClient {
 public:
  void begin(Settings* settings);
  void offerFromConfigJson(const char* json);
  void onWorkerContact();
  void loop(uint32_t now_ms);
  void printStatus() const;
  void setAllowDev(bool on);
  bool allowDev() const { return allow_dev_; }
  // Explicit serial check: may update even when the running build is -dev.
  void checkNow();

 private:
  bool shouldAutoUpdate() const;
  bool isNewerThanRunning() const;
  bool performUpdate();
  void loadPrefs();
  void saveAllowDev();
  void setPending(bool pending);
  void rollbackIfNeeded(uint32_t now_ms);

  bool allow_dev_ = false;
  bool pending_validate_ = false;
  bool offer_valid_ = false;
  bool auto_update_ = false;
  bool attempted_this_boot_ = false;
  bool force_check_ = false;
  bool contacted_ = false;
  char offer_version_[24] = {0};
  char offer_sha256_[65] = {0};
  char offer_signature_[129] = {0};
  uint32_t offer_size_ = 0;
  Settings* settings_ = nullptr;
};

extern OtaClient g_ota;
