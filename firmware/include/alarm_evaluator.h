#pragma once

#include "config.h"
#include "sensor.h"

// Local evaluator for debugging only (serial table and the status field).
// Authoritative alerts are decided by the Worker.

enum class AlarmState : uint8_t {
  Ok = 0,
  Pending = 1,
  Alarm = 2,
  SensorFault = 3,
};

const char* alarmStateToStatus(AlarmState state, SensorStatus sensor);

struct AlarmResult {
  AlarmState state;
  bool changed;
};

class AlarmEvaluator {
 public:
  AlarmEvaluator();

  void reset(size_t index);
  void resetAll();

  AlarmResult evaluate(size_t index, const SensorReading& reading, uint32_t now_ms,
                       const RuntimeConfig& cfg);
  AlarmState state(size_t index) const;

 private:
  struct Channel {
    AlarmState state = AlarmState::Ok;
    uint32_t out_count = 0;
    uint32_t clear_count = 0;
    uint32_t fault_count = 0;
    uint32_t recover_count = 0;
    uint32_t first_out_ms = 0;
    uint32_t first_fault_ms = 0;
  };
  Channel ch_[FRIDGE_COUNT];
};
