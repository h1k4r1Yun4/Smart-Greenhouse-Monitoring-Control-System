const express = require("express");
const pool = require("../db");
const mqtt = require("../hardware/mqtt");
const telegram = require("../services/telegram");

const router = express.Router();

router.get("/", async (req, res) => {
  let dbOk = false;
  try {
    await pool.query("SELECT 1");
    dbOk = true;
  } catch {
    dbOk = false;
  }

  const mqttOk = mqtt.isConnected();
  const ok = dbOk;
  return res.status(ok ? 200 : 503).json({
    success: ok,
    db: dbOk,
    mqtt: mqttOk,
    telegram: telegram.getStatus(),
  });
});

module.exports = router;
