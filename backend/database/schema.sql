BEGIN;

-- 1. Khu vực trồng cây
CREATE TABLE IF NOT EXISTS zones (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL UNIQUE,
    description TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Danh sách thiết bị (node cảm biến, gateway, thiết bị chấp hành)
CREATE TABLE IF NOT EXISTS devices (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    zone_id INTEGER REFERENCES zones(id) ON DELETE RESTRICT,
    device_code VARCHAR(100) NOT NULL UNIQUE,
    device_name VARCHAR(100) NOT NULL,
    device_type VARCHAR(30) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_device_type CHECK (
        device_type IN ('esp8266', 'esp32', 'pump', 'fan', 'light')
    )
);

-- 3. Lịch sử dữ liệu cảm biến
CREATE TABLE IF NOT EXISTS sensor_data (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE RESTRICT,
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
    temperature NUMERIC(5,2),
    humidity NUMERIC(5,2),
    soil_moisture NUMERIC(5,2),
    light_level NUMERIC(10,2),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    message_id VARCHAR(100),

    CONSTRAINT chk_humidity CHECK (
        humidity IS NULL OR humidity BETWEEN 0 AND 100
    ),
    CONSTRAINT chk_soil_moisture CHECK (
        soil_moisture IS NULL OR soil_moisture BETWEEN 0 AND 100
    ),
    CONSTRAINT chk_light_level CHECK (
        light_level IS NULL OR light_level BETWEEN 0 AND 100
    )
);

CREATE INDEX IF NOT EXISTS idx_sensor_data_zone_time
ON sensor_data(zone_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_sensor_data_device_time
ON sensor_data(device_id, recorded_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sensor_data_message_id
ON sensor_data(device_id, message_id)
WHERE device_id IS NOT NULL AND message_id IS NOT NULL;

-- 4. Trạng thái hiện tại của thiết bị chấp hành
CREATE TABLE IF NOT EXISTS device_states (
    device_id INTEGER PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
    is_on BOOLEAN,
    level_percent INTEGER,
    source VARCHAR(20) NOT NULL DEFAULT 'unknown',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_device_level CHECK (
        level_percent IS NULL OR level_percent BETWEEN 0 AND 100
    ),
    CONSTRAINT chk_device_source CHECK (
        source IN ('unknown', 'device', 'manual', 'automation')
    )
);

-- 5. Người dùng hệ thống
CREATE TABLE IF NOT EXISTS users (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username VARCHAR(50) NOT NULL UNIQUE,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(100),
    role VARCHAR(20) NOT NULL DEFAULT 'viewer',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_user_role CHECK (
        role IN ('admin', 'operator', 'viewer')
    ),
    CONSTRAINT chk_username_length CHECK (
        LENGTH(username) >= 3
    )
);

CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- 6. Quy tắc tự động hóa
CREATE TABLE IF NOT EXISTS automation_rules (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE RESTRICT,
    sensor_type VARCHAR(30) NOT NULL,
    operator VARCHAR(5) NOT NULL,
    threshold_value NUMERIC(10,2) NOT NULL,
    hysteresis NUMERIC(10,2) NOT NULL DEFAULT 0,
    target_device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
    action_is_on BOOLEAN NOT NULL,
    is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_automation_sensor CHECK (
        sensor_type IN ('temperature', 'humidity', 'soil_moisture', 'light_level')
    ),
    CONSTRAINT chk_automation_operator CHECK (
        operator IN ('>', '>=', '<', '<=', '=', '!=')
    ),
    CONSTRAINT chk_automation_threshold CHECK (
        (
            sensor_type IN ('humidity', 'soil_moisture', 'light_level')
            AND threshold_value BETWEEN 0 AND 100
        )
        OR
        (
            sensor_type = 'temperature'
            AND threshold_value BETWEEN -40 AND 100
        )
    ),
    CONSTRAINT chk_automation_hysteresis CHECK (hysteresis >= 0)
);

CREATE INDEX IF NOT EXISTS idx_automation_zone_enabled
ON automation_rules(zone_id, is_enabled);

CREATE INDEX IF NOT EXISTS idx_automation_target_device
ON automation_rules(target_device_id);

-- 7. Ngưỡng cảnh báo & Lịch sử cảnh báo
CREATE TABLE IF NOT EXISTS alert_thresholds (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE RESTRICT,
    sensor_type VARCHAR(30) NOT NULL,
    operator VARCHAR(5) NOT NULL,
    threshold_value NUMERIC(10,2) NOT NULL,
    severity VARCHAR(20) NOT NULL DEFAULT 'warning',
    is_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_alert_sensor CHECK (
        sensor_type IN ('temperature', 'humidity', 'soil_moisture', 'light_level')
    ),
    CONSTRAINT chk_alert_operator CHECK (
        operator IN ('>', '>=', '<', '<=', '=', '!=')
    ),
    CONSTRAINT chk_alert_severity CHECK (
        severity IN ('info', 'warning', 'critical')
    ),
    CONSTRAINT chk_alert_threshold_value CHECK (
        (
            sensor_type IN ('humidity', 'soil_moisture', 'light_level')
            AND threshold_value BETWEEN 0 AND 100
        )
        OR
        (
            sensor_type = 'temperature'
            AND threshold_value BETWEEN -40 AND 100
        )
    )
);

CREATE INDEX IF NOT EXISTS idx_alert_thresholds_zone
ON alert_thresholds(zone_id, is_enabled);

CREATE TABLE IF NOT EXISTS alerts (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    threshold_id INTEGER REFERENCES alert_thresholds(id) ON DELETE SET NULL,
    sensor_data_id BIGINT REFERENCES sensor_data(id) ON DELETE SET NULL,
    zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE RESTRICT,
    sensor_type VARCHAR(30) NOT NULL,
    observed_value NUMERIC(10,2),
    severity VARCHAR(20) NOT NULL,
    title VARCHAR(150) NOT NULL,
    message TEXT NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'active',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    acknowledged_at TIMESTAMPTZ,
    acknowledged_by INTEGER REFERENCES users(id) ON DELETE SET NULL,

    CONSTRAINT chk_alerts_sensor CHECK (
        sensor_type IN ('temperature', 'humidity', 'soil_moisture', 'light_level')
    ),
    CONSTRAINT chk_alerts_severity CHECK (
        severity IN ('info', 'warning', 'critical')
    ),
    CONSTRAINT chk_alerts_status CHECK (
        status IN ('active', 'acknowledged', 'resolved')
    ),
    CONSTRAINT chk_alerts_value CHECK (
        observed_value IS NULL
        OR (
            sensor_type IN ('humidity', 'soil_moisture', 'light_level')
            AND observed_value BETWEEN 0 AND 100
        )
        OR (
            sensor_type = 'temperature'
            AND observed_value BETWEEN -40 AND 100
        )
    )
);

CREATE INDEX IF NOT EXISTS idx_alerts_zone_time ON alerts(zone_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_status_time ON alerts(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_threshold ON alerts(threshold_id);
CREATE INDEX IF NOT EXISTS idx_alerts_sensor_data_id ON alerts(sensor_data_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_alerts_sensor_threshold_unique
ON alerts(sensor_data_id, threshold_id)
WHERE sensor_data_id IS NOT NULL AND threshold_id IS NOT NULL;

-- 8. Hàng đợi & lịch sử lệnh điều khiển thiết bị
CREATE TABLE IF NOT EXISTS device_commands (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
    requested_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    requested_is_on BOOLEAN NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    published_at TIMESTAMPTZ,
    acknowledged_at TIMESTAMPTZ,
    error_message TEXT,
    worker_id VARCHAR(100),
    claimed_at TIMESTAMPTZ,
    lease_expires_at TIMESTAMPTZ,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    target_node_id INTEGER REFERENCES devices(id) ON DELETE RESTRICT,
    target_node_code VARCHAR(100),

    CONSTRAINT chk_command_attempt_count CHECK (attempt_count >= 0),
    CONSTRAINT chk_command_status CHECK (
        status IN ('pending', 'processing', 'published', 'acknowledged', 'failed', 'timeout')
    ),
    CONSTRAINT chk_command_target_pair CHECK (
        (target_node_id IS NULL AND target_node_code IS NULL)
        OR
        (target_node_id IS NOT NULL AND target_node_code IS NOT NULL AND LENGTH(TRIM(target_node_code)) > 0)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_device_pending_command
ON device_commands(device_id)
WHERE status IN ('pending', 'processing', 'published');

CREATE INDEX IF NOT EXISTS idx_device_commands_time ON device_commands(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_device_commands_pending ON device_commands(created_at, id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_device_commands_lease ON device_commands(lease_expires_at) WHERE status = 'processing';
CREATE INDEX IF NOT EXISTS idx_device_commands_target_node ON device_commands(target_node_id, created_at DESC);

-- 9. Mapping thiết bị chấp hành -> ESP điều khiển
CREATE TABLE IF NOT EXISTS device_node_assignments (
    id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    device_id INTEGER NOT NULL UNIQUE REFERENCES devices(id) ON DELETE RESTRICT,
    node_id INTEGER NOT NULL REFERENCES devices(id) ON DELETE RESTRICT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT chk_different_devices CHECK (device_id <> node_id)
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

DROP TRIGGER IF EXISTS trg_validate_device_node_assignment ON device_node_assignments;
CREATE TRIGGER trg_validate_device_node_assignment
BEFORE INSERT OR UPDATE ON device_node_assignments
FOR EACH ROW EXECUTE FUNCTION validate_device_node_assignment();

CREATE INDEX IF NOT EXISTS idx_device_node_controller ON device_node_assignments(node_id);

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'greenhouse_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO greenhouse_app;
        GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO greenhouse_app;
    END IF;
END $$;

COMMIT;
