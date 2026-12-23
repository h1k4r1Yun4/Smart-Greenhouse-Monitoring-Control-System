const express = require("express");
const pool = require("../db");
const { requireRole } = require("../middleware/auth");

const router = express.Router();

const VALID_SENSORS = new Set(["temperature", "humidity", "soil_moisture", "light_level"]);
const VALID_OPERATORS = new Set(["<", "<=", ">", ">="]);

function isPositiveInt(val) {
  return Number.isInteger(val) && val > 0 && val <= 2147483647;
}

function validateThresholdRange(sensorType, threshold) {
  if (!Number.isFinite(threshold)) return false;
  if (sensorType === "temperature") return threshold >= -40 && threshold <= 100;
  return threshold >= 0 && threshold <= 100;
}

async function fetchRuleWithDevice(id) {
  const res = await pool.query(
    `SELECT r.*, d.device_code, d.device_type, d.device_name
     FROM automation_rules r
     JOIN devices d ON d.id = r.target_device_id
     WHERE r.id = $1`,
    [id]
  );
  return res.rows[0] || null;
}

async function validateRuleFields(body, existing = null) {
  const name = body.name !== undefined ? body.name : existing?.name;
  const zoneId = body.zone_id !== undefined ? body.zone_id : existing?.zone_id;
  const sensorType = body.sensor_type !== undefined ? body.sensor_type : existing?.sensor_type;
  const operator = body.operator !== undefined ? body.operator : existing?.operator;
  const thresholdValue =
    body.threshold_value !== undefined
      ? Number(body.threshold_value)
      : Number(existing?.threshold_value);
  const hysteresis =
    body.hysteresis !== undefined
      ? Number(body.hysteresis)
      : existing
      ? Number(existing.hysteresis)
      : 0;
  const targetDeviceId =
    body.target_device_id !== undefined
      ? body.target_device_id
      : existing?.target_device_id;
  const actionIsOn =
    body.action_is_on !== undefined ? body.action_is_on : existing?.action_is_on;
  const isEnabled =
    body.is_enabled !== undefined
      ? body.is_enabled
      : existing
      ? existing.is_enabled
      : false;

  if (typeof name !== "string" || !name.trim() || name.trim().length > 150) {
    return { error: "Tên quy tắc không hợp lệ" };
  }
  if (!isPositiveInt(zoneId)) {
    return { error: "Khu vực không hợp lệ" };
  }
  if (!VALID_SENSORS.has(sensorType)) {
    return { error: "Loại cảm biến không hợp lệ" };
  }
  if (!VALID_OPERATORS.has(operator)) {
    return { error: "Toán tử so sánh không hợp lệ" };
  }
  if (!validateThresholdRange(sensorType, thresholdValue)) {
    return { error: "Giá trị ngưỡng nằm ngoài khoảng cho phép" };
  }
  if (!Number.isFinite(hysteresis) || hysteresis < 0) {
    return { error: "Dải trễ (hysteresis) phải >= 0" };
  }
  if (!isPositiveInt(targetDeviceId)) {
    return { error: "Thiết bị mục tiêu không hợp lệ" };
  }
  if (typeof actionIsOn !== "boolean") {
    return { error: "Hành động bật/tắt không hợp lệ" };
  }
  if (typeof isEnabled !== "boolean") {
    return { error: "Trạng thái kích hoạt không hợp lệ" };
  }

  const [zoneCheck, devCheck] = await Promise.all([
    pool.query("SELECT id FROM zones WHERE id = $1", [zoneId]),
    pool.query(
      "SELECT id FROM devices WHERE id = $1 AND device_type IN ('pump', 'fan', 'light') AND is_active = TRUE",
      [targetDeviceId]
    ),
  ]);

  if (!zoneCheck.rows.length) return { error: "Không tìm thấy khu vực" };
  if (!devCheck.rows.length) {
    return { error: "Thiết bị mục tiêu phải là actuator đang hoạt động" };
  }

  return {
    data: {
      name: name.trim(),
      zone_id: zoneId,
      sensor_type: sensorType,
      operator,
      threshold_value: thresholdValue,
      hysteresis,
      target_device_id: targetDeviceId,
      action_is_on: actionIsOn,
      is_enabled: isEnabled,
    },
  };
}

router.get("/", async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT r.*, d.device_code, d.device_type, d.device_name
      FROM automation_rules r
      JOIN devices d ON d.id = r.target_device_id
      ORDER BY r.id ASC
    `);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

router.post("/", requireRole("admin", "operator"), async (req, res, next) => {
  try {
    const { data, error } = await validateRuleFields(req.body || {});
    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    const inserted = await pool.query(
      `INSERT INTO automation_rules (
         name, zone_id, sensor_type, operator, threshold_value, hysteresis,
         target_device_id, action_is_on, is_enabled, created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        data.name,
        data.zone_id,
        data.sensor_type,
        data.operator,
        data.threshold_value,
        data.hysteresis,
        data.target_device_id,
        data.action_is_on,
        data.is_enabled,
        req.user.id,
      ]
    );

    const rule = await fetchRuleWithDevice(inserted.rows[0].id);
    return res.status(201).json({ success: true, data: rule });
  } catch (err) {
    next(err);
  }
});

router.patch("/:id", requireRole("admin", "operator"), async (req, res, next) => {
  try {
    if (!/^[1-9]\d*$/.test(req.params.id) || !isPositiveInt(Number(req.params.id))) {
      return res.status(400).json({ success: false, message: "ID quy tắc không hợp lệ" });
    }

    const existingRes = await pool.query(
      "SELECT * FROM automation_rules WHERE id = $1",
      [req.params.id]
    );
    if (!existingRes.rows.length) {
      return res.status(404).json({ success: false, message: "Không tìm thấy quy tắc" });
    }

    const { data, error } = await validateRuleFields(
      req.body || {},
      existingRes.rows[0]
    );
    if (error) {
      return res.status(400).json({ success: false, message: error });
    }

    await pool.query(
      `UPDATE automation_rules
       SET name = $2,
           zone_id = $3,
           sensor_type = $4,
           operator = $5,
           threshold_value = $6,
           hysteresis = $7,
           target_device_id = $8,
           action_is_on = $9,
           is_enabled = $10,
           updated_at = NOW()
       WHERE id = $1`,
      [
        req.params.id,
        data.name,
        data.zone_id,
        data.sensor_type,
        data.operator,
        data.threshold_value,
        data.hysteresis,
        data.target_device_id,
        data.action_is_on,
        data.is_enabled,
      ]
    );

    const updated = await fetchRuleWithDevice(req.params.id);
    return res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", requireRole("admin", "operator"), async (req, res, next) => {
  try {
    if (!/^[1-9]\d*$/.test(req.params.id) || !isPositiveInt(Number(req.params.id))) {
      return res.status(400).json({ success: false, message: "ID quy tắc không hợp lệ" });
    }

    const deleted = await pool.query(
      "DELETE FROM automation_rules WHERE id = $1 RETURNING id",
      [req.params.id]
    );
    if (!deleted.rows.length) {
      return res.status(404).json({ success: false, message: "Không tìm thấy quy tắc" });
    }
    return res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
