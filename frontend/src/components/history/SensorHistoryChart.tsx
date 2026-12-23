import React, { useState, useEffect } from 'react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ReferenceLine,
} from 'recharts';
import {
  Download,
  Sun,
  Thermometer,
  Droplets,
  Waves,
  CheckSquare,
  Square,
  BarChart2,
  Table as TableIcon,
  CheckCircle2,
  AlertTriangle,
  Cpu,
} from 'lucide-react';
import { getHistory, HistoryDataPoint } from '../../services/api';
import { Button } from '../common/Button';
import { DEFAULT_ZONE_THRESHOLDS } from '../../constants/crops';

export interface SensorHistoryChartProps {
  initialZone?: 'zone1' | 'zone2';
  fixedZone?: 'zone1' | 'zone2';
  title?: string;
}

export const SensorHistoryChart: React.FC<SensorHistoryChartProps> = ({
  initialZone = 'zone1',
  fixedZone,
  title,
}) => {
  const [selectedZone, setSelectedZone] = useState<'zone1' | 'zone2'>(
    fixedZone || initialZone
  );
  const zoneId = fixedZone || selectedZone;
  const zoneLabel = zoneId === 'zone2' ? 'Khu 2' : 'Khu 1';
  const zoneCodeBadge = zoneId === 'zone2' ? 'K2' : 'K1';
  const nodeCode = zoneId === 'zone2' ? 'ESP8266_ZONE_2' : 'ESP8266_ZONE_1';

  const [range, setRange] = useState<'1h' | '24h' | '7d'>('24h');
  const [activeView, setActiveView] = useState<'chart' | 'table'>('chart');
  const [data, setData] = useState<HistoryDataPoint[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [visibleMetrics, setVisibleMetrics] = useState<{
    temperature: boolean;
    humidity: boolean;
    soilMoisture: boolean;
    lightIntensity: boolean;
  }>({
    temperature: true,
    humidity: true,
    soilMoisture: true,
    lightIntensity: true,
  });

  const thresholds = DEFAULT_ZONE_THRESHOLDS;

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setErrorMsg(null);
    getHistory(zoneId, range)
      .then((res) => {
        if (mounted) {
          setData(res);
          setLoading(false);
        }
      })
      .catch((err) => {
        if (mounted) {
          setErrorMsg((err as Error)?.message || 'Không thể tải dữ liệu lịch sử.');
          setLoading(false);
        }
      });

    return () => {
      mounted = false;
    };
  }, [zoneId, range]);

  const toggleMetric = (key: keyof typeof visibleMetrics) => {
    setVisibleMetrics((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const csvVal = (v: number) => (Number.isFinite(v) ? v : '');

  const handleExportCsv = () => {
    if (!data.length) return;
    const headers = 'Timestamp,TimeLabel,Temperature(C),AirHumidity(%),SoilMoisture(%),Light(%)\n';
    const rows = data
      .map(
        (d) =>
          `"${d.timestamp}","${d.timeLabel}",${csvVal(d.temperature)},${csvVal(d.humidity)},${csvVal(d.soilMoisture)},${csvVal(d.lightIntensity)}`
      )
      .join('\n');
    const blob = new Blob([headers + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `greenhouse_telemetry_${zoneId}_${range}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => {
      URL.revokeObjectURL?.(url);
    }, 1000);
  };

  const temps = data.map((d) => d.temperature).filter(Number.isFinite);
  const hums = data.map((d) => d.humidity).filter(Number.isFinite);
  const soils = data.map((d) => d.soilMoisture).filter(Number.isFinite);
  const lights = data.map((d) => d.lightIntensity).filter(Number.isFinite);

  const avgTemp = temps.length ? (temps.reduce((a, b) => a + b, 0) / temps.length).toFixed(1) : '--';
  const minTemp = temps.length ? Math.min(...temps).toFixed(1) : '--';
  const maxTemp = temps.length ? Math.max(...temps).toFixed(1) : '--';

  const avgSoil = soils.length ? (soils.reduce((a, b) => a + b, 0) / soils.length).toFixed(1) : '--';
  const avgHum = hums.length ? (hums.reduce((a, b) => a + b, 0) / hums.length).toFixed(1) : '--';
  const avgLight = lights.length ? Math.round(lights.reduce((a, b) => a + b, 0) / lights.length) : '--';
  const maxLight = lights.length ? Math.max(...lights) : '--';

  const anyMetricVisible =
    visibleMetrics.temperature ||
    visibleMetrics.humidity ||
    visibleMetrics.soilMoisture ||
    visibleMetrics.lightIntensity;

  const formatUnit = (dataKey: string) => {
    if (dataKey === 'temperature') return '°C';
    return '%';
  };

  const CustomTooltip = ({ active, payload, label }: any) => {
    if (active && payload && payload.length) {
      return (
        <div className="bg-white p-3.5 rounded-[14px] border border-[#D8D2C5] shadow-popover text-xs space-y-1.5 min-w-[210px]">
          <div className="font-bold text-[#1F2933] pb-1.5 border-b border-[#EFECE4] flex items-center justify-between gap-2">
            <span className="font-mono tabular-nums">Thời điểm: {label}</span>
            <span className="text-[10px] text-[#14532D] bg-[#EAF6EE] px-2 py-0.5 rounded-full font-semibold">
              {zoneLabel}
            </span>
          </div>
          {payload.map((entry: any) => (
            <div key={entry.dataKey || entry.name} className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-1.5 font-semibold" style={{ color: entry.color }}>
                <span
                  className="w-2 h-2 rounded-full flex-shrink-0"
                  style={{ backgroundColor: entry.color }}
                />
                {entry.name}:
              </span>
              <span className="font-mono font-bold text-[#1F2933] tabular-nums">
                {Number.isFinite(Number(entry.value))
                  ? `${entry.value}${formatUnit(entry.dataKey)}`
                  : '--'}
              </span>
            </div>
          ))}
        </div>
      );
    }
    return null;
  };

  return (
    <div className="bg-white rounded-[18px] border border-[#E6E1D6] shadow-card p-5 sm:p-6 space-y-6">
      {/* Chart Top Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EFECE4]">
        <div className="flex flex-wrap items-center gap-3">
          {fixedZone ? (
            <div className="flex items-center gap-2.5 pr-2">
              <div className="w-9 h-9 rounded-[11px] bg-[#EFECE4] border border-[#D8D2C5] text-[#1F2933] flex items-center justify-center font-bold text-xs font-mono flex-shrink-0">
                {zoneCodeBadge}
              </div>
              <div>
                <h3 className="font-bold text-sm sm:text-base text-[#1F2933] leading-tight">
                  {title || `Biểu Đồ Vi Khí Hậu — ${zoneLabel}`}
                </h3>
                <p className="text-[11px] text-[#616E7C] font-mono flex items-center gap-1 mt-0.5">
                  <Cpu className="w-3 h-3" aria-hidden="true" />
                  <span>{nodeCode}</span>
                </p>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-1 bg-[#EFECE4] p-1 rounded-[12px] border border-[#E2DDD2]">
              <button
                type="button"
                onClick={() => setSelectedZone('zone1')}
                className={`px-3 py-1.5 rounded-[9px] text-xs font-semibold transition-all cursor-pointer ${
                  zoneId === 'zone1'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-[#52606D] hover:text-[#1F2933]'
                }`}
              >
                Khu 1
              </button>
              <button
                type="button"
                onClick={() => setSelectedZone('zone2')}
                className={`px-3 py-1.5 rounded-[9px] text-xs font-semibold transition-all cursor-pointer ${
                  zoneId === 'zone2'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-[#52606D] hover:text-[#1F2933]'
                }`}
              >
                Khu 2
              </button>
            </div>
          )}

          {/* Time Range Selector */}
          <div className="flex items-center gap-1 bg-[#EFECE4] p-1 rounded-[12px] border border-[#E2DDD2] text-xs">
            {(['1h', '24h', '7d'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setRange(r)}
                className={`px-3 py-1.5 rounded-[9px] font-semibold transition-all cursor-pointer ${
                  range === r
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-[#52606D] hover:text-[#1F2933]'
                }`}
              >
                {r === '1h' ? '1 Giờ' : r === '24h' ? '24 Giờ' : '7 Ngày'}
              </button>
            ))}
          </div>

          {/* View Mode Toggle */}
          <div className="flex items-center gap-1 bg-[#EFECE4] p-1 rounded-[12px] border border-[#E2DDD2] text-xs">
            <button
              type="button"
              onClick={() => setActiveView('chart')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] font-semibold transition-all cursor-pointer ${
                activeView === 'chart'
                  ? 'bg-white text-[#1F2933] shadow-sm'
                  : 'text-[#52606D] hover:text-[#1F2933]'
              }`}
            >
              <BarChart2 className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
              <span>Biểu đồ</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveView('table')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] font-semibold transition-all cursor-pointer ${
                activeView === 'table'
                  ? 'bg-white text-[#1F2933] shadow-sm'
                  : 'text-[#52606D] hover:text-[#1F2933]'
              }`}
            >
              <TableIcon className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
              <span>Bảng số liệu</span>
            </button>
          </div>
        </div>

        <Button
          variant="outline"
          size="sm"
          icon={<Download className="w-4 h-4 text-[#15803D]" />}
          onClick={handleExportCsv}
          disabled={!data.length}
        >
          Xuất dữ liệu CSV
        </Button>
      </div>

      {errorMsg && (
        <div className="bg-[#FFF1F2] border border-[#FECDD3] text-[#9F1239] text-xs rounded-[12px] p-3 font-medium">
          {errorMsg}
        </div>
      )}

      {activeView === 'chart' ? (
        <>
          {/* Metric Visibility Toggles */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#52606D] font-semibold mr-1">Hiển thị đường đo:</span>

            <button
              type="button"
              onClick={() => toggleMetric('temperature')}
              aria-pressed={visibleMetrics.temperature}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] border text-xs font-semibold transition-colors cursor-pointer ${
                visibleMetrics.temperature
                  ? 'bg-[#FFF7ED] text-[#9A3412] border-[#FED7AA]'
                  : 'bg-[#FAF9F6] text-[#616E7C] border-[#E6E1D6]'
              }`}
            >
              {visibleMetrics.temperature ? (
                <CheckSquare className="w-3.5 h-3.5 text-[#C2410C]" aria-hidden="true" />
              ) : (
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <Thermometer className="w-3.5 h-3.5 text-[#C2410C]" aria-hidden="true" />
              <span>Nhiệt độ (°C)</span>
            </button>

            <button
              type="button"
              onClick={() => toggleMetric('humidity')}
              aria-pressed={visibleMetrics.humidity}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] border text-xs font-semibold transition-colors cursor-pointer ${
                visibleMetrics.humidity
                  ? 'bg-[#F0F9FF] text-[#075985] border-[#BAE6FD]'
                  : 'bg-[#FAF9F6] text-[#616E7C] border-[#E6E1D6]'
              }`}
            >
              {visibleMetrics.humidity ? (
                <CheckSquare className="w-3.5 h-3.5 text-[#0369A1]" aria-hidden="true" />
              ) : (
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <Droplets className="w-3.5 h-3.5 text-[#0369A1]" aria-hidden="true" />
              <span>Độ ẩm không khí (%)</span>
            </button>

            <button
              type="button"
              onClick={() => toggleMetric('soilMoisture')}
              aria-pressed={visibleMetrics.soilMoisture}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] border text-xs font-semibold transition-colors cursor-pointer ${
                visibleMetrics.soilMoisture
                  ? 'bg-[#EAF6EE] text-[#14532D] border-[#B7E1C6]'
                  : 'bg-[#FAF9F6] text-[#616E7C] border-[#E6E1D6]'
              }`}
            >
              {visibleMetrics.soilMoisture ? (
                <CheckSquare className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
              ) : (
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <Waves className="w-3.5 h-3.5 text-[#15803D]" aria-hidden="true" />
              <span>Độ ẩm đất (%)</span>
            </button>

            <button
              type="button"
              onClick={() => toggleMetric('lightIntensity')}
              aria-pressed={visibleMetrics.lightIntensity}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] border text-xs font-semibold transition-colors cursor-pointer ${
                visibleMetrics.lightIntensity
                  ? 'bg-[#FEFCE8] text-[#854D0E] border-[#FDE047]'
                  : 'bg-[#FAF9F6] text-[#616E7C] border-[#E6E1D6]'
              }`}
            >
              {visibleMetrics.lightIntensity ? (
                <CheckSquare className="w-3.5 h-3.5 text-[#B45309]" aria-hidden="true" />
              ) : (
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <Sun className="w-3.5 h-3.5 text-[#B45309]" aria-hidden="true" />
              <span>Ánh sáng (%)</span>
            </button>
          </div>

          {/* Recharts Multi-Axis Container */}
          <div className="w-full h-80 sm:h-96" data-testid={`history-chart-container-${zoneId}`}>
            {loading ? (
              <div className="h-full flex items-center justify-center bg-[#FAF9F6] rounded-[14px] border border-[#ECE7DC] text-[#52606D] text-sm font-medium">
                Đang tải dữ liệu biểu đồ {zoneLabel}...
              </div>
            ) : !anyMetricVisible ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 bg-[#FAF9F6] rounded-[14px] border border-[#ECE7DC] text-[#52606D] text-sm p-6 text-center">
                <p className="font-semibold text-[#1F2933]">Chưa có đường dữ liệu nào được chọn</p>
                <p className="text-xs">Hãy bật ít nhất một chỉ số ở phía trên để hiển thị biểu đồ.</p>
              </div>
            ) : data.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 bg-[#FAF9F6] rounded-[14px] border border-[#ECE7DC] text-[#52606D] text-sm p-6 text-center">
                <p className="font-semibold text-[#1F2933]">Chưa có dữ liệu cho {zoneLabel}</p>
                <p className="text-xs">Thử chọn khoảng thời gian dài hơn (24 Giờ hoặc 7 Ngày).</p>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={data} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#EFECE4" />
                  <XAxis dataKey="timeLabel" tick={{ fontSize: 11, fill: '#52606D' }} />

                  <YAxis
                    yAxisId="temp"
                    domain={[10, 45]}
                    width={46}
                    tick={{ fontSize: 11, fill: '#C2410C' }}
                    unit="°C"
                    orientation="left"
                  />

                  <YAxis
                    yAxisId="percent"
                    domain={[0, 100]}
                    width={44}
                    tick={{ fontSize: 11, fill: '#0369A1' }}
                    unit="%"
                    orientation="right"
                  />

                  {visibleMetrics.lightIntensity && (
                    <YAxis
                      yAxisId="light"
                      domain={[0, 100]}
                      width={48}
                      tick={{ fontSize: 10, fill: '#B45309' }}
                      unit="%"
                      orientation="right"
                    />
                  )}

                  <Tooltip content={<CustomTooltip />} />
                  <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '10px' }} />

                  {visibleMetrics.temperature && (
                    <ReferenceLine
                      yAxisId="temp"
                      y={thresholds.optimalTemp.max}
                      label={{
                        value: `Ngưỡng max ${thresholds.optimalTemp.max}°C`,
                        position: 'insideTopRight',
                        fill: '#BE123C',
                        fontSize: 10,
                      }}
                      stroke="#BE123C"
                      strokeDasharray="4 4"
                    />
                  )}

                  {visibleMetrics.temperature && (
                    <Line
                      yAxisId="temp"
                      type="monotone"
                      dataKey="temperature"
                      name="Nhiệt độ (°C)"
                      stroke="#C2410C"
                      strokeWidth={2.5}
                      dot={{ r: 2 }}
                      activeDot={{ r: 5 }}
                      isAnimationActive={false}
                    />
                  )}

                  {visibleMetrics.humidity && (
                    <Line
                      yAxisId="percent"
                      type="monotone"
                      dataKey="humidity"
                      name="Độ ẩm không khí (%)"
                      stroke="#0369A1"
                      strokeWidth={2}
                      strokeDasharray="6 3"
                      dot={false}
                      isAnimationActive={false}
                    />
                  )}

                  {visibleMetrics.soilMoisture && (
                    <Line
                      yAxisId="percent"
                      type="monotone"
                      dataKey="soilMoisture"
                      name="Độ ẩm đất (%)"
                      stroke="#15803D"
                      strokeWidth={2.2}
                      dot={false}
                      isAnimationActive={false}
                    />
                  )}

                  {visibleMetrics.lightIntensity && (
                    <Line
                      yAxisId="light"
                      type="monotone"
                      dataKey="lightIntensity"
                      name="Cường độ ánh sáng (%)"
                      stroke="#B45309"
                      strokeWidth={2}
                      dot={false}
                      strokeDasharray="2 3"
                      isAnimationActive={false}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </>
      ) : (
        /* Data Table View */
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52606D]">
            <span className="font-semibold text-[#1F2933]">
              Bảng dữ liệu cảm biến ghi nhận theo thời gian ({zoneLabel}):
            </span>
            <span className="font-mono tabular-nums">Tổng cộng: {data.length} bản ghi</span>
          </div>

          <div className="border border-[#E6E1D6] rounded-[14px] overflow-hidden">
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#EFECE4] text-[#1F2933] font-bold uppercase tracking-wider sticky top-0 z-10 border-b border-[#D8D2C5]">
                  <tr>
                    <th className="py-3 px-4">Thời gian</th>
                    <th className="py-3 px-4">Nhiệt độ (°C)</th>
                    <th className="py-3 px-4">Độ ẩm KK (%)</th>
                    <th className="py-3 px-4">Độ ẩm đất (%)</th>
                    <th className="py-3 px-4">Ánh sáng (%)</th>
                    <th className="py-3 px-4 text-center">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE4] bg-white font-mono tabular-nums">
                  {data
                    .slice()
                    .reverse()
                    .map((row, idx) => {
                      const isTempGood =
                        Number.isFinite(row.temperature) &&
                        row.temperature >= thresholds.optimalTemp.min &&
                        row.temperature <= thresholds.optimalTemp.max;
                      const isSoilGood =
                        Number.isFinite(row.soilMoisture) &&
                        row.soilMoisture >= thresholds.optimalSoilMoisture.min &&
                        row.soilMoisture <= thresholds.optimalSoilMoisture.max;
                      const isHumGood =
                        Number.isFinite(row.humidity) &&
                        row.humidity >= thresholds.optimalHumidity.min &&
                        row.humidity <= thresholds.optimalHumidity.max;
                      const isAllOptimal = isTempGood && isSoilGood && isHumGood;

                      return (
                        <tr key={idx} className="hover:bg-[#FAF9F6] transition-colors">
                          <td className="py-2.5 px-4 font-semibold text-[#1F2933]">
                            {row.timeLabel}
                          </td>
                          <td
                            className={`py-2.5 px-4 font-bold ${
                              isTempGood ? 'text-[#C2410C]' : 'text-[#BE123C]'
                            }`}
                          >
                            {Number.isFinite(row.temperature) ? `${row.temperature}°C` : '--'}
                          </td>
                          <td
                            className={`py-2.5 px-4 font-bold ${
                              isHumGood ? 'text-[#0369A1]' : 'text-[#B45309]'
                            }`}
                          >
                            {Number.isFinite(row.humidity) ? `${row.humidity}%` : '--'}
                          </td>
                          <td
                            className={`py-2.5 px-4 font-bold ${
                              isSoilGood ? 'text-[#15803D]' : 'text-[#BE123C]'
                            }`}
                          >
                            {Number.isFinite(row.soilMoisture) ? `${row.soilMoisture}%` : '--'}
                          </td>
                          <td className="py-2.5 px-4 font-bold text-[#B45309]">
                            {Number.isFinite(row.lightIntensity) ? `${row.lightIntensity}%` : '--'}
                          </td>
                          <td className="py-2.5 px-4 text-center">
                            {isAllOptimal ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-sans font-bold bg-[#EAF6EE] text-[#14532D] border border-[#B7E1C6]">
                                <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                                Ổn định
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-sans font-bold bg-[#FEF3C7] text-[#92400E] border border-[#FCD34D]">
                                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                                Cần lưu ý
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Summary Statistics Footer */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-[#EFECE4] text-xs">
        <div className="bg-[#FAF9F6] p-3.5 rounded-[14px] border border-[#E6E1D6]">
          <span className="text-[#52606D] font-semibold">Nhiệt độ TB / Min / Max</span>
          <p className="text-sm sm:text-base font-bold text-[#C2410C] mt-1 font-mono tabular-nums">
            {avgTemp}°C / {minTemp}° / {maxTemp}°
          </p>
        </div>

        <div className="bg-[#FAF9F6] p-3.5 rounded-[14px] border border-[#E6E1D6]">
          <span className="text-[#52606D] font-semibold">Độ ẩm đất TB</span>
          <p className="text-sm sm:text-base font-bold text-[#15803D] mt-1 font-mono tabular-nums">
            {avgSoil}%
          </p>
        </div>

        <div className="bg-[#FAF9F6] p-3.5 rounded-[14px] border border-[#E6E1D6]">
          <span className="text-[#52606D] font-semibold">Độ ẩm không khí TB</span>
          <p className="text-sm sm:text-base font-bold text-[#0369A1] mt-1 font-mono tabular-nums">
            {avgHum}%
          </p>
        </div>

        <div className="bg-[#FAF9F6] p-3.5 rounded-[14px] border border-[#E6E1D6]">
          <span className="text-[#52606D] font-semibold">Ánh sáng TB / Đỉnh</span>
          <p className="text-sm sm:text-base font-bold text-[#B45309] mt-1 font-mono tabular-nums">
            {avgLight} / {maxLight}%
          </p>
        </div>
      </div>
    </div>
  );
};
