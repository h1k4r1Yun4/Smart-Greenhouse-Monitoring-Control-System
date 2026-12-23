const pool = require("../db");
const config = require("../config");
const mqtt = require("../hardware/mqtt");

const ACTUATOR_TYPES = ["pump", "fan", "light"];
let telemetryIntervalSeconds = 5;
let emergencyHalted = false;

function isEmergencyHalted() {
  return emergencyHalted;
}

function rearmSystem() {
  emergencyHalted = false;
  return { emergency_halted: false };
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function getTelemetryIntervalSeconds() {
  return telemetryIntervalSeconds;
}

async function setTelemetryIntervalSeconds(seconds) {
  const value = Number(seconds);
  if (!Number.isInteger(value) || value < 1 || value > 60) {
    throw httpError(400, "Chu kỳ phải là số nguyên từ 1 đến 60 giây");
  }
  await mqtt.publishInterval(value);
  telemetryIntervalSeconds = value;
  return telemetryIntervalSeconds;
}

async function sendCommand({ deviceId, isOn, requestedBy = null, force = false }) {
  if (!mqtt.isConnected()) {
    throw httpError(503, "Backend chưa kết nối HiveMQ");
  }

  if (emergencyHalted && Boolean(isOn)) {
    throw httpError(
      423,
      "Hệ thống đang ở trạng thái Dừng khẩn cấp (E-Stop). Hãy Khôi phục (Re-arm) trước khi bật thiết bị."
    );
  }

  const deviceResult = await pool.query(
    `SELECT
       d.id, d.device_code, d.device_type, d.is_active,
       a.node_id, n.device_code AS node_code, n.device_type AS node_type, n.is_active AS node_active
     FROM devices d
     LEFT JOIN device_node_assignments a ON a.device_id = d.id
     LEFT JOIN devices n ON n.id = a.node_id
     WHERE d.id = $1`,
    [deviceId]
  );

  if (!deviceResult.rows.length) {
    throw httpError(404, "Không tìm thấy thiết bị");
  }

  const dev = deviceResult.rows[0];
  if (!ACTUATOR_TYPES.includes(dev.device_type) || !dev.is_active) {
    throw httpError(400, "Thiết bị không phải thiết bị chấp hành đang hoạt động");
  }

  if (
    !dev.node_id ||
    !dev.node_active ||
    !["esp8266", "esp32"].includes(dev.node_type)
  ) {
    throw httpError(409, "Thiết bị chưa được gán ESP điều khiển hoặc ESP đang tắt");
  }

  const ackTimeoutSeconds =
    dev.device_type === "pump"
      ? Math.max(
          config.commandAckTimeoutSeconds,
          Math.min(120, telemetryIntervalSeconds + 15)
        )
      : config.commandAckTimeoutSeconds;

  if (force) {
    await pool.query(
      `UPDATE device_commands
       SET status = 'failed',
           error_message = 'Bị hủy bởi lệnh Dừng khẩn cấp (E-Stop)',
           lease_expires_at = NULL
       WHERE device_id = $1
         AND status IN ('pending', 'processing', 'published')`,
      [dev.id]
    );
  }

  let commandRow;
  try {
    const inserted = await pool.query(
      `INSERT INTO device_commands (
         device_id, requested_by, requested_is_on, target_node_id, target_node_code,
         status, attempt_count, published_at, lease_expires_at
       )
       VALUES (
         $1, $2, $3, $4, $5,
         'published', 1, NOW(), NOW() + ($6::integer * INTERVAL '1 second')
       )
       RETURNING *`,
      [
        dev.id,
        requestedBy,
        Boolean(isOn),
        dev.node_id,
        dev.node_code,
        ackTimeoutSeconds,
      ]
    );
    commandRow = inserted.rows[0];
  } catch (err) {
    if (err.code === "23505") {
      throw httpError(409, "Thiết bị đang có lệnh chưa hoàn tất");
    }
    throw err;
  }

  try {
    await mqtt.publishCommand(dev.node_code, {
      schema_version: 1,
      command_id: String(commandRow.id),
      attempt_count: commandRow.attempt_count,
      device_code: dev.device_code,
      action: "set_power",
      is_on: Boolean(isOn),
    });
  } catch (err) {
    await pool
      .query(
        `UPDATE device_commands
         SET status = 'failed',
             error_message = $2,
             lease_expires_at = NULL
         WHERE id = $1`,
        [commandRow.id, String(err.message || "MQTT publish error").slice(0, 500)]
      )
      .catch((dbErr) => console.error("[CMD] Mark failed error:", dbErr.message));
    throw httpError(err.status || 502, err.message || "Không thể gửi lệnh lên HiveMQ");
  }

  return {
    ...commandRow,
    device_code: dev.device_code,
  };
}

async function handleAck(nodeCode, ack) {
  if (
    !ack ||
    typeof ack !== "object" ||
    ack.schema_version !== 1 ||
    typeof ack.command_id !== "string" ||
    !/^[1-9]\d*$/.test(ack.command_id) ||
    !Number.isSafeInteger(ack.attempt_count) ||
    ack.attempt_count < 1 ||
    typeof ack.device_code !== "string" ||
    typeof ack.success !== "boolean" ||
    typeof ack.reported_is_on !== "boolean"
  ) {
    return;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const found = await client.query(
      `SELECT c.*, d.device_code
       FROM device_commands c
       JOIN devices d ON d.id = c.device_id
       WHERE c.id = $1
       FOR UPDATE OF c`,
      [ack.command_id]
    );

    const cmd = found.rows[0];
    if (
      !cmd ||
      cmd.status !== "published" ||
      cmd.target_node_code !== nodeCode ||
      cmd.device_code !== ack.device_code ||
      cmd.attempt_count !== ack.attempt_count
    ) {
      await client.query("ROLLBACK");
      return;
    }

    if (ack.success && ack.reported_is_on === cmd.requested_is_on) {
      await client.query(
        `UPDATE device_commands
         SET status = 'acknowledged',
             acknowledged_at = NOW(),
             lease_expires_at = NULL
         WHERE id = $1`,
        [cmd.id]
      );

      await client.query(
        `INSERT INTO device_states (device_id, is_on, source, updated_at)
         VALUES ($1, $2, 'device', NOW())
         ON CONFLICT (device_id) DO UPDATE SET
           is_on = EXCLUDED.is_on,
           source = 'device',
           updated_at = NOW()`,
        [cmd.device_id, ack.reported_is_on]
      );
      console.log(`[CMD] ACK ok id=${cmd.id} ${cmd.device_code}=${ack.reported_is_on}`);
    } else {
      await client.query(
        `UPDATE device_commands
         SET status = 'failed',
             error_message = 'ESP báo lỗi thực thi lệnh',
             lease_expires_at = NULL
         WHERE id = $1`,
        [cmd.id]
      );
      console.warn(`[CMD] ACK failed id=${cmd.id} ${cmd.device_code}`);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function handleState(nodeCode, state) {
  if (
    !state ||
    typeof state !== "object" ||
    state.schema_version !== 1 ||
    typeof state.device_code !== "string" ||
    typeof state.is_on !== "boolean"
  ) {
    return;
  }

  const found = await pool.query(
    `SELECT d.id
     FROM devices d
     JOIN device_node_assignments a ON a.device_id = d.id
     JOIN devices n ON n.id = a.node_id
     WHERE d.device_code = $1
       AND d.device_type IN ('pump', 'fan', 'light')
       AND n.device_code = $2`,
    [state.device_code, nodeCode]
  );

  if (!found.rows.length) return;

  const hasValidObservedAt =
    typeof state.observed_at === "string" &&
    /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(state.observed_at) &&
    Number.isFinite(Date.parse(state.observed_at));

  if (hasValidObservedAt) {
    await pool.query(
      `INSERT INTO device_states (device_id, is_on, source, updated_at)
       VALUES ($1, $2, 'device', $3::timestamptz)
       ON CONFLICT (device_id) DO UPDATE SET
         is_on = EXCLUDED.is_on,
         source = 'device',
         updated_at = EXCLUDED.updated_at
       WHERE device_states.updated_at IS NULL
          OR EXCLUDED.updated_at >= device_states.updated_at`,
      [found.rows[0].id, state.is_on, state.observed_at]
    );
  } else {
    await pool.query(
      `INSERT INTO device_states (device_id, is_on, source, updated_at)
       VALUES ($1, $2, 'device', NOW())
       ON CONFLICT (device_id) DO UPDATE SET
         is_on = EXCLUDED.is_on,
         source = 'device',
         updated_at = NOW()`,
      [found.rows[0].id, state.is_on]
    );
  }
}

async function expireTimedOut() {
  try {
    const result = await pool.query(
      `UPDATE device_commands
       SET status = 'timeout',
           error_message = 'Không nhận được ACK từ ESP',
           lease_expires_at = NULL
       WHERE status IN ('pending', 'processing', 'published')
         AND COALESCE(
           lease_expires_at,
           created_at + ($1::integer * INTERVAL '1 second')
         ) <= NOW()
       RETURNING id`,
      [config.commandAckTimeoutSeconds]
    );
    if (result.rows.length) {
      console.log(
        `[CMD] Timeout expired: ${result.rows.map((r) => r.id).join(", ")}`
      );
    }
  } catch (err) {
    console.error("[CMD] Timeout sweep error:", err.message);
  }
}

async function emergencyStop(userId) {
  emergencyHalted = true;

  const actuators = await pool.query(
    `SELECT id, device_code
     FROM devices
     WHERE device_type IN ('pump', 'fan', 'light')
       AND is_active = TRUE
     ORDER BY id ASC`
  );

  const sent = [];
  const failed = [];

  for (const act of actuators.rows) {
    try {
      await sendCommand({
        deviceId: act.id,
        isOn: false,
        requestedBy: userId,
        force: true,
      });
      sent.push(act.id);
    } catch (err) {
      failed.push({ id: act.id, message: err.message });
    }
  }

  return { sent, failed, emergency_halted: true };
}

module.exports = {
  getTelemetryIntervalSeconds,
  setTelemetryIntervalSeconds,
  isEmergencyHalted,
  rearmSystem,
  sendCommand,
  handleAck,
  handleState,
  expireTimedOut,
  emergencyStop,
};
