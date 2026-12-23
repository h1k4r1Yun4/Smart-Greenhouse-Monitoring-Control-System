const express = require("express");
const pool = require("../db");
const { requireRole } = require("../middleware/auth");

const router = express.Router();

function isValidBigInt(value) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return false;
  try {
    return BigInt(value) <= 9223372036854775807n;
  } catch {
    return false;
  }
}

router.get("/", async (req, res, next) => {
  try {
    const result = await pool.query(`
      SELECT
        id, threshold_id, zone_id, sensor_type, observed_value,
        severity, title, message, status, created_at, acknowledged_at, acknowledged_by
      FROM alerts
      ORDER BY created_at DESC, id DESC
      LIMIT 100
    `);
    return res.json({ success: true, data: result.rows });
  } catch (err) {
    next(err);
  }
});

router.patch(
  "/:id/acknowledge",
  requireRole("admin", "operator"),
  async (req, res, next) => {
    try {
      if (!isValidBigInt(req.params.id)) {
        return res.status(400).json({ success: false, message: "ID cảnh báo không hợp lệ" });
      }

      const updated = await pool.query(
        `UPDATE alerts
         SET status = 'acknowledged',
             acknowledged_at = NOW(),
             acknowledged_by = $2
         WHERE id = $1 AND status = 'active'
         RETURNING *`,
        [req.params.id, req.user.id]
      );

      if (updated.rows.length) {
        return res.json({ success: true, data: updated.rows[0] });
      }

      const existing = await pool.query("SELECT id FROM alerts WHERE id = $1", [
        req.params.id,
      ]);
      if (!existing.rows.length) {
        return res.status(404).json({ success: false, message: "Không tìm thấy cảnh báo" });
      }
      return res.status(409).json({ success: false, message: "Cảnh báo không ở trạng thái active" });
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  "/:id/resolve",
  requireRole("admin", "operator"),
  async (req, res, next) => {
    try {
      if (!isValidBigInt(req.params.id)) {
        return res.status(400).json({ success: false, message: "ID cảnh báo không hợp lệ" });
      }

      const updated = await pool.query(
        `UPDATE alerts
         SET status = 'resolved',
             acknowledged_at = COALESCE(acknowledged_at, NOW()),
             acknowledged_by = COALESCE(acknowledged_by, $2)
         WHERE id = $1 AND status IN ('active', 'acknowledged')
         RETURNING *`,
        [req.params.id, req.user.id]
      );

      if (updated.rows.length) {
        return res.json({ success: true, data: updated.rows[0] });
      }

      const existing = await pool.query("SELECT id FROM alerts WHERE id = $1", [
        req.params.id,
      ]);
      if (!existing.rows.length) {
        return res.status(404).json({ success: false, message: "Không tìm thấy cảnh báo" });
      }
      return res.status(409).json({ success: false, message: "Cảnh báo đã được xử lý trước đó" });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
