require("dotenv").config();
const mqtt = require("mqtt");

const MQTT_URL = process.env.MQTT_URL;
if (!MQTT_URL) {
  console.error("Missing MQTT_URL in environment or .env");
  process.exit(1);
}

const NODES = ["ESP8266_ZONE_1", "ESP8266_ZONE_2"];
const SUPPORTED_DEVICES = new Set([
  "PUMP_01",
  "PUMP_02",
  "FAN_01",
  "LIGHT_01",
]);
let seq = 0;
let intervalSec = 5;
let timer = null;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function isoUtcNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

const client = mqtt.connect(MQTT_URL, {
  clientId: `sim-gateway-${process.pid}`,
  clean: true,
  reconnectPeriod: 3000,
});

function publishTelemetryTick() {
  if (!client.connected) return;
  const epoch = Math.floor(Date.now() / 1000);
  const recordedAt = isoUtcNow();

  for (const nodeCode of NODES) {
    seq++;
    const isZone1 = nodeCode === "ESP8266_ZONE_1";
    const payload = {
      schema_version: 1,
      node_code: nodeCode,
      message_id: `${nodeCode}_${epoch}_${seq}`,
      temperature: round1((isZone1 ? 26 : 22) + Math.random() * 4),
      humidity: round1(65 + Math.random() * 12),
      soil_moisture: round1((isZone1 ? 45 : 58) + Math.random() * 10),
      light_level: round1(55 + Math.random() * 25),
      recorded_at: recordedAt,
    };

    const topic = `greenhouse/v1/nodes/${nodeCode}/telemetry`;
    client.publish(topic, JSON.stringify(payload), { qos: 1, retain: false }, (err) => {
      if (err) console.error(`[SIM TX FAIL] ${topic}:`, err.message);
      else console.log(`[SIM TX] ${topic} T=${payload.temperature}°C H=${payload.humidity}% S=${payload.soil_moisture}% L=${payload.light_level}%`);
    });
  }
}

function resetTelemetryTimer() {
  if (timer) clearInterval(timer);
  timer = setInterval(publishTelemetryTick, intervalSec * 1000);
}

client.on("connect", () => {
  console.log("[SIM] Connected to MQTT broker");
  client.subscribe("greenhouse/v1/nodes/ESP32_GATEWAY/commands", { qos: 1 }, (err) => {
    if (err) console.error("[SIM] Subscribe error:", err.message);
    else console.log("[SIM] Subscribed to ESP32_GATEWAY/commands");
  });
  client.subscribe("greenhouse/v1/gateway/interval", { qos: 1 }, (err) => {
    if (err) console.error("[SIM] Subscribe interval error:", err.message);
    else console.log("[SIM] Subscribed to greenhouse/v1/gateway/interval");
  });
});

client.on("message", (topic, buffer) => {
  if (topic === "greenhouse/v1/gateway/interval") {
    const sec = Number.parseInt(buffer.toString("utf8").trim(), 10);
    if (Number.isInteger(sec) && sec >= 1 && sec <= 3600 && sec !== intervalSec) {
      intervalSec = sec;
      resetTelemetryTimer();
      console.log(`[SIM] Updated telemetry interval: ${intervalSec}s`);
    }
    return;
  }

  if (topic !== "greenhouse/v1/nodes/ESP32_GATEWAY/commands") return;
  let cmd;
  try {
    cmd = JSON.parse(buffer.toString("utf8"));
  } catch {
    return;
  }

  console.log(
    `[SIM RX CMD] id=${cmd.command_id} ${cmd.device_code} -> ${cmd.is_on ? "ON" : "OFF"}`
  );

  const isSupported = SUPPORTED_DEVICES.has(cmd.device_code) && cmd.action === "set_power";

  const ack = {
    schema_version: 1,
    command_id: cmd.command_id,
    attempt_count: cmd.attempt_count,
    device_code: cmd.device_code,
    success: isSupported,
    reported_is_on: isSupported ? cmd.is_on : false,
  };

  client.publish(
    "greenhouse/v1/nodes/ESP32_GATEWAY/acks",
    JSON.stringify(ack),
    { qos: 1, retain: false }
  );

  if (isSupported) {
    const state = {
      schema_version: 1,
      device_code: cmd.device_code,
      is_on: cmd.is_on,
      observed_at: isoUtcNow(),
    };
    client.publish(
      "greenhouse/v1/nodes/ESP32_GATEWAY/states",
      JSON.stringify(state),
      { qos: 1, retain: false }
    );
  }
});

client.on("error", (err) => {
  console.error("[SIM] MQTT error:", err.message);
});

resetTelemetryTimer();

process.on("SIGINT", () => {
  if (timer) clearInterval(timer);
  client.end(true, () => process.exit(0));
});
