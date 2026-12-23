import React from 'react';
import { Bell, Shield, User, Eye, Clock, Menu } from 'lucide-react';
import { useGreenhouse } from '../../context/GreenhouseContext';
import { ConnectionBadge } from './ConnectionBadge';
import { UserRole } from '../../types';

export interface NavbarProps {
  onNavigateAlerts?: () => void;
  onOpenMobileMenu?: () => void;
  onOpenConfig?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  onNavigateAlerts,
  onOpenMobileMenu,
  onOpenConfig,
}) => {
  const { userRole, unreadAlertsCount, lastSyncTime, telemetryInterval } = useGreenhouse();

  const roleLabels: Record<UserRole, { label: string; icon: React.ReactNode }> = {
    admin: {
      label: 'Admin',
      icon: <Shield className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    operator: {
      label: 'Operator',
      icon: <User className="w-3.5 h-3.5" aria-hidden="true" />,
    },
    viewer: {
      label: 'Viewer',
      icon: <Eye className="w-3.5 h-3.5" aria-hidden="true" />,
    },
  };

  const formattedTime = new Date(lastSyncTime).toLocaleTimeString('vi-VN');
  const currentRole = roleLabels[userRole];

  return (
    <header className="sticky top-0 z-30 bg-[#F6F4EF] border-b border-[#E2DDD2] px-3 sm:px-6 lg:px-8 py-2.5 flex items-center justify-between gap-2 sm:gap-4">
      {/* Left: Hamburger menu (Mobile) + Live Sync Timestamp */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="md:hidden p-2 -ml-1 min-h-[40px] min-w-[40px] flex items-center justify-center text-[#52606D] hover:text-[#1F2933] hover:bg-[#EFECE4] rounded-[10px] transition-colors cursor-pointer flex-shrink-0"
          aria-label="Mở menu điều hướng"
        >
          <Menu className="w-5 h-5" aria-hidden="true" />
        </button>

        {/* Desktop / Tablet Live Sync Status */}
        <div className="hidden sm:flex items-center gap-2 text-xs text-[#52606D]">
          <span className="flex items-center gap-1.5 font-mono tabular-nums">
            <Clock className="w-3.5 h-3.5 text-[#616E7C]" aria-hidden="true" />
            <span>Cập nhật: {formattedTime}</span>
          </span>
          <span className="text-[#D8D2C5]" aria-hidden="true">•</span>
          <span className="inline-flex items-center gap-1.5 bg-white text-[#3E4C59] px-2.5 py-0.5 rounded-full text-[11px] font-semibold border border-[#E2DDD2] tabular-nums">
            <span className="w-1.5 h-1.5 rounded-full bg-[#7B8794]" aria-hidden="true" />
            Chu kỳ ESP {telemetryInterval}s
          </span>
        </div>
      </div>

      {/* Right controls */}
      <div className="flex items-center gap-1.5 sm:gap-2.5 flex-shrink-0">
        <ConnectionBadge onOpenConfig={onOpenConfig} />

        {/* Authenticated Role Pill */}
        <span
          className={`inline-flex items-center gap-1.5 rounded-full sm:rounded-lg border px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold shadow-card ${
            userRole === 'viewer'
              ? 'bg-[#FEF3C7] border-[#FCD34D] text-[#92400E]'
              : 'bg-white border-[#D8D2C5] text-[#1F2933]'
          }`}
        >
          {currentRole.icon}
          <span>{currentRole.label}</span>
        </span>

        {/* Notification bell */}
        <button
          type="button"
          onClick={onNavigateAlerts}
          className="relative p-2 min-h-[38px] min-w-[38px] rounded-[10px] text-[#52606D] hover:text-[#1F2933] hover:bg-[#EFECE4] transition-colors cursor-pointer flex items-center justify-center"
          aria-label="Xem cảnh báo"
        >
          <Bell className="w-5 h-5" aria-hidden="true" />
          {unreadAlertsCount > 0 && (
            <span className="absolute top-0.5 right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-700 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-[#F6F4EF] tabular-nums">
              {unreadAlertsCount}
            </span>
          )}
        </button>
      </div>
    </header>
  );
};
