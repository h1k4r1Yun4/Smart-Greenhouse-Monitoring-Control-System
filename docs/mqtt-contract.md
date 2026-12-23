
# Smart Greenhouse — MQTT Contract v1.0

Status: DRAFT
Owners: Backend, MQTT Worker, Hardware

## 1. General rules

- MQTT protocol: MQTT 3.1.1 or MQTT 5.0 (team to confirm).
- Payload encoding: UTF-8 JSON.
- QoS: 1 for commands, ACKs and telemetry.
- Retain: false for commands and ACKs.
- command_id: PostgreSQL BIGINT represented as a string.
- attempt_count: positive integer.
- MQTT clients must authenticate to the broker.
- ESP clients must not access PostgreSQL directly.
- Only trusted workers may update command lifecycle.
- Duplicate MQTT messages must be handled safely.

## 2. MQTT topics

Telemetry:
greenhouse/v1/nodes/{node_code}/telemetry

Commands:
greenhouse/v1/nodes/{node_code}/commands

Command acknowledgements:
greenhouse/v1/nodes/{node_code}/acks

Reported device states:
greenhouse/v1/nodes/{node_code}/states

Gateway telemetry interval (retained integer seconds, `1..3600` in firmware, `1..60` via REST API):
greenhouse/v1/gateway/interval

The `node_code` identifies an actual ESP controller (`ESP8266_ZONE_1`, `ESP8266_ZONE_2`, `ESP32_GATEWAY`).
The `device_code` identifies a logical actuator routed through `ESP32_GATEWAY`:
- `PUMP_01` (Zone 1 pump via ESP8266 Node 1 `D1`)
- `PUMP_02` (Zone 2 pump via ESP8266 Node 2 `D1`)
- `FAN_01` (Shared ventilation fan on Gateway TB6612 channel B)
- `LIGHT_01` (Shared grow light on Gateway TB6612 channel A)

## 3. Telemetry payload

Example topic:
greenhouse/v1/nodes/ESP8266_ZONE_1/telemetry

{
  "schema_version": 1,
  "node_code": "ESP8266_ZONE_1",
  "message_id": "sample-0001",
  "temperature": 29.5,
  "humidity": 68.2,
  "soil_moisture": 34.1,
  "light_level": 68,
  "recorded_at": "2026-11-22T10:00:00Z"
}

Rules:
- message_id must identify a telemetry event.
- Sensor units must be agreed with hardware (`light_level` is measured by BH1750 I2C on ESP32 Gateway `GPIO 21 SDA` / `GPIO 22 SCL` and normalized to `%` from `0` to `100`).
- Missing readings must be null or omitted,
  not silently replaced with zero.
- Backend must validate incoming measurements.
- Timestamps must include a timezone.
- Worker must handle duplicate message_id values.
- The node_code in the payload must match
  the authenticated MQTT node identity.

## 4. Command payload

Example topic:
greenhouse/v1/nodes/ESP8266_ZONE_1/commands

{
  "schema_version": 1,
  "command_id": "15",
  "attempt_count": 1,
  "device_code": "PUMP_01",
  "action": "set_power",
  "is_on": true
}

Rules:
- The Worker selects the destination node
  using a validated device-to-node mapping.
- The Worker must never invent a device mapping.
- The firmware must verify the target device.
- Repeated command_id messages must not
  cause repeated non-idempotent operations.
- A command must not be retained by the broker.

## 5. ACK payload

Example topic:
greenhouse/v1/nodes/ESP8266_ZONE_1/acks

{
  "schema_version": 1,
  "command_id": "15",
  "attempt_count": 1,
  "device_code": "PUMP_01",
  "success": true,
  "reported_is_on": true
}

Rules:
- ACK must be received on the assigned node topic.
- Worker checks command_id and attempt_count.
- Worker checks the assigned device and node.
- On success, Worker validates reported_is_on.
- Only then may acknowledgeCommand() be called.
- Failure ACK must not be treated as success.
- Duplicate ACKs must be safely ignored.
- Late ACKs must not change timed-out commands.

## 6. Reported state payload

Example topic:
greenhouse/v1/nodes/ESP8266_ZONE_1/states

{
  "schema_version": 1,
  "device_code": "PUMP_01",
  "is_on": true,
  "observed_at": "2026-11-22T10:00:03Z"
}

Rules:
- State reports describe observed device state.
- They are separate from command ACKs.
- Worker must authenticate the reporting node.
- Worker must validate device ownership.
- Old messages must not overwrite newer state.
- Reconnection must trigger state reconciliation.
- Missing or stale state must be shown as unknown.

## 7. Command lifecycle

pending
  -> processing
  -> published
  -> acknowledged

Possible failure outcomes:
processing -> failed
published -> failed
processing -> timeout
published -> timeout

No automatic retry is enabled in v1.0.

## 8. Security

- Broker authentication is mandatory.
- Apply per-node publish/subscribe ACLs.
- Use TLS when crossing untrusted networks.
- Never put JWT or database passwords in MQTT.
- Reject unexpected topics and payload fields.
- Validate payload size, data types and ranges.
- Ordinary users cannot publish trusted ACKs.
- Worker database access must use least privilege.

## 9. Unresolved integration decisions

- Exact ESP node controlling each actuator.
- Sensor units and calibration.
- Broker host, port, TLS and credentials.
- MQTT protocol version.
- ACK timeout based on hardware measurements.
- Node reconnect and offline behavior.
- Hardware-level deduplication behavior.
- State report ordering and freshness policy.
- Authorization model for multiple greenhouse owners.
