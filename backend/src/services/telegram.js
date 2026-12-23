const fs = require("fs");
const path = require("path");
const config = require("../config");

const CHATS_FILE = path.join(__dirname, "../../.telegram-chats.json");
const POLL_INTERVAL_MS = 15000;

const SENSOR_LABELS = {
  temperature: { label: "Nhiệt độ không khí", unit: "°C" },
  humidity: { label: "Độ ẩm không khí", unit: "%" },
  soil_moisture: { label: "Độ ẩm đất", unit: "%" },
  light_level: { label: "Cường độ ánh sáng", unit: "%" },
};

const SEVERITY_BADGES = {
  critical: "🚨 NGHIÊM TRỌNG",
  warning: "⚠️ CẢNH BÁO",
  info: "ℹ️ THÔNG TIN",
};

const chatIds = new Set();
let lastUpdateOffset = 0;
let pollTimer = null;
let initialized = false;
let lastPollError = null;
let lastSendError = null;
let sentCount = 0;

function getToken() {
  return config.telegram?.botToken || "";
}

function loadSavedChats() {
  try {
    if (!fs.existsSync(CHATS_FILE)) return;
    const raw = JSON.parse(fs.readFileSync(CHATS_FILE, "utf8"));
    const list = Array.isArray(raw?.chatIds) ? raw.chatIds : [];
    for (const id of list) {
      const normalized = String(id).trim();
      if (normalized) chatIds.add(normalized);
    }
    if (Number.isInteger(raw?.lastUpdateOffset) && raw.lastUpdateOffset > 0) {
      lastUpdateOffset = raw.lastUpdateOffset;
    }
  } catch (err) {
    console.warn("[TELEGRAM] Không đọc được .telegram-chats.json:", err.message);
  }
}

function saveChats() {
  try {
    fs.writeFileSync(
      CHATS_FILE,
      JSON.stringify(
        {
          chatIds: Array.from(chatIds),
          lastUpdateOffset,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      "utf8"
    );
  } catch (err) {
    console.warn("[TELEGRAM] Không lưu được .telegram-chats.json:", err.message);
  }
}

function loadConfiguredChats() {
  const raw = config.telegram?.chatId || "";
  if (!raw) return;
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (trimmed) chatIds.add(trimmed);
  }
}

async function pollUpdates() {
  const token = getToken();
  if (!token) return;

  try {
    const params = new URLSearchParams({
      timeout: "0",
      limit: "50",
    });
    if (lastUpdateOffset > 0) {
      params.set("offset", String(lastUpdateOffset));
    }

    const res = await fetch(
      `https://api.telegram.org/bot${token}/getUpdates?${params.toString()}`,
      { signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }

    const data = await res.json();
    if (!data?.ok || !Array.isArray(data.result)) {
      throw new Error(data?.description || "Phản hồi Telegram không hợp lệ");
    }

    lastPollError = null;
    let changed = false;

    for (const item of data.result) {
      if (typeof item.update_id === "number" && item.update_id >= lastUpdateOffset) {
        lastUpdateOffset = item.update_id + 1;
        changed = true;
      }

      const chat =
        item?.message?.chat ||
        item?.edited_message?.chat ||
        item?.my_chat_member?.chat ||
        item?.channel_post?.chat;
      if (chat && chat.id !== undefined && chat.id !== null) {
        const idStr = String(chat.id);
        if (!chatIds.has(idStr)) {
          chatIds.add(idStr);
          changed = true;
          console.log(`[TELEGRAM] Đã ghi nhận chat_id=${idStr} để nhận cảnh báo.`);
        }
      }
    }

    if (changed) {
      saveChats();
    }

    if (chatIds.size > 0 && pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  } catch (err) {
    lastPollError = err.message;
  }
}

function formatAlertMessage(alert) {
  const severity = SEVERITY_BADGES[alert?.severity] || SEVERITY_BADGES.warning;
  const sensorMeta = SENSOR_LABELS[alert?.sensor_type] || {
    label: alert?.sensor_type || "Cảm biến",
    unit: "",
  };
  const zoneLabel = alert?.zone_name || (alert?.zone_id ? `Khu ${alert.zone_id}` : "Nhà kính");

  let observedText = "--";
  if (alert?.observed_value !== null && alert?.observed_value !== undefined) {
    const numVal = Number(alert.observed_value);
    observedText = Number.isFinite(numVal)
      ? `${numVal}${sensorMeta.unit}`
      : `${alert.observed_value}${sensorMeta.unit}`;
  }

  let thresholdText = "";
  if (
    alert?.operator &&
    alert?.threshold_value !== null &&
    alert?.threshold_value !== undefined
  ) {
    const numThresh = Number(alert.threshold_value);
    const valStr = Number.isFinite(numThresh) ? numThresh : alert.threshold_value;
    thresholdText = ` (ngưỡng ${alert.operator} ${valStr}${sensorMeta.unit})`;
  }

  const timeText = new Date(alert?.created_at || Date.now()).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
  });

  const lines = [
    `${severity} — NHÀ KÍNH THÔNG MINH`,
    `• Nội dung: ${alert?.title || alert?.message || "Cảnh báo vượt ngưỡng"}`,
    `• Khu vực: ${zoneLabel}`,
    `• Chỉ số: ${sensorMeta.label} = ${observedText}${thresholdText}`,
    `• Thời gian: ${timeText}`,
  ];

  return lines.join("\n");
}

async function sendAlertNotifications(alerts) {
  const token = getToken();
  if (!token || !Array.isArray(alerts) || alerts.length === 0) {
    return { sent: 0, skipped: true };
  }

  if (chatIds.size === 0) {
    await pollUpdates();
  }

  if (chatIds.size === 0) {
    console.warn(
      "[TELEGRAM] Có cảnh báo mới nhưng chưa có chat_id. Hãy mở Telegram, tìm bot và bấm Start để nhận cảnh báo."
    );
    return { sent: 0, noChats: true };
  }

  let sent = 0;
  for (const alert of alerts) {
    const text = formatAlertMessage(alert);
    for (const chatId of chatIds) {
      try {
        const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text,
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(10000),
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.ok) {
          throw new Error(data?.description || `HTTP ${res.status}`);
        }
        sent++;
        sentCount++;
        lastSendError = null;
      } catch (err) {
        lastSendError = err.message;
        console.error(`[TELEGRAM] Lỗi gửi cảnh báo tới chat ${chatId}:`, err.message);
      }
    }
  }

  return { sent };
}

function init() {
  if (initialized) return;
  initialized = true;

  const token = getToken();
  if (!token) {
    console.log("[TELEGRAM] Chưa cấu hình TELEGRAM_BOT_TOKEN, bỏ qua thông báo Telegram.");
    return;
  }

  loadSavedChats();
  loadConfiguredChats();

  if (chatIds.size > 0) {
    console.log(
      `[TELEGRAM] Bot sẵn sàng (chỉ gửi cảnh báo). Chat IDs: ${Array.from(chatIds).join(", ")}`
    );
  } else {
    console.log(
      "[TELEGRAM] Bot sẵn sàng (chỉ gửi cảnh báo). Chưa có chat_id — hãy mở Telegram, tìm bot và bấm Start."
    );
    pollTimer = setInterval(() => {
      void pollUpdates();
    }, POLL_INTERVAL_MS);
    if (typeof pollTimer.unref === "function") {
      pollTimer.unref();
    }
  }

  void pollUpdates();
}

function stop() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  initialized = false;
}

function getStatus() {
  return {
    configured: Boolean(getToken()),
    alertOnly: true,
    chatCount: chatIds.size,
    sentCount,
    lastPollError,
    lastSendError,
  };
}

module.exports = {
  init,
  stop,
  getStatus,
  formatAlertMessage,
  sendAlertNotifications,
};
