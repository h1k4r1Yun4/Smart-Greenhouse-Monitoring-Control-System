require("dotenv").config();

function requireEnv(name) {
  const value = process.env[name];
  if (!value || !String(value).trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return String(value).trim();
}

const config = {
  port: Number(process.env.PORT) || 3000,
  clientOrigin: (process.env.CLIENT_ORIGIN || "http://localhost:5173").trim(),
  db: {
    host: (process.env.DB_HOST || "127.0.0.1").trim(),
    port: Number(process.env.DB_PORT) || 5432,
    database: (process.env.DB_NAME || "smart_greenhouse").trim(),
    user: (process.env.DB_USER || "greenhouse_app").trim(),
    password: process.env.DB_PASSWORD || "",
  },
  jwtSecret: requireEnv("JWT_SECRET"),
  jwtExpiresIn: (process.env.JWT_EXPIRES_IN || "2h").trim(),
  mqttUrl: requireEnv("MQTT_URL"),
  commandAckTimeoutSeconds: Math.max(
    5,
    Math.min(300, Number(process.env.COMMAND_ACK_TIMEOUT_SECONDS) || 30)
  ),
  geminiApiKey: (process.env.GEMINI_API_KEY || "").trim(),
  geminiModel: (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim(),
  telegram: {
    botToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    chatId: (process.env.TELEGRAM_CHAT_ID || "").trim(),
  },
  admin: {
    username: (process.env.ADMIN_USERNAME || "admin").trim(),
    email: (process.env.ADMIN_EMAIL || "admin@example.local").trim(),
    password: process.env.ADMIN_PASSWORD || "",
  },
};

module.exports = config;
