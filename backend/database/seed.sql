BEGIN;

-- 1. Hai khu vực nhà kính
INSERT INTO zones (name, description)
VALUES
    ('Khu 1', 'Khu 1'),
    ('Khu 2', 'Khu 2')
ON CONFLICT (name) DO UPDATE
SET description = EXCLUDED.description;

-- 2. Hai Node cảm biến ESP8266 và ESP32 Gateway trung tâm
INSERT INTO devices (zone_id, device_code, device_name, device_type, is_active)
VALUES
    (
        (SELECT id FROM zones WHERE name = 'Khu 1' LIMIT 1),
        'ESP8266_ZONE_1',
        'ESP8266 cảm biến khu 1',
        'esp8266',
        TRUE
    ),
    (
        (SELECT id FROM zones WHERE name = 'Khu 2' LIMIT 1),
        'ESP8266_ZONE_2',
        'ESP8266 cảm biến khu 2',
        'esp8266',
        TRUE
    ),
    (
        (SELECT id FROM zones WHERE name = 'Khu 1' LIMIT 1),
        'ESP32_GATEWAY',
        'ESP32 Gateway Trung Tâm',
        'esp32',
        TRUE
    )
ON CONFLICT (device_code) DO NOTHING;

-- 3. Bốn thiết bị chấp hành khớp firmware gateway.ino & trạng thái ban đầu
INSERT INTO devices (zone_id, device_code, device_name, device_type, is_active)
VALUES
    (
        (SELECT id FROM zones WHERE name = 'Khu 1' LIMIT 1),
        'PUMP_01',
        'Máy bơm nước Khu 1',
        'pump',
        TRUE
    ),
    (
        (SELECT id FROM zones WHERE name = 'Khu 2' LIMIT 1),
        'PUMP_02',
        'Máy bơm nước Khu 2',
        'pump',
        TRUE
    ),
    (NULL, 'FAN_01', 'Quạt thông gió', 'fan', TRUE),
    (NULL, 'LIGHT_01', 'Đèn chiếu sáng', 'light', TRUE)
ON CONFLICT (device_code) DO UPDATE
SET zone_id = EXCLUDED.zone_id,
    device_name = EXCLUDED.device_name,
    device_type = EXCLUDED.device_type,
    is_active = TRUE;

INSERT INTO device_states (device_id, is_on, level_percent, source)
SELECT id, NULL, NULL, 'unknown'
FROM devices
WHERE device_code IN ('PUMP_01', 'PUMP_02', 'FAN_01', 'LIGHT_01')
ON CONFLICT (device_id) DO NOTHING;

-- 4. Gán 4 thiết bị chấp hành về ESP32_GATEWAY
INSERT INTO device_node_assignments (device_id, node_id)
SELECT d.id, n.id
FROM devices d
JOIN devices n ON n.device_code = 'ESP32_GATEWAY'
WHERE d.device_code IN ('PUMP_01', 'PUMP_02', 'FAN_01', 'LIGHT_01')
  AND d.is_active = TRUE
  AND n.is_active = TRUE
ON CONFLICT (device_id) DO UPDATE
SET node_id = EXCLUDED.node_id,
    updated_at = NOW();

-- 5. Ngưỡng cảnh báo mặc định (chỉ chèn khi bảng alert_thresholds còn rỗng)
INSERT INTO alert_thresholds (name, zone_id, sensor_type, operator, threshold_value, severity, is_enabled)
SELECT v.name, z.id, v.sensor_type, v.operator, v.threshold_value, v.severity, TRUE
FROM zones z
CROSS JOIN (
    VALUES
        ('Nhiệt độ quá cao (> 35°C)', 'temperature', '>', 35.00, 'critical'),
        ('Nhiệt độ quá thấp (< 15°C)', 'temperature', '<', 15.00, 'warning'),
        ('Độ ẩm đất thấp (< 30%)', 'soil_moisture', '<', 30.00, 'warning'),
        ('Độ ẩm không khí cao (> 90%)', 'humidity', '>', 90.00, 'warning')
) AS v(name, sensor_type, operator, threshold_value, severity)
WHERE NOT EXISTS (SELECT 1 FROM alert_thresholds);

COMMIT;
