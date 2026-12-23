BEGIN;

-- 1. Thêm cột hysteresis & constraint cho automation_rules (DB cũ chưa có)
ALTER TABLE automation_rules
ADD COLUMN IF NOT EXISTS hysteresis NUMERIC(10,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'chk_automation_hysteresis'
          AND conrelid = 'automation_rules'::regclass
    ) THEN
        ALTER TABLE automation_rules
        ADD CONSTRAINT chk_automation_hysteresis CHECK (hysteresis >= 0);
    END IF;
END $$;

-- 1b. Gỡ bỏ hoàn toàn thiết bị phun sương (mist) theo thứ tự an toàn khóa ngoại trước khi siết chk_device_type
DELETE FROM automation_rules
WHERE target_device_id IN (
    SELECT id FROM devices WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02')
);

DELETE FROM device_commands
WHERE device_id IN (
    SELECT id FROM devices WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02')
);

DELETE FROM device_node_assignments
WHERE device_id IN (
    SELECT id FROM devices WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02')
);

DELETE FROM device_states
WHERE device_id IN (
    SELECT id FROM devices WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02')
);

DELETE FROM devices
WHERE device_type = 'mist' OR device_code IN ('MIST_01', 'MIST_02');

ALTER TABLE devices DROP CONSTRAINT IF EXISTS chk_device_type;
ALTER TABLE devices
ADD CONSTRAINT chk_device_type CHECK (
    device_type IN ('esp8266', 'esp32', 'pump', 'fan', 'light')
);

CREATE OR REPLACE FUNCTION validate_device_node_assignment()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    target_type VARCHAR(30);
    controller_type VARCHAR(30);
BEGIN
    PERFORM id FROM devices WHERE id IN (NEW.device_id, NEW.node_id) ORDER BY id FOR UPDATE;

    SELECT device_type INTO target_type FROM devices WHERE id = NEW.device_id;
    SELECT device_type INTO controller_type FROM devices WHERE id = NEW.node_id;

    IF target_type IS NULL OR target_type NOT IN ('pump', 'fan', 'light') THEN
        RAISE EXCEPTION 'Target must be an actuator' USING ERRCODE = '23514';
    END IF;

    IF controller_type IS NULL OR controller_type NOT IN ('esp8266', 'esp32') THEN
        RAISE EXCEPTION 'Controller must be ESP8266 or ESP32' USING ERRCODE = '23514';
    END IF;

    RETURN NEW;
END;
$$;

-- 2. Đảm bảo tồn tại 2 zone và các node/gateway/actuator cơ bản
UPDATE zones
SET name = 'Khu 1', description = 'Khu 1'
WHERE name = 'Khu vực 1'
  AND NOT EXISTS (SELECT 1 FROM zones WHERE name = 'Khu 1');

UPDATE zones
SET name = 'Khu 2', description = 'Khu 2'
WHERE name = 'Khu vực 2'
  AND NOT EXISTS (SELECT 1 FROM zones WHERE name = 'Khu 2');

INSERT INTO zones (name, description)
VALUES
    ('Khu 1', 'Khu 1'),
    ('Khu 2', 'Khu 2')
ON CONFLICT (name) DO UPDATE
SET description = EXCLUDED.description;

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

-- 3. Gán 4 thiết bị chấp hành về ESP32_GATEWAY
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

-- 4. Ngưỡng cảnh báo mặc định (chỉ chèn khi bảng còn rỗng)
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

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'greenhouse_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO greenhouse_app;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO greenhouse_app;
    END IF;
END $$;

COMMIT;
