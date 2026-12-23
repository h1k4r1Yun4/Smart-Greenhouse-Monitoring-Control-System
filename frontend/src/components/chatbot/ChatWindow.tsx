import React, { useState, useRef, useEffect } from 'react';
import { Send, Sparkles, Loader2 } from 'lucide-react';
import { ChatMessage, ProposedActuatorAction } from '../../types';
import { useGreenhouse } from '../../context/GreenhouseContext';
import { askAi } from '../../services/api';
import { ChatMessageItem } from './ChatMessageItem';
import { CropZoneSelector } from './CropZoneSelector';

export const ChatWindow: React.FC = () => {
  const { toggleActuator, userRole, isEmergencyHalted } = useGreenhouse();

  const canExecute = (userRole === 'admin' || userRole === 'operator') && !isEmergencyHalted;
  const blockedReason =
    userRole === 'viewer'
      ? 'Vai trò Người xem (Viewer) chỉ có quyền đọc — không thể xác nhận phát lệnh phần cứng.'
      : isEmergencyHalted
      ? 'Hệ thống đang khóa DỪNG KHẨN CẤP (EMERGENCY HALTED) — hãy Re-arm trước khi thực thi lệnh.'
      : undefined;

  const [zone, setZone] = useState<string>('zone1');
  const [inputText, setInputText] = useState<string>('');
  const [isTyping, setIsTyping] = useState<boolean>(false);
  const [executingProposalIds, setExecutingProposalIds] = useState<Record<string, boolean>>({});

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'msg-welcome',
      sender: 'assistant',
      timestamp: new Date().toISOString(),
      text: 'Xin chào! Tôi là **Trợ lý AI Google Gemini** phụ trách Nhà kính thông minh IoT. Tôi có thể phân tích số liệu vi khí hậu thời gian thực từ Khu 1 và Khu 2, kiểm tra ngưỡng môi trường và đề xuất lệnh điều khiển thiết bị an toàn.\n\nBạn cần tôi hỗ trợ kiểm tra điều kiện gì hôm nay?',
    },
  ]);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping]);

  const handleSendMessage = async (textToSend?: string) => {
    const text = (textToSend || inputText).trim();
    if (!text || isTyping) return;

    const historySnapshot = messages
      .filter(
        (m) =>
          m.id !== 'msg-welcome' &&
          !m.id.startsWith('sys-') &&
          !m.id.startsWith('ai-err-')
      )
      .slice(-8)
      .map((m) => ({
        sender: m.sender,
        text: m.text,
      }));

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      sender: 'user',
      timestamp: new Date().toISOString(),
      text,
      zoneContext: zone as ChatMessage['zoneContext'],
    };

    setMessages((prev) => [...prev, userMsg]);
    if (!textToSend) setInputText('');
    setIsTyping(true);

    try {
      const response = await askAi({
        message: text,
        zoneKey: zone,
        history: historySnapshot,
      });

      const proposals =
        response.proposedActions && response.proposedActions.length > 0
          ? response.proposedActions
          : response.proposedAction
          ? [response.proposedAction]
          : [];

      const aiMsg: ChatMessage = {
        id: `ai-${Date.now()}`,
        sender: 'assistant',
        timestamp: new Date().toISOString(),
        text: response.text,
        proposedAction: proposals[0] ?? undefined,
        proposedActions: proposals.length > 0 ? proposals : undefined,
      };

      setMessages((prev) => [...prev, aiMsg]);
    } catch (err) {
      const errText = (err as Error)?.message || 'Không thể kết nối Backend AI.';
      setMessages((prev) => [
        ...prev,
        {
          id: `ai-err-${Date.now()}`,
          sender: 'assistant',
          timestamp: new Date().toISOString(),
          text: `**Lỗi AI:** ${errText}`,
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  const markProposalStatus = (proposalId: string, status: ProposedActuatorAction['status']) => {
    setMessages((prev) =>
      prev.map((msg) => {
        const nextAction =
          msg.proposedAction?.id === proposalId
            ? { ...msg.proposedAction, status }
            : msg.proposedAction;
        const nextActions = msg.proposedActions
          ? msg.proposedActions.map((p) => (p.id === proposalId ? { ...p, status } : p))
          : undefined;
        if (nextAction === msg.proposedAction && nextActions === msg.proposedActions) {
          return msg;
        }
        return {
          ...msg,
          proposedAction: nextAction,
          proposedActions: nextActions,
        };
      })
    );
  };

  const executeSingleProposal = async (
    proposal: ProposedActuatorAction,
    appendIndividualNotice = true
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!canExecute) return { ok: false, error: blockedReason || 'Không đủ quyền thực thi.' };

    setExecutingProposalIds((prev) => ({ ...prev, [proposal.id]: true }));
    try {
      await toggleActuator(
        proposal.actuatorId,
        proposal.action === 'OFF' ? 'OFF' : 'ON'
      );
      markProposalStatus(proposal.id, 'CONFIRMED');

      if (appendIndividualNotice) {
        setMessages((prev) => [
          ...prev,
          {
            id: `sys-${Date.now()}-${proposal.actuatorId}`,
            sender: 'assistant',
            timestamp: new Date().toISOString(),
            text: `**Đã thực thi ngay:** Đã chuyển **${proposal.actuatorName}** sang **${proposal.action === 'OFF' ? 'TẮT' : 'BẬT'}** thành công.`,
          },
        ]);
      }
      return { ok: true };
    } catch (err) {
      const reason = (err as Error)?.message || 'Không thể thực thi lệnh trên phần cứng.';
      if (appendIndividualNotice) {
        setMessages((prev) => [
          ...prev,
          {
            id: `sys-err-${Date.now()}-${proposal.actuatorId}`,
            sender: 'assistant',
            timestamp: new Date().toISOString(),
            text: `**Lỗi thực thi ${proposal.actuatorName}:** ${reason}`,
          },
        ]);
      }
      return { ok: false, error: reason };
    } finally {
      setExecutingProposalIds((prev) => {
        const next = { ...prev };
        delete next[proposal.id];
        return next;
      });
    }
  };

  const handleExecuteProposal = (proposal: ProposedActuatorAction) => {
    void executeSingleProposal(proposal, true);
  };

  const handleExecuteAllProposals = async (proposals: ProposedActuatorAction[]) => {
    if (!canExecute || proposals.length === 0) return;
    const succeeded: string[] = [];
    const failed: string[] = [];

    for (const proposal of proposals) {
      const res = await executeSingleProposal(proposal, false);
      if (res.ok) {
        succeeded.push(`${proposal.actuatorName} (${proposal.action === 'OFF' ? 'TẮT' : 'BẬT'})`);
      } else {
        failed.push(`${proposal.actuatorName}: ${res.error}`);
      }
    }

    const lines: string[] = [];
    if (succeeded.length > 0) {
      lines.push(`**Đã thực thi thành công (${succeeded.length}):** ${succeeded.join(', ')}.`);
    }
    if (failed.length > 0) {
      lines.push(`**Không thực thi được (${failed.length}):** ${failed.join(' · ')}.`);
    }

    if (lines.length > 0) {
      setMessages((prev) => [
        ...prev,
        {
          id: `sys-batch-${Date.now()}`,
          sender: 'assistant',
          timestamp: new Date().toISOString(),
          text: lines.join('\n'),
        },
      ]);
    }
  };

  const handleRejectAction = (proposalId: string) => {
    markProposalStatus(proposalId, 'REJECTED');
  };

  const quickChips = [
    'Phân tích khu vực này và đề xuất bật/tắt thiết bị ngay',
    'Độ ẩm đất hiện tại có cần bật máy bơm tưới không?',
    'Nhiệt độ và ánh sáng hiện tại có cần bật quạt hay đèn không?',
    'Kiểm tra cường độ ánh sáng BH1750 Gateway',
  ];

  return (
    <div className="flex flex-col h-[calc(100vh-235px)] min-h-[460px] max-h-[720px] bg-white rounded-[18px] border border-[#E6E1D6] overflow-hidden shadow-card">
      {/* Top Agro-Context Selector */}
      <div className="p-3.5 sm:p-4 bg-white border-b border-[#EFECE4] flex-shrink-0">
        <CropZoneSelector
          selectedZone={zone}
          onSelectZone={setZone}
        />
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 bg-[#FAF9F6] space-y-2">
        {messages.map((msg) => (
          <ChatMessageItem
            key={msg.id}
            message={msg}
            onRequestConfirm={handleExecuteProposal}
            onReject={handleRejectAction}
            onExecuteAll={handleExecuteAllProposals}
            executingProposalIds={executingProposalIds}
            canExecute={canExecute}
            blockedReason={blockedReason}
          />
        ))}

        {isTyping && (
          <div className="flex items-center gap-2 text-xs text-[#52606D] bg-white border border-[#E6E1D6] rounded-full px-4 py-2 w-fit shadow-card">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#15803D]" aria-hidden="true" />
            <span>Trợ lý AI đang phân tích số liệu vi khí hậu...</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick Prompt Chips */}
      <div className="px-4 py-2.5 bg-[#EFECE4] border-t border-[#E2DDD2] flex items-center sm:flex-wrap gap-2 overflow-x-auto text-xs no-scrollbar flex-shrink-0">
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <Sparkles className="w-4 h-4 text-[#15803D]" aria-hidden="true" />
          <span className="font-bold text-[#1F2933]">Gợi ý nhanh:</span>
        </div>
        {quickChips.map((chip, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => handleSendMessage(chip)}
            className="flex-shrink-0 px-3 py-1 bg-white hover:bg-[#EAF6EE] text-[#1F2933] hover:text-[#14532D] rounded-full border border-[#D8D2C5] hover:border-[#B7E1C6] transition-colors font-semibold cursor-pointer"
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Input Form */}
      <div className="p-3.5 sm:p-4 bg-white border-t border-[#EFECE4] flex-shrink-0">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendMessage();
          }}
          className="flex items-center gap-2.5"
        >
          <input
            type="text"
            placeholder="Hỏi trợ lý AI về tưới nước, nhiệt độ, độ ẩm hoặc lệnh bật/tắt thiết bị..."
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            disabled={isTyping}
            className="flex-1 px-4 py-2.5 text-sm bg-[#FAF9F6] border border-[#D8D2C5] text-[#1F2933] placeholder:text-[#616E7C] rounded-[14px] focus:outline-none focus:ring-2 focus:ring-[#15803D] focus:bg-white transition-colors"
          />
          <button
            type="submit"
            disabled={isTyping || !inputText.trim()}
            className="p-3 rounded-[14px] bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-all disabled:bg-[#E6E1D6] disabled:text-[#616E7C] disabled:cursor-not-allowed active:scale-95 flex-shrink-0 cursor-pointer"
            aria-label="Gửi tin nhắn"
          >
            <Send className="w-4 h-4" aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
};
