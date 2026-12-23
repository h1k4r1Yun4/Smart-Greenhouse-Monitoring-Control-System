#include <Arduino.h>
#include <ESP8266WiFi.h>
#include <WiFiUdp.h>
#include <DHT.h>
#include <ArduinoJson.h>

// ============================================================
// ESP8266 SensorNode 1 (Khu 1 - PUMP_01, Relay D1 kich HIGH)
// ============================================================
#ifndef NODE_ID
#define NODE_ID 1
#endif

// Ket noi thang vao Wi-Fi noi bo do ESP32 Gateway phat (IP co dinh 192.168.4.1)
const char* ssid = "Greenhouse_Gateway";
const char* password = "12345678";

const IPAddress gatewayIp(192, 168, 4, 1);
const IPAddress subnetMask(255, 255, 255, 0);
const IPAddress localIp(192, 168, 4, NODE_ID == 1 ? 11 : 12);
const uint16_t GATEWAY_UDP_PORT = 4210;

WiFiUDP g_udp;

// ============================================================
// CAM BIEN
// ============================================================
#define DHTPIN D2
#define DHTTYPE DHT11
#define SOIL_PIN A0
DHT dht(DHTPIN, DHTTYPE);

// ============================================================
// RELAY MAY BOM TAI SENSOR NODE 1 (D1 = GPIO5, kich HIGH)
// ============================================================
#define PUMP_RELAY_PIN D1
#ifndef RELAY_ACTIVE_LOW
#define RELAY_ACTIVE_LOW false
#endif

// ============================================================
// HIEU CHUAN & LOC NHIEU CAM BIEN DO AM DAT (MEDIAN + EMA)
// ============================================================
#define SOIL_RAW_DRY 1023
#define SOIL_RAW_WET 0
#define SOIL_ADC_SAMPLES 9
#define SOIL_ADC_SAMPLE_DELAY_MS 2
const float SOIL_EMA_ALPHA = 0.35f;

// ============================================================
// CHU KY & BAO VE CHONG NGAP UNG (PULSE & SOAK + WATCHDOG)
// Node van lay mau cam bien; Server moi la noi xu ly dieu kien AUTO.
// ============================================================
const unsigned long SENSOR_SAMPLE_INTERVAL_MS = 2000UL;
unsigned long reportIntervalMs = 5000UL;
unsigned long lastSensorSampleMs = 0;
unsigned long lastReportMs = 0;
unsigned long wifiDisconnectedSinceMs = 0;
unsigned long lastWiFiReconnectMs = 0;

const unsigned long PUMP_PULSE_ON_MS = 8000UL;        // Bom toi da 8 giay moi nhip
const unsigned long PUMP_SOAK_OFF_MS = 45000UL;       // Nghi 45 giay cho nuoc tham dat
const unsigned long PUMP_FAST_POLL_MS = 1500UL;       // Gui nhanh 1.5s khi dang bom
const unsigned long PUMP_SOAK_POLL_MS = 5000UL;       // Gui toi da 5s khi dang nghi tham
const unsigned long PUMP_COMM_WATCHDOG_MS = 15000UL;  // Tu ngat neu mat ket noi > 15s khi bom dang bat
const uint8_t MAX_PULSES_WITHOUT_GAIN = 3;            // Khoa bom sau 3 nhip khong thay tang am
const int MIN_SOIL_GAIN_PCT = 2;                      // Muc tang toi thieu (+2%) sau moi nhip
const int UNLOCK_SOIL_GAIN_PCT = 5;                   // Tu mo khoa neu dat tang >= +5% so voi luc khoa

enum PumpCycleMode {
  PUMP_IDLE,
  PUMP_PULSE_ON,
  PUMP_SOAK_OFF,
  PUMP_LOCKED
};

float temperature = NAN;
float humidity = NAN;
int soilPercent = -1;
bool dhtValid = false;

float soilEma = 0.0f;
bool soilEmaInitialized = false;
int lastMedianRawSoil = 0;

PumpCycleMode pumpMode = PUMP_IDLE;
bool serverDesiredPump = false;
bool pumpRelayIsOn = false;
unsigned long pumpPhaseStartMs = 0;
unsigned long lastGatewayContactMs = 0;
int baselineSoilAtCycleStart = -1;
uint8_t pulsesWithoutGain = 0;
bool needImmediateStateReport = false;

bool g_stateReplyPending = false;
uint8_t g_stateRetryCount = 0;
unsigned long g_lastStateSendMs = 0;

// ------------------------------------------------------------
void sendDataToGateway(const char* msgType);
void handleUdpPackets();

bool getReportedPumpState() {
  return (pumpMode == PUMP_PULSE_ON || pumpMode == PUMP_SOAK_OFF);
}

static void writePumpRelayHardware(bool turnOn) {
#if RELAY_ACTIVE_LOW
  if (turnOn) {
    pinMode(PUMP_RELAY_PIN, OUTPUT);
    digitalWrite(PUMP_RELAY_PIN, LOW);
  } else {
    // Tha noi (Hi-Z) khi OFF de tranh dong ro tu module relay 5V sang chan 3.3V
    pinMode(PUMP_RELAY_PIN, INPUT);
  }
#else
  pinMode(PUMP_RELAY_PIN, OUTPUT);
  digitalWrite(PUMP_RELAY_PIN, turnOn ? HIGH : LOW);
#endif
}

bool setPhysicalPumpRelay(bool turnOn) {
  if (pumpRelayIsOn == turnOn) return false;

  pumpRelayIsOn = turnOn;
  writePumpRelayHardware(turnOn);

  Serial.printf("[PUMP] Node %d relay vat ly: %s\n",
                NODE_ID, turnOn ? "ON" : "OFF");
  return true;
}

void triggerStateRetry() {
  needImmediateStateReport = true;
  g_stateReplyPending = true;
  g_stateRetryCount = 0;
  g_lastStateSendMs = 0;
}

void updatePumpControl(unsigned long now) {
  if (pumpMode == PUMP_LOCKED) {
    setPhysicalPumpRelay(false);
    if (soilPercent >= 0 &&
        baselineSoilAtCycleStart >= 0 &&
        (soilPercent - baselineSoilAtCycleStart) >= UNLOCK_SOIL_GAIN_PCT) {
      pumpMode = PUMP_IDLE;
      pulsesWithoutGain = 0;
      serverDesiredPump = false;
      triggerStateRetry();
      Serial.printf("[SAFETY] Node %d tu mo khoa do do am dat da tang (%d%% -> %d%%)\n",
                    NODE_ID, baselineSoilAtCycleStart, soilPercent);
    }
    return;
  }

  if (pumpMode == PUMP_PULSE_ON || pumpMode == PUMP_SOAK_OFF) {
    if (WiFi.status() != WL_CONNECTED || (now - lastGatewayContactMs >= PUMP_COMM_WATCHDOG_MS)) {
      setPhysicalPumpRelay(false);
      pumpMode = PUMP_IDLE;
      serverDesiredPump = false;
      pulsesWithoutGain = 0;
      triggerStateRetry();
      Serial.println("[SAFETY] Mat ket noi Gateway qua 15s -> Tu dong TAT bom!");
      return;
    }

    if (pumpMode == PUMP_PULSE_ON) {
      if (now - pumpPhaseStartMs >= PUMP_PULSE_ON_MS) {
        setPhysicalPumpRelay(false);
        pumpMode = PUMP_SOAK_OFF;
        pumpPhaseStartMs = now;
        Serial.printf("[PUMP] Node %d het nhip bom %lus -> Nghi %lus cho nuoc tham dat.\n",
                      NODE_ID, PUMP_PULSE_ON_MS / 1000UL, PUMP_SOAK_OFF_MS / 1000UL);
      }
    } else {
      if (now - pumpPhaseStartMs >= PUMP_SOAK_OFF_MS) {
        if (soilPercent >= 0 && baselineSoilAtCycleStart >= 0) {
          int gain = soilPercent - baselineSoilAtCycleStart;
          if (gain >= MIN_SOIL_GAIN_PCT) {
            pulsesWithoutGain = 0;
            baselineSoilAtCycleStart = soilPercent;
          } else {
            pulsesWithoutGain++;
            Serial.printf("[SAFETY] Node %d nhip bom khong tang du am (gain=%d%%, lan %u/%u)\n",
                          NODE_ID, gain, pulsesWithoutGain, MAX_PULSES_WITHOUT_GAIN);
          }
        }

        if (pulsesWithoutGain >= MAX_PULSES_WITHOUT_GAIN) {
          setPhysicalPumpRelay(false);
          pumpMode = PUMP_LOCKED;
          serverDesiredPump = false;
          triggerStateRetry();
          Serial.printf("[SAFETY] KHOA BOM AN TOAN: Da bom %u nhip nhung cam bien khong tang am!\n",
                        MAX_PULSES_WITHOUT_GAIN);
        } else if (serverDesiredPump) {
          pumpMode = PUMP_PULSE_ON;
          pumpPhaseStartMs = now;
          setPhysicalPumpRelay(true);
          Serial.printf("[PUMP] Node %d bat dau nhip bom tiep theo (%lus)\n",
                        NODE_ID, PUMP_PULSE_ON_MS / 1000UL);
        } else {
          pumpMode = PUMP_IDLE;
          setPhysicalPumpRelay(false);
        }
      }
    }
  }
}

// ------------------------------------------------------------
void readSensors() {
  humidity = dht.readHumidity();
  temperature = dht.readTemperature();
  dhtValid = !isnan(humidity) && !isnan(temperature);

  int samples[SOIL_ADC_SAMPLES];
  for (int i = 0; i < SOIL_ADC_SAMPLES; i++) {
    samples[i] = analogRead(SOIL_PIN);
    if (i + 1 < SOIL_ADC_SAMPLES) {
      delay(SOIL_ADC_SAMPLE_DELAY_MS);
    }
    yield();
  }

  for (int i = 1; i < SOIL_ADC_SAMPLES; i++) {
    int key = samples[i];
    int j = i - 1;
    while (j >= 0 && samples[j] > key) {
      samples[j + 1] = samples[j];
      j--;
    }
    samples[j + 1] = key;
  }

  lastMedianRawSoil = samples[SOIL_ADC_SAMPLES / 2];

  int instantSoilPct = 0;
  if (SOIL_RAW_DRY != SOIL_RAW_WET) {
    instantSoilPct = constrain(map(lastMedianRawSoil, SOIL_RAW_DRY, SOIL_RAW_WET, 0, 100), 0, 100);
  }

  if (!soilEmaInitialized) {
    soilEma = static_cast<float>(instantSoilPct);
    soilEmaInitialized = true;
  } else {
    soilEma = SOIL_EMA_ALPHA * static_cast<float>(instantSoilPct) + (1.0f - SOIL_EMA_ALPHA) * soilEma;
  }

  soilPercent = constrain(static_cast<int>(lroundf(soilEma)), 0, 100);

  Serial.printf("[SENSOR] Node %d | T: %s | H: %s | Soil(filtered): %d%% | Raw(median): %d\n",
                NODE_ID,
                dhtValid ? String(temperature, 1).c_str() : "ERR",
                dhtValid ? String(humidity, 1).c_str() : "ERR",
                soilPercent, lastMedianRawSoil);
}

// ------------------------------------------------------------
// Node KHONG tu tinh nguong AUTO/MANUAL.
// Node chi thuc thi pump_command do Gateway chuyen tu Server (kem chu ky Pulse & Soak an toan).
bool processGatewayPacket(const JsonDocument& responseDoc) {
  int responseNodeId = responseDoc["node_id"] | NODE_ID;
  if (responseNodeId != NODE_ID) {
    Serial.printf("[UDP] Sai Node ID trong phan hoi: %d\n", responseNodeId);
    return false;
  }

  unsigned long now = millis();
  lastGatewayContactMs = now;

  int newIntervalSec = responseDoc["interval"] | 5;
  if (newIntervalSec >= 1 && newIntervalSec <= 3600) {
    reportIntervalMs = (unsigned long)newIntervalSec * 1000UL;
  }

  bool serverPumpCommand = (responseDoc["pump_command"] | 0) == 1;
  bool unlockPump = (responseDoc["unlock_pump"] | 0) == 1;

  bool prevReported = getReportedPumpState();
  bool prevLocked = (pumpMode == PUMP_LOCKED);

  if (unlockPump && pumpMode == PUMP_LOCKED) {
    pumpMode = PUMP_IDLE;
    pulsesWithoutGain = 0;
    serverDesiredPump = false;
    setPhysicalPumpRelay(false);
    Serial.println("[SAFETY] Da mo khoa bom theo lenh TAT tu Server.");
  }

  if (pumpMode == PUMP_LOCKED) {
    serverDesiredPump = false;
    setPhysicalPumpRelay(false);
  } else if (serverPumpCommand) {
    serverDesiredPump = true;
    if (pumpMode == PUMP_IDLE) {
      baselineSoilAtCycleStart = soilPercent;
      pulsesWithoutGain = 0;
      pumpMode = PUMP_PULSE_ON;
      pumpPhaseStartMs = now;
      setPhysicalPumpRelay(true);
      Serial.printf("[PUMP] Node %d bat dau chu ky Pulse & Soak (Soil=%d%%)\n",
                    NODE_ID, soilPercent);
    }
  } else {
    serverDesiredPump = false;
    if (pumpMode != PUMP_IDLE) {
      pumpMode = PUMP_IDLE;
      pulsesWithoutGain = 0;
      setPhysicalPumpRelay(false);
      Serial.printf("[PUMP] Node %d dung chu ky bom theo lenh Server.\n", NODE_ID);
    }
  }

  bool stateChanged = (getReportedPumpState() != prevReported) ||
                      ((pumpMode == PUMP_LOCKED) != prevLocked);

  const char* msgType = responseDoc["type"] | "reply";
  if (strcmp(msgType, "cmd") == 0 || stateChanged) {
    Serial.printf("[GATEWAY] Node %d | Lenh Server: %s | Mode: %d | Chu ky: %lus\n",
                  NODE_ID,
                  serverPumpCommand ? "BAT BOM" : "TAT BOM",
                  static_cast<int>(pumpMode),
                  reportIntervalMs / 1000UL);
  }
  return stateChanged;
}

// ------------------------------------------------------------
void sendDataToGateway(const char* msgType) {
  if (WiFi.status() != WL_CONNECTED) {
    return;
  }

  StaticJsonDocument<256> requestDoc;
  requestDoc["type"] = msgType;
  requestDoc["id"] = NODE_ID;
  if (dhtValid) {
    requestDoc["t"] = temperature;
    requestDoc["h"] = humidity;
  } else {
    requestDoc["t"] = nullptr;
    requestDoc["h"] = nullptr;
  }
  requestDoc["s"] = soilPercent;
  // Bao cao trang thai thuc te va trang thai bao ve de Gateway dong bo voi Server.
  requestDoc["pump_state"] = getReportedPumpState();
  requestDoc["pump_relay"] = pumpRelayIsOn;
  requestDoc["pump_locked"] = (pumpMode == PUMP_LOCKED);

  char outBuf[256];
  size_t len = serializeJson(requestDoc, outBuf, sizeof(outBuf));
  if (len == 0) return;

  g_udp.beginPacket(gatewayIp, GATEWAY_UDP_PORT);
  g_udp.write(reinterpret_cast<const uint8_t*>(outBuf), len);
  g_udp.endPacket();

  Serial.printf("[UDP TX %s] %s\n", msgType, outBuf);
}

void handleUdpPackets() {
  int packetSize = 0;
  while ((packetSize = g_udp.parsePacket()) > 0) {
    char buf[256];
    int toRead = (packetSize < static_cast<int>(sizeof(buf) - 1))
                     ? packetSize
                     : static_cast<int>(sizeof(buf) - 1);
    int len = g_udp.read(buf, toRead);
    if (packetSize > toRead) {
      g_udp.flush();
    }
    if (len <= 0) continue;
    buf[len] = '\0';

    StaticJsonDocument<256> doc;
    DeserializationError error = deserializeJson(doc, buf);
    if (error) {
      Serial.println("[UDP] JSON Gateway khong hop le.");
      continue;
    }

    const char* msgType = doc["type"] | "reply";
    processGatewayPacket(doc);

    if (strcmp(msgType, "cmd") == 0) {
      // Tra goi xac nhan "state" ngay lap tuc (<15ms) de Gateway gui ACK QoS 1 ve HiveMQ.
      sendDataToGateway("state");
    } else if (strcmp(msgType, "reply") == 0) {
      needImmediateStateReport = false;
      g_stateReplyPending = false;
      g_stateRetryCount = 0;
    }
  }
}

// ------------------------------------------------------------
void maintainWiFi(unsigned long now) {
  if (WiFi.status() == WL_CONNECTED) {
    wifiDisconnectedSinceMs = 0;
    return;
  }

  if (wifiDisconnectedSinceMs == 0) {
    wifiDisconnectedSinceMs = now;
    return;
  }

  if ((now - wifiDisconnectedSinceMs >= 15000UL) &&
      (now - lastWiFiReconnectMs >= 15000UL)) {
    lastWiFiReconnectMs = now;
    Serial.println("[WIFI] Mat ket noi Gateway qua 15s. Dang thu reconnect...");
    WiFi.reconnect();
  }
}

// ------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(100);

  // Bao dam bom OFF khi Node vua khoi dong; sau do cho lenh tu Server.
  writePumpRelayHardware(false);
  pumpRelayIsOn = false;
  pumpMode = PUMP_IDLE;
  serverDesiredPump = false;

  dht.begin();
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.setSleepMode(WIFI_NONE_SLEEP);
  WiFi.setOutputPower(20.5f);
  WiFi.setAutoReconnect(true);
  WiFi.config(localIp, gatewayIp, subnetMask);
  WiFi.begin(ssid, password);

  Serial.println("\n========================================");
  Serial.printf("       SENSOR NODE ID: %d (%s)\n", NODE_ID, NODE_ID == 1 ? "PUMP_01 - Khu 1" : "PUMP_02 - Khu 2");
  Serial.println("========================================");
  Serial.println("[PUMP] Dieu khien bom do Server quyet dinh.");
  Serial.println("[PUMP] Co bao ve Pulse & Soak, Lockout va Watchdog mat ket noi.");

  Serial.printf("[WIFI] Dang ket noi %s (Static IP %s)", ssid, localIp.toString().c_str());
  unsigned long waitStart = millis();
  while (WiFi.status() != WL_CONNECTED && (millis() - waitStart) < 10000UL) {
    delay(200);
    Serial.print(".");
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WIFI] Da ket noi");
    Serial.print("[WIFI] IP Node: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println("\n[WIFI] Chua vao duoc luc boot, auto-reconnect dang chay.");
  }

  g_udp.begin(GATEWAY_UDP_PORT);
  Serial.printf("[UDP] San sang trao doi goi tin voi Gateway %s:%u\n",
                gatewayIp.toString().c_str(), GATEWAY_UDP_PORT);

  readSensors();
  unsigned long now = millis();
  lastSensorSampleMs = now;
  lastGatewayContactMs = now;
  lastReportMs = now - reportIntervalMs; // Gui lan dau som.
}

// ------------------------------------------------------------
void loop() {
  unsigned long now = millis();
  maintainWiFi(now);
  handleUdpPackets();

  now = millis();
  updatePumpControl(now);

  // Chi lay mau va cap nhat bao ve bom; khong tu bat bom theo nguong tai Node.
  if (now - lastSensorSampleMs >= SENSOR_SAMPLE_INTERVAL_MS) {
    lastSensorSampleMs = now;
    readSensors();
    handleUdpPackets();
    updatePumpControl(millis());
  }

  now = millis();
  if (g_stateReplyPending && WiFi.status() == WL_CONNECTED) {
    if (g_lastStateSendMs == 0 || (now - g_lastStateSendMs >= 300UL)) {
      g_lastStateSendMs = now;
      sendDataToGateway("state");
      g_stateRetryCount++;
      if (g_stateRetryCount >= 6) {
        g_stateReplyPending = false;
        needImmediateStateReport = false;
      }
    }
  }

  unsigned long effectiveIntervalMs = reportIntervalMs;
  if (pumpMode == PUMP_PULSE_ON && PUMP_FAST_POLL_MS < effectiveIntervalMs) {
    effectiveIntervalMs = PUMP_FAST_POLL_MS;
  } else if (pumpMode == PUMP_SOAK_OFF && PUMP_SOAK_POLL_MS < effectiveIntervalMs) {
    effectiveIntervalMs = PUMP_SOAK_POLL_MS;
  }

  now = millis();
  if (WiFi.status() == WL_CONNECTED && (now - lastReportMs >= effectiveIntervalMs)) {
    lastReportMs = now;
    sendDataToGateway("telemetry");
  }

  yield();
}
