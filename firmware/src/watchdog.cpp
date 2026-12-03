#include "watchdog.h"

#include <esp_idf_version.h>
#include <esp_system.h>
#include <esp_task_wdt.h>

namespace {
bool g_subscribed = false;
}

namespace Watchdog {

void begin(uint32_t timeout_s) {
#if ESP_IDF_VERSION_MAJOR >= 5
  esp_task_wdt_config_t cfg = {};
  cfg.timeout_ms = timeout_s * 1000U;
  cfg.idle_core_mask = 0;  // watch loopTask only, not the idle tasks
  cfg.trigger_panic = true;
  // Arduino-ESP32 3.x may already have initialised the TWDT: reconfigure it.
  esp_err_t err = esp_task_wdt_reconfigure(&cfg);
  if (err == ESP_ERR_INVALID_STATE) {
    err = esp_task_wdt_init(&cfg);
  }
#else
  esp_err_t err = esp_task_wdt_init(timeout_s, true);
#endif
  if (err != ESP_OK) {
    Serial.printf("[wdt] init failed: %d\n", static_cast<int>(err));
  }
  resume();
  Serial.printf("[wdt] task watchdog armed: %lu s, panic reset on hang\n",
                static_cast<unsigned long>(timeout_s));
}

void feed() {
  if (g_subscribed) {
    esp_task_wdt_reset();
  }
}

void suspend() {
  if (g_subscribed && esp_task_wdt_delete(nullptr) == ESP_OK) {
    g_subscribed = false;
  }
}

void resume() {
  if (g_subscribed) {
    return;
  }
  const esp_err_t err = esp_task_wdt_add(nullptr);  // current task (loopTask)
  if (err == ESP_OK || err == ESP_ERR_INVALID_ARG) {  // INVALID_ARG: already added
    g_subscribed = true;
    esp_task_wdt_reset();
  }
}

const char* resetReason() {
  switch (esp_reset_reason()) {
    case ESP_RST_POWERON: return "POWERON";
    case ESP_RST_EXT: return "EXT_PIN";
    case ESP_RST_SW: return "SOFTWARE";
    case ESP_RST_PANIC: return "PANIC";
    case ESP_RST_INT_WDT: return "INT_WDT";
    case ESP_RST_TASK_WDT: return "TASK_WDT";
    case ESP_RST_WDT: return "OTHER_WDT";
    case ESP_RST_DEEPSLEEP: return "DEEPSLEEP";
    case ESP_RST_BROWNOUT: return "BROWNOUT";
    case ESP_RST_SDIO: return "SDIO";
    default: return "UNKNOWN";
  }
}

}  // namespace Watchdog
