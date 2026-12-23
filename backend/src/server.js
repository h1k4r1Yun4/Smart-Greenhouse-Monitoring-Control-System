const bcrypt = require("bcryptjs");
const config = require("./config");
const pool = require("./db");
const app = require("./app");
const mqttBridge = require("./hardware/mqtt");
const telegram = require("./services/telegram");
const { handleTelemetry } = require("./services/telemetry");
const {
  handleAck,
  handleState,
  expireTimedOut,
} = require("./services/commands");

async function ensureAdmin() {
  const countRes = await pool.query("SELECT COUNT(*)::integer AS cnt FROM users");
  if (countRes.rows[0].cnt > 0) return;

  if (!config.admin.password || config.admin.password.length < 6) {
    console.warn("[INIT] Bảng users trống nhưng ADMIN_PASSWORD chưa đặt hợp lệ.");
    return;
  }

  const hash = await bcrypt.hash(config.admin.password, 10);
  await pool.query(
    `INSERT INTO users (username, email, password_hash, full_name, role, is_active)
     VALUES ($1, $2, $3, 'Administrator', 'admin', TRUE)
     ON CONFLICT (username) DO NOTHING`,
    [config.admin.username, config.admin.email, hash]
  );
  console.log(`[INIT] Created default admin user: ${config.admin.username}`);
}

async function ensureCoreHardware() {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");

    await db.query(`
      UPDATE zones
      SET name = 'Khu 1', description = 'Khu 1'
      WHERE name = 'Khu vực 1'
        AND NOT EXISTS (SELECT 1 FROM zones WHERE name = 'Khu 1')
    `);

    await db.query(`
      UPDATE zones
      SET name = 'Khu 2', description = 'Khu 2'
      WHERE name = 'Khu vực 2'
        AND NOT EXISTS (SELECT 1 FROM zones WHERE name = 'Khu 2')
    `);

    await db.query(`
      INSERT INTO zones (name, description)
      VALUES
        ('Khu 1', 'Khu 1'),
        ('Khu 2', 'Khu 2')
      ON CONFLICT (name) DO UPDATE
      SET description = EXCLUDED.description
    `);

    await db.query(`
      INSERT INTO devices (zone_id, device_code, device_name, device_type, is_active)
      VALUES
        ((SELECT id FROM zones WHERE name = 'Khu 1' LIMIT 1), 'ESP8266_ZONE_1', 'ESP8266 cảm biến khu 1', 'esp8266', TRUE),
        ((SELECT id FROM zones WHERE name = 'Khu 2' LIMIT 1), 'ESP8266_ZONE_2', 'ESP8266 cảm biến khu 2', 'esp8266', TRUE),
        ((SELECT id FROM zones WHERE name = 'Khu 1' LIMIT 1), 'ESP32_GATEWAY', 'ESP32 Gateway Trung Tâm', 'esp32', TRUE)
      ON CONFLICT (device_code) DO NOTHING
    `);

    await db.query(`DELETE FROM automation_rules WHERE target_device_id IN (SELECT id FROM devices WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02'))`);
    await db.query(`DELETE FROM device_commands WHERE device_id IN (SELECT id FROM devices WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02'))`);
    await db.query(`DELETE FROM device_node_assignments WHERE device_id IN (SELECT id FROM devices WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02'))`);
    await db.query(`DELETE FROM device_states WHERE device_id IN (SELECT id FROM devices WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02'))`);
    await db.query(`DELETE FROM devices WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02')`);

    await db.query(`
      INSERT INTO devices (zone_id, device_code, device_name, device_type, is_active)
      VALUES
        ((SELECT id FROM zones WHERE name = 'Khu 1' LIMIT 1), 'PUMP_01', 'Máy bơm nước Khu 1', 'pump', TRUE),
        ((SELECT id FROM zones WHERE name = 'Khu 2' LIMIT 1), 'PUMP_02', 'Máy bơm nước Khu 2', 'pump', TRUE),
        (NULL, 'FAN_01', 'Quạt thông gió', 'fan', TRUE),
        (NULL, 'LIGHT_01', 'Đèn chiếu sáng', 'light', TRUE)
      ON CONFLICT (device_code) DO UPDATE
      SET zone_id = EXCLUDED.zone_id,
          device_name = EXCLUDED.device_name,
          device_type = EXCLUDED.device_type,
          is_active = TRUE
    `);

    await db.query(`
      INSERT INTO device_states (device_id, is_on, level_percent, source)
      SELECT id, NULL, NULL, 'unknown'
      FROM devices
      WHERE device_code IN ('PUMP_01', 'PUMP_02', 'FAN_01', 'LIGHT_01')
      ON CONFLICT (device_id) DO NOTHING
    `);

    await db.query(`
      INSERT INTO device_node_assignments (device_id, node_id)
      SELECT d.id, n.id
      FROM devices d
      JOIN devices n ON n.device_code = 'ESP32_GATEWAY'
      WHERE d.device_code IN ('PUMP_01', 'PUMP_02', 'FAN_01', 'LIGHT_01')
        AND d.is_active = TRUE
        AND n.is_active = TRUE
      ON CONFLICT (device_id) DO UPDATE
      SET node_id = EXCLUDED.node_id,
          updated_at = NOW()
    `);

    await db.query("COMMIT");
    console.log("[INIT] Synced core hardware (PUMP_01, PUMP_02, FAN_01, LIGHT_01).");
  } catch (err) {
    await db.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    db.release();
  }
}

let server = null;
let timeoutTimer = null;

async function start() {
  await ensureAdmin();
  await ensureCoreHardware();
  telegram.init();

  server = app.listen(config.port, "0.0.0.0", () => {
    console.log(`[HTTP] Server listening :${config.port}`);
  });

  mqttBridge.start({
    onTelemetry: handleTelemetry,
    onAck: handleAck,
    onState: handleState,
  });

  timeoutTimer = setInterval(() => {
    expireTimedOut().catch((err) =>
      console.error("[CMD] Timeout sweep:", err.message)
    );
  }, 5000);
}

async function shutdown(signal) {
  console.log(`\n[SYS] Received ${signal}, shutting down...`);
  if (timeoutTimer) clearInterval(timeoutTimer);
  telegram.stop();
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await mqttBridge.stop();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

start().catch((err) => {
  console.error("[SYS] Fatal startup error:", err.message);
  process.exit(1);
});
