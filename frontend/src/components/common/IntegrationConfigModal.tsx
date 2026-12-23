import React, { useState, useEffect } from 'react';
import { Server, Bot, CheckCircle2, AlertCircle, Wifi, Shield } from 'lucide-react';
import { Modal } from './Modal';
import { Button } from './Button';
import { useGreenhouse } from '../../context/GreenhouseContext';
import {
  AiStatus,
  getAiStatus,
  getApiBaseUrl,
  HealthCheckResult,
} from '../../services/api';

export interface IntegrationConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: 'backend' | 'ai';
}

export const IntegrationConfigModal: React.FC<IntegrationConfigModalProps> = ({
  isOpen,
  onClose,
  initialTab = 'backend',
}) => {
  const { checkHealth } = useGreenhouse();
  const [activeTab, setActiveTab] = useState<'backend' | 'ai'>(initialTab);
  const [healthResult, setHealthResult] = useState<HealthCheckResult | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setHealthResult(null);
      getAiStatus()
        .then(setAiStatus)
        .catch(() => setAiStatus(null));
    }
  }, [isOpen, initialTab]);

  const handleTest = async () => {
    setIsTesting(true);
    try {
      const result = await checkHealth();
      setHealthResult(result);
    } finally {
      setIsTesting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Trạng Thái Kết Nối Backend & Trợ Lý AI"
      maxWidth="lg"
    >
      <div className="space-y-5">
        {/* Tab Selector */}
        <div className="flex items-center gap-1.5 bg-[#EFECE4] p-1 rounded-[12px] border border-[#E2DDD2]">
          <button
            type="button"
            onClick={() => setActiveTab('backend')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-[9px] text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'backend'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-[#52606D] hover:text-[#1F2933]'
            }`}
          >
            <Server className="w-4 h-4" aria-hidden="true" />
            <span>Kết nối Backend (REST)</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ai')}
            className={`flex-1 flex items-center justify-center gap-2 py-2 px-3 rounded-[9px] text-xs font-semibold transition-all cursor-pointer ${
              activeTab === 'ai'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-[#52606D] hover:text-[#1F2933]'
            }`}
          >
            <Bot className="w-4 h-4" aria-hidden="true" />
            <span>Trợ lý AI (Gemini Backend)</span>
          </button>
        </div>

        {activeTab === 'backend' ? (
          <div className="space-y-4">
            <div className="p-4 rounded-[14px] bg-[#FAF9F6] border border-[#E6E1D6] space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#52606D]">API Endpoint:</span>
                <span className="font-mono font-bold text-[#1F2933]">
                  {getApiBaseUrl()} → http://localhost:3000
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#52606D]">Giao thức:</span>
                <span className="font-mono text-[#1F2933]">
                  REST Polling (5s) · MQTT Bridge tại Backend
                </span>
              </div>
            </div>

            {/* Health Check Box */}
            <div className="p-3.5 bg-[#FAF9F6] border border-[#E6E1D6] rounded-[14px] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#52606D]">
                Kiểm tra endpoint{' '}
                <span className="font-mono font-semibold text-[#1F2933]">GET /api/health</span>{' '}
                (PostgreSQL &amp; HiveMQ).
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                icon={<Wifi className="w-3.5 h-3.5" />}
                onClick={handleTest}
                disabled={isTesting}
              >
                {isTesting ? 'Đang kiểm tra...' : 'Kiểm tra kết nối'}
              </Button>
            </div>

            {healthResult && (
              <div
                className={`p-3 rounded-[12px] border text-xs flex items-center gap-2 ${
                  healthResult.ok
                    ? 'bg-[#EAF6EE] border-[#B7E1C6] text-[#14532D]'
                    : 'bg-[#FFF1F2] border-[#FECDD3] text-[#9F1239]'
                }`}
              >
                {healthResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                ) : (
                  <AlertCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                )}
                <span>
                  {healthResult.message} ({healthResult.latencyMs}ms)
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="p-4 rounded-[14px] bg-[#FAF9F6] border border-[#E6E1D6] space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#52606D]">Trạng thái API Key:</span>
                <span
                  className={`font-bold px-2.5 py-0.5 rounded-full ${
                    aiStatus?.configured
                      ? 'bg-[#EAF6EE] text-[#14532D]'
                      : 'bg-[#FEF3C7] text-[#92400E]'
                  }`}
                >
                  {aiStatus?.configured ? 'Đã cấu hình' : 'Chưa cấu hình'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-[#52606D]">Model:</span>
                <span className="font-mono font-bold text-[#1F2933]">
                  {aiStatus?.model || 'gemini-2.5-flash'}
                </span>
              </div>
              <p className="text-[11px] text-[#52606D] pt-1 border-t border-[#EFECE4]">
                Đặt <code className="font-mono font-semibold text-[#1F2933]">GEMINI_API_KEY</code>{' '}
                trong <code className="font-mono font-semibold text-[#1F2933]">backend/.env</code>{' '}
                rồi khởi động lại Backend để kích hoạt trợ lý AI.
              </p>
            </div>

            <div className="p-3.5 bg-[#FAF9F6] border border-[#E6E1D6] rounded-[14px] text-xs text-[#52606D] flex items-start gap-2.5">
              <Shield className="w-4 h-4 text-[#15803D] mt-0.5 flex-shrink-0" aria-hidden="true" />
              <span>
                Mọi đề xuất điều khiển từ AI đều đi qua Backend và bắt buộc người dùng phê duyệt 2 bước trước khi gửi lệnh xuống ESP32.
              </span>
            </div>
          </div>
        )}

        <div className="flex justify-end pt-4 border-t border-[#EFECE4]">
          <Button type="button" variant="outline" onClick={onClose}>
            Đóng
          </Button>
        </div>
      </div>
    </Modal>
  );
};
