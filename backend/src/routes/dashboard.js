const express = require("express");
const pool = require("../db");
const mqtt = require("../hardware/mqtt");
const commands = require("../services/commands");

const router = express.Router();

router.get("/overview", async (req, res, next) => {
  try {
    const [zonesRes, historyRes, devicesRes, alertsRes] = await Promise.all([
      pool.query(`
        SELECT
          z.id AS zone_id,
          z.name AS zone_name,
          d.device_code,
          s.temperature,
          s.humidity,
          s.soil_moisture,
          s.light_level,
          s.recorded_at
        FROM zones z
        LEFT JOIN LATERAL (
          SELECT *
          FROM sensor_data
          WHERE zone_id = z.id
          ORDER BY recorded_at DESC, id DESC
          LIMIT 1
        ) s ON TRUE
        LEFT JOIN devices d ON d.id = s.device_id
        ORDER BY z.id ASC
      `),
      pool.query(`
        SELECT
          h.zone_id,
          h.temperature,
          h.humidity,
          h.soil_moisture,
          h.light_level,
          h.recorded_at
        FROM zones z
        JOIN LATERAL (
          SELECT zone_id, temperature, humidity, soil_moisture, light_level, recorded_at, id
          FROM sensor_data
          WHERE zone_id = z.id
          ORDER BY recorded_at DESC, id DESC
          LIMIT 12
        ) h ON TRUE
        ORDER BY h.zone_id ASC, h.recorded_at ASC, h.id ASC
      `),
      pool.query(`
        SELECT
          d.id,
          d.device_code,
          d.device_name,
          d.device_type,
          d.zone_id,
          z.name AS zone_name,
          d.is_active,
          ds.is_on,
          ds.level_percent,
          ds.updated_at,
          n.device_code AS node_code
        FROM devices d
        LEFT JOIN zones z ON z.id = d.zone_id
        LEFT JOIN device_states ds ON ds.device_id = d.id
        LEFT JOIN device_node_assignments a ON a.device_id = d.id
        LEFT JOIN devices n ON n.id = a.node_id
        WHERE d.device_type IN ('pump', 'fan', 'light')
        ORDER BY d.id ASC
      `),
      pool.query(`
        SELECT COUNT(*)::integer AS active_alerts
        FROM alerts
        WHERE status = 'active'
      `),
    ]);

    return res.json({
      success: true,
      zones: zonesRes.rows,
      recent_history: historyRes.rows,
      devices: devicesRes.rows,
      active_alerts: alertsRes.rows[0]?.active_alerts ?? 0,
      telemetry_interval_seconds: commands.getTelemetryIntervalSeconds(),
      mqtt_connected: mqtt.isConnected(),
      emergency_halted: commands.isEmergencyHalted(),
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
