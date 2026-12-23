const pool = require("../db");
const { evaluateCondition } = require("./alerts");
const commands = require("./commands");

async function isConflictingRuleActive(rule, desiredState) {
  const siblings = await pool.query(
    `SELECT
       r.id, r.sensor_type, r.operator, r.threshold_value, r.hysteresis, r.action_is_on,
       s.temperature, s.humidity, s.soil_moisture, s.light_level
     FROM automation_rules r
     LEFT JOIN LATERAL (
       SELECT temperature, humidity, soil_moisture, light_level
       FROM sensor_data
       WHERE zone_id = r.zone_id
       ORDER BY recorded_at DESC, id DESC
       LIMIT 1
     ) s ON TRUE
     WHERE r.target_device_id = $1
       AND r.is_enabled = TRUE
       AND r.id <> $2`,
    [rule.target_device_id, rule.id]
  );

  for (const other of siblings.rows) {
    const raw = other[other.sensor_type];
    if (raw === null || raw === undefined) continue;
    const val = Number(raw);
    const threshold = Number(other.threshold_value);
    const hysteresis = Number(other.hysteresis || 0);
    if (!Number.isFinite(val) || !Number.isFinite(threshold)) continue;

    const otherTriggered = evaluateCondition(val, other.operator, threshold);
    let otherReleased = false;
    if (other.operator === "<" || other.operator === "<=") {
      otherReleased = val >= threshold + hysteresis;
    } else if (other.operator === ">" || other.operator === ">=") {
      otherReleased = val <= threshold - hysteresis;
    } else {
      otherReleased = !otherTriggered;
    }

    if (
      (otherTriggered || !otherReleased) &&
      Boolean(other.action_is_on) !== desiredState
    ) {
      return true;
    }
  }
  return false;
}

async function runAutomation(sensorRow) {
  if (!sensorRow || !sensorRow.zone_id) return;
  if (commands.isEmergencyHalted()) return;

  const result = await pool.query(
    `SELECT r.*, ds.is_on AS current_is_on
     FROM automation_rules r
     LEFT JOIN device_states ds ON ds.device_id = r.target_device_id
     WHERE r.zone_id = $1
       AND r.is_enabled = TRUE
     ORDER BY r.id ASC`,
    [sensorRow.zone_id]
  );

  const dispatchedDevices = new Set();

  for (const rule of result.rows) {
    if (dispatchedDevices.has(rule.target_device_id)) continue;

    const raw = sensorRow[rule.sensor_type];
    if (raw === null || raw === undefined) continue;

    const value = Number(raw);
    const threshold = Number(rule.threshold_value);
    const hysteresis = Number(rule.hysteresis || 0);
    if (!Number.isFinite(value) || !Number.isFinite(threshold)) continue;

    const triggered = evaluateCondition(value, rule.operator, threshold);
    let released = false;
    if (rule.operator === "<" || rule.operator === "<=") {
      released = value >= threshold + hysteresis;
    } else if (rule.operator === ">" || rule.operator === ">=") {
      released = value <= threshold - hysteresis;
    } else {
      released = !triggered;
    }

    const desired = triggered
      ? Boolean(rule.action_is_on)
      : released
      ? !Boolean(rule.action_is_on)
      : null;

    if (desired === null || rule.current_is_on === desired) {
      continue;
    }

    if (!triggered && released) {
      const conflict = await isConflictingRuleActive(rule, desired);
      if (conflict) {
        continue;
      }
    }

    try {
      await commands.sendCommand({
        deviceId: rule.target_device_id,
        isOn: desired,
        requestedBy: null,
      });
      dispatchedDevices.add(rule.target_device_id);
      console.log(
        `[AUTO] Rule #${rule.id} (${rule.name}) -> device ${rule.target_device_id} = ${desired}`
      );
    } catch (err) {
      console.warn(
        `[AUTO] Skip rule #${rule.id} (device ${rule.target_device_id}): ${err.message}`
      );
    }
  }
}

module.exports = {
  runAutomation,
};
