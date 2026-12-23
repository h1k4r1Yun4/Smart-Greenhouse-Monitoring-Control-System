import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useRef,
} from 'react';
import {
  ZoneData,
  GatewayData,
  ActuatorState,
  ActuatorType,
  AutomationRule,
  AlertItem,
  UserRole,
  ConnectionStatus,
} from '../types';
import * as api from '../services/api';
import { HealthCheckResult } from '../services/api';

export interface GreenhouseContextType {
  zones: ZoneData[];
  gateway: GatewayData;
  actuators: ActuatorState[];
  pendingActuators: Partial<Record<ActuatorType, boolean>>;
  rules: AutomationRule[];
  alerts: AlertItem[];
  connectionStatus: ConnectionStatus;
  mqttConnected: boolean;
  userRole: UserRole;
  selectedZoneId: 'zone1' | 'zone2' | 'all';
  unreadAlertsCount: number;
  lastSyncTime: string;
  isEmergencyHalted: boolean;
  telemetryInterval: number;
  backendError: string | null;

  // Actions
  toggleActuator: (id: ActuatorType, action: 'ON' | 'OFF', powerLevel?: number) => Promise<void>;
  setActuatorPower: (id: ActuatorType, powerLevel: number) => Promise<void>;
  emergencyStop: () => Promise<void>;
  rearmSystem: () => Promise<void>;
  setTelemetryInterval: (seconds: number) => Promise<void>;
  updateRule: (rule: AutomationRule) => Promise<void>;
  addRule: (rule: Omit<AutomationRule, 'id'>) => Promise<void>;
  deleteRule: (id: string) => Promise<void>;
  toggleRule: (id: string) => Promise<void>;
  acknowledgeAlert: (id: string) => Promise<void>;
  resolveAlert: (id: string) => Promise<void>;
  setSelectedZoneId: (zoneId: 'zone1' | 'zone2' | 'all') => void;
  checkHealth: () => Promise<HealthCheckResult>;
  logout: () => void;
  clearBackendError: () => void;
}

const GreenhouseContext = createContext<GreenhouseContextType | undefined>(undefined);

export interface GreenhouseProviderProps {
  children: React.ReactNode;
  initialRole?: UserRole;
}

export const GreenhouseProvider: React.FC<GreenhouseProviderProps> = ({
  children,
  initialRole = 'viewer',
}) => {
  const [zones, setZones] = useState<ZoneData[]>([]);
  const [gateway, setGateway] = useState<GatewayData>({
    gatewayId: 'ESP32_GATEWAY',
    status: 'offline',
    lightIntensity: NaN,
    timestamp: new Date(0).toISOString(),
  });
  const [actuators, setActuators] = useState<ActuatorState[]>([]);
  const [pendingActuators, setPendingActuators] = useState<Partial<Record<ActuatorType, boolean>>>({});
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('offline');
  const [mqttConnected, setMqttConnected] = useState<boolean>(false);
  const [userRole, setUserRole] = useState<UserRole>(initialRole);
  const [selectedZoneId, setSelectedZoneId] = useState<'zone1' | 'zone2' | 'all'>('all');
  const [lastSyncTime, setLastSyncTime] = useState<string>(new Date().toISOString());
  const [isEmergencyHalted, setIsEmergencyHalted] = useState<boolean>(false);
  const [telemetryInterval, setTelemetryIntervalState] = useState<number>(5);
  const [backendError, setBackendError] = useState<string | null>(null);
  const inFlightRef = useRef<boolean>(false);

  useEffect(() => {
    setUserRole(initialRole);
  }, [initialRole]);

  const syncAll = useCallback(async () => {
    const [overview, ruleList, alertList] = await Promise.all([
      api.getOverview(),
      api.getRules(),
      api.getAlerts(),
    ]);
    setZones(overview.zones);
    setGateway(overview.gateway);
    setActuators(overview.actuators);
    setTelemetryIntervalState(overview.telemetryInterval);
    setMqttConnected(overview.mqttConnected);
    setIsEmergencyHalted(overview.emergencyHalted);
    setRules(ruleList);
    setAlerts(alertList);
    setConnectionStatus('online');
    setLastSyncTime(new Date().toISOString());
    setBackendError(null);
  }, []);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      try {
        await syncAll();
      } catch (err) {
        if (!active) return;
        setConnectionStatus('offline');
        setMqttConnected(false);
        setBackendError((err as Error)?.message || 'Không thể đồng bộ Backend.');
      } finally {
        inFlightRef.current = false;
      }
    };

    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 5000);

    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [syncAll]);

  const unreadAlertsCount = alerts.filter((a) => !a.acknowledged && !a.resolved).length;

  const toggleActuator = useCallback(
    async (id: ActuatorType, action: 'ON' | 'OFF') => {
      if (userRole === 'viewer') return;
      if (isEmergencyHalted && action === 'ON') return;

      setPendingActuators((prev) => ({ ...prev, [id]: true }));
      try {
        const updated = await api.toggleActuator(id, action);
        setActuators((prev) => prev.map((a) => (a.id === id ? updated : a)));
        setBackendError(null);
      } catch (err) {
        setBackendError((err as Error)?.message || 'Không thể gửi lệnh điều khiển thiết bị.');
        throw err;
      } finally {
        setPendingActuators((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    },
    [userRole, isEmergencyHalted]
  );

  const setActuatorPower = useCallback(
    async (id: ActuatorType, powerLevel: number) => {
      await toggleActuator(id, powerLevel > 0 ? 'ON' : 'OFF');
    },
    [toggleActuator]
  );

  const emergencyStop = useCallback(async () => {
    if (userRole === 'viewer') return;
    try {
      const res = await api.emergencyStop();
      setIsEmergencyHalted(res.emergencyHalted);
      const overview = await api.getOverview();
      setActuators(overview.actuators);
      if (res.failed.length > 0) {
        setBackendError(
          `Đã kích hoạt khóa khẩn cấp, nhưng ${res.failed.length} thiết bị chưa nhận lệnh tắt: ${res.failed
            .map((f) => f.message)
            .join('; ')}`
        );
      } else {
        setBackendError(null);
      }
    } catch (err) {
      setBackendError((err as Error)?.message || 'Lỗi khi gửi lệnh dừng khẩn cấp.');
      throw err;
    }
  }, [userRole]);

  const rearmSystem = useCallback(async () => {
    if (userRole === 'viewer') return;
    try {
      const res = await api.rearmSystem();
      setIsEmergencyHalted(res.emergencyHalted);
      setBackendError(null);
    } catch (err) {
      setBackendError((err as Error)?.message || 'Không thể khôi phục trạng thái hệ thống.');
      throw err;
    }
  }, [userRole]);

  const setTelemetryInterval = useCallback(
    async (seconds: number) => {
      if (userRole === 'viewer') return;
      const clamped = Math.max(1, Math.min(60, Math.round(seconds)));
      try {
        const res = await api.setTelemetryInterval(clamped);
        setTelemetryIntervalState(res.intervalSeconds);
        setBackendError(null);
      } catch (err) {
        setBackendError((err as Error)?.message || 'Không thể cập nhật chu kỳ ESP.');
        throw err;
      }
    },
    [userRole]
  );

  const updateRule = useCallback(
    async (rule: AutomationRule) => {
      if (userRole === 'viewer') return;
      try {
        const saved = await api.updateRule(rule);
        setRules((prev) => prev.map((r) => (r.id === saved.id ? saved : r)));
        setBackendError(null);
      } catch (err) {
        setBackendError((err as Error)?.message || 'Không thể cập nhật quy tắc.');
        throw err;
      }
    },
    [userRole]
  );

  const addRule = useCallback(
    async (ruleData: Omit<AutomationRule, 'id'>) => {
      if (userRole === 'viewer') return;
      try {
        const saved = await api.addRule(ruleData);
        setRules((prev) => [...prev, saved]);
        setBackendError(null);
      } catch (err) {
        setBackendError((err as Error)?.message || 'Không thể thêm quy tắc.');
        throw err;
      }
    },
    [userRole]
  );

  const deleteRule = useCallback(
    async (id: string) => {
      if (userRole === 'viewer') return;
      try {
        const ok = await api.deleteRule(id);
        if (ok) {
          setRules((prev) => prev.filter((r) => r.id !== id));
        }
        setBackendError(null);
      } catch (err) {
        setBackendError((err as Error)?.message || 'Không thể xóa quy tắc.');
      }
    },
    [userRole]
  );

  const toggleRule = useCallback(
    async (id: string) => {
      if (userRole === 'viewer') return;
      const target = rules.find((r) => r.id === id);
      if (!target) return;
      try {
        const updated = await api.toggleRule(target);
        setRules((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        setBackendError(null);
      } catch (err) {
        setBackendError((err as Error)?.message || 'Không thể bật/tắt quy tắc.');
      }
    },
    [rules, userRole]
  );

  const acknowledgeAlert = useCallback(
    async (id: string) => {
      if (userRole === 'viewer') return;
      try {
        const updated = await api.acknowledgeAlert(id);
        setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)));
        setBackendError(null);
      } catch (err) {
        setBackendError((err as Error)?.message || 'Không thể xác nhận cảnh báo.');
      }
    },
    [userRole]
  );

  const resolveAlert = useCallback(
    async (id: string) => {
      if (userRole === 'viewer') return;
      try {
        const updated = await api.resolveAlert(id);
        setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)));
        setBackendError(null);
      } catch (err) {
        setBackendError((err as Error)?.message || 'Không thể đánh dấu đã xử lý.');
      }
    },
    [userRole]
  );

  const checkHealth = useCallback(() => api.checkHealth(), []);

  const logout = useCallback(() => {
    api.clearToken();
    window.location.reload();
  }, []);

  const clearBackendError = useCallback(() => {
    setBackendError(null);
  }, []);

  return (
    <GreenhouseContext.Provider
      value={{
        zones,
        gateway,
        actuators,
        pendingActuators,
        rules,
        alerts,
        connectionStatus,
        mqttConnected,
        userRole,
        selectedZoneId,
        unreadAlertsCount,
        lastSyncTime,
        isEmergencyHalted,
        telemetryInterval,
        backendError,
        toggleActuator,
        setActuatorPower,
        emergencyStop,
        rearmSystem,
        setTelemetryInterval,
        updateRule,
        addRule,
        deleteRule,
        toggleRule,
        acknowledgeAlert,
        resolveAlert,
        setSelectedZoneId,
        checkHealth,
        logout,
        clearBackendError,
      }}
    >
      {children}
    </GreenhouseContext.Provider>
  );
};

export const useGreenhouse = (): GreenhouseContextType => {
  const context = useContext(GreenhouseContext);
  if (!context) {
    throw new Error('useGreenhouse must be used within a GreenhouseProvider');
  }
  return context;
};
