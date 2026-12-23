function evaluateCondition(actual, operator, threshold) {
  switch (operator) {
    case ">": return actual > threshold;
    case ">=": return actual >= threshold;
    case "<": return actual < threshold;
    case "<=": return actual <= threshold;
    case "=": return actual === threshold;
    case "!=": return actual !== threshold;
    default: throw new Error("Invalid operator");
  }
}

async function evaluateSensorAlerts({ db, sensorData }) {
  if (!db || typeof db.query !== "function") {
    throw new Error("Database client required");
  }

  if (!sensorData || !sensorData.id || !sensorData.zone_id) {
    throw new Error("Invalid sensor data");
  }

  const result = await db.query(
    `SELECT t.id, t.name, t.zone_id, z.name AS zone_name,
            t.sensor_type, t.operator, t.threshold_value, t.severity
     FROM alert_thresholds t
     JOIN zones z ON z.id = t.zone_id
     WHERE t.zone_id = $1
       AND t.is_enabled = TRUE
     ORDER BY t.id`,
    [sensorData.zone_id]
  );

  let matched = 0;
  let created = 0;
  const createdRows = [];

  for (const rule of result.rows) {
    const raw = sensorData[rule.sensor_type];
    if (raw === null || raw === undefined) continue;

    const actual = Number(raw);
    const threshold = Number(rule.threshold_value);

    if (!Number.isFinite(actual) || !Number.isFinite(threshold)) {
      throw new Error("Invalid measurement");
    }

    if (!evaluateCondition(actual, rule.operator, threshold)) {
      continue;
    }

    matched++;

    const openAlert = await db.query(
      `SELECT id
       FROM alerts
       WHERE zone_id = $1
         AND threshold_id = $2
         AND status IN ('active', 'acknowledged')
       LIMIT 1`,
      [rule.zone_id, rule.id]
    );
    if (openAlert.rows.length > 0) {
      continue;
    }

    const message = `${rule.sensor_type}: ${actual} ${rule.operator} ${threshold}. Zone ${rule.zone_id}.`;

    const inserted = await db.query(
      `INSERT INTO alerts (
         threshold_id, sensor_data_id, zone_id, sensor_type,
         observed_value, severity, title, message, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
       ON CONFLICT (sensor_data_id, threshold_id)
       WHERE sensor_data_id IS NOT NULL AND threshold_id IS NOT NULL
       DO NOTHING
       RETURNING id, created_at`,
      [
        rule.id,
        sensorData.id,
        rule.zone_id,
        rule.sensor_type,
        actual,
        rule.severity,
        rule.name,
        message,
      ]
    );

    if (inserted.rows.length > 0) {
      created++;
      createdRows.push({
        id: inserted.rows[0].id,
        zone_id: rule.zone_id,
        zone_name: rule.zone_name,
        sensor_type: rule.sensor_type,
        observed_value: actual,
        operator: rule.operator,
        threshold_value: threshold,
        severity: rule.severity,
        title: rule.name,
        message,
        created_at: inserted.rows[0].created_at,
      });
    }
  }

  return {
    evaluated_rules: result.rows.length,
    matched_rules: matched,
    created_alerts: created,
    created_alert_rows: createdRows,
  };
}

module.exports = {
  evaluateCondition,
  evaluateSensorAlerts,
};
