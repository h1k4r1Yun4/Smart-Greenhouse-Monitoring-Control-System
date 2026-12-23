const express = require("express");
const pool = require("../db");

const router = express.Router();

const ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

function isValidIso(val) {
  return typeof val === "string" && ISO_REGEX.test(val) && !Number.isNaN(Date.parse(val));
}

router.get("/history", async (req, res, next) => {
  try {
    const { zone_id, from, to, limit = "500" } = req.query;

    if (
      zone_id !== undefined &&
      (typeof zone_id !== "string" ||
        !/^[1-9]\d*$/.test(zone_id) ||
        Number(zone_id) > 2147483647)
    ) {
      return res.status(400).json({ success: false, message: "zone_id không hợp lệ" });
    }

    if (
      typeof limit !== "string" ||
      !/^[1-9]\d*$/.test(limit) ||
      Number(limit) > 1000
    ) {
      return res.status(400).json({ success: false, message: "limit phải từ 1 đến 1000" });
    }

    if ((from !== undefined && !isValidIso(from)) || (to !== undefined && !isValidIso(to))) {
      return res.status(400).json({ success: false, message: "from/to phải đúng chuẩn ISO 8601" });
    }

    const conditions = [];
    const values = [];

    if (zone_id !== undefined) {
      values.push(Number(zone_id));
      conditions.push(`s.zone_id = $${values.length}`);
    }
    if (from !== undefined) {
      values.push(from);
      conditions.push(`s.recorded_at >= $${values.length}`);
    }
    if (to !== undefined) {
      values.push(to);
      conditions.push(`s.recorded_at <= $${values.length}`);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
    values.push(Number(limit));

    const result = await pool.query(
      `SELECT
         s.id, s.zone_id, z.name AS zone_name, d.device_code,
         s.temperature, s.humidity, s.soil_moisture, s.light_level, s.recorded_at
       FROM sensor_data s
       JOIN zones z ON z.id = s.zone_id
       JOIN devices d ON d.id = s.device_id
       ${whereClause}
       ORDER BY s.recorded_at DESC, s.id DESC
       LIMIT $${values.length}`,
      values
    );

    return res.json({
      success: true,
      count: result.rows.length,
      data: result.rows,
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
