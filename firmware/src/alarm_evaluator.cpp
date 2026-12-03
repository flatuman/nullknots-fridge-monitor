#include "alarm_evaluator.h"

const char* alarmStateToStatus(AlarmState state, SensorStatus sensor) {
  switch (state) {
    case AlarmState::Pending:
      return "pending";
    case AlarmState::Alarm:
      return "alarm";
    case AlarmState::SensorFault:
      return (sensor == SensorStatus::Disconnected) ? "disconnected" : "fault";
    case AlarmState::Ok:
    default:
      return "ok";
  }
}

AlarmEvaluator::AlarmEvaluator() { resetAll(); }

void AlarmEvaluator::reset(size_t index) {
  if (index >= FRIDGE_COUNT) {
    return;
  }
  ch_[index] = Channel{};
}

void AlarmEvaluator::resetAll() {
  for (size_t i = 0; i < FRIDGE_COUNT; ++i) {
    reset(i);
  }
}

AlarmState AlarmEvaluator::state(size_t index) const {
  return index < FRIDGE_COUNT ? ch_[index].state : AlarmState::Ok;
}

static bool inBand(float v, float lo, float hi) { return v >= lo && v <= hi; }

AlarmResult AlarmEvaluator::evaluate(size_t index, const SensorReading& reading, uint32_t now_ms,
                                     const RuntimeConfig& cfg) {
  AlarmResult result;
  result.state = AlarmState::Ok;
  result.changed = false;
  if (index >= FRIDGE_COUNT) {
    return result;
  }

  Channel& c = ch_[index];
  const AlarmState before = c.state;
  const FridgeConfig& f = cfg.fridgeAt(index);
  const bool valid = readingIsValid(reading);
  const uint32_t persist_n = cfg.alarm_persist_samples == 0 ? 1 : cfg.alarm_persist_samples;
  const uint32_t persist_ms = cfg.alarm_persist_ms;
  const uint32_t clear_n = cfg.alarm_clear_samples == 0 ? 1 : cfg.alarm_clear_samples;

  auto persisted = [&](uint32_t count, uint32_t first_ms) {
    if (count >= persist_n) {
      return true;
    }
    if (first_ms != 0 && persist_ms > 0 && (now_ms - first_ms) >= persist_ms) {
      return true;
    }
    return false;
  };

  if (c.state == AlarmState::Alarm) {
    // An invalid reading does not clear a temperature alarm.
    if (!valid) {
      c.clear_count = 0;
    } else if (inBand(reading.temp_c, f.clear_min_c, f.clear_max_c)) {
      c.clear_count++;
      if (c.clear_count >= clear_n) {
        c = Channel{};
        c.state = AlarmState::Ok;
      }
    } else {
      c.clear_count = 0;
    }
  } else if (c.state == AlarmState::SensorFault) {
    // A valid temperature does not clear a sensor fault without recovery persistence.
    if (!valid) {
      c.recover_count = 0;
    } else {
      c.recover_count++;
      if (c.recover_count >= clear_n) {
        c = Channel{};
        c.state = AlarmState::Ok;
        // Re-evaluate the now-valid temperature in this same sample.
        return evaluate(index, reading, now_ms, cfg);
      }
    }
  } else if (!valid) {
    // Pending / Ok + invalid probe reading.
    if (c.state != AlarmState::Pending || c.fault_count == 0) {
      // If we were in temperature pending, do not clear it; switch to probe pending
      // without wiping all context; the probe fault has its own counter.
      c.fault_count = 1;
      c.first_fault_ms = now_ms;
      c.state = AlarmState::Pending;
    } else {
      c.fault_count++;
    }
    c.clear_count = 0;
    if (persisted(c.fault_count, c.first_fault_ms)) {
      c.state = AlarmState::SensorFault;
    }
  } else {
    const bool out = !inBand(reading.temp_c, f.alarm_min_c, f.alarm_max_c);
    if (!out) {
      // Inside the alarm band: cancel a temperature pending state.
      if (c.state == AlarmState::Pending) {
        c = Channel{};
        c.state = AlarmState::Ok;
      } else {
        c.state = AlarmState::Ok;
        c.out_count = 0;
        c.first_out_ms = 0;
      }
    } else {
      if (c.state != AlarmState::Pending || c.out_count == 0) {
        c.out_count = 1;
        c.first_out_ms = now_ms;
        c.state = AlarmState::Pending;
        c.fault_count = 0;
      } else {
        c.out_count++;
      }
      if (persisted(c.out_count, c.first_out_ms)) {
        c.state = AlarmState::Alarm;
        c.clear_count = 0;
      }
    }
  }

  result.state = c.state;
  result.changed = (c.state != before);
  return result;
}
