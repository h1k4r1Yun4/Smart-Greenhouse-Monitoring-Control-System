const express = require("express");
const pool = require("../db");
const { requireRole } = require("../middleware/auth");
const commands = require("../services/commands");

const router = express.Router();

function isPositiveInt(value) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return false;
  const num = Number(value);
  return Number.isSafeInteger(num) && num <= 2147483647;
}

function isValidBigInt(value) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return false;
  try {
    return BigInt(value) <= 9223372036854775807n;
  } catch {
    return false;
  }
}

router.get("/devices", async (req, res, next) => {
  try {
    const result = await pool.query(`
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
    `);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/devices/emergency-stop",
  requireRole("admin", "operator"),
  async (req, res, next) => {
    try {
      const result = await commands.emergencyStop(req.user.id);
      return res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  "/devices/rearm",
  requireRole("admin", "operator"),
  (req, res) => {
    const result = commands.rearmSystem();
    return res.json({ success: true, data: result });
  }
);

router.post(
  "/devices/:id/command",
  requireRole("admin", "operator"),
  async (req, res, next) => {
    try {
      if (!isPositiveInt(req.params.id)) {
        return res.status(400).json({ success: false, message: "ID thiết bị không hợp lệ" });
      }
      if (typeof req.body?.is_on !== "boolean") {
        return res.status(400).json({ success: false, message: "Thiếu trạng thái is_on (boolean)" });
      }

      const data = await commands.sendCommand({
        deviceId: Number(req.params.id),
        isOn: req.body.is_on,
        requestedBy: req.user.id,
      });

      return res.status(202).json({
        success: true,
        data,
      });
    } catch (err) {
      next(err);
    }
  }
);

router.get("/commands", async (req, res, next) => {
  try {
    let limit = 20;
    if (req.query.limit !== undefined) {
      if (!isPositiveInt(String(req.query.limit))) {
        return res.status(400).json({ success: false, message: "limit không hợp lệ" });
      }
      limit = Math.min(100, Number(req.query.limit));
    }

    const result = await pool.query(
      `SELECT
         c.id, c.device_id, d.device_code, d.device_name,
         c.target_node_id, c.target_node_code, c.requested_is_on,
         c.status, c.attempt_count, c.created_at, c.published_at,
         c.acknowledged_at, c.error_message
       FROM device_commands c
       JOIN devices d ON d.id = c.device_id
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT $1`,
      [limit]
    );
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

router.get("/commands/:id", async (req, res, next) => {
  try {
    if (!isValidBigInt(req.params.id)) {
      return res.status(400).json({ success: false, message: "ID lệnh không hợp lệ" });
    }

    const result = await pool.query(
      `SELECT c.*, d.device_code, d.device_name
       FROM device_commands c
       JOIN devices d ON d.id = c.device_id
       WHERE c.id = $1`,
      [req.params.id]
    );
    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: "Không tìm thấy lệnh" });
    }
    return res.json({ success: true, data: result.rows[0] });
  } catch (err) {
    next(err);
  }
});

router.post(
  "/gateway/interval",
  requireRole("admin", "operator"),
  async (req, res, next) => {
    try {
      const intervalSeconds = await commands.setTelemetryIntervalSeconds(req.body?.seconds);
      return res.json({
        success: true,
        data: { interval_seconds: intervalSeconds },
      });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
