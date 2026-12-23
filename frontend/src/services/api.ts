import {
  ActuatorState,
  ActuatorType,
  AlertItem,
  AutomationRule,
  ChatMessage,
  GatewayData,
  ProposedActuatorAction,
  UserRole,
  ZoneData,
  ZoneId,
} from '../types';
import { CropThreshold } from '../constants/crops';

export interface HistoryDataPoint {
  timestamp: string;
  timeLabel: string;
  temperature: number;
  humidity: number;
  soilMoisture: number;
  lightIntensity: number;
}

export interface HealthCheckResult {
  ok: boolean;
  latencyMs: number;
  db: boolean;
  mqtt: boolean;
  message: string;
}

export interface AiStatus {
  configured: boolean;
  model: string;
}

export interface AiChatResponse {
  text: string;
  proposedAction?: ProposedActuatorAction | null;
  proposedActions?: ProposedActuatorAction[];
  provider: string;
}

export interface OverviewData {
  zones: ZoneData[];
  gateway: GatewayData;
  actuators: ActuatorState[];
  telemetryInterval: number;
  mqttConnected: boolean;
  emergencyHalted: boolean;
}

export interface EmergencyStopResult {
  sent: number[];
  failed: { id: number; message: string }[];
  emergencyHalted: boolean;
}

const TOKEN_KEY = 'greenhouse_token';
const API_BASE = ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

export function getApiBaseUrl(): string {
  return API_BASE;
}

export function getToken(): string {
  try {
    return window.sessionStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token: string): void {
  try {
    window.sessionStorage.setItem(TOKEN_KEY, token);
  } catch {
    // ignore storage errors
  }
}

export function clearToken(): void {
  try {
    window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage errors
  }
}

type Json = Record<string, any>;

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

const VALID_ACTUATOR_CODES: ReadonlySet<string> = new Set<ActuatorType>([
  'PUMP_01',
  'PUMP_02',
  'FAN_01',
  'LIGHT_01',
]);

const fallbackActuatorByType: Record<string, ActuatorType> = {
  pump: 'PUMP_01',
  fan: 'FAN_01',
  light: 'LIGHT_01',
};

function resolveActuatorId(deviceCode: unknown, deviceType: unknown): ActuatorType | null {
  if (typeof deviceCode === 'string' && VALID_ACTUATOR_CODES.has(deviceCode)) {
    return deviceCode as ActuatorType;
  }
  if (typeof deviceType === 'string' && deviceType in fallbackActuatorByType) {
    return fallbackActuatorByType[deviceType];
  }
  return null;
}

const sensorToBackend: Record<string, string> = {
  temperature: 'temperature',
  humidity: 'humidity',
  soilMoisture: 'soil_moisture',
  lightIntensity: 'light_level',
};

const sensorToUi: Record<string, AutomationRule['sensorType']> = {
  temperature: 'temperature',
  humidity: 'humidity',
  soil_moisture: 'soilMoisture',
  light_level: 'lightIntensity',
};

const deviceIdsCache: Partial<Record<ActuatorType, number>> = {};

const num = (value: unknown, fallback = 0): number =>
  value === null || value === undefined
    ? fallback
    : Number.isFinite(Number(value))
    ? Number(value)
    : fallback;

const dateStr = (value: unknown): string =>
  typeof value === 'string' && value ? value : new Date(0).toISOString();

const zoneKey = (id: unknown): ZoneId => (Number(id) === 2 ? 'zone2' : 'zone1');
const zoneNumber = (id: string): number => (id === 'zone2' ? 2 : 1);

async function request<T = Json>(
  path: string,
  init?: RequestInit,
  timeoutMs = 15000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((init?.headers as Record<string, string>) || {}),
    };
    const token = getToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    });

    if (res.status === 401) {
      clearToken();
      if (!path.startsWith('/auth/login') && unauthorizedHandler) {
        unauthorizedHandler();
      }
    }

    const payload = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) {
      throw new Error(payload?.message || `HTTP ${res.status}`);
    }
    return payload as T;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      throw new Error('Backend không phản hồi trong thời gian cho phép.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function mapSensorReading(row: Json) {
  return {
    temperature: num(row.temperature, NaN),
    humidity: num(row.humidity, NaN),
    soilMoisture: num(row.soil_moisture, NaN),
    timestamp: dateStr(row.recorded_at),
  };
}

function normalizeZoneName(zoneId: unknown, rawName: unknown): string {
  const numId = Number(zoneId);
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!name || name === 'Khu vực 1') return 'Khu 1';
  if (name === 'Khu vực 2') return 'Khu 2';
  if (numId === 1 && name.includes('1')) return 'Khu 1';
  if (numId === 2 && name.includes('2')) return 'Khu 2';
  return name;
}

function mapZone(row: Json, recentHistoryRows: Json[]): ZoneData {
  const current = mapSensorReading(row);
  const isOnline =
    Boolean(row.recorded_at) &&
    Date.now() - new Date(row.recorded_at).getTime() <= 120000;

  const zoneHistory = recentHistoryRows
    .filter((h) => Number(h.zone_id) === Number(row.zone_id))
    .map(mapSensorReading);

  const history =
    zoneHistory.length > 0 ? zoneHistory : row.recorded_at ? [current] : [];

  return {
    zoneId: zoneKey(row.zone_id),
    zoneName: normalizeZoneName(row.zone_id, row.zone_name),
    cropType: 'custom',
    nodeId:
      typeof row.device_code === 'string' && row.device_code
        ? row.device_code
        : Number(row.zone_id) === 2
        ? 'ESP8266_ZONE_2'
        : 'ESP8266_ZONE_1',
    status: isOnline ? 'online' : 'offline',
    current,
    history,
  };
}

function mapActuators(rows: Json[]): ActuatorState[] {
  const seen = new Set<ActuatorType>();
  const output: ActuatorState[] = [];

  for (const item of rows) {
    const id = resolveActuatorId(item.device_code, item.device_type);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    deviceIdsCache[id] = Number(item.id);
    const isActive = item.is_on === true;
    output.push({
      id,
      name: String(item.device_name || item.device_code),
      targetZone: item.zone_id == null ? 'all' : zoneKey(item.zone_id),
      isActive,
      powerLevel: isActive ? 100 : 0,
      mode: 'manual',
      lastUpdated: dateStr(item.updated_at),
      driverType: 'relay',
    });
  }
  return output;
}

function mapRule(row: Json): AutomationRule {
  return {
    id: String(row.id),
    name: String(row.name),
    enabled: row.is_enabled === true,
    targetZone: zoneKey(row.zone_id),
    sensorType: sensorToUi[row.sensor_type] || 'temperature',
    comparison: ['<', '<=', '>', '>='].includes(row.operator) ? row.operator : '>',
    threshold: num(row.threshold_value),
    hysteresis: num(row.hysteresis, 0),
    actuatorId: resolveActuatorId(row.device_code, row.device_type) || 'PUMP_01',
    actuatorAction: row.action_is_on ? 'ON' : 'OFF',
  };
}

function mapAlert(row: Json): AlertItem {
  return {
    id: String(row.id),
    timestamp: dateStr(row.created_at),
    severity:
      row.severity === 'critical'
        ? 'critical'
        : row.severity === 'info'
        ? 'info'
        : 'warning',
    zoneId: zoneKey(row.zone_id),
    message: String(row.message || row.title || 'Cảnh báo'),
    source: String(row.sensor_type || 'sensor'),
    resolved: row.status === 'resolved',
    acknowledged: row.status === 'acknowledged' || row.status === 'resolved',
  };
}

async function ensureDeviceId(id: ActuatorType): Promise<number> {
  if (!deviceIdsCache[id]) {
    await getOverview();
  }
  const deviceId = deviceIdsCache[id];
  if (!deviceId) {
    throw new Error(`Không tìm thấy thiết bị ${id} trong PostgreSQL.`);
  }
  return deviceId;
}

async function ruleBody(rule: Omit<AutomationRule, 'id'>): Promise<Json> {
  if (rule.targetZone === 'all') {
    throw new Error('Chọn một khu vực cụ thể');
  }
  const deviceId = await ensureDeviceId(rule.actuatorId);
  return {
    name: rule.name,
    zone_id: zoneNumber(rule.targetZone),
    sensor_type: sensorToBackend[rule.sensorType],
    operator: rule.comparison,
    threshold_value: rule.threshold,
    hysteresis: rule.hysteresis,
    target_device_id: deviceId,
    action_is_on: rule.actuatorAction === 'ON',
    is_enabled: rule.enabled,
  };
}

export async function login(
  username: string,
  password: string
): Promise<{ access_token: string; user: { id: number; username: string; role: UserRole } }> {
  const res = await request<Json>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
  if (!res.access_token) {
    throw new Error('Backend không trả về access token.');
  }
  setToken(res.access_token);
  return { access_token: res.access_token, user: res.user };
}

export async function me(): Promise<{ id: number; username: string; role: UserRole }> {
  const res = await request<Json>('/auth/me');
  return res.data;
}

export async function getOverview(): Promise<OverviewData> {
  const r = await request<Json>('/dashboard/overview');
  const recentHistoryRows = (r.recent_history || []) as Json[];
  const zones = ((r.zones || []) as Json[]).map((z) => mapZone(z, recentHistoryRows));
  const newest = ((r.zones || []) as Json[])
    .filter((z) => z.recorded_at)
    .sort((a, b) => new Date(b.recorded_at).getTime() - new Date(a.recorded_at).getTime())[0];

  const gatewayOnline =
    Boolean(newest) && Date.now() - new Date(newest.recorded_at).getTime() < 120000;

  const lightHistory = recentHistoryRows
    .slice()
    .sort((a, b) => new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime())
    .map((h) => num(h.light_level, NaN))
    .filter(Number.isFinite)
    .slice(-24);

  const gateway: GatewayData = {
    gatewayId: 'ESP32_GATEWAY',
    status: gatewayOnline ? 'online' : 'offline',
    lightIntensity: num(newest?.light_level, NaN),
    history: lightHistory,
    timestamp: dateStr(newest?.recorded_at),
  };

  return {
    zones,
    gateway,
    actuators: mapActuators((r.devices || []) as Json[]),
    telemetryInterval: Number(r.telemetry_interval_seconds) || 5,
    mqttConnected: Boolean(r.mqtt_connected),
    emergencyHalted: Boolean(r.emergency_halted),
  };
}

export async function toggleActuator(
  id: ActuatorType,
  action: 'ON' | 'OFF'
): Promise<ActuatorState> {
  const deviceId = await ensureDeviceId(id);
  const started = await request<Json>(`/devices/${deviceId}/command`, {
    method: 'POST',
    body: JSON.stringify({ is_on: action === 'ON' }),
  });
  const commandId = started.data?.id;
  if (!commandId) {
    throw new Error('Backend không trả về mã lệnh điều khiển.');
  }

  for (let i = 0; i < 65; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const result = await request<Json>(`/commands/${encodeURIComponent(String(commandId))}`);
    const status = result.data?.status;
    if (status === 'acknowledged') {
      const overview = await getOverview();
      const updated = overview.actuators.find((a) => a.id === id);
      if (!updated) {
        throw new Error('ACK thành công nhưng không đọc được trạng thái thiết bị.');
      }
      return updated;
    }
    if (status === 'failed' || status === 'timeout') {
      throw new Error(
        result.data?.error_message || `Lệnh #${commandId}: ${status}`
      );
    }
  }

  throw new Error(`Lệnh #${commandId} quá thời gian chờ ACK từ ESP32.`);
}

export async function emergencyStop(): Promise<EmergencyStopResult> {
  const r = await request<Json>('/devices/emergency-stop', { method: 'POST' });
  return {
    sent: Array.isArray(r.data?.sent) ? r.data.sent : [],
    failed: Array.isArray(r.data?.failed) ? r.data.failed : [],
    emergencyHalted: Boolean(r.data?.emergency_halted ?? true),
  };
}

export async function rearmSystem(): Promise<{ emergencyHalted: boolean }> {
  const r = await request<Json>('/devices/rearm', { method: 'POST' });
  return {
    emergencyHalted: Boolean(r.data?.emergency_halted ?? false),
  };
}

export async function setTelemetryInterval(
  seconds: number
): Promise<{ intervalSeconds: number }> {
  const r = await request<Json>('/gateway/interval', {
    method: 'POST',
    body: JSON.stringify({ seconds }),
  });
  return {
    intervalSeconds: Number(r.data?.interval_seconds ?? seconds),
  };
}

export async function getRules(): Promise<AutomationRule[]> {
  const r = await request<Json>('/automation-rules');
  return ((r.data || []) as Json[]).map(mapRule);
}

export async function addRule(
  rule: Omit<AutomationRule, 'id'>
): Promise<AutomationRule> {
  const body = await ruleBody(rule);
  const r = await request<Json>('/automation-rules', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return mapRule(r.data);
}

export async function updateRule(rule: AutomationRule): Promise<AutomationRule> {
  const body = await ruleBody(rule);
  const r = await request<Json>(
    `/automation-rules/${encodeURIComponent(rule.id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(body),
    }
  );
  return mapRule(r.data);
}

export async function toggleRule(rule: AutomationRule): Promise<AutomationRule> {
  const r = await request<Json>(
    `/automation-rules/${encodeURIComponent(rule.id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ is_enabled: !rule.enabled }),
    }
  );
  return mapRule(r.data);
}

export async function deleteRule(id: string): Promise<boolean> {
  await request<Json>(`/automation-rules/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  return true;
}

export async function getAlerts(): Promise<AlertItem[]> {
  const r = await request<Json>('/alerts');
  return ((r.data || []) as Json[]).map(mapAlert);
}

export async function acknowledgeAlert(id: string): Promise<AlertItem> {
  const r = await request<Json>(
    `/alerts/${encodeURIComponent(id)}/acknowledge`,
    { method: 'PATCH' }
  );
  return mapAlert(r.data);
}

export async function resolveAlert(id: string): Promise<AlertItem> {
  const r = await request<Json>(
    `/alerts/${encodeURIComponent(id)}/resolve`,
    { method: 'PATCH' }
  );
  return mapAlert(r.data);
}

export async function getHistory(
  zoneId: string,
  range: '1h' | '24h' | '7d'
): Promise<HistoryDataPoint[]> {
  const duration =
    range === '1h' ? 3600000 : range === '24h' ? 86400000 : 7 * 86400000;
  const query = new URLSearchParams({
    zone_id: String(zoneNumber(zoneId)),
    from: new Date(Date.now() - duration).toISOString(),
    to: new Date().toISOString(),
    limit: '500',
  });
  const r = await request<Json>(`/sensors/history?${query}`);
  return ((r.data || []) as Json[]).reverse().map((row) => ({
    timestamp: dateStr(row.recorded_at),
    timeLabel: new Date(row.recorded_at).toLocaleString('vi-VN'),
    temperature: num(row.temperature, NaN),
    humidity: num(row.humidity, NaN),
    soilMoisture: num(row.soil_moisture, NaN),
    lightIntensity: num(row.light_level, NaN),
  }));
}

export async function checkHealth(): Promise<HealthCheckResult> {
  const start = Date.now();
  try {
    const r = await request<Json>('/health');
    const db = Boolean(r.db);
    const mqtt = Boolean(r.mqtt);
    return {
      ok: db,
      latencyMs: Date.now() - start,
      db,
      mqtt,
      message: `PostgreSQL: ${db ? 'OK' : 'Lỗi'} · HiveMQ: ${mqtt ? 'Đã kết nối' : 'Chưa kết nối'}`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      db: false,
      mqtt: false,
      message: (err as Error)?.message || 'Không thể kết nối Backend.',
    };
  }
}

export async function getAiStatus(): Promise<AiStatus> {
  const r = await request<Json>('/ai/status');
  return {
    configured: Boolean(r.data?.configured),
    model: String(r.data?.model || 'gemini-2.5-flash'),
  };
}

export async function askAi(params: {
  message: string;
  crop?: CropThreshold;
  zoneKey: string;
  history: Pick<ChatMessage, 'sender' | 'text'>[];
}): Promise<AiChatResponse> {
  const r = await request<Json>(
    '/ai/chat',
    {
      method: 'POST',
      body: JSON.stringify(params),
    },
    25000
  );
  return r.data as AiChatResponse;
}
