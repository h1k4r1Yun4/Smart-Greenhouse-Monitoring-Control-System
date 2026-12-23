const mqtt = require("mqtt");
const config = require("../config");

const TOPIC_REGEX = /^greenhouse\/v1\/nodes\/([A-Za-z0-9_-]+)\/(telemetry|acks|states)$/;
const MAX_PAYLOAD_BYTES = 4096;

let client = null;
let stopping = false;

function getSafeBrokerLabel(urlStr) {
  try {
    const parsed = new URL(urlStr);
    const defaultPort = parsed.protocol === "mqtts:" ? "8883" : "1883";
    return `${parsed.hostname}:${parsed.port || defaultPort}`;
  } catch {
    return "mqtt-broker";
  }
}

function start({ onTelemetry, onAck, onState }) {
  if (client) return client;
  stopping = false;

  const safeLabel = getSafeBrokerLabel(config.mqttUrl);
  client = mqtt.connect(config.mqttUrl, {
    clientId: `greenhouse-backend-${process.pid}`,
    clean: true,
    reconnectPeriod: 3000,
    connectTimeout: 10000,
    protocolVersion: 4,
    resubscribe: false,
  });

  client.on("connect", () => {
    console.log(`[MQTT] Connected (${safeLabel})`);
    const topics = [
      "greenhouse/v1/nodes/+/telemetry",
      "greenhouse/v1/nodes/+/acks",
      "greenhouse/v1/nodes/+/states",
    ];
    for (const topic of topics) {
      client.subscribe(topic, { qos: 1 }, (err) => {
        if (err) {
          console.error(`[MQTT] Subscribe failed (${topic}):`, err.message);
        }
      });
    }
  });

  client.on("reconnect", () => {
    if (!stopping) console.log(`[MQTT] Reconnecting (${safeLabel})...`);
  });

  client.on("close", () => {
    if (!stopping) console.log(`[MQTT] Connection closed (${safeLabel})`);
  });

  client.on("error", (err) => {
    console.error("[MQTT] Error:", err.message);
  });

  client.on("message", (topic, buffer, packet) => {
    if (stopping) return;
    if (buffer.length > MAX_PAYLOAD_BYTES) {
      console.warn(`[MQTT] Rejected oversized payload (${buffer.length}B) on ${topic}`);
      return;
    }

    const match = TOPIC_REGEX.exec(topic);
    if (!match) return;

    const [, nodeCode, kind] = match;
    if (kind === "telemetry" && packet?.retain) {
      return;
    }

    let payload;
    try {
      payload = JSON.parse(buffer.toString("utf8"));
    } catch {
      console.warn(`[MQTT] Rejected invalid JSON on ${topic}`);
      return;
    }

    const handler =
      kind === "telemetry" ? onTelemetry : kind === "acks" ? onAck : onState;

    if (typeof handler === "function") {
      Promise.resolve(handler(nodeCode, payload)).catch((err) => {
        console.error(`[MQTT] Handler error (${kind} ${nodeCode}):`, err.message);
      });
    }
  });

  return client;
}

function isConnected() {
  return Boolean(client && client.connected);
}

function publishCommand(nodeCode, cmd) {
  return new Promise((resolve, reject) => {
    if (!isConnected()) {
      return reject(
        Object.assign(new Error("Backend chưa kết nối HiveMQ"), { status: 503 })
      );
    }
    const topic = `greenhouse/v1/nodes/${nodeCode}/commands`;
    client.publish(topic, JSON.stringify(cmd), { qos: 1, retain: false }, (err) => {
      if (err) return reject(Object.assign(err, { status: 502 }));
      resolve();
    });
  });
}

function publishInterval(seconds) {
  return new Promise((resolve, reject) => {
    if (!isConnected()) {
      return reject(
        Object.assign(new Error("Backend chưa kết nối HiveMQ"), { status: 503 })
      );
    }
    client.publish(
      "greenhouse/v1/gateway/interval",
      String(seconds),
      { qos: 1, retain: true },
      (err) => {
        if (err) return reject(Object.assign(err, { status: 502 }));
        resolve();
      }
    );
  });
}

function stop() {
  stopping = true;
  return new Promise((resolve) => {
    if (!client) return resolve();
    const current = client;
    client = null;
    current.end(true, () => resolve());
  });
}

module.exports = {
  start,
  isConnected,
  publishCommand,
  publishInterval,
  stop,
};
