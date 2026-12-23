const pool = require("../db");
const { evaluateSensorAlerts } = require("./alerts");
const { runAutomation } = require("./automation");
const telegram = require("./telegram");

const TELEMETRY_FIELDS = [
  "schema_version",
  "node_code",
  "message_id",
  "temperature",
  "humidity",
  "soil_moisture",
  "light_level",
  "recorded_at",
];

function validOptionalNumber(value, min, max) {
  if (value === null) return true;
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    Math.abs(value * 100 - Math.round(value * 100)) < 1e-7
  );
}

function validTimestamp(value) {
  if (typeof value !== "string") return false;
  if (!/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return false;

  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;

  const now = Date.now();
  return ms <= now + 5 * 60 * 1000 && ms >= now - 24 * 60 * 60 * 1000;
}

function validateTelemetry(payload, topicNode) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return "Invalid JSON payload";
  }

  const keys = Object.keys(payload);
  if (
    keys.length !== TELEMETRY_FIELDS.length ||
    !TELEMETRY_FIELDS.every((k) => Object.prototype.hasOwnProperty.call(payload, k))
  ) {
    return "Missing or unexpected fields";
  }

  if (payload.schema_version !== 1) return "Unsupported schema_version";
  if (typeof payload.node_code !== "string" || payload.node_code !== topicNode) {
    return "Node does not match topic";
  }

  if (
    typeof payload.message_id !== "string" ||
    !/^[A-Za-z0-9_-]{1,100}$/.test(payload.message_id)
  ) {
    return "Invalid message_id";
  }

  if (
    !validOptionalNumber(payload.temperature, -40, 100) ||
    !validOptionalNumber(payload.humidity, 0, 100) ||
    !validOptionalNumber(payload.soil_moisture, 0, 100) ||
    !validOptionalNumber(payload.light_level, 0, 100)
  ) {
    return "Invalid measurements";
  }

  const hasAtLeastOneReading =
    payload.temperature !== null ||
    payload.humidity !== null ||
    payload.soil_moisture !== null ||
    payload.light_level !== null;

  if (!hasAtLeastOneReading) {
    return "All sensor readings are null";
  }

  if (!validTimestamp(payload.recorded_at)) {
    return "Invalid recorded_at";
  }

  return null;
}

async function handleTelemetry(nodeCode, payload) {
  const errMsg = validateTelemetry(payload, nodeCode);
  if (errMsg) {
    console.warn(`[TELEMETRY] Rejected (${nodeCode}): ${errMsg}`);
    return;
  }

  const db = await pool.connect();
  let insertedRow = null;
  let alertResult = null;

  try {
    await db.query("BEGIN");

    const nodeResult = await db.query(
      `SELECT id, zone_id
       FROM devices
       WHERE device_code = $1
         AND device_type IN ('esp8266', 'esp32')
         AND is_active = TRUE
         AND zone_id IS NOT NULL`,
      [nodeCode]
    );

    if (!nodeResult.rows.length) {
      await db.query("ROLLBACK");
      console.warn(`[TELEMETRY] Rejected unknown/inactive node: ${nodeCode}`);
      return;
    }

    const node = nodeResult.rows[0];
    const inserted = await db.query(
      `INSERT INTO sensor_data (
         zone_id, device_id, temperature, humidity, soil_moisture,
         light_level, recorded_at, message_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (device_id, message_id)
       WHERE device_id IS NOT NULL AND message_id IS NOT NULL
       DO NOTHING
       RETURNING id, zone_id, temperature, humidity, soil_moisture, light_level`,
      [
        node.zone_id,
        node.id,
        payload.temperature,
        payload.humidity,
        payload.soil_moisture,
        payload.light_level,
        payload.recorded_at,
        payload.message_id,
      ]
    );

    if (!inserted.rows.length) {
      await db.query("COMMIT");
      return;
    }

    insertedRow = inserted.rows[0];
    alertResult = await evaluateSensorAlerts({ db, sensorData: insertedRow });
    await db.query("COMMIT");
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    db.release();
  }

  if (insertedRow) {
    console.log(`[TELEMETRY] saved node=${nodeCode} id=${insertedRow.id}`);
    if (alertResult?.created_alert_rows?.length > 0) {
      telegram.sendAlertNotifications(alertResult.created_alert_rows).catch((err) => {
        console.error("[TELEGRAM] Alert notify error:", err.message);
      });
    }
    runAutomation(insertedRow).catch((err) => {
      console.error("[AUTO] Evaluation error:", err.message);
    });
  }
}

module.exports = {
  handleTelemetry,
};
