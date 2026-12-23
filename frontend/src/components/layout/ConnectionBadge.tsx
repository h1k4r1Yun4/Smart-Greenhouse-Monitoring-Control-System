import React, { useState, useRef, useEffect } from 'react';
import {
  Wifi,
  WifiOff,
  Server,
  Cpu,
  ChevronDown,
  Activity,
  X,
  Radio,
  Settings2,
} from 'lucide-react';
import { useGreenhouse } from '../../context/GreenhouseContext';
import { Badge } from '../common/Badge';

export interface ConnectionBadgeProps {
  onOpenConfig?: () => void;
}

export const ConnectionBadge: React.FC<ConnectionBadgeProps> = ({ onOpenConfig }) => {
  const { connectionStatus, mqttConnected, gateway, zones } = useGreenhouse();
  const [isPopoverOpen, setIsPopoverOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(event.target as Node)) {
        setIsPopoverOpen(false);
      }
    };
    if (isPopoverOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isPopoverOpen]);

  const isOnline = connectionStatus === 'online';
  const zone1 = zones.find((z) => z.zoneId === 'zone1');
  const zone2 = zones.find((z) => z.zoneId === 'zone2');
  const formatNum = (v: number | undefined) => (Number.isFinite(v) ? v : '--');

  const statusPillClass = (active: boolean) =>
    active
      ? 'bg-[#F6F4EF] text-[#3E4C59] border border-[#D8D2C5]'
      : 'bg-[#FFF1F2] text-[#9F1239] border border-[#FECDD3]';

  return (
    <div className="relative inline-flex items-center" ref={popoverRef}>
      <div className="inline-flex items-center rounded-full border border-[#D8D2C5] bg-white shadow-card transition-shadow hover:shadow-card-hover">
        <button
          type="button"
          onClick={() => setIsPopoverOpen(!isPopoverOpen)}
          title="Xem chi tiết kết nối hệ thống"
          className="transition-transform active:scale-95 flex items-center rounded-l-full cursor-pointer"
          data-testid="connection-status-btn"
        >
          {isOnline ? (
            <Badge
              variant="neutral"
              dot={true}
              className="cursor-pointer py-1 px-2 sm:px-2.5 border-0 bg-transparent text-[#1F2933]"
            >
              <Wifi className="w-3.5 h-3.5 text-[#52606D] hidden sm:inline" aria-hidden="true" />
              <span className="font-semibold text-[11px] sm:text-xs whitespace-nowrap">
                Hệ thống: Trực tuyến
              </span>
            </Badge>
          ) : (
            <Badge
              variant="danger"
              dot={true}
              className="cursor-pointer py-1 px-2 sm:px-2.5 border-0 bg-[#FFF1F2] text-[#9F1239]"
            >
              <WifiOff className="w-3.5 h-3.5 hidden sm:inline" aria-hidden="true" />
              <span className="font-semibold text-[11px] sm:text-xs whitespace-nowrap">
                Mất kết nối Backend!
              </span>
            </Badge>
          )}
        </button>

        <button
          type="button"
          onClick={() => setIsPopoverOpen(!isPopoverOpen)}
          title="Xem chi tiết kết nối MQTT, Gateway & Nodes"
          className="p-1.5 pr-2 text-[#52606D] hover:text-[#1F2933] hover:bg-[#FAF9F6] rounded-r-full transition-colors border-l border-[#EFECE4] cursor-pointer"
          aria-label="Xem chi tiết kết nối phần cứng"
          aria-expanded={isPopoverOpen}
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-200 ${
              isPopoverOpen ? 'rotate-180 text-[#1F2933]' : ''
            }`}
            aria-hidden="true"
          />
        </button>
      </div>

      {isPopoverOpen && (
        <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 bg-white border border-[#E6E1D6] rounded-[18px] shadow-popover z-50 p-4 text-[#1F2933] animate-modal-in">
          <div className="flex items-center justify-between pb-3 border-b border-[#EFECE4]">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-[10px] bg-[#FAF9F6] border border-[#E6E1D6] text-[#52606D] flex items-center justify-center">
                <Radio className="w-4 h-4" aria-hidden="true" />
              </div>
              <div>
                <h4 className="text-xs font-bold tracking-tight text-[#1F2933] uppercase">
                  Mạng Lưới Phần Cứng IoT
                </h4>
                <p className="text-[11px] text-[#52606D] font-mono">
                  Backend REST · HiveMQ Bridge
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsPopoverOpen(false)}
              className="text-[#52606D] hover:text-[#1F2933] hover:bg-[#EFECE4] p-1 rounded-[8px] cursor-pointer"
              aria-label="Đóng chi tiết kết nối"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="mt-3 space-y-2 text-xs">
            {/* 1. Backend + HiveMQ */}
            <div className="p-2.5 rounded-[12px] bg-[#FAF9F6] border border-[#E6E1D6] flex items-start gap-2.5">
              <Server className="w-4 h-4 text-[#52606D] mt-0.5 flex-shrink-0" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#1F2933]">Backend + HiveMQ</span>
                  <span
                    className={`inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full ${statusPillClass(
                      isOnline && mqttConnected
                    )}`}
                  >
                    {!isOnline
                      ? 'Mất kết nối'
                      : mqttConnected
                      ? 'Đã kết nối'
                      : 'Chờ HiveMQ'}
                  </span>
                </div>
                <div className="text-[11px] text-[#52606D] font-mono mt-0.5 truncate">
                  /api → localhost:3000
                </div>
                <div className="text-[10px] text-[#616E7C] flex items-center gap-2 mt-1">
                  <span>PostgreSQL: {isOnline ? 'OK' : 'Offline'}</span>
                  <span>•</span>
                  <span>QoS: Level 1</span>
                </div>
              </div>
            </div>

            {/* 2. Gateway ESP32 */}
            <div className="p-2.5 rounded-[12px] bg-[#FAF9F6] border border-[#E6E1D6] flex items-start gap-2.5">
              <Cpu className="w-4 h-4 text-[#B45309] mt-0.5 flex-shrink-0" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#1F2933]">ESP32 Gateway Trung Tâm</span>
                  <span
                    className={`inline-flex items-center text-[10px] font-bold px-2 py-0.5 rounded-full ${statusPillClass(
                      isOnline && gateway.status === 'online'
                    )}`}
                  >
                    {isOnline && gateway.status === 'online' ? 'Online' : 'Offline'}
                  </span>
                </div>
                <div className="text-[11px] text-[#52606D] mt-0.5">
                  Cảm biến ánh sáng BH1750:{' '}
                  <span className="font-mono font-semibold text-[#1F2933] tabular-nums">
                    {isOnline && Number.isFinite(gateway.lightIntensity) ? `${gateway.lightIntensity}%` : '--%'}
                  </span>
                </div>
              </div>
            </div>

            {/* 3. Node 1 */}
            <div className="p-2.5 rounded-[12px] bg-[#FAF9F6] border border-[#E6E1D6] flex items-start gap-2.5">
              <Activity className="w-4 h-4 text-[#52606D] mt-0.5 flex-shrink-0" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#1F2933]">Khu 1 (ESP8266 Node 1)</span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${statusPillClass(
                      isOnline && zone1?.status === 'online'
                    )}`}
                  >
                    {isOnline && zone1?.status === 'online' ? 'Hoạt động' : 'Offline'}
                  </span>
                </div>
                <div className="text-[11px] text-[#52606D] font-mono mt-0.5 tabular-nums">
                  {isOnline && zone1
                    ? `${formatNum(zone1.current.temperature)}°C • ${formatNum(zone1.current.humidity)}% RH • Đất ${formatNum(zone1.current.soilMoisture)}%`
                    : 'Không nhận được gói tin'}
                </div>
              </div>
            </div>

            {/* 4. Node 2 */}
            <div className="p-2.5 rounded-[12px] bg-[#FAF9F6] border border-[#E6E1D6] flex items-start gap-2.5">
              <Activity className="w-4 h-4 text-[#0369A1] mt-0.5 flex-shrink-0" aria-hidden="true" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#1F2933]">Khu 2 (ESP8266 Node 2)</span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${statusPillClass(
                      isOnline && zone2?.status === 'online'
                    )}`}
                  >
                    {isOnline && zone2?.status === 'online' ? 'Hoạt động' : 'Offline'}
                  </span>
                </div>
                <div className="text-[11px] text-[#52606D] font-mono mt-0.5 tabular-nums">
                  {isOnline && zone2
                    ? `${formatNum(zone2.current.temperature)}°C • ${formatNum(zone2.current.humidity)}% RH • Đất ${formatNum(zone2.current.soilMoisture)}%`
                    : 'Không nhận được gói tin'}
                </div>
              </div>
            </div>
          </div>

          {onOpenConfig && (
            <div className="mt-3 pt-3 border-t border-[#EFECE4] flex items-center justify-end text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setIsPopoverOpen(false);
                  onOpenConfig();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] font-semibold bg-[#FAF9F6] border border-[#D8D2C5] text-[#1F2933] hover:bg-[#EFECE4] transition-colors cursor-pointer"
              >
                <Settings2 className="w-3.5 h-3.5 text-[#52606D]" aria-hidden="true" />
                <span>Kiểm tra Backend &amp; AI</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
