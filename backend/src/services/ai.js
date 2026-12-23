const pool = require("../db");
const config = require("../config");
const mqtt = require("../hardware/mqtt");

const VALID_ACTUATORS = {
  PUMP_01: "Máy bơm nước Khu 1",
  PUMP_02: "Máy bơm nước Khu 2",
  FAN_01: "Quạt thông gió",
  LIGHT_01: "Đèn LED chiếu sáng",
};
const LEGACY_ACTUATOR_ALIASES = {
  water_pump: "PUMP_01",
  ventilation_fan: "FAN_01",
  grow_light: "LIGHT_01",
};
const VALID_ZONES = new Set(["zone1", "zone2", "all"]);
const VALID_ACTIONS = new Set(["ON", "OFF"]);

function status() {
  return {
    configured: Boolean(config.geminiApiKey),
    model: config.geminiModel,
  };
}

function normalizeProposalItem(parsed, index = 0) {
  if (!parsed || typeof parsed !== "object") return null;
  const normalizedId =
    LEGACY_ACTUATOR_ALIASES[parsed.actuatorId] || parsed.actuatorId;
  if (!(normalizedId in VALID_ACTUATORS)) return null;

  const actuatorId = normalizedId;
  const action = VALID_ACTIONS.has(parsed.action) ? parsed.action : "ON";
  const defaultZone =
    actuatorId === "PUMP_01"
      ? "zone1"
      : actuatorId === "PUMP_02"
      ? "zone2"
      : "all";
  const targetZone = VALID_ZONES.has(parsed.targetZone)
    ? parsed.targetZone
    : defaultZone;

  return {
    id: `prop_${actuatorId}_${Date.now()}_${index}`,
    actuatorId,
    actuatorName: VALID_ACTUATORS[actuatorId],
    targetZone,
    action,
    reason:
      typeof parsed.reason === "string" && parsed.reason.trim()
        ? parsed.reason.trim()
        : "Đề xuất tối ưu hóa vi khí hậu dựa trên dữ liệu cảm biến hiện tại.",
    status: "PENDING_CONFIRMATION",
  };
}

function parseProposals(rawText) {
  const tagRegex =
    /(?:```[a-zA-Z]*\s*)?<proposed_actions?>([\s\S]*?)<\/proposed_actions?>(?:\s*```)?/gi;
  const matches = Array.from(rawText.matchAll(tagRegex));
  if (matches.length === 0) {
    return {
      cleanText: rawText.trim(),
      proposedAction: null,
      proposedActions: [],
    };
  }

  const proposedActions = [];
  const seenActuators = new Set();

  for (const match of matches) {
    try {
      const parsed = JSON.parse(match[1].trim());
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        const normalized = normalizeProposalItem(item, proposedActions.length);
        if (normalized && !seenActuators.has(normalized.actuatorId)) {
          seenActuators.add(normalized.actuatorId);
          proposedActions.push(normalized);
        }
      }
    } catch {
      // ignore malformed block
    }
  }

  const cleanText = rawText.replace(tagRegex, "").trim();
  return {
    cleanText,
    proposedAction: proposedActions[0] || null,
    proposedActions,
  };
}

async function buildSystemPrompt(crop, zoneKey) {
  const zonesRes = await pool.query(`
    SELECT
      z.id AS zone_id,
      z.name AS zone_name,
      d.device_code,
      s.temperature,
      s.humidity,
      s.soil_moisture,
      s.light_level,
      s.recorded_at
    FROM zones z
    LEFT JOIN LATERAL (
      SELECT *
      FROM sensor_data
      WHERE zone_id = z.id
      ORDER BY recorded_at DESC, id DESC
      LIMIT 1
    ) s ON TRUE
    LEFT JOIN devices d ON d.id = s.device_id
    ORDER BY z.id ASC
  `);

  const devicesRes = await pool.query(`
    SELECT d.device_code, d.device_name, d.device_type, d.zone_id, z.name AS zone_name, ds.is_on
    FROM devices d
    LEFT JOIN zones z ON z.id = d.zone_id
    LEFT JOIN device_states ds ON ds.device_id = d.id
    WHERE d.device_type IN ('pump', 'fan', 'light')
      AND d.is_active = TRUE
    ORDER BY d.id ASC
  `);

  const zoneLines = zonesRes.rows
    .map(
      (z) =>
        `- ${z.zone_name} (${z.device_code || "chưa có node"}): Nhiệt độ ${z.temperature ?? "--"}°C, Độ ẩm KK ${z.humidity ?? "--"}%, Độ ẩm đất ${z.soil_moisture ?? "--"}%`
    )
    .join("\n");

  const latestLight = zonesRes.rows
    .filter((z) => z.light_level !== null && z.light_level !== undefined)
    .sort((a, b) => new Date(b.recorded_at) - new Date(a.recorded_at))[0];

  const actuatorLines = devicesRes.rows
    .map((d) => {
      const stateLabel =
        d.is_on === true ? "ĐANG BẬT" : d.is_on === false ? "ĐANG TẮT" : "CHƯA RÕ";
      const scope = d.zone_name || "Toàn nhà kính";
      return `- ${d.device_code} (${d.device_name} · ${scope}): ${stateLabel}`;
    })
    .join("\n");

  const safeCrop = crop && typeof crop === "object" ? crop : {};
  const optTemp = safeCrop.optimalTemp || { min: 18, max: 28 };
  const optHum = safeCrop.optimalHumidity || { min: 55, max: 80 };
  const optSoil = safeCrop.optimalSoilMoisture || { min: 40, max: 75 };
  const optLight = safeCrop.optimalLightPercent || { min: 35, max: 85 };
  const zoneFocusLabel =
    zoneKey === "zone1"
      ? "Khu 1"
      : zoneKey === "zone2"
      ? "Khu 2"
      : "Toàn nhà kính (Khu 1 & Khu 2)";

  return [
    "Bạn là kỹ sư nông học AI đồng hành cùng người dùng vận hành Hệ thống Nhà kính Thông minh IoT.",
    "Phong cách trả lời:",
    "- Giao tiếp bằng tiếng Việt tự nhiên, mạch lạc, thân thiện như đang trao đổi trực tiếp; tránh văn phong máy móc hoặc liệt kê rập khuôn.",
    "- Trả lời thẳng vào câu hỏi của người dùng ngay từ câu đầu tiên, rồi mới phân tích ngắn gọn dựa trên số liệu thực tế liên quan.",
    "- Chỉ trích dẫn các chỉ số cảm biến cần thiết cho câu hỏi, không đọc lại toàn bộ bảng số liệu một cách thừa thãi.",
    "- Nếu số liệu đang là `--` hoặc trạng thái là `offline`, hãy nói rõ nhẹ nhàng rằng chưa có dữ liệu mới nhất, tuyệt đối không tự suy đoán hay bịa số.",
    "",
    "Định dạng trình bày (bắt buộc để hiển thị đẹp trên giao diện chat):",
    "- Viết thành các đoạn văn ngắn gọn kết hợp gạch đầu dòng `- ` khi cần liệt kê; dùng `**chữ đậm**` cho kết luận hoặc con số quan trọng.",
    "- Không dùng tiêu đề Markdown `#`, không kẻ bảng `|...|`, không dùng dấu `* ` làm đầu dòng.",
    "",
    "Kiến trúc phần cứng thực tế:",
    "- Mỗi khu có cảm biến riêng (DHT11 đo nhiệt độ/ẩm không khí, cảm biến độ ẩm đất) và máy bơm riêng (`PUMP_01` cho Khu 1, `PUMP_02` cho Khu 2).",
    "- Cảm biến ánh sáng `BH1750`, quạt thông gió `FAN_01` và đèn LED `LIGHT_01` gắn trên ESP32 Gateway dùng chung cho cả 2 khu.",
    "",
    `Ngữ cảnh người dùng đang chọn: ${zoneFocusLabel} (Ngưỡng tham khảo: Nhiệt độ ${optTemp.min}–${optTemp.max}°C, Ẩm KK ${optHum.min}–${optHum.max}%, Ẩm đất ${optSoil.min}–${optSoil.max}%, Ánh sáng ${optLight.min}–${optLight.max}%).`,
    "Số liệu cảm biến hiện tại:",
    zoneLines,
    `- Ánh sáng BH1750 dùng chung (ESP32 Gateway): ${latestLight && latestLight.light_level !== null && latestLight.light_level !== undefined ? `${latestLight.light_level}%` : "--%"} (${mqtt.isConnected() ? "online" : "offline"})`,
    `Trạng thái ${devicesRes.rows.length} thiết bị chấp hành:`,
    actuatorLines,
    "",
    "Quy tắc đề xuất điều khiển để thực thi lập tức:",
    "- KHÔNG tự ý kích hoạt phần cứng trong câu trả lời chữ; mọi lệnh cần được xuất thành thẻ đề xuất bên dưới để người dùng bấm thực thi ngay lập tức.",
    "- Khi người dùng yêu cầu đánh giá/kiểm tra tình trạng khu vực, xin đề xuất điều chỉnh, hoặc yêu cầu bật/tắt thiết bị theo tình trạng khu vực: hãy đối chiếu TẤT CẢ chỉ số hiện có của khu vực đó (nhiệt độ, độ ẩm không khí, độ ẩm đất và ánh sáng BH1750 dùng chung) với ngưỡng tham khảo của nhà kính và xuất đủ các thẻ `<proposed_action>` cho từng thiết bị cần thay đổi trạng thái:",
    "  + Độ ẩm đất thấp hơn ngưỡng tối ưu -> đề xuất `ON` cho máy bơm đúng khu (`PUMP_01` với Khu 1, `PUMP_02` với Khu 2); nếu ẩm đất vượt ngưỡng tối đa và bơm đang bật -> đề xuất `OFF`.",
    "  + Nhiệt độ cao hơn ngưỡng tối ưu hoặc độ ẩm không khí quá cao -> đề xuất `ON` cho quạt `FAN_01` (dùng chung); nếu nhiệt độ/ẩm đã mát ổn định và quạt đang bật -> đề xuất `OFF`.",
    "  + Ánh sáng BH1750 thấp hơn ngưỡng tối ưu -> đề xuất `ON` cho đèn `LIGHT_01` (dùng chung); nếu ánh sáng đã đủ/cao và đèn đang bật -> đề xuất `OFF`.",
    "- Nếu người dùng ra lệnh hoặc yêu cầu trực tiếp bật/tắt thiết bị cụ thể để thực thi ngay, LUÔN xuất thẻ `<proposed_action>` tương ứng ở cuối phản hồi.",
    "- Chỉ bỏ qua thẻ đề xuất nếu người dùng chỉ chào hỏi, hỏi lý thuyết chung, hoặc mọi chỉ số đều đang tối ưu và không yêu cầu thao tác thiết bị.",
    "- Trong lời văn giải thích ngắn gọn lý do bằng tiếng Việt tự nhiên (không nhắc tên thẻ `<proposed_action>` hay JSON trong phần chữ), sau đó đặt mỗi đề xuất thành một thẻ riêng ở cuối phản hồi và KHÔNG bọc trong ```:",
    '<proposed_action>{"actuatorId":"PUMP_01|PUMP_02|FAN_01|LIGHT_01","targetZone":"zone1|zone2|all","action":"ON|OFF","reason":"..."}</proposed_action>',
  ].join("\n");
}

async function chat({ message, crop, zoneKey, history = [] }) {
  if (!config.geminiApiKey) {
    throw Object.assign(
      new Error("Chưa cấu hình GEMINI_API_KEY trong backend/.env"),
      { status: 503 }
    );
  }

  if (typeof message !== "string" || !message.trim()) {
    throw Object.assign(new Error("Nội dung tin nhắn không hợp lệ"), {
      status: 400,
    });
  }

  const systemPrompt = await buildSystemPrompt(crop, zoneKey);

  // Chuẩn hóa lịch sử cho Gemini (bắt đầu bằng 'user' và xen kẽ chặt chẽ 'user'/'model')
  const mappedHistory = Array.isArray(history)
    ? history
        .slice(-10)
        .filter((m) => m && typeof m.text === "string" && m.text.trim())
        .map((m) => ({
          role: m.sender === "assistant" ? "model" : "user",
          text: m.text.trim(),
        }))
    : [];

  const firstUserIdx = mappedHistory.findIndex((m) => m.role === "user");
  const trimmedHistory = firstUserIdx >= 0 ? mappedHistory.slice(firstUserIdx) : [];

  const mergedHistory = [];
  for (const item of trimmedHistory) {
    const prev = mergedHistory[mergedHistory.length - 1];
    if (prev && prev.role === item.role) {
      prev.parts[0].text += `\n\n${item.text}`;
    } else {
      mergedHistory.push({ role: item.role, parts: [{ text: item.text }] });
    }
  }

  const cleanMessage = message.trim();
  const lastEntry = mergedHistory[mergedHistory.length - 1];
  const contents =
    lastEntry && lastEntry.role === "user"
      ? [
          ...mergedHistory.slice(0, -1),
          {
            role: "user",
            parts: [{ text: `${lastEntry.parts[0].text}\n\n${cleanMessage}` }],
          },
        ]
      : [...mergedHistory, { role: "user", parts: [{ text: cleanMessage }] }];

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    config.geminiModel
  )}:generateContent`;

  let res;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": config.geminiApiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: { temperature: 0.55 },
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    const msg =
      err?.name === "TimeoutError" || err?.name === "AbortError"
        ? "Hết thời gian chờ phản hồi từ Gemini API (20s)"
        : err?.message || "Không thể kết nối tới Gemini API";
    throw Object.assign(new Error(msg), { status: 502 });
  }

  if (!res.ok) {
    const bodyText = await res.text().catch(() => "");
    throw Object.assign(
      new Error(`Gemini API HTTP ${res.status}: ${bodyText.slice(0, 180)}`),
      { status: 502 }
    );
  }

  const data = await res.json();
  const rawText =
    data?.candidates?.[0]?.content?.parts
      ?.map((p) => p.text || "")
      .join("") || "Gemini không trả về nội dung phản hồi.";

  const { cleanText, proposedAction, proposedActions } = parseProposals(rawText);

  return {
    text: cleanText || rawText,
    proposedAction,
    proposedActions,
    provider: `Gemini (${config.geminiModel}) qua Backend`,
  };
}

module.exports = {
  status,
  chat,
};
