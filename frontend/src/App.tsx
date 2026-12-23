import React, { useState, useEffect } from 'react';
import { GreenhouseProvider, useGreenhouse } from './context/GreenhouseContext';
import * as api from './services/api';
import { Navbar } from './components/layout/Navbar';
import { Sidebar, NavTab } from './components/layout/Sidebar';
import { DashboardPage } from './pages/DashboardPage';
import { ControlsPage } from './pages/ControlsPage';
import { AutomationPage } from './pages/AutomationPage';
import { AlertsPage } from './pages/AlertsPage';
import { HistoryPage } from './pages/HistoryPage';
import { ChatbotPage } from './pages/ChatbotPage';
import { IntegrationConfigModal } from './components/common/IntegrationConfigModal';
import {
  LayoutDashboard,
  ToggleRight,
  Sliders,
  AlertTriangle,
  LineChart,
  Bot,
  ShieldAlert,
  RotateCcw,
  WifiOff,
  X,
} from 'lucide-react';

export const AppContent: React.FC = () => {
  const {
    isEmergencyHalted,
    rearmSystem,
    userRole,
    connectionStatus,
    unreadAlertsCount,
    backendError,
    clearBackendError,
    logout,
  } = useGreenhouse();

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState<boolean>(false);
  const [isRearming, setIsRearming] = useState<boolean>(false);
  const [integrationModalState, setIntegrationModalState] = useState<{
    isOpen: boolean;
    initialTab: 'backend' | 'ai';
  }>({ isOpen: false, initialTab: 'backend' });

  const openIntegrationModal = (tab: 'backend' | 'ai' = 'backend') => {
    setIntegrationModalState({ isOpen: true, initialTab: tab });
  };

  const canControl = userRole === 'admin' || userRole === 'operator';

  const handleRearm = () => {
    if (!canControl || isRearming) return;
    setIsRearming(true);
    rearmSystem()
      .catch(() => {})
      .finally(() => setIsRearming(false));
  };

  const renderActiveView = () => {
    switch (activeTab) {
      case 'dashboard':
        return <DashboardPage onNavigateTab={(tab) => setActiveTab(tab as NavTab)} />;
      case 'controls':
        return <ControlsPage />;
      case 'automation':
        return <AutomationPage />;
      case 'alerts':
        return <AlertsPage />;
      case 'history':
        return <HistoryPage />;
      case 'chatbot':
        return <ChatbotPage onOpenAiConfig={() => openIntegrationModal('ai')} />;
      default:
        return <DashboardPage onNavigateTab={(tab) => setActiveTab(tab as NavTab)} />;
    }
  };

  const mobileNavItems: { id: NavTab; label: string; icon: React.ReactNode; badge?: number }[] = [
    { id: 'dashboard', label: 'Tổng quan', icon: <LayoutDashboard className="w-5 h-5" aria-hidden="true" /> },
    { id: 'controls', label: 'Điều khiển', icon: <ToggleRight className="w-5 h-5" aria-hidden="true" /> },
    { id: 'automation', label: 'Kịch bản', icon: <Sliders className="w-5 h-5" aria-hidden="true" /> },
    {
      id: 'alerts',
      label: 'Cảnh báo',
      icon: <AlertTriangle className="w-5 h-5" aria-hidden="true" />,
      badge: unreadAlertsCount > 0 ? unreadAlertsCount : undefined,
    },
    { id: 'history', label: 'Lịch sử', icon: <LineChart className="w-5 h-5" aria-hidden="true" /> },
    { id: 'chatbot', label: 'AI Chat', icon: <Bot className="w-5 h-5" aria-hidden="true" /> },
  ];

  return (
    <div className="flex h-screen w-full bg-[#F6F4EF] overflow-hidden text-[#1F2933]">
      <div className="fixed bottom-16 right-3 z-50 md:bottom-3">
        <button
          type="button"
          className="rounded-xl bg-slate-800 text-white px-3 py-2 text-xs shadow cursor-pointer hover:bg-slate-700"
          onClick={logout}
        >
          Đăng xuất
        </button>
      </div>

      {/* Desktop & Tablet Sidebar */}
      <Sidebar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
        isMobileOpen={isMobileDrawerOpen}
        onCloseMobile={() => setIsMobileDrawerOpen(false)}
      />

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        <Navbar
          onNavigateAlerts={() => setActiveTab('alerts')}
          onOpenMobileMenu={() => setIsMobileDrawerOpen(true)}
          onOpenConfig={() => openIntegrationModal('backend')}
        />

        {/* Scrollable Main Content */}
        <main className="flex-1 overflow-y-auto px-3.5 py-4 sm:px-6 sm:py-5 lg:px-8 lg:py-5 pb-24 md:pb-8">
          <div className="max-w-7xl mx-auto space-y-5">
            {/* Global Emergency Halted Strip on non-Controls views */}
            {isEmergencyHalted && activeTab !== 'controls' && (
              <div
                role="alert"
                className="bg-[#9F1239] text-white rounded-[16px] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-card"
              >
                <div className="flex items-center gap-3">
                  <ShieldAlert className="w-5 h-5 text-white flex-shrink-0" aria-hidden="true" />
                  <div className="text-xs">
                    <span className="font-bold uppercase tracking-wide block">
                      Trạng thái khóa khẩn cấp: EMERGENCY HALTED
                    </span>
                    <span className="text-rose-100">
                      Toàn bộ thiết bị đã bị ngắt điện và khóa liên động trên toàn hệ thống.
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 self-end sm:self-center">
                  <button
                    type="button"
                    onClick={() => setActiveTab('controls')}
                    className="px-3 py-1.5 rounded-[10px] bg-white/15 hover:bg-white/25 text-white text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Mở Điều khiển
                  </button>
                  {canControl && (
                    <button
                      type="button"
                      onClick={handleRearm}
                      disabled={isRearming}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-white text-[#9F1239] hover:bg-rose-50 text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isRearming ? 'Đang khôi phục...' : 'Khôi phục (Re-arm)'}</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Offline Warning Strip */}
            {connectionStatus === 'offline' && (
              <div
                role="status"
                className="bg-[#FFF1F2] border border-[#FECDD3] text-[#9F1239] rounded-[14px] px-4 py-2.5 text-xs font-medium flex items-center gap-2.5"
              >
                <WifiOff className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                <span>
                  Mất kết nối với Backend HTTP — dữ liệu mới chưa được đồng bộ.
                </span>
              </div>
            )}

            {/* Backend Error Strip */}
            {backendError && (
              <div
                role="alert"
                className="bg-[#FEF3C7] border border-[#FCD34D] text-[#92400E] rounded-[14px] px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2.5"
              >
                <span>{backendError}</span>
                <button
                  type="button"
                  onClick={clearBackendError}
                  className="p-1 rounded hover:bg-[#FDE68A] cursor-pointer"
                  aria-label="Đóng thông báo lỗi"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}

            {renderActiveView()}
          </div>
        </main>

        {/* Mobile Bottom Navigation Bar (< md) */}
        <nav
          aria-label="Điều hướng di động"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-[#E2DDD2] grid grid-cols-6 py-1 px-1 shadow-popover"
        >
          {mobileNavItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative min-h-[44px] min-w-[44px] px-1 py-1 rounded-[10px] flex flex-col items-center justify-center gap-1 text-[10px] leading-none transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-[#EAF6EE] text-[#15803D] font-bold'
                    : 'text-[#52606D] hover:text-[#1F2933] font-medium'
                }`}
              >
                <span className="[&>svg]:w-[18px] [&>svg]:h-[18px]">{item.icon}</span>
                <span className="truncate max-w-full">{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1.5 right-2.5 w-2 h-2 rounded-full bg-rose-700"
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Backend & AI Status Modal */}
      <IntegrationConfigModal
        isOpen={integrationModalState.isOpen}
        onClose={() => setIntegrationModalState((prev) => ({ ...prev, isOpen: false }))}
        initialTab={integrationModalState.initialTab}
      />
    </div>
  );
};

type CurrentUser = { username: string; role: 'admin' | 'operator' | 'viewer' };

export const App: React.FC = () => {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [checking, setChecking] = useState<boolean>(() => Boolean(api.getToken()));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.setUnauthorizedHandler(() => {
      setUser(null);
      setError('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
    });
    return () => {
      api.setUnauthorizedHandler(null);
    };
  }, []);

  useEffect(() => {
    if (!api.getToken()) return;
    api
      .me()
      .then((data) => {
        if (data?.role) setUser(data);
      })
      .catch(() => {
        api.clearToken();
        setError('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.');
      })
      .finally(() => setChecking(false));
  }, []);

  const handleLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api.login(username, password);
      setUser(res.user);
      setPassword('');
    } catch (err) {
      setError((err as Error).message || 'Không thể đăng nhập');
    } finally {
      setBusy(false);
    }
  };

  if (checking) {
    return (
      <div className="min-h-screen grid place-items-center bg-[#F6F4EF] text-slate-600">
        Đang kiểm tra phiên đăng nhập...
      </div>
    );
  }

  if (user) {
    return (
      <GreenhouseProvider initialRole={user.role}>
        <AppContent />
      </GreenhouseProvider>
    );
  }

  return (
    <div className="min-h-screen bg-[#F6F4EF] flex items-center justify-center p-4">
      <form
        onSubmit={handleLogin}
        className="w-full max-w-sm bg-white rounded-3xl border border-[#E6E1D6] shadow-xl p-8 space-y-5"
      >
        <div>
          <p className="text-emerald-700 text-sm font-semibold">SMART GREENHOUSE</p>
          <h1 className="text-2xl font-extrabold text-slate-800 mt-2">Đăng nhập hệ thống</h1>
          <p className="text-sm text-slate-500 mt-2">
            Sử dụng tài khoản PostgreSQL Backend đã tạo.
          </p>
        </div>
        <label className="block text-sm font-medium">
          Tên đăng nhập
          <input
            autoComplete="username"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            className="mt-1 w-full border rounded-xl p-3 outline-emerald-600"
          />
        </label>
        <label className="block text-sm font-medium">
          Mật khẩu
          <input
            autoComplete="current-password"
            required
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full border rounded-xl p-3 outline-emerald-600"
          />
        </label>
        {error && (
          <p role="alert" className="text-rose-700 text-sm">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl p-3 bg-emerald-700 text-white font-semibold disabled:opacity-50"
        >
          {busy ? 'Đang xác thực...' : 'Đăng nhập'}
        </button>
        <p className="text-xs text-slate-500">
          API: {api.getApiBaseUrl()}. JWT được lưu trong sessionStorage của tab hiện tại.
        </p>
      </form>
    </div>
  );
};

export default App;
