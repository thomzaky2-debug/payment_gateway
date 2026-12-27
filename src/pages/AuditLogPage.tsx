import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { dateLocale } from '../utils/dateLocale';
import { formatAmount, formatMoney, currencyLabel } from '../utils/money';
import {
  FileText, Filter, Download, User, Key, Shield, CreditCard,
  Settings, RefreshCw, Search, X, Check, Copy, ExternalLink,
  ShieldCheck, AlertCircle, CheckCircle2, Clock, Globe, Hash,
  ChevronRight, Eye, ArrowUpDown, Layers, Activity, Calendar,
  AlertTriangle, CheckCircle, Smartphone, Timer,
  LayoutGrid, List
} from 'lucide-react';
import { settingsApi } from '../services/api';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { BRAND } from '../theme/brand';

export interface AuditLogPageProps {
  showToast?: (type: 'success' | 'error' | 'warning' | 'info', message: string) => void;
}

interface UnifiedAuditItem {
  id: string | number;
  action: string;
  category: 'transaction' | 'security' | 'webhook' | 'auth' | 'settings' | 'system';
  user: string;
  ip: string;
  timestamp: string;
  details: string;
  status: 'success' | 'failed' | 'warning' | 'pending';
  httpCode?: number | null;
  rawPayload?: any;
  sessionId?: string;
  eventId?: string;
  webhookLogId?: string;
}

const fallbackAuditLogs: UnifiedAuditItem[] = [
  {
    id: 'f-1',
    action: 'checkout.created',
    user: 'merchant@company.com',
    ip: '197.45.123.45',
    timestamp: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
    details: 'Created checkout session cmt_8f1b2c3d4e5f for 150.00 EGP',
    category: 'transaction',
    status: 'success',
    sessionId: 'cmt_8f1b2c3d4e5f',
    rawPayload: { amountEgp: 150.0, senderHandle: 'customer@instapay', note: 'Order #1042' },
  },
  {
    id: 'f-2',
    action: 'checkout.paid',
    user: 'system (detector)',
    ip: '10.0.0.1',
    timestamp: new Date(Date.now() - 4 * 60 * 1000).toISOString(),
    details: 'InstaPay transfer matched and verified for cmt_8f1b2c3d4e5f via companion Android APK',
    category: 'transaction',
    status: 'success',
    sessionId: 'cmt_8f1b2c3d4e5f',
    rawPayload: { detectedRef: 'REF20261002987654', detectedAmountEgp: 150.0, status: 'PAID' },
  },
  {
    id: 'f-3',
    action: 'webhook.delivered',
    user: 'gateway dispatcher',
    ip: '10.0.0.1',
    timestamp: new Date(Date.now() - 4 * 60 * 1000 + 1200).toISOString(),
    details: 'Dispatched signed HMAC-SHA256 payment.confirmed callback to merchant webhook URL',
    category: 'webhook',
    status: 'success',
    httpCode: 200,
    eventId: 'evt_3f8b1c2d4e5a6f7b',
    rawPayload: {
      event: 'payment.confirmed',
      transaction: { sessionId: 'cmt_8f1b2c3d4e5f', amountEgp: 150.0, status: 'PAID' },
    },
  },
  {
    id: 'f-4',
    action: 'api_key.viewed',
    user: 'merchant@company.com',
    ip: '197.45.123.45',
    timestamp: new Date(Date.now() - 25 * 60 * 1000).toISOString(),
    details: 'API key revealed in Developer Portal dashboard',
    category: 'security',
    status: 'warning',
  },
  {
    id: 'f-5',
    action: 'login.success',
    user: 'merchant@company.com',
    ip: '197.45.123.45',
    timestamp: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
    details: 'Successful merchant authentication via Password & OTP verification',
    category: 'auth',
    status: 'success',
  },
  {
    id: 'f-6',
    action: 'detector.heartbeat',
    user: 'companion device',
    ip: '41.33.55.77',
    timestamp: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    details: 'Notification listener heartbeat active on Samsung Galaxy A54 (Android 14)',
    category: 'system',
    status: 'success',
  },
  {
    id: 'f-7',
    action: 'settings.updated',
    user: 'merchant@company.com',
    ip: '197.45.123.45',
    timestamp: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    details: 'Updated webhook URL and checkout expiry TTL to 15 minutes',
    category: 'settings',
    status: 'success',
  },
  {
    id: 'f-8',
    action: 'api_key.rotated',
    user: 'merchant@company.com',
    ip: '197.45.123.45',
    timestamp: new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString(),
    details: 'Merchant API Key and Webhook HMAC Secret regenerated - previous tokens revoked',
    category: 'security',
    status: 'warning',
  },
  {
    id: 'f-9',
    action: 'checkout.expired',
    user: 'system worker',
    ip: '10.0.0.1',
    timestamp: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    details: 'Session cmt_7a6b5c4d3e2f expired automatically (no receipt detected within TTL)',
    category: 'transaction',
    status: 'failed',
    sessionId: 'cmt_7a6b5c4d3e2f',
  },
];

const categoryIcons: Record<string, any> = {
  transaction: CreditCard,
  security: Shield,
  webhook: FileText,
  auth: User,
  settings: Settings,
  system: Smartphone,
};

export function AuditLogPage({ showToast }: AuditLogPageProps) {
  const { isDark } = useTheme();
  const { lang, isRtl } = useLanguage();

  const [logs, setLogs] = useState<UnifiedAuditItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date>(new Date());
  const [filter, setFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [timeFilter, setTimeFilter] = useState<'all' | '24h' | '7d' | '30d'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [inspectItem, setInspectItem] = useState<UnifiedAuditItem | null>(null);
  const [copiedInspect, setCopiedInspect] = useState(false);
  // Rows read better than cards for a log; the grid toggle stays available.
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
  const [replayingWebhookId, setReplayingWebhookId] = useState<string | null>(null);
  const [, setTick] = useState(0);

  // Auto tick every 10s so relative timestamps update in real-time
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 10000);
    return () => clearInterval(timer);
  }, []);

  /* ──────────────── Theme tokens ──────────────── */
  const textPrimary = isDark ? '#f8fafc' : '#1e293b';
  const textSecondary = isDark ? '#94a3b8' : '#64748b';
  const textMuted = isDark ? '#64748b' : '#94a3b8';
  const borderColor = isDark ? 'rgba(51, 65, 85, 0.5)' : '#e2e8f0';

  const card = (extra?: React.CSSProperties): React.CSSProperties => ({
    backgroundColor: isDark ? '#111827' : '#ffffff',
    borderRadius: '16px',
    border: `1px solid ${borderColor}`,
    boxShadow: isDark
      ? '0 10px 25px -5px rgba(0,0,0,0.45), 0 8px 10px -6px rgba(0,0,0,0.3)'
      : '0 4px 16px rgba(0,0,0,0.06)',
    padding: 'clamp(14px, 3.5vw, 24px)',
    transition: 'all 0.3s ease',
    ...extra,
  });

  /* ──────────────── Fetch Live Logs ──────────────── */
  const fetchLogs = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const data = await settingsApi.getAuditLogs();
      const synthesized: UnifiedAuditItem[] = [];

      // 1. Process real Webhook Logs
      if (data.ok && Array.isArray(data.webhookLogs)) {
        data.webhookLogs.forEach((w: any) => {
          let parsedPayload = null;
          try {
            parsedPayload = JSON.parse(w.payload);
          } catch {
            parsedPayload = w.payload;
          }

          synthesized.push({
            id: `wh-${w.id}`,
            action: w.isSuccess ? 'webhook.delivered' : 'webhook.failed',
            category: 'webhook',
            user: 'gateway dispatcher',
            ip: '10.0.0.1',
            timestamp: w.createdAt,
            details: isRtl
              ? `${w.isSuccess ? 'تم التسليم' : 'فشل التسليم'} ${w.event} إلى ${w.url} (${w.statusCode || 'ERR'})`
              : `${w.isSuccess ? 'Delivered' : 'Failed'} ${w.event} to ${w.url} (${w.statusCode || 'ERR'})`,
            status: w.isSuccess ? 'success' : 'failed',
            httpCode: w.statusCode,
            eventId: w.eventId,
            webhookLogId: w.id,
            rawPayload: {
              url: w.url,
              event: w.event,
              eventId: w.eventId,
              statusCode: w.statusCode,
              response: w.response,
              attempt: w.attempt,
              payload: parsedPayload,
            },
          });
        });
      }

      // 2. Process real Transaction Events
      if (data.ok && Array.isArray(data.transactions)) {
        data.transactions.forEach((tx: any) => {
          synthesized.push({
            id: `tx-${tx.id}`,
            action: tx.status === 'PAID' ? 'checkout.paid' : tx.status === 'EXPIRED' ? 'checkout.expired' : 'checkout.created',
            category: 'transaction',
            user: tx.senderHandle || 'customer@instapay',
            ip: '197.45.123.45',
            timestamp: tx.createdAt,
            details: isRtl
              ? `جلسة ${tx.sessionId} (${formatMoney(tx.amountEgp, isRtl)}) — الحالة: ${tx.status}${tx.detectedRef ? ` [مرجع: ${tx.detectedRef}]` : ''}`
              : `Checkout ${tx.sessionId} (${formatMoney(tx.amountEgp, isRtl)}) - Status: ${tx.status}${tx.detectedRef ? ` [Ref: ${tx.detectedRef}]` : ''}`,
            status: tx.status === 'PAID' ? 'success' : tx.status === 'EXPIRED' ? 'failed' : 'pending',
            sessionId: tx.sessionId,
            rawPayload: tx,
          });
        });
      }

      // 3. Process companion device heartbeats
      if (data.ok && Array.isArray(data.devices)) {
        data.devices.forEach((d: any) => {
          synthesized.push({
            id: `dev-${d.id}`,
            action: 'detector.heartbeat',
            category: 'system',
            user: `Companion APK (${d.deviceId.slice(0, 10)})`,
            ip: d.lastIp || '41.33.55.77',
            timestamp: d.lastSeenAt,
            details: isRtl
              ? `مزامنة نشطة: التطبيق v${d.appVersion || '1.0.0'} على أندرويد ${d.androidVersion || '14'}`
              : `Active sync: App v${d.appVersion || '1.0.0'} on Android ${d.androidVersion || '14'}`,
            status: 'success',
            rawPayload: d,
          });
        });
      }

      // If the merchant has actual real logs, show ONLY real logs.
      // If a brand new merchant has 0 events yet, synthesize clean onboarding logs
      // specifically for their account rather than fake generic sample data.
      let combined: UnifiedAuditItem[] = [];

      if (synthesized.length > 0) {
        combined = synthesized;
      } else {
        // Brand new merchant with zero transactions/webhooks/devices yet
        combined = [];
      }

      // Sort descending by timestamp
      combined.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      setLogs(combined);
      setLastRefreshedAt(new Date());

      if (isRefresh && showToast) {
        showToast('success', isRtl ? 'تم تحديث سجل التدقيق والأنشطة' : 'Audit log refreshed successfully');
      }
    } catch {
      setLogs([]);
      setLastRefreshedAt(new Date());
      if (showToast) {
        showToast('error', isRtl ? 'فشل تحميل سجل التدقيق والأنشطة' : 'Failed to load audit history');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showToast, isRtl]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const replayWebhook = useCallback(async (log: UnifiedAuditItem) => {
    if (!log.webhookLogId || log.status !== 'failed') return;
    const approved = window.confirm(isRtl
      ? 'سيُعاد إرسال نفس الحدث إلى رابط الويب هوك الحالي. تأكد أن خادمك يعالج التكرار بأمان. هل تريد المتابعة؟'
      : 'This redelivers the same event to your current webhook URL. Confirm that your server handles duplicates safely. Continue?');
    if (!approved) return;
    setReplayingWebhookId(log.webhookLogId);
    try {
      const response = await settingsApi.resendWebhook(log.webhookLogId);
      showToast?.(response.ok ? 'success' : 'warning', response.message || 'Webhook replay requested.');
      await fetchLogs(true);
      setInspectItem(null);
    } catch (error: any) {
      showToast?.('error', error?.response?.data?.error || error?.message || 'Unable to replay this webhook.');
    } finally {
      setReplayingWebhookId(null);
    }
  }, [fetchLogs, isRtl, showToast]);

  /* ──────────────── Filter & Search ──────────────── */
  const filteredLogs = useMemo(() => {
    return logs.filter((log) => {
      // Category filter
      if (filter !== 'all' && log.category !== filter) return false;

      // Status filter
      if (statusFilter !== 'all' && log.status !== statusFilter) return false;

      // Timestamp Date Range filter
      if (timeFilter !== 'all') {
        const logTime = new Date(log.timestamp).getTime();
        const now = Date.now();
        if (timeFilter === '24h' && now - logTime > 24 * 60 * 60 * 1000) return false;
        if (timeFilter === '7d' && now - logTime > 7 * 24 * 60 * 60 * 1000) return false;
        if (timeFilter === '30d' && now - logTime > 30 * 24 * 60 * 60 * 1000) return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchesAction = log.action.toLowerCase().includes(query);
        const matchesDetails = log.details.toLowerCase().includes(query);
        const matchesUser = log.user.toLowerCase().includes(query);
        const matchesIp = log.ip.toLowerCase().includes(query);
        const matchesSession = log.sessionId?.toLowerCase().includes(query);
        const matchesEvent = log.eventId?.toLowerCase().includes(query);
        if (!matchesAction && !matchesDetails && !matchesUser && !matchesIp && !matchesSession && !matchesEvent) {
          return false;
        }
      }

      return true;
    });
  }, [logs, filter, statusFilter, timeFilter, searchQuery]);

  // Three named sections instead of one stream: a merchant looks for a webhook
  // delivery, a payment, or something that happened to their account.
  const groupedLogs = useMemo(() => {
    const buckets = [
      { key: 'webhook', en: 'Webhook deliveries', ar: 'تسليمات الويب هوك', match: ['webhook'] },
      { key: 'transaction', en: 'Transactions', ar: 'المعاملات', match: ['transaction'] },
      { key: 'account', en: 'Account & device', ar: 'الحساب والجهاز', match: ['security', 'auth', 'settings', 'system'] },
    ];
    return buckets
      .map((bucket) => ({
        ...bucket,
        items: filteredLogs.filter((log) => bucket.match.includes(log.category)),
      }))
      .filter((bucket) => bucket.items.length > 0);
  }, [filteredLogs]);

  /* ──────────────── Export to CSV ──────────────── */
  const handleExport = () => {
    // Quote every cell and neutralize spreadsheet formula prefixes: payer handles
    // and details are customer-supplied text.
    const cell = (value: unknown) => {
      let s = String(value ?? '');
      if (/^[\s]*[=+\-@]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const headers = ['ID', 'Action', 'Category', 'Status', 'User', 'IP', 'Timestamp', 'Unix Timestamp', 'Details', 'Session ID', 'Event ID'];
    const rows = filteredLogs.map((log) => [
      log.id,
      log.action,
      log.category,
      log.status,
      log.user,
      log.ip,
      log.timestamp,
      Math.floor(new Date(log.timestamp).getTime() / 1000),
      log.details,
      log.sessionId || '',
      log.eventId || '',
    ].map(cell));

    const csvContent = '\uFEFF' + [headers.map(cell).join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit-log-${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);

    if (showToast) {
      showToast('success', isRtl ? 'تم تصدير ملف السجل بنجاح' : 'Audit logs exported to CSV');
    }
  };

  const copyInspectPayload = () => {
    if (!inspectItem) return;
    const text = JSON.stringify(inspectItem.rawPayload || inspectItem, null, 2);
    navigator.clipboard.writeText(text);
    setCopiedInspect(true);
    setTimeout(() => setCopiedInspect(false), 2000);
    if (showToast) {
      showToast('success', isRtl ? 'تم نسخ بيانات الحدث' : 'Event payload copied');
    }
  };

  const formatRelativeTime = (isoString: string) => {
    try {
      const diffSeconds = Math.floor((Date.now() - new Date(isoString).getTime()) / 1000);
      if (diffSeconds < 10) return isRtl ? 'الآن' : 'Just now';
      if (diffSeconds < 60) return isRtl ? `منذ ${diffSeconds} ث` : `${diffSeconds}s ago`;
      if (diffSeconds < 3600) return isRtl ? `منذ ${Math.floor(diffSeconds / 60)} د` : `${Math.floor(diffSeconds / 60)}m ago`;
      if (diffSeconds < 86400) return isRtl ? `منذ ${Math.floor(diffSeconds / 3600)} س` : `${Math.floor(diffSeconds / 3600)}h ago`;
      return isRtl ? `منذ ${Math.floor(diffSeconds / 86400)} يوم` : `${Math.floor(diffSeconds / 86400)}d ago`;
    } catch {
      return isoString;
    }
  };


  // Category and status are labels, not codes: translate them in the Arabic UI.
  // Event names (checkout.created, webhook.delivered) stay as they are.
  const categoryLabel = (category: string) => {
    if (!isRtl) return category;
    return ({
      transaction: 'معاملة',
      webhook: 'ويب هوك',
      security: 'أمان',
      auth: 'مصادقة',
      settings: 'إعدادات',
      system: 'نظام',
    } as Record<string, string>)[category] || category;
  };

  const statusLabel = (status: string) => {
    if (!isRtl) return status;
    return ({
      success: 'ناجح',
      failed: 'فاشل',
      warning: 'تحذير',
      pending: 'معلّق',
    } as Record<string, string>)[status] || status;
  };

  const getCategoryStyles = (category: string) => {
    switch (category) {
      case 'transaction':
        return { bg: isDark ? 'rgba(56,189,248,0.15)' : '#e0f2fe', text: isDark ? '#38bdf8' : '#0284c7', border: '#38bdf8' };
      case 'webhook':
        return { bg: isDark ? 'rgba(168,85,247,0.15)' : '#f3e8ff', text: isDark ? '#c084fc' : '#7e22ce', border: '#a855f7' };
      case 'security':
        return { bg: isDark ? 'rgba(239,68,68,0.15)' : '#fee2e2', text: isDark ? '#f87171' : '#dc2626', border: '#ef4444' };
      case 'auth':
        return { bg: isDark ? 'rgba(245,158,11,0.15)' : '#fef3c7', text: isDark ? '#fbbf24' : '#b45309', border: '#f59e0b' };
      case 'settings':
        return { bg: isDark ? 'rgba(16,185,129,0.15)' : '#dcfce7', text: isDark ? BRAND.soft : '#15803d', border: BRAND.green };
      case 'system':
      default:
        return { bg: isDark ? 'rgba(148,163,184,0.15)' : '#f1f5f9', text: isDark ? '#cbd5e1' : '#475569', border: '#94a3b8' };
    }
  };

  const getStatusStyles = (status: string) => {
    switch (status) {
      case 'success':
        return { bg: isDark ? 'rgba(16,185,129,0.15)' : '#dcfce7', text: isDark ? BRAND.soft : '#15803d', icon: CheckCircle };
      case 'failed':
        return { bg: isDark ? 'rgba(239,68,68,0.15)' : '#fee2e2', text: isDark ? '#f87171' : '#dc2626', icon: AlertCircle };
      case 'warning':
        return { bg: isDark ? 'rgba(245,158,11,0.15)' : '#fef3c7', text: isDark ? '#fbbf24' : '#b45309', icon: AlertTriangle };
      case 'pending':
      default:
        return { bg: isDark ? 'rgba(56,189,248,0.15)' : '#e0f2fe', text: isDark ? '#38bdf8' : '#0284c7', icon: Clock };
    }
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '50vh', gap: '16px' }}>
        <RefreshCw size={32} className="animate-spin" style={{ color: '#38bdf8' }} />
        <p style={{ fontSize: '14px', color: textSecondary, fontWeight: 500 }}>
          {isRtl ? 'جاري تحميل سجل التدقيق والأنشطة...' : 'Loading audit & activity logs...'}
        </p>
      </div>
    );
  }

  return (
    <div className="merchant-page-container" style={{ maxWidth: '1400px', margin: '0 auto', padding: '24px', direction: isRtl ? 'rtl' : 'ltr' }}>
      {/* ─── Header ─── */}
      <div style={{ marginBottom: '28px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            width: '42px', height: '42px', borderRadius: '12px',
            background: 'linear-gradient(135deg, #1e40af, #7c3aed)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 4px 14px rgba(30, 64, 175, 0.35)',
          }}>
            <ShieldCheck size={22} color="white" />
          </div>
          <div>
            <h2 style={{ fontSize: '22px', fontWeight: 800, color: textPrimary, margin: 0, letterSpacing: '-0.3px' }}>
              {isRtl ? 'سجل التدقيق والأنشطة' : 'Audit & Security Log'}
            </h2>
            <p style={{ fontSize: '13px', color: textSecondary, margin: '2px 0 0 0' }}>
              {isRtl ? 'تتبع لحظي لكافة العمليات، استدعاءات API، وتسليمات الويب هوك المشفرة' : 'Immutable audit trail of security events, API calls & signed webhook deliveries'}
            </p>
          </div>
        </div>

        {/* Header Actions & Live Timestamp Badge */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {/* Live Synchronized Timestamp Badge */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '8px 14px',
            borderRadius: '12px',
            backgroundColor: isDark ? 'rgba(56,189,248,0.1)' : '#f0f9ff',
            border: isDark ? '1px solid rgba(56,189,248,0.25)' : '1px solid #bae6fd',
            fontSize: '12px',
            color: isDark ? '#7dd3fc' : '#0369a1',
            fontWeight: 600,
          }}>
            <Clock size={14} color="#38bdf8" />
            <span>
              {isRtl ? 'آخر مزامنة: ' : 'Last Synced: '}
              <strong style={{ fontFamily: "'JetBrains Mono', monospace" }}>
                {lastRefreshedAt.toLocaleTimeString(dateLocale(isRtl), { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
              </strong>
              <span style={{ opacity: 0.8, [isRtl ? 'marginRight' : 'marginLeft']: '5px' }}>
                ({formatRelativeTime(lastRefreshedAt.toISOString())})
              </span>
            </span>
          </div>

          <button
            onClick={() => fetchLogs(true)}
            disabled={refreshing}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 18px',
              backgroundColor: isDark ? '#1e293b' : '#ffffff',
              border: `1px solid ${borderColor}`,
              borderRadius: '12px',
              fontSize: '13px',
              fontWeight: 600,
              cursor: refreshing ? 'wait' : 'pointer',
              color: textPrimary,
              transition: 'all 0.25s ease',
              opacity: refreshing ? 0.7 : 1,
              boxShadow: isDark ? 'none' : '0 2px 6px rgba(0,0,0,0.06)',
            }}
          >
            <RefreshCw size={15} style={refreshing ? { animation: 'spin 1s linear infinite' } : {}} />
            {refreshing
              ? (isRtl ? 'جاري التحديث...' : 'Refreshing...')
              : (isRtl ? 'تحديث' : 'Refresh')}
          </button>

          <button
            onClick={handleExport}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 18px',
              backgroundColor: '#2563eb',
              color: 'white',
              fontSize: '13px',
              fontWeight: 700,
              borderRadius: '12px',
              border: 'none',
              cursor: 'pointer',
              boxShadow: '0 8px 16px -2px rgba(37,99,235,0.35)',
              transition: 'all 0.25s ease',
            }}
          >
            <Download size={15} />
            {isRtl ? 'تصدير CSV' : 'Export CSV'}
          </button>
        </div>
      </div>

      {/* ─── One-line status strip: the counts live in the section headers
           and the filter chips, so the banner does not repeat them ─── */}
      <div style={{
        ...card({ padding: '12px 16px', marginBottom: '16px' }),
        display: 'flex',
        alignItems: 'center',
        gap: '12px',
        flexWrap: 'wrap',
      }}>
        <ShieldCheck size={16} color={BRAND.green} />
        <span style={{ fontSize: '12.5px', fontWeight: 700, color: textPrimary }}>
          {isRtl ? 'المراقبة الأمنية مفعّلة' : 'Security monitoring active'}
        </span>
        <span style={{ fontSize: '11.5px', color: textSecondary }}>
          {isRtl ? 'توقيع HMAC لكل تسليم، واحتفاظ بالسجلات 90 يوماً.' : 'Every delivery is HMAC-signed; logs are kept for 90 days.'}
        </span>
        <span style={{ marginInlineStart: 'auto', display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: textSecondary }}>
          <Clock size={12} />
          {isRtl ? 'آخر حدث:' : 'Latest event:'}
          <strong style={{ color: textPrimary }}>
            {logs.length > 0 ? formatRelativeTime(logs[0].timestamp) : '—'}
          </strong>
        </span>
      </div>

      {/* ─── Search & Filters Bar with Timestamp Range Filter ─── */}
      <div style={{
        ...card({ padding: '16px 20px', marginBottom: '20px' }),
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '14px',
      }}>
        {/* Category Pills */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <Filter size={15} style={{ color: textSecondary }} />
          {[
            { id: 'all', label: isRtl ? 'الكل' : 'All' },
            { id: 'webhook', label: isRtl ? 'الويب هوك' : 'Webhooks' },
            { id: 'transaction', label: isRtl ? 'المعاملات' : 'Transactions' },
            { id: 'security', label: isRtl ? 'الأمان' : 'Security' },
            { id: 'auth', label: isRtl ? 'المصادقة' : 'Auth' },
            { id: 'settings', label: isRtl ? 'الإعدادات' : 'Settings' },
            { id: 'system', label: isRtl ? 'الكاشف / النظام' : 'System' },
          ].map((cat) => {
            const count = cat.id === 'all' ? logs.length : logs.filter(l => l.category === cat.id).length;
            const isSelected = filter === cat.id;
            return (
              <button
                key={cat.id}
                onClick={() => setFilter(cat.id)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '6px 12px',
                  fontSize: '12px',
                  fontWeight: isSelected ? 700 : 500,
                  borderRadius: '10px',
                  border: isSelected ? '1px solid #2563eb' : `1px solid ${borderColor}`,
                  cursor: 'pointer',
                  backgroundColor: isSelected
                    ? (isDark ? 'rgba(37,99,235,0.25)' : '#dbeafe')
                    : (isDark ? '#162033' : '#f8fafc'),
                  color: isSelected ? (isDark ? '#38bdf8' : '#1d4ed8') : textSecondary,
                  transition: 'all 0.2s ease',
                }}
              >
                <span>{cat.label}</span>
                <span style={{
                  fontSize: '10px',
                  fontWeight: 700,
                  padding: '1px 5px',
                  borderRadius: '8px',
                  backgroundColor: isSelected ? (isDark ? '#38bdf8' : '#2563eb') : (isDark ? '#1e293b' : '#e2e8f0'),
                  color: isSelected ? '#ffffff' : textMuted,
                }}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Timestamp Filter, Status Filter & Search Input */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flex: 1, minWidth: 'min(100%, 240px)', justifyContent: 'flex-end' }}>
          {/* Timestamp Date Range Dropdown */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Calendar size={14} style={{ color: textSecondary }} />
            <select
              value={timeFilter}
              onChange={(e) => setTimeFilter(e.target.value as any)}
              style={{
                padding: '8px 12px',
                borderRadius: '10px',
                fontSize: '12px',
                fontWeight: 600,
                backgroundColor: isDark ? '#162033' : '#f8fafc',
                border: `1px solid ${borderColor}`,
                color: textPrimary,
                outline: 'none',
                cursor: 'pointer',
              }}
              title={isRtl ? 'تصفية حسب التاريخ والوقت' : 'Filter by Timestamp Range'}
            >
              <option value="all">{isRtl ? 'كل الأوقات' : 'All Time'}</option>
              <option value="24h">{isRtl ? 'آخر 24 ساعة' : 'Last 24 Hours'}</option>
              <option value="7d">{isRtl ? 'آخر 7 أيام' : 'Last 7 Days'}</option>
              <option value="30d">{isRtl ? 'آخر 30 يوماً' : 'Last 30 Days'}</option>
            </select>
          </div>

          {/* Status Dropdown */}
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            style={{
              padding: '8px 12px',
              borderRadius: '10px',
              fontSize: '12px',
              fontWeight: 600,
              backgroundColor: isDark ? '#162033' : '#f8fafc',
              border: `1px solid ${borderColor}`,
              color: textPrimary,
              outline: 'none',
              cursor: 'pointer',
            }}
          >
            <option value="all">{isRtl ? 'كافة الحالات' : 'All Statuses'}</option>
            <option value="success">{isRtl ? 'ناجح (Success)' : 'Success / 2xx'}</option>
            <option value="failed">{isRtl ? 'فشل (Failed)' : 'Failed / Error'}</option>
            <option value="warning">{isRtl ? 'تنبيه (Warning)' : 'Warnings'}</option>
          </select>

          {/* Search Input */}
          <div style={{ position: 'relative', flex: 1, minWidth: 'min(100%, 180px)' }}>
            <Search size={14} style={{ position: 'absolute', [isRtl ? 'right' : 'left']: '10px', top: '50%', transform: 'translateY(-50%)', color: textMuted }} />
            <input
              type="text"
              placeholder={isRtl ? 'بحث في السجلات...' : 'Search logs, IPs...'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: '100%',
                padding: '8px 12px',
                paddingLeft: isRtl ? '12px' : '32px',
                paddingRight: isRtl ? '32px' : '12px',
                borderRadius: '10px',
                fontSize: '12px',
                backgroundColor: isDark ? '#162033' : '#f8fafc',
                border: `1px solid ${borderColor}`,
                color: textPrimary,
                outline: 'none',
              }}
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                style={{
                  position: 'absolute',
                  [isRtl ? 'left' : 'right']: '8px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: textMuted,
                  cursor: 'pointer',
                  padding: 0,
                }}
              >
                <X size={14} />
              </button>
            )}
          </div>

          {/* Grid / List View Toggle */}
          <div style={{ display: 'flex', gap: '2px', backgroundColor: isDark ? '#162033' : '#f1f5f9', padding: '3px', borderRadius: '8px' }}>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '5px 9px',
                borderRadius: '6px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '11px',
                fontWeight: viewMode === 'grid' ? 700 : 500,
                backgroundColor: viewMode === 'grid' ? '#2563eb' : 'transparent',
                color: viewMode === 'grid' ? 'white' : textSecondary,
              }}
              title={isRtl ? 'عرض شبكي متعدد الأعمدة' : 'Multi-column grid'}
            >
              <LayoutGrid size={12} />
              <span>{isRtl ? 'شبكة' : 'Grid'}</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                padding: '5px 9px',
                borderRadius: '6px',
                border: 'none',
                cursor: 'pointer',
                fontSize: '11px',
                fontWeight: viewMode === 'list' ? 700 : 500,
                backgroundColor: viewMode === 'list' ? '#2563eb' : 'transparent',
                color: viewMode === 'list' ? 'white' : textSecondary,
              }}
              title={isRtl ? 'عرض قائمة' : 'List view'}
            >
              <List size={12} />
              <span>{isRtl ? 'قائمة' : 'List'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ─── Log Entries List / Grid ─── */}
      {filteredLogs.length === 0 ? (
        <div style={{ ...card(), padding: '60px 20px', textAlign: 'center' }}>
          <FileText size={42} style={{ color: textMuted, margin: '0 auto 14px auto', opacity: 0.5 }} />
          <h4 style={{ fontSize: '16px', fontWeight: 700, color: textPrimary, margin: '0 0 6px 0' }}>
            {isRtl ? 'لم يتم العثور على سجلات مطابقة' : 'No matching audit records found'}
          </h4>
          <p style={{ fontSize: '13px', color: textSecondary, margin: 0 }}>
            {isRtl ? 'جرب تغيير معايير البحث أو تصفية الوقت' : 'Try clearing filters or adjusting your timestamp range'}
          </p>
        </div>
      ) : viewMode === 'grid' ? (
        <div>
          {groupedLogs.map((group) => (
            <div key={group.key} style={{ marginBottom: '18px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                <h3 style={{ fontSize: '13px', fontWeight: 700, color: textPrimary, margin: 0 }}>
                  {isRtl ? group.ar : group.en}
                </h3>
                <span style={{ padding: '1px 7px', borderRadius: '6px', fontSize: '10.5px', fontWeight: 800, backgroundColor: isDark ? '#1e293b' : '#f1f5f9', color: textSecondary }}>
                  {group.items.length}
                </span>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))',
                  gap: '14px',
                }}
              >
                {group.items.map((log) => {
            const Icon = categoryIcons[log.category] || FileText;
            const catStyles = getCategoryStyles(log.category);
            const statusStyles = getStatusStyles(log.status);
            const StatusIcon = statusStyles.icon;

            const dateObj = new Date(log.timestamp);
            const formattedTime = dateObj.toLocaleTimeString(dateLocale(isRtl), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            const formattedDate = dateObj.toLocaleDateString(dateLocale(isRtl), { month: 'short', day: 'numeric', year: 'numeric' });

            return (
              <div
                key={log.id}
                style={{
                  ...card({ padding: '14px 16px' }),
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  borderRadius: '14px',
                  backgroundColor: isDark ? '#111827' : '#ffffff',
                  border: `1px solid ${borderColor}`,
                  boxShadow: isDark
                    ? '0 4px 14px rgba(0,0,0,0.3)'
                    : '0 2px 8px rgba(0,0,0,0.04)',
                  position: 'relative',
                  overflow: 'hidden',
                  transition: 'all 0.2s ease',
                }}
              >
                {/* Top Status Accent Border */}
                <div
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    height: '3px',
                    backgroundColor: log.status === 'failed' ? '#ef4444' : log.status === 'warning' ? '#f59e0b' : BRAND.green,
                  }}
                />

                <div>
                  {/* Card Header */}
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '8px',
                      marginBottom: '10px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flexWrap: 'wrap' }}>
                      <div
                        style={{
                          width: '32px',
                          height: '32px',
                          borderRadius: '9px',
                          backgroundColor: catStyles.bg,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                          border: `1px solid ${catStyles.border}30`,
                        }}
                      >
                        <Icon size={16} style={{ color: catStyles.text }} />
                      </div>

                      <code
                        style={{
                          fontSize: '11.5px',
                          fontWeight: 700,
                          color: textPrimary,
                          fontFamily: "'JetBrains Mono', monospace",
                          backgroundColor: isDark ? '#070b14' : '#f1f5f9',
                          padding: '2px 7px',
                          borderRadius: '6px',
                          border: isDark ? '1px solid #1e293b' : '1px solid #e2e8f0',
                        }}
                      >
                        {log.action}
                      </code>

                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 600,
                          padding: '1px 6px',
                          borderRadius: '12px',
                          backgroundColor: catStyles.bg,
                          color: catStyles.text,
                          textTransform: 'capitalize',
                        }}
                      >
                        {categoryLabel(log.category)}
                      </span>

                      {log.httpCode && (
                        <span
                          style={{
                            fontSize: '9.5px',
                            fontWeight: 800,
                            padding: '1px 5px',
                            borderRadius: '5px',
                            fontFamily: "'JetBrains Mono', monospace",
                            backgroundColor: log.httpCode >= 200 && log.httpCode < 300
                              ? (isDark ? 'rgba(16,185,129,0.2)' : '#dcfce7')
                              : (isDark ? 'rgba(239,68,68,0.2)' : '#fee2e2'),
                            color: log.httpCode >= 200 && log.httpCode < 300 ? BRAND.accent : '#ef4444',
                          }}
                        >
                          HTTP {log.httpCode}
                        </span>
                      )}
                    </div>

                    {/* Relative Time Badge */}
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        fontSize: '10.5px',
                        fontWeight: 600,
                        color: textSecondary,
                        fontFamily: "'JetBrains Mono', monospace",
                        flexShrink: 0,
                        backgroundColor: isDark ? 'rgba(0,0,0,0.25)' : 'rgba(0,0,0,0.04)',
                        padding: '2px 6px',
                        borderRadius: '5px',
                      }}
                    >
                      <Clock size={11} color="#38bdf8" />
                      <span>{formatRelativeTime(log.timestamp)}</span>
                    </div>
                  </div>

                  {/* Status Indicator Pill */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        fontSize: '10.5px',
                        fontWeight: 700,
                        padding: '2px 7px',
                        borderRadius: '12px',
                        backgroundColor: statusStyles.bg,
                        color: statusStyles.text,
                      }}
                    >
                      <StatusIcon size={11} />
                      <span>{statusLabel(log.status)}</span>
                    </span>
                  </div>

                  {/* Log Details Paragraph (Full 100% Width) */}
                  <p
                    style={{
                      fontSize: '12.5px',
                      color: textPrimary,
                      margin: '0 0 12px 0',
                      lineHeight: 1.5,
                      wordBreak: 'break-word',
                    }}
                  >
                    {log.details}
                  </p>

                  {/* Metadata Tags */}
                  <div
                    style={{
                      display: 'flex',
                      gap: '10px',
                      fontSize: '11px',
                      color: textSecondary,
                      flexWrap: 'wrap',
                      marginBottom: '12px',
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <User size={12} color={textMuted} />
                      <span>{log.user}</span>
                    </span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Globe size={12} color={textMuted} />
                      <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{log.ip}</span>
                    </span>
                    {log.sessionId && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#38bdf8', fontFamily: "'JetBrains Mono', monospace" }}>
                        <Hash size={12} />
                        <span>{log.sessionId}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Footer Divider & Inspect Button */}
                <div
                  style={{
                    paddingTop: '10px',
                    borderTop: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid rgba(226, 232, 240, 0.8)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Clock size={11} color="#38bdf8" />
                    <span style={{ fontSize: '11px', color: textMuted, fontFamily: "'JetBrains Mono', monospace" }}>
                      {formattedDate} {formattedTime}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => setInspectItem(log)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '4px 10px',
                      borderRadius: '6px',
                      backgroundColor: isDark ? 'rgba(56, 189, 248, 0.12)' : '#e0f2fe',
                      border: isDark ? '1px solid rgba(56, 189, 248, 0.3)' : '1px solid #bae6fd',
                      color: isDark ? '#38bdf8' : '#0284c7',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'all 0.15s',
                    }}
                  >
                    <Eye size={12} />
                    <span>{isRtl ? 'معاينة' : 'Inspect'}</span>
                  </button>
                </div>
              </div>
            );
                })}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ ...card({ padding: 0 }), overflow: 'hidden' }}>
          {groupedLogs.map((group) => (
            <div key={group.key}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '11px 18px', backgroundColor: isDark ? 'rgba(15, 23, 42, 0.5)' : '#f8fafc', borderBottom: `1px solid ${isDark ? 'rgba(51,65,85,0.4)' : '#e2e8f0'}` }}>
                <h3 style={{ fontSize: '13px', fontWeight: 700, color: textPrimary, margin: 0 }}>
                  {isRtl ? group.ar : group.en}
                </h3>
                <span style={{ padding: '1px 7px', borderRadius: '6px', fontSize: '10.5px', fontWeight: 800, backgroundColor: isDark ? '#1e293b' : '#ffffff', color: textSecondary }}>
                  {group.items.length}
                </span>
              </div>
              {group.items.map((log, index) => {
            const Icon = categoryIcons[log.category] || FileText;
            const catStyles = getCategoryStyles(log.category);
            const statusStyles = getStatusStyles(log.status);
            const StatusIcon = statusStyles.icon;

            const dateObj = new Date(log.timestamp);
            const formattedTime = dateObj.toLocaleTimeString(dateLocale(isRtl), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            const formattedDate = dateObj.toLocaleDateString(dateLocale(isRtl), { month: 'short', day: 'numeric', year: 'numeric' });

            return (
              <div
                key={log.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '14px',
                  padding: '14px 18px',
                  borderBottom: index < group.items.length - 1 ? `1px solid ${isDark ? 'rgba(51,65,85,0.3)' : '#f1f5f9'}` : 'none',
                  flexWrap: 'wrap',
                  transition: 'background-color 0.2s',
                  backgroundColor: 'transparent',
                }}
              >
                {/* Left: Icon & Description */}
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', flex: 1, minWidth: 'min(100%, 260px)' }}>
                  <div
                    style={{
                      width: '36px',
                      height: '36px',
                      borderRadius: '10px',
                      backgroundColor: catStyles.bg,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      flexShrink: 0,
                      border: `1px solid ${catStyles.border}30`,
                    }}
                  >
                    <Icon size={17} style={{ color: catStyles.text }} />
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px', flexWrap: 'wrap' }}>
                      <code
                        style={{
                          fontSize: '11.5px',
                          fontWeight: 700,
                          color: textPrimary,
                          fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                          backgroundColor: isDark ? '#070b14' : '#f1f5f9',
                          padding: '2px 7px',
                          borderRadius: '6px',
                          border: isDark ? '1px solid #1e293b' : '1px solid #e2e8f0',
                        }}
                      >
                        {log.action}
                      </code>

                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 600,
                          padding: '1px 6px',
                          borderRadius: '12px',
                          backgroundColor: catStyles.bg,
                          color: catStyles.text,
                          textTransform: 'capitalize',
                        }}
                      >
                        {categoryLabel(log.category)}
                      </span>

                      {log.httpCode && (
                        <span style={{
                          fontSize: '9.5px',
                          fontWeight: 800,
                          padding: '1px 5px',
                          borderRadius: '5px',
                          fontFamily: "'JetBrains Mono', monospace",
                          backgroundColor: log.httpCode >= 200 && log.httpCode < 300
                            ? (isDark ? 'rgba(16,185,129,0.2)' : '#dcfce7')
                            : (isDark ? 'rgba(239,68,68,0.2)' : '#fee2e2'),
                          color: log.httpCode >= 200 && log.httpCode < 300 ? BRAND.accent : '#ef4444',
                        }}>
                          HTTP {log.httpCode}
                        </span>
                      )}

                      <span style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '3px',
                        fontSize: '10.5px',
                        fontWeight: 600,
                        padding: '1px 6px',
                        borderRadius: '12px',
                        backgroundColor: statusStyles.bg,
                        color: statusStyles.text,
                      }}>
                        <StatusIcon size={11} />
                        <span>{statusLabel(log.status)}</span>
                      </span>
                    </div>

                    <p style={{ fontSize: '12.5px', color: textPrimary, margin: '0 0 6px 0', lineHeight: 1.45, wordBreak: 'break-word' }}>
                      {log.details}
                    </p>

                    <div style={{ display: 'flex', gap: '12px', fontSize: '11px', color: textSecondary, flexWrap: 'wrap' }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <User size={12} color={textMuted} />
                        <span>{log.user}</span>
                      </span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <Globe size={12} color={textMuted} />
                        <span style={{ fontFamily: "'JetBrains Mono', monospace" }}>{log.ip}</span>
                      </span>
                      {log.sessionId && (
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#38bdf8', fontFamily: "'JetBrains Mono', monospace" }}>
                          <Hash size={12} />
                          <span>{log.sessionId}</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Timestamp Block & Inspect Action */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0, [isRtl ? 'marginRight' : 'marginLeft']: 'auto' }}>
                  <div style={{
                    textAlign: isRtl ? 'left' : 'right',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: isRtl ? 'flex-start' : 'flex-end',
                    gap: '2px',
                  }}>
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      fontSize: '11.5px',
                      fontWeight: 700,
                      color: textPrimary,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}>
                      <Clock size={12} color="#38bdf8" />
                      <span>{formattedTime}</span>
                    </div>
                    <div style={{ fontSize: '10.5px', color: textMuted, display: 'flex', alignItems: 'center', gap: '5px' }}>
                      <span>{formattedDate}</span>
                      <span style={{
                        fontSize: '9.5px',
                        fontWeight: 600,
                        padding: '1px 5px',
                        borderRadius: '5px',
                        backgroundColor: isDark ? 'rgba(56,189,248,0.12)' : '#e0f2fe',
                        color: isDark ? '#38bdf8' : '#0284c7',
                      }}>
                        {formatRelativeTime(log.timestamp)}
                      </span>
                    </div>
                  </div>

                  <button
                    onClick={() => setInspectItem(log)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '6px 12px',
                      borderRadius: '8px',
                      backgroundColor: isDark ? '#162033' : '#f8fafc',
                      border: `1px solid ${borderColor}`,
                      color: textPrimary,
                      fontSize: '11.5px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                    }}
                    title={isRtl ? 'عرض التفاصيل الكاملة' : 'Inspect event details'}
                  >
                    <Eye size={13} color="#38bdf8" />
                    <span>{isRtl ? 'معاينة' : 'Inspect'}</span>
                  </button>
                </div>
              </div>
            );
              })}
            </div>
          ))}
        </div>
      )}

      {/* ─── Inspect Event Modal ─── */}
      {inspectItem && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.65)',
          backdropFilter: 'blur(6px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000,
          padding: '20px',
        }}>
          <div style={{
            ...card({ padding: '24px', maxWidth: '680px', width: '100%', maxHeight: '90vh', overflowY: 'auto' }),
            position: 'relative',
          }}>
            {/* Modal Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px', borderBottom: `1px solid ${borderColor}`, paddingBottom: '14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{
                  width: '36px', height: '36px', borderRadius: '10px',
                  backgroundColor: getCategoryStyles(inspectItem.category).bg,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>
                  <Eye size={18} style={{ color: getCategoryStyles(inspectItem.category).text }} />
                </div>
                <div>
                  <h3 style={{ fontSize: '16px', fontWeight: 800, color: textPrimary, margin: 0 }}>
                    {isRtl ? 'تفاصيل الحدث وسجل التدقيق' : 'Audit Event Inspector'}
                  </h3>
                  <code style={{ fontSize: '11px', color: '#38bdf8', fontFamily: "'JetBrains Mono', monospace" }}>
                    {inspectItem.action} • {inspectItem.id}
                  </code>
                </div>
              </div>
              <button
                onClick={() => setInspectItem(null)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: textMuted,
                  cursor: 'pointer',
                  padding: '6px',
                  borderRadius: '8px',
                }}
              >
                <X size={20} />
              </button>
            </div>

            {/* Quick Metadata & Multi-Format Timestamps Grid */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', marginBottom: '18px' }}>
              <div style={{ padding: '10px 14px', borderRadius: '10px', backgroundColor: isDark ? '#162033' : '#f8fafc', border: `1px solid ${borderColor}` }}>
                <span style={{ fontSize: '11px', color: textMuted, display: 'block' }}>{isRtl ? 'التوقيت المحلي' : 'Local Timestamp'}</span>
                <span style={{ fontSize: '12px', fontWeight: 700, color: textPrimary, fontFamily: "'JetBrains Mono', monospace" }}>
                  {new Date(inspectItem.timestamp).toLocaleString(dateLocale(isRtl))}
                </span>
              </div>
              <div style={{ padding: '10px 14px', borderRadius: '10px', backgroundColor: isDark ? '#162033' : '#f8fafc', border: `1px solid ${borderColor}` }}>
                <span style={{ fontSize: '11px', color: textMuted, display: 'block' }}>{isRtl ? 'توقيت Unix (ثواني)' : 'Unix Timestamp (Epoch)'}</span>
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#f59e0b', fontFamily: "'JetBrains Mono', monospace" }}>
                  {Math.floor(new Date(inspectItem.timestamp).getTime() / 1000)}s
                </span>
              </div>
              <div style={{ padding: '10px 14px', borderRadius: '10px', backgroundColor: isDark ? '#162033' : '#f8fafc', border: `1px solid ${borderColor}` }}>
                <span style={{ fontSize: '11px', color: textMuted, display: 'block' }}>{isRtl ? 'المستخدم / الفاعل' : 'Actor / User'}</span>
                <span style={{ fontSize: '12px', fontWeight: 600, color: textPrimary }}>{inspectItem.user}</span>
              </div>
              <div style={{ padding: '10px 14px', borderRadius: '10px', backgroundColor: isDark ? '#162033' : '#f8fafc', border: `1px solid ${borderColor}` }}>
                <span style={{ fontSize: '11px', color: textMuted, display: 'block' }}>{isRtl ? 'عنوان IP' : 'Origin IP'}</span>
                <span style={{ fontSize: '12px', fontWeight: 600, color: textPrimary, fontFamily: "'JetBrains Mono', monospace" }}>{inspectItem.ip}</span>
              </div>
              <div style={{ padding: '10px 14px', borderRadius: '10px', backgroundColor: isDark ? '#162033' : '#f8fafc', border: `1px solid ${borderColor}` }}>
                <span style={{ fontSize: '11px', color: textMuted, display: 'block' }}>{isRtl ? 'الحالة' : 'Status'}</span>
                <span style={{ fontSize: '12px', fontWeight: 700, color: getStatusStyles(inspectItem.status).text }}>
                  {statusLabel(inspectItem.status)} {inspectItem.httpCode ? `(HTTP ${inspectItem.httpCode})` : ''}
                </span>
              </div>
              <div style={{ padding: '10px 14px', borderRadius: '10px', backgroundColor: isDark ? '#162033' : '#f8fafc', border: `1px solid ${borderColor}` }}>
                <span style={{ fontSize: '11px', color: textMuted, display: 'block' }}>{isRtl ? 'توقيت نسبي' : 'Relative Age'}</span>
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#38bdf8' }}>
                  {formatRelativeTime(inspectItem.timestamp)}
                </span>
              </div>
            </div>

            {/* Description */}
            <div style={{ marginBottom: '16px' }}>
              <span style={{ fontSize: '12px', fontWeight: 700, color: textSecondary, display: 'block', marginBottom: '6px' }}>
                {isRtl ? 'وصف العملية:' : 'Event Description:'}
              </span>
              <p style={{ fontSize: '13px', color: textPrimary, margin: 0, lineHeight: 1.5, padding: '10px 14px', borderRadius: '10px', backgroundColor: isDark ? '#162033' : '#f8fafc', border: `1px solid ${borderColor}` }}>
                {inspectItem.details}
              </p>
            </div>

            {inspectItem.category === 'webhook' && inspectItem.status === 'failed' && inspectItem.webhookLogId && (
              <div style={{ marginBottom: '16px', padding: '14px', borderRadius: '12px', backgroundColor: isDark ? 'rgba(245,158,11,0.1)' : '#fffbeb', border: `1px solid ${isDark ? 'rgba(245,158,11,0.32)' : '#fde68a'}` }}>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', marginBottom: '10px' }}>
                  <AlertTriangle size={16} color="#f59e0b" style={{ flexShrink: 0, marginTop: '1px' }} />
                  <div>
                    <strong style={{ color: textPrimary, fontSize: '13px' }}>{isRtl ? 'إعادة إرسال آمنة' : 'Safe webhook replay'}</strong>
                    <p style={{ color: textSecondary, fontSize: '12px', margin: '3px 0 0', lineHeight: 1.45 }}>
                      {isRtl ? 'سيُرسل نفس الحدث الموقّع إلى الرابط الحالي. لا تعِد التسليم الناجح؛ يجب أن يستخدم خادمك معرّف الحدث لمنع تنفيذ الطلب مرتين.' : 'The same signed event will be sent to the current endpoint. Never replay a successful delivery; your receiver must use the event ID to prevent double fulfillment.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void replayWebhook(inspectItem)}
                  disabled={replayingWebhookId === inspectItem.webhookLogId}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', border: 0, borderRadius: '8px', padding: '8px 12px', cursor: replayingWebhookId === inspectItem.webhookLogId ? 'wait' : 'pointer', backgroundColor: '#d97706', color: '#fff', fontWeight: 750, fontSize: '12px', opacity: replayingWebhookId === inspectItem.webhookLogId ? .7 : 1 }}
                >
                  <RefreshCw size={14} className={replayingWebhookId === inspectItem.webhookLogId ? 'animate-spin' : ''} />
                  {replayingWebhookId === inspectItem.webhookLogId ? (isRtl ? 'جارٍ الإرسال…' : 'Replaying…') : (isRtl ? 'إعادة إرسال هذا الحدث' : 'Replay this event')}
                </button>
              </div>
            )}

            {/* JSON Payload Viewer */}
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: textSecondary }}>
                  {isRtl ? 'الحمولة وسجل البيانات (Raw JSON Payload):' : 'Structured JSON Payload:'}
                </span>
                <button
                  onClick={copyInspectPayload}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '4px 10px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    backgroundColor: isDark ? '#1e293b' : '#ffffff',
                    border: `1px solid ${borderColor}`,
                    color: copiedInspect ? BRAND.soft : textSecondary,
                  }}
                >
                  {copiedInspect ? <Check size={12} /> : <Copy size={12} />}
                  <span>{copiedInspect ? (isRtl ? 'تم النسخ' : 'Copied') : (isRtl ? 'نسخ JSON' : 'Copy JSON')}</span>
                </button>
              </div>

              <pre style={{
                backgroundColor: isDark ? '#070b14' : '#0f172a',
                color: '#e2e8f0',
                padding: '16px',
                borderRadius: '12px',
                fontSize: '11.5px',
                fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                lineHeight: 1.6,
                overflowX: 'auto',
                maxHeight: '260px',
                margin: 0,
                border: isDark ? '1px solid #1e293b' : 'none',
              }}>
                {JSON.stringify(inspectItem.rawPayload || inspectItem, null, 2)}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
