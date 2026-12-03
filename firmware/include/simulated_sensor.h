#pragma once

#include "config.h"
#include "sensor.h"

enum class FaultScenario : uint8_t {
  None = 0,
  SlowWarming = 1,
  Disconnected = 2,
};

const char* faultScenarioName(FaultScenario s);
bool faultScenarioFromName(const char* s, FaultScenario& out);

class SimulatedSensor : public ITemperatureSensor {
 public:
  explicit SimulatedSensor(FridgeConfig& cfg);

  const char* id() const override;
  void begin() override;
  SensorReading read() override;

  void setFaultScenario(FaultScenario scenario);
  FaultScenario faultScenario() const { return fault_; }
  void resetSimulation();
  // Start a door-open warm spike now (scheduled by ProbeBank).
  void triggerDoorOpen(uint32_t duration_ms);

 private:
  float noise();
  uint32_t hashId() const;

  FridgeConfig* cfg_;
  float temp_c_ = 0;
  float compressor_phase_ = 0;
  float compressor_period_s_ = 540;
  float compressor_amp_c_ = 0.5f;
  bool door_open_ = false;
  uint32_t door_until_ms_ = 0;
  FaultScenario fault_ = FaultScenario::None;
  uint32_t rng_ = 1;
  uint32_t last_read_ms_ = 0;
  bool started_ = false;
};
