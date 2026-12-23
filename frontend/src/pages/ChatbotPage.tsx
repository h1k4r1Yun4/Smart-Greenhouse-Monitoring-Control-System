import React, { useEffect, useState } from 'react';
import { ChatWindow } from '../components/chatbot/ChatWindow';
import { Bot, ShieldCheck, Settings2 } from 'lucide-react';
import { Button } from '../components/common/Button';
import { getAiStatus } from '../services/api';

export interface ChatbotPageProps {
  onOpenAiConfig?: () => void;
}

export const ChatbotPage: React.FC<ChatbotPageProps> = ({ onOpenAiConfig }) => {
  const [providerLabel, setProviderLabel] = useState<string>('Gemini qua Backend');

  useEffect(() => {
    let active = true;
    getAiStatus()
      .then((st) => {
        if (!active) return;
        setProviderLabel(
          st.configured
            ? `Gemini (${st.model}) qua Backend`
            : 'Chưa cấu hình GEMINI_API_KEY'
        );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-[18px] border border-[#E6E1D6] p-5 shadow-card flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-[#1F2933] flex items-center gap-2">
            <Bot className="w-5 h-5 text-[#52606D]" aria-hidden="true" />
            <span>Trợ Lý Trí Tuệ Nhân Tạo Google Gemini (Smart Agro-Assistant)</span>
          </h2>
          <p className="text-xs sm:text-sm text-[#52606D] mt-1 max-w-2xl">
            Theo dõi và phân tích dữ liệu vi khí hậu theo thời gian thực cho Khu 1 và Khu 2, đồng thời đề xuất lệnh điều khiển thiết bị tối ưu.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start lg:self-center flex-shrink-0">
          <div className="flex items-center gap-1.5 bg-[#F6F4EF] text-[#3E4C59] border border-[#D8D2C5] px-3 py-1.5 rounded-[10px] text-xs font-semibold">
            <ShieldCheck className="w-4 h-4 text-[#52606D]" aria-hidden="true" />
            <span>Đề xuất theo khu vực · Thực thi lập tức (1 chạm)</span>
          </div>

          {onOpenAiConfig && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              icon={<Settings2 className="w-3.5 h-3.5 text-[#52606D]" />}
              onClick={onOpenAiConfig}
              title={providerLabel}
            >
              Trạng thái AI
            </Button>
          )}
        </div>
      </div>

      <ChatWindow />
    </div>
  );
};
