#include <Arduino.h>
#if __has_include(<Network.h>)
  #include <Network.h>
#endif
#include <WiFi.h>
#include <WiFiUdp.h>
#include <Wire.h>
#include <ArduinoJson.h>
#include <mqtt_client.h>
#include <esp_crt_bundle.h>
#include <time.h>

// ===================== WIFI / HIVEMQ CLOUD =====================
const char* ssid = "YOUR_WIFI_SSID";
const char* password = "YOUR_WIFI_PASSWORD";

// Mang Wi-Fi noi bo do ESP32 Gateway tu phat cho cac ESP8266 SensorNode (IP co dinh 192.168.4.1)
const char* ap_ssid = "Greenhouse_Gateway";
const char* ap_password = "12345678";

// Cau hinh HiveMQ Broker:
// - true  : HiveMQ Cloud (TLS cong 8883 + Username/Password)
// - false : HiveMQ Public (broker.hivemq.com, cong 1883 - chi de test tam)
#define HIVEMQ_USE_TLS true

#if HIVEMQ_USE_TLS
  const char* mqtt_server = "YOUR_CLUSTER_HOST.s1.eu.hivemq.cloud";
  const uint16_t mqtt_port = 8883;
  const char* mqtt_user = "YOUR_MQTT_USERNAME";
  const char* mqtt_pass = "YOUR_MQTT_PASSWORD";
#else
  const char* mqtt_server = "broker.hivemq.com";
  const uint16_t mqtt_port = 1883;
  const char* mqtt_user = "";
  const char* mqtt_pass = "";
#endif

// ===================== GIAO TIEP UDP NOI BO VOI SENSOR NODE =====================
#define NODE_UDP_PORT 4210
#define UDP_PUSH_MAX_RETRIES 20
#define UDP_PUSH_RETRY_INTERVAL_MS 250UL

WiFiUDP g_udp;
IPAddress g_nodeIp[3] = {
  IPAddress(0, 0, 0, 0),
  IPAddress(192, 168, 4, 11),
  IPAddress(192, 168, 4, 12)
};
uint16_t g_nodePort[3] = {0, NODE_UDP_PORT, NODE_UDP_PORT};
uint32_t g_pumpCmdSeq[3] = {0, 0, 0};
uint8_t g_udpPushRetriesLeft[3] = {0, 0, 0};
unsigned long g_lastUdpPushMs[3] = {0, 0, 0};

// ===================== NATIVE ESP-IDF MQTT (NON-BLOCKING + QOS 1) =====================
struct IncomingMqttMsg {
  char topic[96];
  char payload[512];
};

static esp_mqtt_client_handle_t g_mqttClient = nullptr;
static QueueHandle_t g_mqttRxQueue = nullptr;
static volatile bool g_mqttConnected = false;
static bool g_mqttStarted = false;
static char g_mqttClientId[40] = {0};

// ===================== TB6612: LED / QUAT (THIET BI CHUNG 2 NODE) =====================
#define PIN_STBY  4
#define PIN_AIN1 16
#define PIN_AIN2 17
#define PIN_PWMA  5
#define PIN_BIN1 27
#define PIN_BIN2 26
#define PIN_PWMB 25

// ===================== CAM BIEN ANH SANG BH1750 (I2C) =====================
#define PIN_I2C_SDA 21
#define PIN_I2C_SCL 22
#define BH1750_ADDR_LOW  0x23
#define BH1750_ADDR_HIGH 0x5C
#define BH1750_CMD_POWER_ON 0x01
#define BH1750_CMD_CONT_HRES 0x10
#define BH1750_MAX_LUX 10000.0f // 10000 lux -> 100% (dieu chinh theo moi truong thuc te)
const float LIGHT_EMA_ALPHA = 0.4f;

// ===================== BAO VE FAILSAFE MQTT =====================
const unsigned long MQTT_FAILSAFE_TIMEOUT_MS = 30000UL; // Tu ngat bom neu mat MQTT > 30s

// ===================== CONTRACT & TRANG THAI =====================
#define GATEWAY_NODE_CODE "ESP32_GATEWAY"
#define MQTT_TOPIC_PREFIX "greenhouse/v1/nodes/"
#define CMD_HISTORY_SIZE  16

static const uint32_t MIN_VALID_EPOCH = 1700000000UL;

struct CommandHistoryEntry {
  bool   used;
  String commandId;
  String deviceCode;
  bool   isOn;
};

struct PendingPumpCommand {
  bool   active;
  String targetNode;
  String commandId;
  int    attemptCount;
  String deviceCode;
  bool   requestedIsOn;
};

static CommandHistoryEntry g_cmdHistory[CMD_HISTORY_SIZE];
static size_t g_cmdHistoryWriteIdx = 0;

unsigned long lastReceivedTime[3] = {0, 0, 0};
bool isNodeOnline[3] = {false, false, false};

// Chu ky gui du lieu xuong cac Node (giay).
int currentNodeIntervalSec = 5;

// Lenh ON/OFF do Server gui qua MQTT, luu rieng cho tung Node.
// Gateway chi chuyen tiep lenh, khong tu tinh nguong do am.
bool pumpCommand[3] = {false, false, false};
bool g_pumpState[3] = {false, false, false};
bool g_pumpStateKnown[3] = {false, false, false};
bool g_pumpLocked[3] = {false, false, false};
bool g_pumpUnlockRequested[3] = {false, false, false};
String pumpTargetNode[3] = {"", GATEWAY_NODE_CODE, GATEWAY_NODE_CODE};
PendingPumpCommand pendingPumpCmd[3];

unsigned long lastTelemetryPublishMs[3] = {0, 0, 0};
bool hasPublishedTelemetry[3] = {false, false, false};

bool g_ledState = false;
bool g_fanState = false;

uint8_t g_bh1750Addr = 0;
bool g_bh1750Ready = false;
float g_lightEma = 0.0f;
bool g_lightEmaInitialized = false;
float g_lastLux = NAN;

unsigned long mqttDisconnectedSinceMs = 0;
bool mqttFailsafeSyncPending = false;

unsigned long wifiDisconnectedSinceMs = 0;
unsigned long lastWifiReconnectAttemptMs = 0;
unsigned long lastGatewayLogMs = 0;
const unsigned long gatewayLogIntervalMs = 5000UL;
uint32_t globalSeqCounter = 0;

// ===================== PWM TUONG THICH CORE 2.x & 3.x =====================
static void initPwmOutputs() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcAttach(PIN_PWMA, 5000, 8);
  ledcAttach(PIN_PWMB, 5000, 8);
  ledcWrite(PIN_PWMA, 0);
  ledcWrite(PIN_PWMB, 0);
#else
  ledcSetup(0, 5000, 8);
  ledcAttachPin(PIN_PWMA, 0);
  ledcWrite(0, 0);

  ledcSetup(1, 5000, 8);
  ledcAttachPin(PIN_PWMB, 1);
  ledcWrite(1, 0);
#endif
}

static void setLedPwm(uint8_t duty) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(PIN_PWMA, duty);
#else
  ledcWrite(0, duty);
#endif
  g_ledState = (duty > 0);
}

static void setFanPwm(uint8_t duty) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(PIN_PWMB, duty);
#else
  ledcWrite(1, duty);
#endif
  g_fanState = (duty > 0);
}

// ===================== DONG BO GIO UTC QUA NTP =====================
static void civilFromDays(int64_t z, int& y, unsigned& m, unsigned& d) {
  z += 719468;
  const int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  const unsigned doe = static_cast<unsigned>(z - era * 146097);
  const unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  y = static_cast<int>(yoe) + static_cast<int>(era) * 400;
  const unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const unsigned mp = (5 * doy + 2) / 153;
  d = doy - (153 * mp + 2) / 5 + 1;
  m = mp + (mp < 10 ? 3 : -9);
  y += (m <= 2) ? 1 : 0;
}

static bool isTimeSynced() {
  time_t now = time(nullptr);
  return (now >= static_cast<time_t>(MIN_VALID_EPOCH));
}

static uint32_t getEpochUtc() {
  time_t now = time(nullptr);
  return (now >= static_cast<time_t>(MIN_VALID_EPOCH)) ? static_cast<uint32_t>(now) : 0;
}

static bool formatIso8601Utc(uint32_t epoch, char* out, size_t len) {
  if (epoch < MIN_VALID_EPOCH || !out || len < 21) return false;
  int64_t days = static_cast<int64_t>(epoch) / 86400LL;
  uint32_t rem = epoch % 86400UL;
  uint32_t hour = rem / 3600UL;
  rem %= 3600UL;
  uint32_t minute = rem / 60UL;
  uint32_t second = rem % 60UL;

  int year = 0;
  unsigned month = 0, day = 0;
  civilFromDays(days, year, month, day);
  snprintf(out, len, "%04d-%02u-%02uT%02u:%02u:%02uZ",
           year, month, day, hour, minute, second);
  return true;
}

// ===================== DOC CAM BIEN ANH SANG BH1750 =====================
static bool initBh1750At(uint8_t addr) {
  Wire.beginTransmission(addr);
  Wire.write(BH1750_CMD_POWER_ON);
  if (Wire.endTransmission() != 0) return false;

  delay(5);

  Wire.beginTransmission(addr);
  Wire.write(BH1750_CMD_CONT_HRES);
  if (Wire.endTransmission() != 0) return false;

  return true;
}

static bool initBh1750() {
  const uint8_t addrs[2] = {BH1750_ADDR_LOW, BH1750_ADDR_HIGH};
  for (int i = 0; i < 2; i++) {
    if (initBh1750At(addrs[i])) {
      g_bh1750Addr = addrs[i];
      g_bh1750Ready = true;
      delay(120);
      Serial.printf("[BH1750] Da khoi tao tai dia chi I2C 0x%02X (SDA=%d, SCL=%d)\n",
                    g_bh1750Addr, PIN_I2C_SDA, PIN_I2C_SCL);
      return true;
    }
  }

  g_bh1750Addr = 0;
  g_bh1750Ready = false;
  Serial.println("[BH1750] Khong tim thay cam bien tren I2C (0x23/0x5C)!");
  return false;
}

static int readLightPercent() {
  static unsigned long lastRetryMs = 0;
  if (!g_bh1750Ready) {
    unsigned long now = millis();
    if (lastRetryMs == 0 || (now - lastRetryMs >= 5000UL)) {
      lastRetryMs = now;
      initBh1750();
    }
    if (!g_bh1750Ready) {
      return g_lightEmaInitialized
                 ? constrain(static_cast<int>(lroundf(g_lightEma)), 0, 100)
                 : -1;
    }
  }

  uint8_t received = Wire.requestFrom(g_bh1750Addr, static_cast<uint8_t>(2));
  if (received < 2 || Wire.available() < 2) {
    g_bh1750Ready = false;
    g_lastLux = NAN;
    return g_lightEmaInitialized
               ? constrain(static_cast<int>(lroundf(g_lightEma)), 0, 100)
               : -1;
  }

  uint16_t raw = (static_cast<uint16_t>(Wire.read()) << 8) |
                 static_cast<uint16_t>(Wire.read());
  float lux = static_cast<float>(raw) / 1.2f;
  g_lastLux = lux;

  float instantPct = constrain((lux / BH1750_MAX_LUX) * 100.0f, 0.0f, 100.0f);

  if (!g_lightEmaInitialized) {
    g_lightEma = instantPct;
    g_lightEmaInitialized = true;
  } else {
    g_lightEma = LIGHT_EMA_ALPHA * instantPct + (1.0f - LIGHT_EMA_ALPHA) * g_lightEma;
  }

  return constrain(static_cast<int>(lroundf(g_lightEma)), 0, 100);
}

// ===================== CHONG LAP LENH & MQTT HELPERS =====================
static int findCommandInHistory(const char* commandId) {
  if (!commandId) return -1;
  for (size_t i = 0; i < CMD_HISTORY_SIZE; i++) {
    if (g_cmdHistory[i].used && g_cmdHistory[i].commandId == commandId) {
      return static_cast<int>(i);
    }
  }
  return -1;
}

static void recordCommandHistory(const char* commandId, const char* deviceCode, bool isOn) {
  g_cmdHistory[g_cmdHistoryWriteIdx].used = true;
  g_cmdHistory[g_cmdHistoryWriteIdx].commandId = commandId;
  g_cmdHistory[g_cmdHistoryWriteIdx].deviceCode = deviceCode;
  g_cmdHistory[g_cmdHistoryWriteIdx].isOn = isOn;
  g_cmdHistoryWriteIdx = (g_cmdHistoryWriteIdx + 1) % CMD_HISTORY_SIZE;
}

static bool getCurrentDeviceState(const char* deviceCode, bool& outIsOn) {
  if (strcmp(deviceCode, "LIGHT_01") == 0) { outIsOn = g_ledState; return true; }
  if (strcmp(deviceCode, "FAN_01") == 0)   { outIsOn = g_fanState; return true; }
  if (strcmp(deviceCode, "PUMP_01") == 0)  { outIsOn = g_pumpState[1]; return true; }
  if (strcmp(deviceCode, "PUMP_02") == 0)  { outIsOn = g_pumpState[2]; return true; }
  return false;
}

static bool mqttEnqueueQos1(const char* topic, const String& payload) {
  if (!g_mqttClient || !g_mqttStarted) return false;
  int msgId = esp_mqtt_client_enqueue(
      g_mqttClient, topic, payload.c_str(), static_cast<int>(payload.length()), 1, 0, true);
  return (msgId >= 0);
}

static void publishDeviceStateOnly(const char* targetNode, const char* deviceCode, bool isOn) {
  if (!g_mqttClient || !g_mqttStarted || !isTimeSynced()) return;

  char observedAt[25];
  if (!formatIso8601Utc(getEpochUtc(), observedAt, sizeof(observedAt))) return;

  StaticJsonDocument<256> stateDoc;
  stateDoc["schema_version"] = 1;
  stateDoc["device_code"] = deviceCode;
  stateDoc["is_on"] = isOn;
  stateDoc["observed_at"] = observedAt;

  String stateOut;
  serializeJson(stateDoc, stateOut);

  String stateTopic = String(MQTT_TOPIC_PREFIX) + targetNode + "/states";
  bool ok = mqttEnqueueQos1(stateTopic.c_str(), stateOut);
  Serial.printf("[MQTT STATE] %s -> %s | %s\n",
                stateTopic.c_str(), ok ? "QUEUED_QOS1" : "FAIL", stateOut.c_str());
}

static void publishAckAndState(const char* targetNode, const char* commandId,
                               int attemptCount, const char* deviceCode,
                               bool success, bool reportedIsOn) {
  if (!g_mqttClient || !g_mqttStarted) return;

  StaticJsonDocument<256> ackDoc;
  ackDoc["schema_version"] = 1;
  ackDoc["command_id"] = commandId;
  ackDoc["attempt_count"] = attemptCount;
  ackDoc["device_code"] = deviceCode;
  ackDoc["success"] = success;
  ackDoc["reported_is_on"] = reportedIsOn;

  String ackOut;
  serializeJson(ackDoc, ackOut);

  String ackTopic = String(MQTT_TOPIC_PREFIX) + targetNode + "/acks";
  bool ok = mqttEnqueueQos1(ackTopic.c_str(), ackOut);
  Serial.printf("[MQTT ACK] %s -> %s | %s\n",
                ackTopic.c_str(), ok ? "QUEUED_QOS1" : "FAIL", ackOut.c_str());

  if (success) {
    publishDeviceStateOnly(targetNode, deviceCode, reportedIsOn);
  }
}

static bool publishTelemetryForZone(int nodeId, float temp, float humi, int soil, int lightPercent) {
  if (!g_mqttConnected) {
    Serial.println("[MQTT] Chua ket noi HiveMQ, bo qua gui telemetry.");
    return false;
  }
  if (!isTimeSynced()) {
    Serial.println("[TIME] Dang cho dong bo gio NTP, bo qua gui telemetry.");
    return false;
  }

  bool tempValid = !isnan(temp) && temp >= -40.0f && temp <= 100.0f;
  bool humiValid = !isnan(humi) && humi >= 0.0f && humi <= 100.0f;
  bool soilValid = (soil >= 0 && soil <= 100);
  bool lightValid = (lightPercent >= 0 && lightPercent <= 100);

  if (lightPercent < -1 || lightPercent > 100 ||
      (!tempValid && !humiValid && !soilValid && !lightValid)) {
    Serial.println("[TELEMETRY] Gia tri cam bien ngoai nguong hop le.");
    return false;
  }

  const char* nodeCode = (nodeId == 1) ? "ESP8266_ZONE_1" : "ESP8266_ZONE_2";
  uint32_t epoch = getEpochUtc();
  char recordedAt[25];
  if (!formatIso8601Utc(epoch, recordedAt, sizeof(recordedAt))) return false;

  globalSeqCounter++;
  char messageId[100];
  snprintf(messageId, sizeof(messageId), "%s_%lu_%lu",
           nodeCode, static_cast<unsigned long>(epoch), static_cast<unsigned long>(globalSeqCounter));

  StaticJsonDocument<512> doc;
  doc["schema_version"] = 1;
  doc["node_code"] = nodeCode;
  doc["message_id"] = messageId;

  char tBuf[12], hBuf[12], sBuf[12], lBuf[12];
  if (tempValid) {
    snprintf(tBuf, sizeof(tBuf), "%.1f", temp);
    doc["temperature"] = serialized(tBuf);
  } else {
    doc["temperature"] = nullptr;
  }

  if (humiValid) {
    snprintf(hBuf, sizeof(hBuf), "%.1f", humi);
    doc["humidity"] = serialized(hBuf);
  } else {
    doc["humidity"] = nullptr;
  }

  if (soilValid) {
    snprintf(sBuf, sizeof(sBuf), "%.1f", static_cast<float>(soil));
    doc["soil_moisture"] = serialized(sBuf);
  } else {
    doc["soil_moisture"] = nullptr;
  }

  if (lightValid) {
    snprintf(lBuf, sizeof(lBuf), "%.1f", static_cast<float>(lightPercent));
    doc["light_level"] = serialized(lBuf);
  } else {
    doc["light_level"] = nullptr;
  }

  doc["recorded_at"] = recordedAt;

  String jsonOut;
  serializeJson(doc, jsonOut);

  String topic = String(MQTT_TOPIC_PREFIX) + nodeCode + "/telemetry";
  bool ok = mqttEnqueueQos1(topic.c_str(), jsonOut);
  Serial.printf("[MQTT TX] %s -> %s | %s\n",
                topic.c_str(), ok ? "QUEUED_QOS1" : "FAIL", jsonOut.c_str());
  return ok;
}

// ===================== DAY LENH UDP TUC THI XUONG NODE =====================
static void sendUdpJsonToNode(int nodeId, const char* msgType) {
  if (nodeId < 1 || nodeId > 2) return;
  if (g_nodePort[nodeId] == 0) return;

  StaticJsonDocument<256> doc;
  doc["type"] = msgType;
  doc["node_id"] = nodeId;
  doc["cmd_seq"] = g_pumpCmdSeq[nodeId];
  doc["interval"] = currentNodeIntervalSec;
  doc["pump_command"] = pumpCommand[nodeId] ? 1 : 0;
  doc["unlock_pump"] = g_pumpUnlockRequested[nodeId] ? 1 : 0;

  char outBuf[256];
  size_t len = serializeJson(doc, outBuf, sizeof(outBuf));
  if (len == 0) return;

  g_udp.beginPacket(g_nodeIp[nodeId], g_nodePort[nodeId]);
  g_udp.write(reinterpret_cast<const uint8_t*>(outBuf), len);
  g_udp.endPacket();
}

static void triggerImmediatePumpPush(int nodeId) {
  if (nodeId < 1 || nodeId > 2) return;
  g_pumpCmdSeq[nodeId]++;
  g_udpPushRetriesLeft[nodeId] = UDP_PUSH_MAX_RETRIES;
  g_lastUdpPushMs[nodeId] = millis();
  sendUdpJsonToNode(nodeId, "cmd");
}

static void processUdpPushRetries(unsigned long now) {
  for (int id = 1; id <= 2; id++) {
    if (g_udpPushRetriesLeft[id] == 0) continue;
    if (!pendingPumpCmd[id].active && !g_pumpUnlockRequested[id]) {
      g_udpPushRetriesLeft[id] = 0;
      continue;
    }
    if (now - g_lastUdpPushMs[id] >= UDP_PUSH_RETRY_INTERVAL_MS) {
      g_lastUdpPushMs[id] = now;
      g_udpPushRetriesLeft[id]--;
      sendUdpJsonToNode(id, "cmd");
    }
  }
}

// ===================== XU LY LENH TU HIVEMQ =====================
static bool extractNodeCodeFromCommandTopic(const char* topic, char* outNodeCode, size_t maxLen) {
  if (!topic) return false;
  const char* prefix = MQTT_TOPIC_PREFIX;
  const char* suffix = "/commands";
  size_t prefixLen = strlen(prefix);
  size_t suffixLen = strlen(suffix);
  size_t topicLen = strlen(topic);

  if (topicLen <= prefixLen + suffixLen) return false;
  if (strncmp(topic, prefix, prefixLen) != 0) return false;
  if (strcmp(topic + topicLen - suffixLen, suffix) != 0) return false;

  size_t nodeLen = topicLen - prefixLen - suffixLen;
  if (nodeLen == 0 || nodeLen >= maxLen) return false;

  memcpy(outNodeCode, topic + prefixLen, nodeLen);
  outNodeCode[nodeLen] = '\0';
  return true;
}

static bool executeGatewayActuator(const char* commandId, const char* deviceCode,
                                   bool requestedIsOn, bool& outReportedIsOn) {
  if (strcmp(deviceCode, "LIGHT_01") == 0) {
    setLedPwm(requestedIsOn ? 255 : 0);
    outReportedIsOn = g_ledState;
  } else if (strcmp(deviceCode, "FAN_01") == 0) {
    setFanPwm(requestedIsOn ? 255 : 0);
    outReportedIsOn = g_fanState;
  } else {
    outReportedIsOn = false;
    return false;
  }

  recordCommandHistory(commandId, deviceCode, requestedIsOn);
  Serial.printf("[ACTUATOR] %s -> %s (cmd_id=%s)\n",
                deviceCode, requestedIsOn ? "BAT" : "TAT", commandId);
  return true;
}

static void handleIncomingMqttMessage(const char* topic, const char* payload) {
  String message(payload);
  message.trim();

  if (strcmp(topic, "greenhouse/v1/gateway/interval") == 0) {
    int sec = message.toInt();
    if (sec >= 1 && sec <= 3600) {
      currentNodeIntervalSec = sec;
      Serial.printf("[MQTT] Chu ky Node: %d giay\n", sec);
      for (int id = 1; id <= 2; id++) {
        if (isNodeOnline[id]) sendUdpJsonToNode(id, "cmd");
      }
    }
    return;
  }

  char targetNode[64];
  if (!extractNodeCodeFromCommandTopic(topic, targetNode, sizeof(targetNode))) {
    return;
  }

  StaticJsonDocument<512> cmdDoc;
  DeserializationError err = deserializeJson(cmdDoc, message);
  if (err) {
    Serial.printf("[MQTT RX] JSON loi: %s\n", err.c_str());
    return;
  }

  if ((cmdDoc["schema_version"] | 0) != 1 ||
      !cmdDoc["command_id"].is<const char*>() ||
      !cmdDoc["attempt_count"].is<int>() ||
      !cmdDoc["device_code"].is<const char*>() ||
      !cmdDoc["is_on"].is<bool>()) {
    Serial.printf("[MQTT RX] Lenh khong dung contract: %s\n", message.c_str());
    return;
  }

  const char* cmdId = cmdDoc["command_id"].as<const char*>();
  int attemptCount = cmdDoc["attempt_count"].as<int>();
  const char* dev = cmdDoc["device_code"].as<const char*>();
  const char* action = cmdDoc["action"] | "";
  bool isOn = cmdDoc["is_on"].as<bool>();

  if (strcmp(action, "set_power") != 0) {
    publishAckAndState(targetNode, cmdId, attemptCount, dev, false, false);
    return;
  }

  int histIdx = findCommandInHistory(cmdId);
  if (histIdx >= 0) {
    bool reported = false;
    if (g_cmdHistory[histIdx].deviceCode != dev ||
        g_cmdHistory[histIdx].isOn != isOn ||
        !getCurrentDeviceState(dev, reported)) {
      publishAckAndState(targetNode, cmdId, attemptCount, dev, false, false);
      return;
    }
    publishAckAndState(targetNode, cmdId, attemptCount, dev, true, reported);
    return;
  }

  // May bom dat tai D1 cua tung ESP8266 Node -> day UDP ngay lap tuc va cho Node xac nhan.
  if (strcmp(dev, "PUMP_01") == 0 || strcmp(dev, "PUMP_02") == 0) {
    int nodeId = (strcmp(dev, "PUMP_01") == 0) ? 1 : 2;
    if (isOn && g_pumpLocked[nodeId]) {
      publishAckAndState(targetNode, cmdId, attemptCount, dev, false, false);
      Serial.printf("[SAFETY] Tu choi lenh BAT %s vi Node %d dang khoa chong ngap (gui lenh TAT de mo khoa)\n",
                    dev, nodeId);
      return;
    }

    if (!isOn && g_pumpLocked[nodeId]) {
      g_pumpUnlockRequested[nodeId] = true;
    }

    pumpCommand[nodeId] = isOn;
    pumpTargetNode[nodeId] = targetNode;

    if (pendingPumpCmd[nodeId].active && pendingPumpCmd[nodeId].commandId == cmdId) {
      if (pendingPumpCmd[nodeId].requestedIsOn != isOn) {
        publishAckAndState(targetNode, cmdId, attemptCount, dev, false, false);
        return;
      }
      pendingPumpCmd[nodeId].targetNode = targetNode;
      pendingPumpCmd[nodeId].attemptCount = attemptCount;
      triggerImmediatePumpPush(nodeId);
      Serial.printf("[MQTT] Lap lai lenh bom Node %d -> UDP push | %s=%s\n",
                    nodeId, dev, isOn ? "ON" : "OFF");
      return;
    }

    pendingPumpCmd[nodeId].active = true;
    pendingPumpCmd[nodeId].targetNode = targetNode;
    pendingPumpCmd[nodeId].commandId = cmdId;
    pendingPumpCmd[nodeId].attemptCount = attemptCount;
    pendingPumpCmd[nodeId].deviceCode = dev;
    pendingPumpCmd[nodeId].requestedIsOn = isOn;

    triggerImmediatePumpPush(nodeId);
    Serial.printf("[MQTT] Lenh Server -> UDP push Node %d | %s: %s\n",
                  nodeId, dev, isOn ? "ON" : "OFF");
    return;
  }

  bool reportedIsOn = false;
  bool ok = executeGatewayActuator(cmdId, dev, isOn, reportedIsOn);
  publishAckAndState(targetNode, cmdId, attemptCount, dev, ok, reportedIsOn);
}

// ===================== ESP-IDF MQTT EVENT HANDLER (TASK NEN) =====================
static void mqttEventHandler(void* handler_args, esp_event_base_t base, int32_t event_id, void* event_data) {
  (void)handler_args;
  (void)base;
  esp_mqtt_event_handle_t event = static_cast<esp_mqtt_event_handle_t>(event_data);

  static IncomingMqttMsg s_rxAsm;
  static bool s_rxValid = false;

  switch (static_cast<esp_mqtt_event_id_t>(event_id)) {
    case MQTT_EVENT_CONNECTED: {
      g_mqttConnected = true;
      Serial.println("[MQTT] Ket noi HiveMQ thanh cong (esp_mqtt_client, QoS 1)");
      String cmdTopic = String(MQTT_TOPIC_PREFIX) + "+/commands";
      esp_mqtt_client_subscribe_single(event->client, cmdTopic.c_str(), 1);
      esp_mqtt_client_subscribe_single(event->client, "greenhouse/v1/gateway/interval", 1);
      Serial.printf("[MQTT] Da subscribe QoS 1: %s\n", cmdTopic.c_str());
      break;
    }

    case MQTT_EVENT_DISCONNECTED: {
      g_mqttConnected = false;
      Serial.println("[MQTT] Mat ket noi HiveMQ, tu dong ket noi lai...");
      break;
    }

    case MQTT_EVENT_DATA: {
      if (event->current_data_offset == 0) {
        s_rxValid = false;
        if (event->topic && event->topic_len > 0 &&
            event->topic_len < static_cast<int>(sizeof(s_rxAsm.topic)) &&
            event->total_data_len >= 0 &&
            event->total_data_len < static_cast<int>(sizeof(s_rxAsm.payload))) {
          memcpy(s_rxAsm.topic, event->topic, event->topic_len);
          s_rxAsm.topic[event->topic_len] = '\0';
          memset(s_rxAsm.payload, 0, sizeof(s_rxAsm.payload));
          s_rxValid = true;
        }
      }

      if (s_rxValid && event->data && event->data_len > 0 &&
          (event->current_data_offset + event->data_len) < static_cast<int>(sizeof(s_rxAsm.payload))) {
        memcpy(s_rxAsm.payload + event->current_data_offset, event->data, event->data_len);
      } else if (event->data_len > 0) {
        s_rxValid = false;
      }

      if (s_rxValid && (event->current_data_offset + event->data_len) >= event->total_data_len) {
        s_rxAsm.payload[event->total_data_len] = '\0';
        if (g_mqttRxQueue) {
          xQueueSend(g_mqttRxQueue, &s_rxAsm, 0);
        }
        s_rxValid = false;
      }
      break;
    }

    case MQTT_EVENT_ERROR: {
      if (event->error_handle) {
        Serial.printf("[MQTT ERR] type=%d tls_err=0x%x rc=%d errno=%d\n",
                      static_cast<int>(event->error_handle->error_type),
                      static_cast<unsigned int>(event->error_handle->esp_tls_last_esp_err),
                      static_cast<int>(event->error_handle->connect_return_code),
                      event->error_handle->esp_transport_sock_errno);
      }
      break;
    }

    default:
      break;
  }
}

static void initMqttClient() {
  g_mqttRxQueue = xQueueCreate(16, sizeof(IncomingMqttMsg));
  snprintf(g_mqttClientId, sizeof(g_mqttClientId), "ESP32Gateway-%08lX",
           static_cast<unsigned long>(ESP.getEfuseMac()));

  esp_mqtt_client_config_t mqtt_cfg = {};
  mqtt_cfg.broker.address.hostname = mqtt_server;
  mqtt_cfg.broker.address.port = mqtt_port;
#if HIVEMQ_USE_TLS
  mqtt_cfg.broker.address.transport = MQTT_TRANSPORT_OVER_SSL;
  mqtt_cfg.broker.verification.crt_bundle_attach = esp_crt_bundle_attach;
#else
  mqtt_cfg.broker.address.transport = MQTT_TRANSPORT_OVER_TCP;
#endif
  mqtt_cfg.credentials.client_id = g_mqttClientId;
  if (strlen(mqtt_user) > 0) {
    mqtt_cfg.credentials.username = mqtt_user;
    mqtt_cfg.credentials.authentication.password = mqtt_pass;
  }
  mqtt_cfg.session.keepalive = 15;
  mqtt_cfg.session.message_retransmit_timeout = 2000;
  mqtt_cfg.network.reconnect_timeout_ms = 2000;
  mqtt_cfg.network.timeout_ms = 5000;
  mqtt_cfg.buffer.size = 2048;
  mqtt_cfg.buffer.out_size = 2048;
  mqtt_cfg.outbox.limit = 16384;
  mqtt_cfg.task.stack_size = 6144;
  mqtt_cfg.task.priority = 5;

  g_mqttClient = esp_mqtt_client_init(&mqtt_cfg);
  if (g_mqttClient) {
    esp_mqtt_client_register_event(g_mqttClient, MQTT_EVENT_ANY, mqttEventHandler, nullptr);
  } else {
    Serial.println("[MQTT] Khoi tao esp_mqtt_client that bai!");
  }
}

// ===================== NHAN GOI UDP TU SENSOR NODE =====================
static void handleUdpPackets() {
  int packetSize = 0;
  while ((packetSize = g_udp.parsePacket()) > 0) {
    char buf[512];
    int toRead = (packetSize < static_cast<int>(sizeof(buf) - 1))
                     ? packetSize
                     : static_cast<int>(sizeof(buf) - 1);
    int len = g_udp.read(buf, toRead);
    if (packetSize > toRead) {
      g_udp.flush();
    }
    if (len <= 0) continue;
    buf[len] = '\0';

    StaticJsonDocument<512> doc;
    DeserializationError error = deserializeJson(doc, buf);
    if (error) continue;

    int id = doc["id"] | 0;
    if (id < 1 || id > 2) continue;

    g_nodeIp[id] = g_udp.remoteIP();
    g_nodePort[id] = g_udp.remotePort();

    // Phan hoi ngay lap tuc cho Node de reset Watchdog va dong bo lenh/chu ky.
    sendUdpJsonToNode(id, "reply");

    unsigned long now = millis();
    lastReceivedTime[id] = now;
    if (!isNodeOnline[id]) {
      isNodeOnline[id] = true;
      Serial.printf("[HEARTBEAT] Node %d ONLINE (%s:%u)\n",
                    id, g_nodeIp[id].toString().c_str(), g_nodePort[id]);
    }

    // Xu ly trang thai khoa an toan (No-Response Lockout) tu Node.
    bool nodePumpLocked = doc["pump_locked"] | false;
    if (nodePumpLocked) {
      if (!g_pumpLocked[id]) {
        g_pumpLocked[id] = true;
        pumpCommand[id] = false;
        Serial.printf("[SAFETY] Node %d KHOA BOM CHONG NGAP (cam bien khong phan hoi)!\n", id);
      }
      if (pendingPumpCmd[id].active && pendingPumpCmd[id].requestedIsOn) {
        publishAckAndState(pendingPumpCmd[id].targetNode.c_str(),
                           pendingPumpCmd[id].commandId.c_str(),
                           pendingPumpCmd[id].attemptCount,
                           pendingPumpCmd[id].deviceCode.c_str(),
                           false,
                           false);
        pendingPumpCmd[id].active = false;
        g_udpPushRetriesLeft[id] = 0;
      }
    } else if (g_pumpLocked[id] || g_pumpUnlockRequested[id]) {
      g_pumpLocked[id] = false;
      g_pumpUnlockRequested[id] = false;
      Serial.printf("[SAFETY] Node %d da mo khoa bom an toan.\n", id);
    }

    // Xu ly trang thai bom thuc te tu Node truoc phan telemetry.
    if (doc.containsKey("pump_state") && doc["pump_state"].is<bool>()) {
      bool actualPumpState = doc["pump_state"].as<bool>();
      const char* pumpCode = (id == 1) ? "PUMP_01" : "PUMP_02";

      if (pendingPumpCmd[id].active && actualPumpState == pendingPumpCmd[id].requestedIsOn) {
        recordCommandHistory(pendingPumpCmd[id].commandId.c_str(),
                             pendingPumpCmd[id].deviceCode.c_str(),
                             actualPumpState);
        publishAckAndState(pendingPumpCmd[id].targetNode.c_str(),
                           pendingPumpCmd[id].commandId.c_str(),
                           pendingPumpCmd[id].attemptCount,
                           pendingPumpCmd[id].deviceCode.c_str(),
                           true,
                           actualPumpState);
        pendingPumpCmd[id].active = false;
        g_udpPushRetriesLeft[id] = 0;
      } else if (g_pumpStateKnown[id] && actualPumpState != g_pumpState[id]) {
        const char* target = pumpTargetNode[id].length() > 0
                                 ? pumpTargetNode[id].c_str()
                                 : GATEWAY_NODE_CODE;
        publishDeviceStateOnly(target, pumpCode, actualPumpState);
      }

      g_pumpState[id] = actualPumpState;
      g_pumpStateKnown[id] = true;
    }

    const char* pktType = doc["type"] | "telemetry";
    float temp = doc["t"].is<float>() ? doc["t"].as<float>() : NAN;
    float humi = doc["h"].is<float>() ? doc["h"].as<float>() : NAN;
    int soil = doc["s"].is<int>() ? doc["s"].as<int>() : -1;

    unsigned long intervalMs = static_cast<unsigned long>(currentNodeIntervalSec) * 1000UL;
    bool dueByType = (strcmp(pktType, "telemetry") == 0);
    if (dueByType || !hasPublishedTelemetry[id] || (now - lastTelemetryPublishMs[id] >= intervalMs)) {
      int lightPercent = readLightPercent();
      if (lightPercent >= 0 && !isnan(g_lastLux)) {
        Serial.printf("[GATEWAY] Node %d | T: %.1f C | H: %.1f %% | Soil: %d %% | Light: %d%% (%.1f lx)\n",
                      id, temp, humi, soil, lightPercent, g_lastLux);
      } else {
        Serial.printf("[GATEWAY] Node %d | T: %.1f C | H: %.1f %% | Soil: %d %% | Light: N/A\n",
                      id, temp, humi, soil);
      }
      if (publishTelemetryForZone(id, temp, humi, soil, lightPercent)) {
        lastTelemetryPublishMs[id] = now;
        hasPublishedTelemetry[id] = true;
      }
    }
  }
}

// ===================== FAILSAFE MQTT =====================
static void updateMqttFailsafe(unsigned long now) {
  if (g_mqttConnected) {
    mqttDisconnectedSinceMs = 0;
    if (mqttFailsafeSyncPending && isTimeSynced()) {
      if (g_pumpState[1]) {
        const char* target1 = pumpTargetNode[1].length() > 0 ? pumpTargetNode[1].c_str() : GATEWAY_NODE_CODE;
        publishDeviceStateOnly(target1, "PUMP_01", false);
      }
      if (g_pumpState[2]) {
        const char* target2 = pumpTargetNode[2].length() > 0 ? pumpTargetNode[2].c_str() : GATEWAY_NODE_CODE;
        publishDeviceStateOnly(target2, "PUMP_02", false);
      }
      mqttFailsafeSyncPending = false;
    }
    return;
  }

  if (mqttDisconnectedSinceMs == 0) {
    mqttDisconnectedSinceMs = now;
    return;
  }

  if (now - mqttDisconnectedSinceMs >= MQTT_FAILSAFE_TIMEOUT_MS) {
    if (pumpCommand[1] || pumpCommand[2]) {
      bool p1 = pumpCommand[1];
      bool p2 = pumpCommand[2];
      pumpCommand[1] = false;
      pumpCommand[2] = false;
      mqttFailsafeSyncPending = true;
      if (p1) triggerImmediatePumpPush(1);
      if (p2) triggerImmediatePumpPush(2);
      Serial.println("[SAFETY] Mat ket noi HiveMQ qua 30s -> Tu dong TAT bom!");
    }
  }
}

// ===================== KET NOI WIFI & KHOI DONG MQTT =====================
static void maintainWiFiAndMqtt(unsigned long now) {
  if (WiFi.status() == WL_CONNECTED) {
    wifiDisconnectedSinceMs = 0;
    if (!g_mqttStarted && g_mqttClient) {
      if (esp_mqtt_client_start(g_mqttClient) == ESP_OK) {
        g_mqttStarted = true;
        Serial.printf("[MQTT] Da bat dau task ket noi %s:%u\n", mqtt_server, mqtt_port);
      }
    }
    return;
  }

  if (wifiDisconnectedSinceMs == 0) {
    wifiDisconnectedSinceMs = now;
    return;
  }

  // Chi goi reconnect khi thuc su mat STA >= 20s (tranh quet kenh lam rot SoftAP).
  if ((now - wifiDisconnectedSinceMs >= 20000UL) &&
      (now - lastWifiReconnectAttemptMs >= 20000UL)) {
    lastWifiReconnectAttemptMs = now;
    Serial.printf("[WIFI] Mat STA qua 20s, dang thu reconnect toi %s...\n", ssid);
    WiFi.reconnect();
  }
}

// ===================== SETUP & LOOP =====================
void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n=== GATEWAY ESP32 - ESP_MQTT_CLIENT (QOS 1) + UDP PUSH ===");

  for (size_t i = 0; i < CMD_HISTORY_SIZE; i++) {
    g_cmdHistory[i].used = false;
  }
  for (int i = 0; i < 3; i++) {
    pendingPumpCmd[i].active = false;
  }

  // TB6612: dieu khien LED va quat dung chung cho 2 Node.
  pinMode(PIN_STBY, OUTPUT);
  digitalWrite(PIN_STBY, HIGH);

  pinMode(PIN_AIN1, OUTPUT);
  pinMode(PIN_AIN2, OUTPUT);
  digitalWrite(PIN_AIN1, HIGH);
  digitalWrite(PIN_AIN2, LOW);

  pinMode(PIN_BIN1, OUTPUT);
  pinMode(PIN_BIN2, OUTPUT);
  digitalWrite(PIN_BIN1, HIGH);
  digitalWrite(PIN_BIN2, LOW);

  initPwmOutputs();

  // Khoi tao cam bien anh sang BH1750 qua I2C (SDA=21, SCL=22).
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  delay(20);
  initBh1750();

  WiFi.persistent(false);
  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);
  WiFi.setAutoReconnect(true);
  WiFi.setTxPower(WIFI_POWER_19_5dBm);

  if (strlen(password) > 0) WiFi.begin(ssid, password);
  else WiFi.begin(ssid);

  Serial.printf("[WIFI] Dang ket noi %s", ssid);
  unsigned long waitStart = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - waitStart) < 12000UL) {
    delay(250);
    Serial.print(".");
  }
  Serial.println();

  int apChannel = 1;
  if (WiFi.status() == WL_CONNECTED) {
    int staCh = WiFi.channel();
    if (staCh >= 1 && staCh <= 13) apChannel = staCh;
    Serial.print("[WIFI] IP Gateway (STA): ");
    Serial.print(WiFi.localIP());
    Serial.printf(" | Kenh WiFi: %d\n", apChannel);
  } else {
    Serial.println("[WIFI] Chua vao duoc Wi-Fi luc boot, auto-reconnect dang chay ngam.");
  }

  WiFi.softAPConfig(IPAddress(192, 168, 4, 1),
                    IPAddress(192, 168, 4, 1),
                    IPAddress(255, 255, 255, 0));
  bool apOk = WiFi.softAP(ap_ssid, ap_password, apChannel, 0, 4);
  Serial.printf("[AP] Phat Wi-Fi noi bo '%s' (kenh %d): %s | IP: ",
                ap_ssid, apChannel, apOk ? "OK" : "FAIL");
  Serial.println(WiFi.softAPIP());

  g_udp.begin(NODE_UDP_PORT);
  Serial.printf("[UDP] Dang lang nghe SensorNode tai cong %d\n", NODE_UDP_PORT);

  configTime(0, 0, "pool.ntp.org", "time.nist.gov", "time.google.com");

  initMqttClient();
  if (WiFi.status() == WL_CONNECTED && g_mqttClient) {
    if (esp_mqtt_client_start(g_mqttClient) == ESP_OK) {
      g_mqttStarted = true;
      Serial.printf("[MQTT] Da bat dau task ket noi %s:%u\n", mqtt_server, mqtt_port);
    }
  }

  unsigned long now = millis();
  lastReceivedTime[1] = now;
  lastReceivedTime[2] = now;

  Serial.println("[ACTUATOR] Quat (FAN_01) & Den (LIGHT_01) dung chung tai ESP32 Gateway.");
  Serial.println("[PUMP] Relay bom nam tai D1 cua tung ESP8266; Gateway day lenh UDP & tra ACK QoS 1.");
}

void loop() {
  unsigned long now = millis();

  maintainWiFiAndMqtt(now);

  // Xu ly toan bo lenh den tu MQTT task qua FreeRTOS queue.
  if (g_mqttRxQueue) {
    IncomingMqttMsg msg;
    while (xQueueReceive(g_mqttRxQueue, &msg, 0) == pdTRUE) {
      handleIncomingMqttMessage(msg.topic, msg.payload);
    }
  }

  handleUdpPackets();
  processUdpPushRetries(millis());

  now = millis();
  updateMqttFailsafe(now);

  // Kiem tra trang thai ONLINE/OFFLINE cua tung Node.
  for (int id = 1; id <= 2; id++) {
    unsigned long timeoutMs = (currentNodeIntervalSec * 2000UL) + 5000UL;
    if (isNodeOnline[id] && (now - lastReceivedTime[id] > timeoutMs)) {
      isNodeOnline[id] = false;
      Serial.printf("[HEARTBEAT] Node %d OFFLINE\n", id);
    }
  }

  // In log tong hop moi 5 giay.
  if (now - lastGatewayLogMs >= gatewayLogIntervalMs) {
    lastGatewayLogMs = now;
    int lightPercent = readLightPercent();

    if (lightPercent >= 0 && !isnan(g_lastLux)) {
      Serial.printf("[STATUS] WiFi=%s | HiveMQ=%s | NTP=%s | Node1=%s | Node2=%s | BH1750=%d%% (%.1f lx)\n",
                    WiFi.status() == WL_CONNECTED ? "OK" : "DOWN",
                    g_mqttConnected ? "OK" : "DOWN",
                    isTimeSynced() ? "OK" : "WAIT",
                    isNodeOnline[1] ? "ONLINE" : "OFFLINE",
                    isNodeOnline[2] ? "ONLINE" : "OFFLINE",
                    lightPercent, g_lastLux);
    } else {
      Serial.printf("[STATUS] WiFi=%s | HiveMQ=%s | NTP=%s | Node1=%s | Node2=%s | BH1750=N/A\n",
                    WiFi.status() == WL_CONNECTED ? "OK" : "DOWN",
                    g_mqttConnected ? "OK" : "DOWN",
                    isTimeSynced() ? "OK" : "WAIT",
                    isNodeOnline[1] ? "ONLINE" : "OFFLINE",
                    isNodeOnline[2] ? "ONLINE" : "OFFLINE");
    }
  }
}
