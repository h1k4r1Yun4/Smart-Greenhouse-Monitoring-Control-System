import React, { useEffect, useState } from 'react';
import { MapPin, Activity } from 'lucide-react';
import { DEFAULT_ZONE_THRESHOLDS } from '../../constants/crops';
import { useGreenhouse } from '../../context/GreenhouseContext';
import { getAiStatus } from '../../services/api';

export interface CropZoneSelectorProps {
  selectedZone: string;
  onSelectZone: (zone: string) => void;
}

export const CropZoneSelector: React.FC<CropZoneSelectorProps> = ({
  selectedZone,
  onSelectZone,
}) => {
  const { zones } = useGreenhouse();
  const [aiLabel, setAiLabel] = useState<string>('Đang kiểm tra trạng thái AI...');
  const thresholds = DEFAULT_ZONE_THRESHOLDS;

  useEffect(() => {
    let active = true;
    getAiStatus()
      .then((st) => {
        if (!active) return;
        setAiLabel(
          st.configured
            ? `Gemini (${st.model}) qua Backend`
            : 'Chưa cấu hình GEMINI_API_KEY'
        );
      })
      .catch(() => {
        if (active) setAiLabel('Không kiểm tra được trạng thái AI');
      });
    return () => {
      active = false;
    };
  }, []);

  const isAllZones = selectedZone === 'all';
  const zone1 = zones.find((z) => z.zoneId === 'zone1');
  const zone2 = zones.find((z) => z.zoneId === 'zone2');
  const targetZoneData = selectedZone === 'zone2' ? zone2 : zone1;
  const formatNum = (v: number | undefined) => (Number.isFinite(v) ? v : '--');

  return (
    <div className="bg-[#FAF9F6] border border-[#E6E1D6] rounded-[14px] p-3.5 sm:p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* Zone Selector */}
          <div className="flex items-center gap-1.5">
            <label
              htmlFor="zone-select"
              className="flex items-center gap-1 text-xs font-bold text-[#1F2933]"
            >
              <MapPin className="w-4 h-4 text-[#52606D]" aria-hidden="true" />
              <span>Khu vực:</span>
            </label>
            <select
              id="zone-select"
              value={selectedZone}
              onChange={(e) => onSelectZone(e.target.value)}
              className="text-xs font-semibold px-3 py-1.5 bg-white border border-[#D8D2C5] rounded-[10px] text-[#1F2933] focus:outline-none focus:ring-2 focus:ring-[#15803D] cursor-pointer"
            >
              <option value="all">Toàn bộ nhà kính</option>
              <option value="zone1">Khu 1 (Node 1 - ESP8266)</option>
              <option value="zone2">Khu 2 (Node 2 - ESP8266)</option>
            </select>
          </div>
        </div>

        {/* Live Telemetry Summary Chip */}
        {isAllZones ? (
          <div className="inline-flex flex-wrap items-center gap-2 text-[11px] text-[#1F2933] font-mono tabular-nums bg-white px-3 py-1.5 rounded-[10px] border border-[#E2DDD2]">
            <Activity className="w-3.5 h-3.5 text-[#52606D] flex-shrink-0" aria-hidden="true" />
            <span>
              Khu 1: {formatNum(zone1?.current.temperature)}°C · Đất {formatNum(zone1?.current.soilMoisture)}%
            </span>
            <span className="text-[#D8D2C5]" aria-hidden="true">|</span>
            <span>
              Khu 2: {formatNum(zone2?.current.temperature)}°C · Đất {formatNum(zone2?.current.soilMoisture)}%
            </span>
          </div>
        ) : (
          targetZoneData && (
            <div className="inline-flex items-center gap-2 text-[11px] text-[#1F2933] font-mono tabular-nums bg-white px-3 py-1.5 rounded-[10px] border border-[#E2DDD2]">
              <Activity className="w-3.5 h-3.5 text-[#52606D]" aria-hidden="true" />
              <span>
                {selectedZone === 'zone2' ? 'Khu 2' : 'Khu 1'}:{' '}
                {formatNum(targetZoneData.current.temperature)}°C • {formatNum(targetZoneData.current.humidity)}% RH • Đất{' '}
                {formatNum(targetZoneData.current.soilMoisture)}%
              </span>
            </div>
          )
        )}
      </div>

      {/* Reference Thresholds Row */}
      <div className="text-[11px] text-[#52606D] font-medium flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E6E1D6]">
        <span className="flex flex-wrap items-center gap-1.5">
          <span>Ngưỡng tham khảo:</span>
          <strong className="font-mono text-[#1F2933] tabular-nums">
            Nhiệt độ {thresholds.optimalTemp.min}–{thresholds.optimalTemp.max}°C
          </strong>
          <span aria-hidden="true">•</span>
          <span>Độ ẩm đất:</span>
          <strong className="font-mono text-[#1F2933] tabular-nums">
            {thresholds.optimalSoilMoisture.min}–{thresholds.optimalSoilMoisture.max}%
          </strong>
        </span>
        <span className="text-[#52606D] font-semibold text-[11px] font-mono">
          {aiLabel}
        </span>
      </div>
    </div>
  );
};
