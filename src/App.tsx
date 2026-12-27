import { useState, useEffect, useCallback, useRef } from 'react';
import { ConnectionBanner } from './components/ConnectionBanner';
import { isConnectionFailure, isOffline, markOffline, setReconnectProbe, subscribeConnection } from './services/connectivity';
import { authApi } from './services/api';
import { useLanguage } from './context/LanguageContext';
import { Sidebar } from './components/Sidebar';
import { Topbar } from './components/Topbar';
import { Toast } from './components/Toast';
import { ConfirmDialog } from './components/ConfirmDialog';
import { useTheme } from './context/ThemeContext';
import { LoginPage } from './pages/LoginPage';

// The reconnect probe must exist before anything can fail, so it is registered
// here rather than inside a component effect.
setReconnectProbe(() => authApi.getSession());
import { OverviewPage } from './pages/OverviewPage';
import { TransactionsPage } from './pages/TransactionsPage';
import { ReviewPage } from './pages/ReviewPage';
import { DetectorPage } from './pages/DetectorPage';
import { DevelopersPage } from './pages/DevelopersPage';
import { SettingsPage } from './pages/SettingsPage';
import { AuditLogPage } from './pages/AuditLogPage';
import { SecurityPage } from './pages/SecurityPage';
import { BillingPage } from './pages/BillingPage';
import { SubscriptionsPage } from './pages/SubscriptionsPage';
import { ApiDocsPage } from './pages/ApiDocsPage';
import { SupportPage } from './pages/SupportPage';
import { AboutPage } from './pages/AboutPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { PublicLinks } from './components/PublicLinks';

export type Page = 'overview' | 'transactions' | 'review' | 'billing' | 'subscriptions' | 'detector' | 'developers' | 'settings' | 'audit' | 'security' | 'docs' | 'support' | 'about' | 'privacy';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  message: string;
}

export interface ConfirmAction {
  id: string;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  variant: 'danger' | 'warning' | 'info';
  onConfirm: () => void;
}

export function parseRouteFromHash(hashString?: string): { page: Page; subPath?: string } {
  const raw = (hashString !== undefined ? hashString : (typeof window !== 'undefined' ? window.location.hash : '')) || '';
  const clean = raw.replace(/^#\/?/, '').trim();
  if (!clean) {
    return { page: 'overview' };
  }

  const parts = clean.split('/').filter(Boolean);
  const rawPage = parts[0]?.toLowerCase();
  const subPath = parts.slice(1).join('/');

  const validPages: Record<string, Page> = {
    about: 'about',
    support: 'support',
    overview: 'overview',
    transactions: 'transactions',
    tx: 'transactions',
    review: 'review',
    queue: 'review',
    billing: 'billing',
    subscriptions: 'subscriptions',
    subscription: 'subscriptions',
    recurring: 'subscriptions',
    invoices: 'subscriptions',
    detector: 'detector',
    developers: 'developers',
    developer: 'developers',
    settings: 'settings',
    audit: 'audit',
    security: 'security',
    docs: 'docs',
    doc: 'docs',
    documentation: 'docs',
    'api-docs': 'docs',
    sdk: 'docs',
    api: 'docs',
    privacy: 'privacy',
    'privacy-policy': 'privacy',
  };

  const page = validPages[rawPage] || 'overview';
  return { page, subPath: subPath || undefined };
}

export function buildHash(page: Page, subPath?: string): string {
  if (subPath && subPath.trim()) {
    return `#${page}/${subPath.trim()}`;
  }
  return `#${page}/`;
}

function App() {
  const { isDark } = useTheme();
  const { isRtl } = useLanguage();
  const initialRoute = parseRouteFromHash();
  const [currentPage, setCurrentPage] = useState<Page>(() => initialRoute.page);
  const [currentSubPath, setCurrentSubPath] = useState<string | undefined>(() => initialRoute.subPath);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [connectionDown, setConnectionDown] = useState(isOffline());
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmAction | null>(null);
  const [currentClient, setCurrentClient] = useState<any>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  useEffect(() => subscribeConnection(setConnectionDown), []);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const check = () => {
      authApi
        .getSession()
        .then((res) => {
          if (cancelled) return;
          if (res?.authenticated && res?.client) {
            setIsAuthenticated(true);
            setCurrentClient(res.client);
          } else {
            setIsAuthenticated(false);
          }
          setIsCheckingAuth(false);
        })
        .catch((error) => {
          if (cancelled) return;
          // Server unreachable: keep the shell as it is and try again. Only a
          // real refusal (401/403) means he has to sign in again.
          if (isConnectionFailure(error)) {
            markOffline();
            setIsCheckingAuth(false);
            retryTimer = setTimeout(check, 4000);
            return;
          }
          setIsAuthenticated(false);
          setIsCheckingAuth(false);
        });
    };

    check();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  // Ensure valid URL hash on mount if none is set
  useEffect(() => {
    if (!window.location.hash || window.location.hash === '#' || window.location.hash === '#/') {
      const targetHash = buildHash(currentPage, currentSubPath);
      window.history.replaceState(null, '', targetHash);
    }
  }, []);

  // Listen to browser Back/Forward or manual URL hash modifications
  useEffect(() => {
    const handleHashChange = () => {
      const route = parseRouteFromHash();
      setCurrentPage((prev) => (prev !== route.page ? route.page : prev));
      setCurrentSubPath((prev) => (prev !== route.subPath ? route.subPath : prev));
    };

    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Prevent browser native "Save Webpage As" dialog on Ctrl+S / Cmd+S
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  const navigateTo = useCallback((page: Page, subPath?: string) => {
    const targetHash = buildHash(page, subPath);
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    setCurrentPage(page);
    setCurrentSubPath(subPath);
  }, []);

  const currentPageRef = useRef(currentPage);
  currentPageRef.current = currentPage;

  const handleSubPathChange = useCallback((subPath?: string) => {
    const targetHash = buildHash(currentPageRef.current, subPath);
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    setCurrentSubPath(subPath);
  }, []);

  const showToast = useCallback((type: ToastMessage['type'], message: string) => {
    const id = Date.now().toString();
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const showConfirm = useCallback((action: Omit<ConfirmAction, 'id'>) => {
    const id = Date.now().toString();
    setConfirmDialog({ ...action, id });
  }, []);

  const closeConfirm = useCallback(() => setConfirmDialog(null), []);

  const handleLogin = async () => {
    try {
      const res = await authApi.getSession();
      if (res?.authenticated && res?.client) {
        setCurrentClient(res.client);
        setIsAuthenticated(true);
        showToast('success', 'Welcome back! You are now logged in.');
        navigateTo('overview');
      } else {
        setIsAuthenticated(false);
        showToast('error', 'The session could not be verified. Please sign in again.');
      }
    } catch {
      setIsAuthenticated(false);
      showToast('error', 'The session could not be verified. Please sign in again.');
    }
  };

  const handleLogout = () => {
    showConfirm({
      title: 'Logout Confirmation',
      message: 'Are you sure you want to logout? You will need to sign in again to access your dashboard.',
      confirmLabel: 'Logout',
      cancelLabel: 'Cancel',
      variant: 'warning',
      onConfirm: async () => {
        try {
          await authApi.logout();
        } catch (err) {
          console.warn('Backend logout encountered error, clearing local session:', err);
        } finally {
          setIsAuthenticated(false);
          setCurrentClient(null);
          navigateTo('overview');
          closeConfirm();
          showToast('info', 'You have been logged out successfully.');
        }
      },
    });
  };

  if (isCheckingAuth) {
    return (
      <div
        style={{
          display: 'flex',
          height: '100dvh',
          minHeight: '100vh',
          width: '100%',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#090d16',
          color: '#38bdf8',
          flexDirection: 'column',
          gap: '16px',
        }}
      >
        <div
          style={{
            width: '44px',
            height: '44px',
            border: '3px solid rgba(56, 189, 248, 0.2)',
            borderTopColor: '#38bdf8',
            borderRadius: '50%',
            animation: 'spin 0.8s linear infinite',
          }}
        />
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  if (!isAuthenticated) {
    if (currentPage === 'support') return <SupportPage inApp={false} />;
    if (currentPage === 'about') return <AboutPage inApp={false} />;
    if (currentPage === 'privacy') return <PrivacyPage inApp={false} />;
    return (
      <>
        <LoginPage onLogin={handleLogin} showToast={showToast} />
        <PublicLinks />
        <Toast toasts={toasts} onDismiss={(id: string) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
      </>
    );
  }

  const renderPage = () => {
    switch (currentPage) {
      case 'about':
        return <AboutPage inApp={true} onNavigate={navigateTo} />;
      case 'privacy':
        return <PrivacyPage inApp={true} />;
      case 'support':
        return <SupportPage inApp={true} />;
      case 'overview':
        return <OverviewPage showToast={showToast} onNavigate={navigateTo} />;
      case 'transactions':
        return (
          <TransactionsPage
            showToast={showToast}
            subPath={currentSubPath}
            onSubPathChange={handleSubPathChange}
          />
        );
      case 'review':
        return (
          <ReviewPage
            showToast={showToast}
            showConfirm={showConfirm}
            onNavigate={navigateTo}
            subPath={currentSubPath}
            onSubPathChange={handleSubPathChange}
          />
        );
      case 'billing':
        return <BillingPage showToast={showToast} />;
      case 'subscriptions':
        return <SubscriptionsPage showToast={showToast} subPath={currentSubPath} />;
      case 'detector':
        return <DetectorPage showToast={showToast} />;
      case 'developers':
        return <DevelopersPage showToast={showToast} showConfirm={showConfirm} />;
      case 'settings':
        return (
          <SettingsPage
            showToast={showToast}
            subPath={currentSubPath}
            onSubPathChange={handleSubPathChange}
            onProfileImageChange={(profileImageData) => setCurrentClient((client: any) => client ? { ...client, profileImageData } : client)}
          />
        );
      case 'audit':
        return <AuditLogPage showToast={showToast} />;
      case 'security':
        return <SecurityPage showToast={showToast} showConfirm={showConfirm} />;
      case 'docs':
        return (
          <ApiDocsPage
            inApp={true}
            subPath={currentSubPath}
            onSubPathChange={handleSubPathChange}
            showToast={showToast}
            showConfirm={showConfirm}
          />
        );
      default:
        return <OverviewPage showToast={showToast} onNavigate={navigateTo} />;
    }
  };


  return (
    <div
      className="app-main-layout"
      style={{
        display: 'flex',
        height: '100dvh',
        paddingTop: connectionDown ? '34px' : 0,
        minHeight: '100vh',
        width: '100%',
        backgroundColor: isDark ? '#090d16' : '#f1f5f9',
        color: isDark ? '#f8fafc' : '#1e293b',
        overflow: 'hidden',
        transition: 'padding-top 160ms ease, background-color 0.25s ease, color 0.25s ease',
      }}
    >
      <ConnectionBanner isRtl={isRtl} />

      <Sidebar
        currentPage={currentPage}
        currentSubPath={currentSubPath}
        onNavigate={navigateTo}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0 }}>
        <Topbar
          client={currentClient}
          currentPage={currentPage}
          onLogout={handleLogout}
          onNavigate={navigateTo}
          onOpenMobileMenu={() => setMobileSidebarOpen(true)}
        />

        <main
          className="merchant-main-scroll"
          style={{
            flex: 1,
            overflow: 'auto',
            WebkitOverflowScrolling: 'touch',
            padding: 'clamp(12px, 3vw, 24px)',
            backgroundColor: isDark ? '#090d16' : '#f1f5f9',
            transition: 'background-color 0.25s ease',
          }}
        >
          <div style={{ animation: 'fadeIn 0.4s ease-out' }}>{renderPage()}</div>
          <PublicLinks />
        </main>
      </div>

      <Toast toasts={toasts} onDismiss={(id: string) => setToasts((prev) => prev.filter((t) => t.id !== id))} />

      {confirmDialog && (
        <ConfirmDialog
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmLabel={confirmDialog.confirmLabel}
          cancelLabel={confirmDialog.cancelLabel}
          variant={confirmDialog.variant}
          onConfirm={async () => {
            try {
              await confirmDialog.onConfirm();
            } finally {
              closeConfirm();
            }
          }}
          onCancel={closeConfirm}
        />
      )}
    </div>
  );
}

export default App;
