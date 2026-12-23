# Smart Greenhouse — Dual-Zone IoT Monitoring, Automation & AI Platform

![TypeScript](https://img.shields.io/badge/TypeScript-5.6-3178C6?style=flat-square&logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?style=flat-square&logo=react&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-Express%205-339933?style=flat-square&logo=nodedotjs&logoColor=white)
![ESP32 / ESP8266](https://img.shields.io/badge/Firmware-ESP32%20%26%20ESP8266%20(C%2B%2B)-E7352C?style=flat-square&logo=espressif&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white)
![MQTT](https://img.shields.io/badge/MQTT-HiveMQ%20TLS-660066?style=flat-square&logo=eclipse-mosquitto&logoColor=white)
![Gemini AI](https://img.shields.io/badge/AI-Google%20Gemini-8E75B2?style=flat-square&logo=googlegemini&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)

An end-to-end, dual-zone IoT Smart Greenhouse platform combining **ESP8266** sensor nodes, an **ESP32** central gateway, **HiveMQ** MQTT over TLS, a **Node.js + PostgreSQL** backend, a **React + TypeScript** web dashboard, **Telegram** alert notifications, and a **Google Gemini AI** agronomic assistant.

---

## Table of Contents

- [Key Features](#key-features)
- [System Architecture](#system-architecture)
- [Repository Structure](#repository-structure)
- [Hardware Bill of Materials (BOM)](#hardware-bill-of-materials-bom)
- [Pinout & Wiring Guide](#pinout--wiring-guide)
- [Firmware Configuration & Safety Mechanisms](#firmware-configuration--safety-mechanisms)
- [Installation & Setup](#installation--setup)
- [Flashing the Firmware (`firmware/`)](#flashing-the-firmware-firmware)
- [Running & Using the Application](#running--using-the-application)
- [REST API & MQTT Contract](#rest-api--mqtt-contract)
- [Troubleshooting](#troubleshooting)

---

## Key Features

- **Dual-Zone Real-Time Telemetry**
  - Monitors **Temperature (°C)**, **Air Humidity (%)**, and **Soil Moisture (%)** independently for **Zone 1 (`ESP8266_ZONE_1`)** and **Zone 2 (`ESP8266_ZONE_2`)**, plus shared **Ambient Light (%)** via an I2C **BH1750** sensor on the **ESP32 Gateway**.
  - Configurable telemetry reporting interval (`1–60s` via the Web UI/API, `1–3600s` in firmware).
- **Synchronized Actuator Control & Command Lifecycle**
  - Controls 4 actuators: **Zone 1 Water Pump (`PUMP_01`)**, **Zone 2 Water Pump (`PUMP_02`)**, **Shared Ventilation Fan (`FAN_01`)**, and **Shared Grow Light (`LIGHT_01`)**.
  - Tracks every command through a reliable MQTT QoS 1 lifecycle (`pending -> processing -> published -> acknowledged / failed / timeout`) with hardware deduplication and immediate state reconciliation.
- **Hardware & Firmware Safety Protections**
  - **Pulse & Soak Irrigation**: Limits pump runs to 8-second bursts followed by 45-second soak periods, checks for soil moisture gain, and locks out the pump if 3 consecutive pulses produce no moisture rise.
  - **Communication Watchdogs**: Automatically shuts off pumps if an ESP8266 node loses contact with the gateway for `> 15s` or if the ESP32 gateway loses HiveMQ connectivity for `> 30s`.
  - **Emergency Stop (E-Stop) & Rearm**: Global kill switch from the Web UI/API that halts automation rules and commands all actuators OFF until explicitly rearmed.
  - **Noise Filtering**: 9-sample median filter + Exponential Moving Average (EMA) on analog soil moisture readings, and EMA smoothing on BH1750 light readings.
- **Rule-Based Automation Engine**
  - Configurable threshold rules per zone with comparison operators (`<`, `<=`, `>`, `>=`), **Hysteresis deadbands** to prevent rapid relay chattering, and cross-rule conflict detection for shared actuators (`FAN_01`, `LIGHT_01`).
- **Threshold Alerts & Telegram Bot Push Notifications**
  - Evaluates incoming telemetry against `alert_thresholds`, tracks alert lifecycles (`active -> acknowledged -> resolved`), and optionally forwards alerts to Telegram via `TELEGRAM_BOT_TOKEN`.
- **Historical Analytics & CSV Export**
  - Interactive multi-metric charts (`1h`, `24h`, `7d` presets), tabular inspection, and one-click CSV export.
- **Google Gemini AI Agronomic Assistant**
  - Server-side proxy (`gemini-2.5-flash`) injected with live zone telemetry, crop target context (e.g., tomato, lettuce), and structured actuator action proposals protected by a user confirmation modal.
- **Security & Hardware Simulator**
  - JWT Bearer (`HS256`) authentication, `bcrypt` password hashing, role-based access control (`admin`, `operator`, `viewer`), and rate limiting on login and AI endpoints.
  - Includes a built-in Node.js MQTT simulator (`npm run simulate`) to test the entire stack without physical hardware.

---

## System Architecture

```text
[ESP8266 Node 1 (192.168.4.11)] ──┐
  DHT11 + Soil + PUMP_01          ├──(UDP :4210 / SoftAP LAN 192.168.4.1)──> [ESP32 Gateway]
[ESP8266 Node 2 (192.168.4.12)] ──┘                                            BH1750 (I2C)
  DHT11 + Soil + PUMP_02                                                       TB6612 (FAN_01, LIGHT_01)
                                                                                     │
                                                                          (MQTT over TLS :8883, QoS 1)
                                                                                     ▼
[React + Vite Web UI :5173] <--(REST /api proxy)--> [Node.js Backend :3000] <──> [HiveMQ Broker]
                                                      ├── PostgreSQL 16 (telemetry, commands, rules, alerts)
                                                      ├── Automation & Alert Engine
                                                      ├── Google Gemini AI Proxy
                                                      └── Telegram Alert Bot
```

### Communication Flow
1. **LAN Layer (ESP8266 ↔ ESP32)**: The ESP32 Gateway runs in `WIFI_AP_STA` mode—connecting to an internet-enabled 2.4 GHz Wi-Fi router (STA) while broadcasting an internal SoftAP (`Greenhouse_Gateway`, gateway IP `192.168.4.1`). Both ESP8266 nodes connect with static IPs (`192.168.4.11` and `192.168.4.12`) and exchange JSON packets over **UDP port `4210`** for low-latency telemetry and instant pump command pushes (up to 20 retries at `250 ms` intervals).
2. **Cloud/Broker Layer (ESP32 ↔ HiveMQ ↔ Backend)**: The ESP32 Gateway uses native ESP-IDF `esp_mqtt_client` with TLS (`port 8883`, QoS 1) and NTP UTC time synchronization to publish telemetry/ACKs/states and subscribe to commands and interval updates.
3. **Application Layer (Backend ↔ PostgreSQL & Frontend)**: A single unified Node.js service (`:3000`) persists data to PostgreSQL 16, executes automation/alert rules, and serves REST APIs consumed by the Vite React frontend (`:5173` via `/api` proxy).

---

## Repository Structure

```text
smart-greenhouse/
├── backend/                        # Unified Node.js server (REST API + MQTT Worker + Automation + AI + Telegram)
│   ├── database/
│   │   ├── schema.sql              # Full PostgreSQL schema
│   │   ├── seed.sql                # Default zones, devices, node mappings, and alert thresholds
│   │   └── upgrade.sql             # Migration script for upgrading older databases
│   ├── scripts/
│   │   └── simulate-gateway.js     # Hardware-free MQTT gateway & node simulator
│   ├── src/
│   │   ├── hardware/               # HiveMQ MQTT client bridge
│   │   ├── middleware/             # JWT authentication & RBAC guards
│   │   ├── routes/                 # Express REST endpoints
│   │   └── services/               # Telemetry, commands/ACK, alerts, automation, AI, Telegram
│   ├── .env.example                # Backend environment variable template
│   └── package.json
├── docs/
│   ├── mqtt-contract.md            # MQTT topic & JSON payload specification (v1.0)
│   └── wiring-diagram.png          # Full hardware schematic
├── firmware/                       # Dedicated firmware folder (Arduino IDE & PlatformIO)
│   ├── gateway/
│   │   └── gateway.ino             # ESP32 Gateway firmware (MQTT TLS + UDP + BH1750 + TB6612)
│   ├── node1/
│   │   └── node1.ino               # ESP8266 Zone 1 firmware (DHT11 + Soil + PUMP_01 active-HIGH)
│   ├── node2/
│   │   └── node2.ino               # ESP8266 Zone 2 firmware (DHT11 + Soil + PUMP_02 active-LOW)
│   ├── pio_entry/                  # PlatformIO entry wrappers forwarding to .ino sketches
│   └── platformio.ini              # PlatformIO multi-environment config (gateway, node1, node2)
├── frontend/                       # React 18 + Vite + TypeScript + Tailwind CSS Web UI
│   ├── public/
│   ├── src/
│   ├── .env.example                # Frontend environment variable template
│   ├── vite.config.ts
│   └── package.json
├── setup/                          # Windows installation & PostgreSQL bootstrap helpers
│   ├── init-db.sql                 # Creates PostgreSQL role & database
│   ├── install-tools.bat           # Launcher for install-tools.ps1
│   ├── install-tools.ps1           # Checks/installs Node.js LTS & PostgreSQL 16 via winget
│   └── setup-project.bat           # Installs npm deps, creates .env files, initializes DB
├── .gitignore
├── README.md
└── start-greenhouse.bat            # One-click Windows launcher (PostgreSQL + Backend + Frontend)
```

---

## Hardware Bill of Materials (BOM)

| Component | Qty | Role | Logical ID / Assignment |
| --- | :---: | --- | --- |
| **ESP32 DOIT DevKit V1** | 1 | Central Wi-Fi/MQTT Gateway & shared actuator controller | `ESP32_GATEWAY` |
| **ESP8266 NodeMCU v2 (ESP-12E)** | 2 | Zone sensor nodes & local pump relay controllers | `ESP8266_ZONE_1`, `ESP8266_ZONE_2` |
| **BH1750 (GY-302) Light Sensor** | 1 | Ambient light intensity (I2C, shared across both zones) | Connected to `ESP32_GATEWAY` |
| **TB6612FNG Dual Motor Driver** | 1 | PWM driver for shared 12V Grow LED & Ventilation Fan | Ch A: `LIGHT_01`, Ch B: `FAN_01` |
| **DHT11 Temp & Humidity Sensor** | 2 | Air temperature & relative humidity (1 per zone) | `ESP8266_ZONE_1`, `ESP8266_ZONE_2` |
| **Analog Soil Moisture Sensor** | 2 | Volumetric soil moisture via ADC `A0` (1 per zone) | `ESP8266_ZONE_1`, `ESP8266_ZONE_2` |
| **5V Single-Channel Relay Module** | 2 | Water pump switching (1 per zone) | `PUMP_01` (Node 1), `PUMP_02` (Node 2) |
| **12V/5V Water Pump** | 2 | Drip/zone irrigation | `PUMP_01`, `PUMP_02` |
| **12V DC Ventilation Fan** | 1 | Shared greenhouse air circulation | `FAN_01` |
| **12V Grow LED Strip/Panel** | 1 | Shared supplemental lighting | `LIGHT_01` |
| **Power Supplies (12V, 5V, 3.3V)** | - | Common ground (`GND`) shared across MCU & driver rails | - |

---

## Pinout & Wiring Guide

![Hardware Wiring Diagram](docs/wiring-diagram.png)

> **Note on the schematic label:** The wiring connections in `docs/wiring-diagram.png` match the current hardware build 1:1; in the current firmware, the node-to-gateway SoftAP transport was upgraded from HTTP (`POST /update`) to **UDP port `4210`** for lower latency and faster command acknowledgements.

### 1. ESP32 Gateway (`firmware/gateway/gateway.ino`)

#### BH1750 (GY-302) Ambient Light Sensor — I2C
| BH1750 Pin | ESP32 Pin / Rail | Notes |
| --- | --- | --- |
| `VCC` | `3.3V` | 3.3V logic power |
| `GND` | `GND` | Common ground |
| `SDA` | `GPIO 21` | Default I2C SDA |
| `SCL` | `GPIO 22` | Default I2C SCL |
| `ADDR` | `GND` | Sets I2C address `0x23` (firmware also auto-probes `0x5C`) |

#### TB6612FNG Dual Driver — Shared Actuators (`LIGHT_01` & `FAN_01`)
| TB6612FNG Pin | ESP32 Pin / Rail | Target Actuator / Function |
| --- | --- | --- |
| `VMOT` | `+12V` | Motor/LED supply rail |
| `VCC` | `+3.3V` | Logic supply |
| `GND` | `GND` | Common ground (connect both GND pins) |
| `STBY` | `GPIO 4` | Driver enable (held `HIGH`) |
| `PWMA` | `GPIO 5` | **Grow Light (`LIGHT_01`)** PWM (`5 kHz`, 8-bit) |
| `AIN1` | `GPIO 16` | Channel A direction (`HIGH`) |
| `AIN2` | `GPIO 17` | Channel A direction (`LOW`) |
| `AO1` / `AO2` | Grow LED `+` / `-` | Channel A output (`LIGHT_01`) |
| `PWMB` | `GPIO 25` | **Ventilation Fan (`FAN_01`)** PWM (`5 kHz`, 8-bit) |
| `BIN1` | `GPIO 27` | Channel B direction (`HIGH`) |
| `BIN2` | `GPIO 26` | Channel B direction (`LOW`) |
| `BO1` / `BO2` | Fan `+` / `-` | Channel B output (`FAN_01`) |

---

### 2. ESP8266 Sensor Nodes (`firmware/node1/node1.ino` & `firmware/node2/node2.ino`)

Both **Node 1 (Zone 1)** and **Node 2 (Zone 2)** share the same physical pinout:

| Peripheral | Module Pin | ESP8266 Pin | GPIO | Notes |
| --- | --- | --- | :---: | --- |
| **DHT11** | `VCC` / `DATA` / `GND` | `3.3V` / `D2` / `GND` | `GPIO 4` | Air temperature & humidity |
| **Soil Moisture** | `VCC` / `AO` / `GND` | `3.3V` / `A0` / `GND` | `ADC0` | Analog reading (`0–1023`), 9-sample median + EMA |
| **5V Relay** | `VCC` / `GND` / `SIG` | `5V (VIN)` / `GND` / `D1` | `GPIO 5` | Pump control (`COM`/`NO` wired to pump & power) |

> **Important Relay Polarity Difference (`node1.ino` vs `node2.ino`):**
> - **Node 1 (`PUMP_01`)** is configured for an **Active-HIGH** relay (`#define RELAY_ACTIVE_LOW false`).
> - **Node 2 (`PUMP_02`)** is configured for an **Active-LOW** relay (`#define RELAY_ACTIVE_LOW true`). When OFF, `D1` switches to high-impedance `INPUT` mode to prevent 5V relay module leakage current from feeding back into the 3.3V ESP8266 pin.
> - If both of your relay modules use the same trigger logic, update `RELAY_ACTIVE_LOW` in `node1.ino` / `node2.ino` (and `build_flags` in `firmware/platformio.ini` if using PlatformIO).

---

## Firmware Configuration & Safety Mechanisms

| Parameter | Default Value | Where Defined | Description |
| --- | --- | --- | --- |
| SoftAP SSID / Password | `Greenhouse_Gateway` / `12345678` | `gateway.ino`, `node1.ino`, `node2.ino` | Internal LAN Wi-Fi hosted by ESP32 (`192.168.4.1`) |
| Static Node IPs | `192.168.4.11` (Node 1), `192.168.4.12` (Node 2) | `gateway.ino`, `node1.ino`, `node2.ino` | Static IP assignment on SoftAP subnet |
| UDP Port | `4210` | `gateway.ino`, `node1.ino`, `node2.ino` | Bidirectional telemetry, state, and command push |
| MQTT Transport | TLS `8883` (`HIVEMQ_USE_TLS true`) | `gateway.ino` | Set `false` for non-TLS `broker.hivemq.com:1883` testing |
| NTP Servers | `pool.ntp.org`, `time.nist.gov`, `time.google.com` | `gateway.ino` | Required for UTC ISO-8601 timestamps before telemetry publish |
| BH1750 Normalization | `0–10,000 lux -> 0–100%`, `alpha = 0.40` | `gateway.ino` | Adjust `BH1750_MAX_LUX` to match field lighting conditions |
| Soil Calibration & Filter | `DRY=1023`, `WET=0`, 9-sample median + `alpha = 0.35` | `node1.ino`, `node2.ino` | Recalibrate `SOIL_RAW_DRY` / `SOIL_RAW_WET` per sensor |
| Pulse & Soak Cycle | `8s` ON / `45s` OFF soak | `node1.ino`, `node2.ino` | Prevents over-watering and runoff |
| No-Gain Safety Lockout | Locks after `3` pulses with `< +2%` gain | `node1.ino`, `node2.ino` | Auto-unlocks if soil rises `>= +5%` or on Server `OFF` command |
| Comm Watchdogs | `15s` (Node UDP) / `30s` (Gateway MQTT) | `node*.ino` / `gateway.ino` | Forces pumps OFF if upstream connection drops |

---

## Installation & Setup

### Prerequisites

| Software | Recommended Version | Purpose |
| --- | --- | --- |
| **Node.js (with npm)** | `v20 LTS` or `v22/v24 LTS` | Runs Backend & Frontend |
| **PostgreSQL** | `16.x` (15+ supported) | Stores telemetry, commands, rules, alerts, and users |
| **HiveMQ Broker** | HiveMQ Cloud (TLS) or Public Broker | MQTT broker bridging ESP32 and Backend |
| **PlatformIO** or **Arduino IDE 2.x** | Latest | Required only for compiling & flashing ESP firmware |
| **Google AI Studio Key** *(Optional)* | Gemini API (`gemini-2.5-flash`) | Enables the AI Agronomic Assistant |
| **Telegram Bot Token** *(Optional)* | BotFather token | Enables Telegram alert push notifications |

---

### Option A: Automated Setup on Windows

1. **Install Prerequisites** (if Node.js or PostgreSQL is missing):
   Double-click `setup\install-tools.bat` (uses `winget` to install Node.js LTS and PostgreSQL 16). Close and reopen any terminal windows afterward so `PATH` updates take effect.
   > Remember the `postgres` superuser password you set during PostgreSQL installation.
2. **Bootstrap Project & Database**:
   Double-click `setup\setup-project.bat`. This script automatically:
   - Generates `backend\.env` from `backend\.env.example` with a random `JWT_SECRET`, `DB_PASSWORD=GreenhouseLocal2026!`, and `ADMIN_PASSWORD=nhom2iotcuoiky`.
   - Generates `frontend\.env` from `frontend\.env.example`.
   - Runs `npm install` in both `backend/` and `frontend/`.
   - Executes `setup\init-db.sql`, `backend\database\schema.sql`, and `backend\database\seed.sql` against PostgreSQL.

---

### Option B: Manual Setup (Windows / macOS / Linux)

1. **Install npm dependencies**:
   ```bash
   cd backend && npm install
   cd ../frontend && npm install
   ```
2. **Create environment files**:
   ```bash
   cp backend/.env.example backend/.env
   cp frontend/.env.example frontend/.env
   ```
   Edit `backend/.env` with your PostgreSQL password, a strong random `JWT_SECRET`, `MQTT_URL`, and `ADMIN_PASSWORD`.
3. **Initialize PostgreSQL**:
   ```bash
   cd setup
   psql -h 127.0.0.1 -U postgres -d postgres -v ON_ERROR_STOP=1 -v "db_password=YOUR_DB_PASSWORD" -f init-db.sql

   cd ../backend/database
   psql -h 127.0.0.1 -U postgres -d smart_greenhouse -v ON_ERROR_STOP=1 -f schema.sql
   psql -h 127.0.0.1 -U postgres -d smart_greenhouse -v ON_ERROR_STOP=1 -f seed.sql
   ```
   *(If upgrading an existing older database, run `upgrade.sql` instead of `schema.sql` + `seed.sql`.)*

---

### Environment Variables (`backend/.env`)

| Variable | Default / Example | Description |
| --- | --- | --- |
| `PORT` | `3000` | Backend HTTP port |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed CORS origin for Frontend |
| `DB_HOST` / `DB_PORT` | `127.0.0.1` / `5432` | PostgreSQL host and port |
| `DB_NAME` / `DB_USER` | `smart_greenhouse` / `greenhouse_app` | Database name and application role |
| `DB_PASSWORD` | `REPLACE_WITH_LOCAL_DB_PASSWORD` | Must match the `greenhouse_app` password in PostgreSQL |
| `JWT_SECRET` | *(random 64-char hex)* | Secret key for signing `HS256` JWTs |
| `JWT_EXPIRES_IN` | `2h` | JWT expiration duration |
| `MQTT_URL` | `mqtts://user:pass@host.hivemq.cloud:8883` | HiveMQ Cloud TLS URL (or `mqtt://broker.hivemq.com:1883` for quick testing) |
| `ADMIN_USERNAME` | `admin` | Default admin username created on first startup |
| `ADMIN_EMAIL` | `admin@example.local` | Default admin email |
| `ADMIN_PASSWORD` | `REPLACE_WITH_STRONG_12_CHAR_PASSWORD` | Default admin password (change before production use) |
| `GEMINI_API_KEY` | *(empty)* | Google AI Studio API key (`AIza...`) |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model ID used by `POST /api/ai/chat` |
| `COMMAND_ACK_TIMEOUT_SECONDS` | `30` | Timeout (`5–300s`) before unacknowledged MQTT commands expire |
| `TELEGRAM_BOT_TOKEN` | *(empty)* | Optional Telegram Bot token for pushing threshold alerts |
| `TELEGRAM_CHAT_ID` | *(empty)* | Optional comma-separated chat IDs (auto-discovered via `/start` if omitted) |

---

## Flashing the Firmware (`firmware/`)

All microcontroller source files live in the dedicated `firmware/` directory.

### 1. Configure Credentials in `firmware/gateway/gateway.ino`
Before compiling, open `firmware/gateway/gateway.ino` and update:
- **Router Wi-Fi (2.4 GHz with Internet access)**:
  ```cpp
  const char* ssid = "YOUR_WIFI_SSID";
  const char* password = "YOUR_WIFI_PASSWORD";
  ```
- **HiveMQ Broker** (must match `MQTT_URL` in `backend/.env`):
  ```cpp
  #define HIVEMQ_USE_TLS true
  const char* mqtt_server = "YOUR_CLUSTER_HOST.s1.eu.hivemq.cloud";
  const uint16_t mqtt_port = 8883;
  const char* mqtt_user = "YOUR_MQTT_USERNAME";
  const char* mqtt_pass = "YOUR_MQTT_PASSWORD";
  ```
  *(For quick testing without HiveMQ Cloud credentials, set `#define HIVEMQ_USE_TLS false` to use `broker.hivemq.com:1883`.)*
- **SoftAP Password**: Default `ap_ssid = "Greenhouse_Gateway"` and `ap_password = "12345678"`. Change these in `gateway.ino`, `node1.ino`, and `node2.ino` together for production deployments.

### 2. Build & Upload via PlatformIO (Recommended)
```bash
cd firmware

# Flash ESP32 Gateway
pio run -e gateway -t upload

# Flash ESP8266 Node 1 (Zone 1 - PUMP_01)
pio run -e node1 -t upload

# Flash ESP8266 Node 2 (Zone 2 - PUMP_02)
pio run -e node2 -t upload
```
> **Windows Tip:** If your project path contains spaces or non-ASCII characters and PlatformIO fails to link, uncomment `build_dir = C:/pio_build/smart-greenhouse` in `firmware/platformio.ini`.

### 3. Build & Upload via Arduino IDE 2.x
- **USB Drivers**: Install `CP210x` (ESP32) and `CH340` (ESP8266 NodeMCU) if ports are not detected.
- **Required Libraries** (via Arduino Library Manager):
  - `ArduinoJson` (**v6.x**, e.g., `6.21.5`)
  - `DHT sensor library` (`1.4.6`)
  - `Adafruit Unified Sensor` (`1.1.14`)
  - *(Note: `gateway.ino` uses built-in `Wire.h` and native ESP-IDF `esp_mqtt_client.h`; `PubSubClient` is not required.)*
- **Board Selection**:
  - `firmware/gateway/gateway.ino` -> **DOIT ESP32 DEVKIT V1**
  - `firmware/node1/node1.ino` -> **NodeMCU 1.0 (ESP-12E Module)**
  - `firmware/node2/node2.ino` -> **NodeMCU 1.0 (ESP-12E Module)**
- **Verify via Serial Monitor (`115200` baud)**:
  - Gateway outputs: `[BH1750] Da khoi tao tai dia chi I2C 0x23...` and `[STATUS] WiFi=OK | HiveMQ=OK | NTP=OK | Node1=ONLINE | Node2=ONLINE`.
  - Nodes output: `[WIFI] Da ket noi` (`192.168.4.11` / `192.168.4.12`) and `[SENSOR]` readings.

---

## Running & Using the Application

### 1. Start the Stack
- **Windows One-Click**: Double-click `start-greenhouse.bat` in the project root. It verifies PostgreSQL (`127.0.0.1:5432`), launches Backend (`:3000`) and Frontend (`:5173`), and opens `http://localhost:5173`.
- **Manual Start** (two terminals):
  ```bash
  # Terminal 1 — Backend
  cd backend && npm start

  # Terminal 2 — Frontend
  cd frontend && npm run dev
  ```

### 2. Sign In
Open `http://localhost:5173` and log in using the credentials configured in `backend/.env` (if created by `setup-project.bat`: username `admin`, password `nhom2iotcuoiky` — **change this password immediately in production**).

### 3. Test Without Physical Hardware (Simulator)
Run the built-in MQTT gateway simulator in a separate terminal:
```bash
cd backend
npm run simulate
```
The simulator publishes realistic telemetry every 5 seconds for `ESP8266_ZONE_1` and `ESP8266_ZONE_2`, responds to `/gateway/interval` updates, and returns `acks` + `states` for all 4 actuators.

### 4. Web Dashboard Modules
- **Overview (`Dashboard`)**: Live sensor cards, mini sparklines, zone comparison, shared BH1750 light widget, and quick gateway interval selector (`1–60s`).
- **Device Controls (`Controls`)**: Manual toggles for `PUMP_01`, `PUMP_02`, `FAN_01`, and `LIGHT_01`, live command ACK status, and **Emergency Stop / Rearm**.
- **Automation (`Automation`)**: Create, toggle, edit, and delete hysteresis-based rules per zone and actuator.
- **Alerts (`Alerts`)**: Filter active/acknowledged/resolved threshold alerts and manage status transitions.
- **History (`History`)**: Multi-series Recharts visualization (`1h`, `24h`, `7d`), data table, and CSV export.
- **AI Assistant (`AI Chat`)**: Select crop type and target zone, ask agronomic questions, and review/confirm proposed actuator actions before execution.

---

## REST API & MQTT Contract

### Key REST Endpoints
All endpoints except `/api/health` and `/api/auth/login` require an `Authorization: Bearer <token>` header.

| Group | Method & Path | Description |
| --- | --- | --- |
| **Health** | `GET /api/health` | Check PostgreSQL, HiveMQ MQTT, and Telegram Bot status |
| **Auth** | `POST /api/auth/login`, `GET /api/auth/me` | Authenticate and inspect current user profile |
| **Dashboard** | `GET /api/dashboard/overview` | Latest zone readings, 12-point history, devices, active alerts, E-Stop & interval |
| **Devices** | `GET /api/devices`, `POST /api/devices/:id/command` | List actuators and dispatch ON/OFF commands (`admin`/`operator`) |
| **Safety** | `POST /api/devices/emergency-stop`, `POST /api/devices/rearm` | Trigger global E-Stop or rearm system (`admin`/`operator`) |
| **Commands** | `GET /api/commands`, `GET /api/commands/:id`, `POST /api/gateway/interval` | Inspect command ACK history and set telemetry interval (`1–60s`) |
| **Sensors** | `GET /api/sensors/history?zone_id=&from=&to=&limit=` | Query historical sensor telemetry (up to `1000` rows) |
| **Alerts** | `GET /api/alerts`, `PATCH /api/alerts/:id/acknowledge`, `PATCH /api/alerts/:id/resolve` | View and manage threshold alerts |
| **Automation** | `GET/POST /api/automation-rules`, `PATCH/DELETE /api/automation-rules/:id` | CRUD for hysteresis automation rules |
| **AI Assistant** | `GET /api/ai/status`, `POST /api/ai/chat` | Check Gemini configuration and send chat prompts |

### MQTT Topics (QoS 1)
Full schema definitions and lifecycle rules are documented in [docs/mqtt-contract.md](docs/mqtt-contract.md).

- `greenhouse/v1/nodes/{node_code}/telemetry` — Sensor telemetry payloads (`ESP8266_ZONE_1`, `ESP8266_ZONE_2`)
- `greenhouse/v1/nodes/{node_code}/commands` — Actuator commands routed through `ESP32_GATEWAY`
- `greenhouse/v1/nodes/{node_code}/acks` — Command execution acknowledgements
- `greenhouse/v1/nodes/{node_code}/states` — Observed actuator state reports
- `greenhouse/v1/gateway/interval` — Retained telemetry interval in seconds

---

## Troubleshooting

| Issue | Cause & Resolution |
| --- | --- |
| **ESP32 logs `NTP=WAIT` or `HiveMQ=DOWN`** | University or corporate Wi-Fi often blocks outbound MQTT port `8883` and UDP NTP (`123`). Switch to a **2.4 GHz mobile hotspot** shared by the ESP32 and your server, or test with `HIVEMQ_USE_TLS false` on a non-restricted network. |
| **Pump does not stay ON continuously** | Intentional **Pulse & Soak** safety: nodes pump for `8s` and soak for `45s`. If soil moisture does not rise by `>= +2%` after 3 pulses, the node locks the pump; send an `OFF` command from the Web UI to clear the lockout. |
| **Node 2 relay behaves inverted** | `firmware/node2/node2.ino` defaults to Active-LOW (`RELAY_ACTIVE_LOW true`), whereas `node1.ino` defaults to Active-HIGH (`false`). Adjust `RELAY_ACTIVE_LOW` to match your relay module. |
| **`[BH1750] Khong tim thay cam bien`** | Check `SDA -> GPIO 21`, `SCL -> GPIO 22`, `VCC -> 3.3V`, and tie `ADDR` to `GND` (`0x23`) or `3.3V` (`0x5C`). |
| **PostgreSQL authentication failure** | Ensure PostgreSQL is running on `127.0.0.1:5432` and `DB_PASSWORD` in `backend/.env` matches the `greenhouse_app` role password (re-run `setup/init-db.sql` or `setup/setup-project.bat`). |
| **PowerShell blocks `npm` scripts** | Use `npm.cmd` instead of `npm`, or run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`. |
| **`psql -f` fails on Windows Unicode paths** | Always `cd` into the directory containing the `.sql` file and pass a relative filename (e.g., `-f schema.sql`), or keep the repository in an ASCII path such as `D:\smart-greenhouse`. |
