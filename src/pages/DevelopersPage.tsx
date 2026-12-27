import { getLiveCheckoutAttempt, clearLiveCheckoutAttempt } from '../utils/liveCheckoutAttempt';
import { formatMoney } from '../utils/money';
import React, { useState, useEffect, useCallback } from 'react';
import {
  Key, Copy, Eye, EyeOff, CheckCircle2, RefreshCw, Terminal, Code2, Lock,
  ArrowRight, RotateCcw, Check, Clipboard, Globe, AlertTriangle, ShoppingBag,
  Plus, Trash2, Smartphone, Download, Webhook, BookOpen, Zap, Activity
} from 'lucide-react';
import { apiOrigin, apiUrl, settingsApi } from '../services/api';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { DocumentationSection } from '../components/DocumentationSection';
import { PaymentMethodLogo } from '../components/PaymentMethodLogo';
import { BRAND } from '../theme/brand';

interface DevelopersPageProps {
  showToast?: (type: 'success' | 'error' | 'warning' | 'info', message: string) => void;
  showConfirm?: (action: any) => void;
}

/**
 * The merchant's integration page. The order below follows the work a merchant
 * actually does: get the credentials, point the webhook somewhere, install the
 * detector, then prove it works. Reading material comes last, and the long-form
 * guide sits behind a disclosure instead of pushing the page down.
 */
export function DevelopersPage({ showToast, showConfirm }: DevelopersPageProps) {
  const { isDark } = useTheme();
  const { isRtl } = useLanguage();

  const [showApiKey, setShowApiKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [settings, setSettings] = useState<any>(null);
  const [devices, setDevices] = useState<any[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<any[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);

  // Live checkout tool
  const [testPaymentMethod, setTestPaymentMethod] = useState<'INSTAPAY' | 'VODAFONE_CASH'>('INSTAPAY');
  const [testAmount, setTestAmount] = useState('150.00');
  const [testSender, setTestSender] = useState('customer@instapay');
  const [testNote, setTestNote] = useState('Order #4092');
  const [testCategory, setTestCategory] = useState('Electronics');
  const [useProductOrder, setUseProductOrder] = useState(true);
  const [testItems, setTestItems] = useState<Array<{ name: string; quantity: number; unitPrice: number }>>([
    { name: 'Wireless Mechanical Keyboard', quantity: 1, unitPrice: 100 },
    { name: 'Ergonomic Gaming Mousepad', quantity: 1, unitPrice: 50 },
  ]);
  const [liveAcknowledged, setLiveAcknowledged] = useState(false);
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<any>(null);

  const [showWebhookSecret, setShowWebhookSecret] = useState(false);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  /* ──────────────── Theme tokens ──────────────── */
  const textPrimary = isDark ? '#f8fafc' : '#1e293b';
  const textSecondary = isDark ? '#94a3b8' : '#64748b';
  const textMuted = isDark ? '#64748b' : '#94a3b8';
  const accent = '#38bdf8';
  const borderColor = isDark ? '1px solid rgba(51, 65, 85, 0.5)' : '1px solid #e2e8f0';

  const card = (extra?: React.CSSProperties): React.CSSProperties => ({
    backgroundColor: isDark ? '#111827' : '#ffffff',
    borderRadius: '16px',
    border: borderColor,
    boxShadow: isDark
      ? '0 10px 25px -5px rgba(0,0,0,0.45), 0 8px 10px -6px rgba(0,0,0,0.3)'
      : '0 4px 16px rgba(0,0,0,0.06)',
    padding: 'clamp(14px, 3vw, 20px)',
    transition: 'all 0.3s ease',
    ...extra,
  });

  const subcard = (extra?: React.CSSProperties): React.CSSProperties => ({
    backgroundColor: isDark ? '#162033' : '#f8fafc',
    borderRadius: '12px',
    border: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid #e2e8f0',
    ...extra,
  });

  const terminalBg: React.CSSProperties = {
    backgroundColor: isDark ? '#070b14' : '#0f172a',
    borderRadius: '10px',
    border: isDark ? '1px solid #1e293b' : 'none',
  };

  /* ──────────────── Data fetching ──────────────── */
  const fetchSettings = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      // Webhook delivery state is a nice-to-have: the page still renders if that
      // read fails, it just cannot say whether the last delivery landed.
      const [data, audit] = await Promise.all([
        settingsApi.get(),
        settingsApi.getAuditLogs().catch(() => null),
      ]);
      if (data.ok) {
        setSettings(data.settings);
        setDevices(Array.isArray(data.devices) ? data.devices : []);
      }
      setWebhookLogs(audit?.ok && Array.isArray(audit.webhookLogs) ? audit.webhookLogs : null);
      if (isRefresh && showToast) {
        showToast('success', isRtl ? 'تم تحديث بيانات المطور' : 'Developer data refreshed');
      }
    } catch {
      if (showToast) {
        showToast('error', isRtl ? 'فشل تحميل مفاتيح API' : 'Failed to load developer keys');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [showToast, isRtl]);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  /* ──────────────── Handlers ──────────────── */
  const ensureRevealedCredentials = async (): Promise<{ apiKey?: string | null; detectToken?: string | null; webhookSecret?: string | null } | null> => {
    if (!settings?.apiKey && !settings?.webhookSecret) return null;
    const isMasked =
      (typeof settings?.apiKey === 'string' && settings.apiKey.includes('•')) ||
      (typeof settings?.webhookSecret === 'string' && settings.webhookSecret.includes('•'));
    if (!isMasked) {
      return {
        apiKey: settings?.apiKey,
        detectToken: settings?.detectToken,
        webhookSecret: settings?.webhookSecret,
      };
    }
    try {
      const res = await settingsApi.revealCredentials();
      if (res?.ok && res.credentials) {
        setSettings((prev: any) => ({
          ...prev,
          apiKey: res.credentials.apiKey,
          detectToken: res.credentials.detectToken,
          webhookSecret: res.credentials.webhookSecret,
        }));
        return res.credentials;
      }
    } catch {
      if (showToast) {
        showToast('error', isRtl ? 'تعذر إظهار مفاتيح الربط' : 'Could not reveal integration keys');
      }
    }
    return null;
  };

  const copyText = (text: string) => {
    navigator.clipboard.writeText(text);
    if (showToast) showToast('success', isRtl ? 'تم النسخ' : 'Copied to clipboard');
  };

  const handleCopy = (text: string, type: 'key' | 'secret' | 'snippet') => {
    navigator.clipboard.writeText(text);
    if (type === 'key') { setCopiedKey(true); setTimeout(() => setCopiedKey(false), 2000); }
    else if (type === 'secret') { setCopiedSecret(true); setTimeout(() => setCopiedSecret(false), 2000); }
    else { setCopiedSnippet(true); setTimeout(() => setCopiedSnippet(false), 2000); }
    if (showToast) showToast('success', isRtl ? 'تم النسخ' : 'Copied to clipboard');
  };

  const handleCopyValue = (value: string, id: string) => {
    copyText(value);
    setCopiedValue(id);
    setTimeout(() => setCopiedValue(null), 2000);
  };

  const handleRotateKeys = () => {
    if (!settings?.apiKey) {
      if (showToast) {
        showToast('info', isRtl ? 'مفاتيح الربط ستتوفر فور اعتماد حسابك من قِبل الإدارة.' : 'Integration keys will be available once your account is approved by an admin.');
      }
      return;
    }
    const doRotate = async () => {
      try {
        const res = await settingsApi.rotateKeys();
        if (res.ok) {
          setSettings((prev: any) => ({
            ...prev,
            apiKey: res.apiKey,
            detectToken: res.detectToken,
            webhookSecret: res.webhookSecret,
          }));
          if (showToast) showToast('success', isRtl ? 'تم تدوير المفاتيح بنجاح!' : 'API Keys and Webhook Secret rotated successfully!');
        }
      } catch {
        if (showToast) showToast('error', isRtl ? 'فشل تدوير المفاتيح' : 'Failed to rotate keys');
      }
    };

    if (showConfirm) {
      showConfirm({
        title: isRtl ? 'تدوير مفاتيح API' : 'Rotate API Keys',
        message: isRtl
          ? 'هل أنت متأكد من تدوير مفتاح API ورمز الكشف وسر الويب هوك؟ ستتوقف أي خدمات نشطة تستخدم المفاتيح القديمة فورًا.'
          : 'Are you sure you want to rotate your API key, detect token, and webhook secret? Any active services using the old keys will stop working immediately.',
        confirmLabel: isRtl ? 'تدوير المفاتيح' : 'Rotate Keys',
        cancelLabel: isRtl ? 'إلغاء' : 'Cancel',
        variant: 'danger',
        onConfirm: doRotate,
      });
    } else if (window.confirm(isRtl ? 'هل أنت متأكد من تدوير مفاتيح API؟ ستتوقف أي خدمات تستخدم المفاتيح الحالية.' : 'Rotate API Keys? Any active services using old keys will stop working.')) {
      void doRotate();
    }
  };

  const handleRunSimulator = async (e: React.FormEvent) => {
    e.preventDefault();
    if (simLoading || !liveAcknowledged) return;
    if (!settings?.apiKey) {
      if (showToast) showToast('error', isRtl ? 'مفتاح API غير متاح. الحساب قد يكون في انتظار الموافقة.' : 'API Key not available. Account may be pending approval.');
      return;
    }

    let numAmount = Number(testAmount);
    if (useProductOrder && testItems.length > 0) {
      numAmount = Math.round(testItems.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0) * 100) / 100;
    }

    if (!numAmount || isNaN(numAmount) || numAmount <= 0) {
      if (showToast) showToast('error', isRtl ? 'يرجى إدخال مبلغ صحيح بالجنيه المصري أكبر من صفر' : 'Please enter a valid amount greater than 0 EGP');
      return;
    }

    setSimLoading(true);
    setSimResult(null);

    const revealed = await ensureRevealedCredentials();
    const liveApiKey = revealed?.apiKey;
    if (!liveApiKey || liveApiKey.includes('•')) {
      setSimLoading(false);
      return;
    }

    const payload: any = {
      amountEgp: numAmount,
      paymentMethod: testPaymentMethod,
      ...(testPaymentMethod === 'VODAFONE_CASH'
        ? { senderPhone: testSender }
        : { senderHandle: testSender }),
      note: testNote,
      productCategory: testCategory.trim() || undefined,
      items: useProductOrder && testItems.length > 0 ? testItems : undefined,
    };

    const requestBody = JSON.stringify(payload);
    try {
      const attempt = getLiveCheckoutAttempt(localStorage, settings.id, requestBody);
      const res = await fetch(apiUrl('/api/v1/checkout/create'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${liveApiKey}`,
          'Idempotency-Key': attempt.key,
        },
        body: requestBody,
      });

      const data = await res.json();
      if (data.ok) {
        setSimResult(data.checkout);
        try { clearLiveCheckoutAttempt(localStorage, settings.id); } catch { /* Keep the successful result visible; an uncleared attempt can only replay this session. */ }
        if (showToast) showToast('success', isRtl ? 'تم إنشاء جلسة الدفع بنجاح مع تفاصيل المنتجات!' : 'Checkout session created successfully with product order details!');
      } else {
        if (res.status >= 400 && res.status < 500) {
          try { clearLiveCheckoutAttempt(localStorage, settings.id); } catch { /* Ignore storage cleanup failure */ }
        }
        if (showToast) showToast('error', data.error || (isRtl ? 'فشل إنشاء جلسة الدفع' : 'Live checkout failed'));
      }
    } catch (error: any) {
      if (showToast) showToast('error', error.message || (isRtl ? 'فشل إنشاء جلسة الدفع' : 'Failed to create live checkout'));
    } finally {
      setSimLoading(false);
    }
  };

  /* ──────────────── Derived state ──────────────── */
  const apiKey = settings?.apiKey || null;
  const webhookSecret = settings?.webhookSecret || null;
  const webhookUrl = settings?.webhookUrl || null;

  const latestDevice = devices.find((device: any) => !device.revokedAt) || null;
  const detectorOnline = Boolean(latestDevice) && (Date.now() - new Date(latestDevice.lastSeenAt).getTime()) < 10 * 60 * 1000;
  // The app keeps reporting while notification access is revoked, so "online"
  // alone says nothing about whether receipts can actually be detected.
  const detectorListenerOff = Boolean(latestDevice) && latestDevice.listenerEnabled === false;
  const lastDelivery = webhookLogs && webhookLogs.length > 0 ? webhookLogs[0] : null;

  // Arabic counts 1, 2, 3-10 and 11+ differently; "قبل 7 دقيقة" reads wrong.
  const arabicAgo = (count: number, one: string, two: string, few: string, many: string) => {
    if (count === 1) return `قبل ${one}`;
    if (count === 2) return `قبل ${two}`;
    if (count <= 10) return `قبل ${count} ${few}`;
    return `قبل ${count} ${many}`;
  };

  const timeAgo = (value?: string | null): string => {
    if (!value) return '—';
    const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(seconds / 3600);
    const days = Math.floor(seconds / 86400);
    if (seconds < 60) return isRtl ? arabicAgo(seconds, 'ثانية', 'ثانيتين', 'ثوانٍ', 'ثانية') : `${seconds}s ago`;
    if (seconds < 3600) return isRtl ? arabicAgo(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة') : `${minutes}m ago`;
    if (seconds < 86400) return isRtl ? arabicAgo(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة') : `${hours}h ago`;
    return isRtl ? arabicAgo(days, 'يوم', 'يومين', 'أيام', 'يوم') : `${days}d ago`;
  };

  const developerApiOrigin = apiOrigin || window.location.origin;
  const curlSnippet = `# Set NILEPAY_API_KEY on your server. Reuse this key and payload for retries.
curl -X POST ${developerApiOrigin}/api/v1/checkout/create \\
  -H "Authorization: Bearer \${NILEPAY_API_KEY}" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order_4092_attempt_1" \\
  -d '{
    "amountEgp": 150.00,
    "senderHandle": "customer@instapay",
    "note": "Order #4092",
    "returnUrl": "https://your-store.example/payment-return",
    "items": [
      { "name": "Wireless Mechanical Keyboard", "quantity": 1, "unitPrice": 100.00 },
      { "name": "Ergonomic Gaming Mousepad", "quantity": 1, "unitPrice": 50.00 }
    ]
  }'`;

  /* ──────────────── Render helpers ──────────────── */
  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '9px 12px',
    fontSize: '13px',
    borderRadius: '10px',
    border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
    backgroundColor: isDark ? '#0f172a' : '#ffffff',
    color: textPrimary,
    outline: 'none',
    boxSizing: 'border-box',
  };

  const labelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '11.5px',
    fontWeight: 600,
    color: textSecondary,
    marginBottom: '6px',
    textAlign: 'start',
  };

  const pill = (tone: 'ok' | 'warn' | 'off', label: string) => {
    const palette = {
      ok: { fg: isDark ? BRAND.soft : '#047857', bg: isDark ? 'rgba(16,185,129,0.14)' : '#dcfce7', bd: isDark ? 'rgba(16,185,129,0.32)' : '#bbf7d0' },
      warn: { fg: isDark ? '#fbbf24' : '#b45309', bg: isDark ? 'rgba(245,158,11,0.14)' : '#fef3c7', bd: isDark ? 'rgba(245,158,11,0.32)' : '#fde68a' },
      off: { fg: isDark ? '#94a3b8' : '#475569', bg: isDark ? 'rgba(148,163,184,0.12)' : '#f1f5f9', bd: isDark ? 'rgba(148,163,184,0.25)' : '#e2e8f0' },
    }[tone];
    return (
      <span style={{
        display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '2px 8px',
        borderRadius: '999px', fontSize: '10.5px', fontWeight: 700, whiteSpace: 'nowrap',
        color: palette.fg, backgroundColor: palette.bg, border: `1px solid ${palette.bd}`,
      }}>
        <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: palette.fg }} />
        {label}
      </span>
    );
  };

  const sectionHead = (icon: React.ReactNode, iconBackground: string, title: string, description: string, actions?: React.ReactNode) => (
    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: '11px', minWidth: 0 }}>
        <div style={{
          width: '32px', height: '32px', borderRadius: '9px', background: iconBackground,
          display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>{icon}</div>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ fontSize: '15px', fontWeight: 700, color: textPrimary, margin: 0 }}>{title}</h3>
          <p style={{ fontSize: '12.5px', color: textSecondary, margin: '3px 0 0 0', lineHeight: 1.5 }}>{description}</p>
        </div>
      </div>
      {actions ? <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>{actions}</div> : null}
    </div>
  );

  const textLink = (label: string, href: string) => (
    <a href={href} style={{
      display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11.5px',
      fontWeight: 700, color: isDark ? '#7dd3fc' : '#0369a1', textDecoration: 'none',
    }}>
      {label}
      <ArrowRight size={12} style={{ transform: isRtl ? 'scaleX(-1)' : undefined }} />
    </a>
  );

  const setupItem = (opts: { icon: React.ReactNode; title: string; status: React.ReactNode; detail: string; action?: React.ReactNode }) => (
    <div style={{ ...subcard({ padding: '12px 13px' }), display: 'flex', flexDirection: 'column', gap: '7px', minWidth: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
        <span style={{ color: textSecondary, display: 'flex', flexShrink: 0 }}>{opts.icon}</span>
        <span style={{ fontSize: '12.5px', fontWeight: 700, color: textPrimary }}>{opts.title}</span>
        <span style={{ marginInlineStart: 'auto' }}>{opts.status}</span>
      </div>
      <p style={{ fontSize: '11.5px', color: textSecondary, margin: 0, lineHeight: 1.5, overflowWrap: 'anywhere' }}>{opts.detail}</p>
      {opts.action}
    </div>
  );

  const copyButton = (onClick: () => void, copied: boolean, compact = false) => (
    <button
      onClick={onClick}
      title={isRtl ? 'نسخ' : 'Copy'}
      style={{
        padding: compact ? '6px 9px' : '8px 12px',
        borderRadius: '8px',
        border: 'none',
        backgroundColor: copied ? BRAND.green : (isDark ? '#2563eb' : '#3b82f6'),
        color: '#ffffff',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        gap: '4px',
        fontSize: '11px',
        fontWeight: 600,
        flexShrink: 0,
        transition: 'all 0.2s',
      }}
    >
      {copied ? <Check size={13} /> : <Copy size={13} />}
      {compact ? null : <span>{copied ? (isRtl ? 'تم' : 'Done') : (isRtl ? 'نسخ' : 'Copy')}</span>}
    </button>
  );

  const credentialRow = (opts: {
    id: string;
    label: string;
    hint: string;
    value: string | null;
    emptyText: string;
    shown: boolean;
    onToggle: (next: boolean) => void;
    copied: boolean;
    onCopy: () => void;
    icon: React.ReactNode;
    iconBackground: string;
    valueColor: string;
  }) => (
    <div style={{ paddingTop: opts.id === 'api-key' ? 0 : '14px', marginTop: opts.id === 'api-key' ? 0 : '14px', borderTop: opts.id === 'api-key' ? 'none' : (isDark ? '1px solid rgba(51,65,85,0.5)' : '1px solid #e2e8f0') }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
        <span style={{
          width: '22px', height: '22px', borderRadius: '6px', background: opts.iconBackground,
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
        }}>{opts.icon}</span>
        <span style={{ fontSize: '12.5px', fontWeight: 700, color: textPrimary }}>{opts.label}</span>
        <span style={{ fontSize: '11.5px', color: textMuted, fontFamily: "'JetBrains Mono', 'Fira Code', monospace" }}>{opts.hint}</span>
      </div>
      <div style={{ display: 'flex', gap: '6px', alignItems: 'stretch' }}>
        <div dir="ltr" style={{
          flex: 1,
          minWidth: 0,
          ...terminalBg,
          padding: '9px 12px',
          fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
          fontSize: '12px',
          color: opts.value ? opts.valueColor : textMuted,
          overflowX: 'auto',
          display: 'flex',
          alignItems: 'center',
          wordBreak: 'break-all',
        }}>
          {opts.value ? (opts.shown ? opts.value : maskDisplay(opts.value)) : opts.emptyText}
        </div>
        <button
          onClick={() => opts.onToggle(!opts.shown)}
          disabled={!opts.value}
          title={opts.shown ? (isRtl ? 'إخفاء' : 'Hide') : (isRtl ? 'إظهار' : 'Show')}
          style={{
            padding: '8px 10px',
            ...subcard(),
            border: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid #e2e8f0',
            cursor: opts.value ? 'pointer' : 'not-allowed',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: textSecondary,
            borderRadius: '8px',
            opacity: opts.value ? 1 : 0.5,
          }}
        >
          {opts.shown ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
        {copyButton(opts.onCopy, opts.copied)}
      </div>
    </div>
  );

  const maskDisplay = (value: string) => {
    if (value.includes('•')) return value;
    return `${'•'.repeat(20)}${value.slice(-4)}`;
  };

  /* ──────────────── Loading state ──────────────── */
  if (loading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '50vh', gap: '16px' }}>
        <RefreshCw size={32} className="animate-spin" style={{ color: accent }} />
        <p style={{ fontSize: '14px', color: textSecondary, fontWeight: 500 }}>
          {isRtl ? 'جاري تحميل بيانات المطور...' : 'Loading developer portal...'}
        </p>
      </div>
    );
  }

  const apiKeyReady = Boolean(apiKey);
  const webhookReady = Boolean(webhookUrl);

  /* ──────────────── Render ──────────────── */
  return (
    <div className="merchant-page-container" style={{ maxWidth: '1180px', margin: '0 auto', padding: '20px 16px 32px', direction: isRtl ? 'rtl' : 'ltr' }}>
      {/* ─── Header ─── */}
      <div style={{ marginBottom: '18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '11px', minWidth: 0 }}>
          <div style={{
            width: '38px', height: '38px', borderRadius: '11px',
            background: 'linear-gradient(135deg, #2563eb, #06b6d4)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexShrink: 0,
          }}>
            <Code2 size={19} color="white" />
          </div>
          <div style={{ minWidth: 0 }}>
            <h2 style={{ fontSize: '20px', fontWeight: 800, color: textPrimary, margin: 0, letterSpacing: '-0.3px' }}>
              {isRtl ? 'بوابة المطورين' : 'Developer Portal'}
            </h2>
            <p style={{ fontSize: '12.5px', color: textSecondary, margin: '2px 0 0 0' }}>
              {isRtl ? 'المفاتيح، الويب هوك، تطبيق الكاشف، والتوثيق' : 'Keys, webhook, detector app and API reference'}
            </p>
          </div>
        </div>
        <button
          onClick={() => fetchSettings(true)}
          disabled={refreshing}
          style={{
            display: 'flex', alignItems: 'center', gap: '7px', padding: '8px 14px',
            backgroundColor: isDark ? '#1e293b' : '#ffffff',
            border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
            borderRadius: '10px', fontSize: '12.5px', fontWeight: 600,
            cursor: refreshing ? 'wait' : 'pointer', color: textPrimary,
            opacity: refreshing ? 0.7 : 1,
          }}
        >
          <RefreshCw size={14} style={refreshing ? { animation: 'spin 1s linear infinite' } : {}} />
          {refreshing ? (isRtl ? 'جاري التحديث...' : 'Refreshing...') : (isRtl ? 'تحديث' : 'Refresh')}
        </button>
      </div>

      {/* ─── Setup status ─── */}
      <div style={{ ...card({ padding: 'clamp(13px, 2.5vw, 16px)' }), marginBottom: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '11px', flexWrap: 'wrap' }}>
          <Activity size={15} color={accent} />
          <h3 style={{ fontSize: '13px', fontWeight: 700, color: textPrimary, margin: 0 }}>
            {isRtl ? 'حالة الربط' : 'Setup status'}
          </h3>
          <span style={{ fontSize: '11.5px', color: textMuted }}>
            {isRtl ? 'ما يلزم لتشغيل مدفوعات حقيقية، وما هو جاهز الآن.' : 'What live payments need, and what is already in place.'}
          </span>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: '9px' }}>
          {setupItem({
            icon: <Key size={13} />,
            title: isRtl ? 'مفتاح API' : 'API key',
            status: apiKeyReady ? pill('ok', isRtl ? 'نشط' : 'Active') : pill('warn', isRtl ? 'غير متاح' : 'Not issued'),
            detail: apiKeyReady
              ? (isRtl ? 'جاهز لاستخدامه من الخادم فقط.' : 'Ready. Use it from your server only.')
              : (isRtl ? 'يظهر بعد اعتماد الحساب.' : 'Appears once your account is approved.'),
            action: apiKeyReady ? undefined : textLink(isRtl ? 'التفاصيل' : 'Details', '#credentials'),
          })}
          {setupItem({
            icon: <Webhook size={13} />,
            title: isRtl ? 'الويب هوك' : 'Webhook',
            status: webhookReady
              ? (lastDelivery && !lastDelivery.isSuccess ? pill('warn', isRtl ? 'آخر تسليم فشل' : 'Last delivery failed') : pill('ok', isRtl ? 'مضبوط' : 'Configured'))
              : pill('warn', isRtl ? 'غير مضبوط' : 'Not set'),
            detail: webhookReady
              ? (lastDelivery
                ? (isRtl
                  ? `آخر تسليم ${lastDelivery.isSuccess ? 'نجح' : 'فشل'} ${timeAgo(lastDelivery.createdAt)}`
                  : `Last delivery ${lastDelivery.isSuccess ? 'succeeded' : 'failed'} ${timeAgo(lastDelivery.createdAt)}`)
                : (isRtl ? 'لم يُرسل أي حدث بعد.' : 'No event delivered yet.'))
              : (isRtl ? 'لا يوجد رابط مستقبِل محفوظ.' : 'No receiver URL saved yet.'),
            action: webhookReady ? undefined : textLink(isRtl ? 'اضبط الويب هوك' : 'Set up webhook', '#settings/webhooks'),
          })}
          {setupItem({
            icon: <Smartphone size={13} />,
            title: isRtl ? 'جهاز الكاشف' : 'Detector',
            status: detectorListenerOff
              ? pill('warn', isRtl ? 'إشعارات مغلقة' : 'Notifications off')
              : detectorOnline ? pill('ok', isRtl ? 'متصل' : 'Connected') : pill('off', isRtl ? 'غير متصل' : 'Not connected'),
            detail: latestDevice
              ? `${latestDevice.name || latestDevice.deviceId} · ${timeAgo(latestDevice.lastSeenAt)}`
              : (isRtl ? 'لم يتم تسجيل هاتف بعد.' : 'No phone enrolled yet.'),
            action: textLink(isRtl ? 'تطبيق الكاشف' : 'Detector app', '#detector-app'),
          })}
          {setupItem({
            icon: <Zap size={13} />,
            title: isRtl ? 'اختبار حقيقي' : 'Live test',
            status: apiKeyReady ? pill('ok', isRtl ? 'جاهز' : 'Ready') : pill('off', isRtl ? 'بانتظار المفتاح' : 'Needs a key'),
            detail: isRtl ? 'إنشاء جلسة دفع تجريبية من هنا.' : 'Create a real checkout session below.',
            action: textLink(isRtl ? 'جرّب الآن' : 'Test now', '#live-test'),
          })}
        </div>
      </div>

      {/* ─── API credentials ─── */}
      <div id="credentials" style={{ ...card(), marginBottom: '16px', scrollMarginTop: '80px' }}>
        {sectionHead(
          <Key size={16} color="white" />,
          'linear-gradient(135deg, #2563eb, #3b82f6)',
          isRtl ? 'بيانات الاعتماد' : 'API credentials',
          isRtl ? 'للخادم فقط. لا تضعها في المتصفح أو تطبيق الهاتف.' : 'Server-side only. Never ship these in browser or mobile code.',
          <button
            onClick={handleRotateKeys}
            disabled={!apiKeyReady}
            title={!apiKeyReady ? (isRtl ? 'المفاتيح غير مفعّلة حتى موافقة الإدارة' : 'Keys will be generated once approved by admin') : undefined}
            style={{
              display: 'flex', alignItems: 'center', gap: '6px', padding: '7px 12px',
              backgroundColor: isDark ? 'rgba(239,68,68,0.12)' : '#fef2f2',
              border: isDark ? '1px solid rgba(239,68,68,0.3)' : '1px solid #fecaca',
              borderRadius: '9px', fontSize: '12px', fontWeight: 700,
              cursor: !apiKeyReady ? 'not-allowed' : 'pointer',
              opacity: !apiKeyReady ? 0.5 : 1,
              color: isDark ? '#f87171' : '#dc2626',
            }}
          >
            <RotateCcw size={13} />
            {isRtl ? 'تدوير المفاتيح' : 'Rotate keys'}
          </button>,
        )}

        {!apiKeyReady && (
          <div style={{
            display: 'flex', alignItems: 'flex-start', gap: '10px', padding: '12px 14px', marginBottom: '14px',
            borderRadius: '10px',
            backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#fef3c7',
            border: isDark ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid #fde68a',
            color: isDark ? '#fbbf24' : '#b45309', fontSize: '12.5px', fontWeight: 600, lineHeight: 1.55,
          }}>
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
            <span>
              {isRtl
                ? 'حسابك في وضع المعاينة بانتظار اعتماد الإدارة. يمكنك تصفح البوابة والتوثيق، وسيتم توليد مفتاح API وسر الويب هوك تلقائياً فور الاعتماد.'
                : 'Your account is in preview mode pending admin approval. You can browse the portal and documentation; your API key and webhook secret are generated automatically on approval.'}
            </span>
          </div>
        )}

        {credentialRow({
          id: 'api-key',
          label: isRtl ? 'مفتاح API الحي' : 'Live API key',
          hint: 'Authorization: Bearer <KEY>',
          value: apiKey,
          emptyText: isRtl ? 'لم يُنشأ بعد' : 'Not created yet',
          shown: showApiKey,
          onToggle: (next) => {
            if (next) {
              void ensureRevealedCredentials().then((creds) => { if (creds?.apiKey) setShowApiKey(true); });
            } else {
              setShowApiKey(false);
            }
          },
          copied: copiedKey,
          onCopy: () => { void ensureRevealedCredentials().then((creds) => { if (creds?.apiKey) handleCopy(creds.apiKey, 'key'); }); },
          icon: <Key size={12} color="white" />,
          iconBackground: 'linear-gradient(135deg, #2563eb, #3b82f6)',
          valueColor: '#4ade80',
        })}

        {credentialRow({
          id: 'webhook-secret',
          label: isRtl ? 'سر توقيع الويب هوك' : 'Webhook signing secret',
          hint: 'X-Instapay-Signature',
          value: webhookSecret,
          emptyText: isRtl ? 'لم يُنشأ بعد' : 'Not created yet',
          shown: showWebhookSecret,
          onToggle: (next) => {
            if (next) {
              void ensureRevealedCredentials().then((creds) => { if (creds?.webhookSecret) setShowWebhookSecret(true); });
            } else {
              setShowWebhookSecret(false);
            }
          },
          copied: copiedSecret,
          onCopy: () => { void ensureRevealedCredentials().then((creds) => { if (creds?.webhookSecret) handleCopy(creds.webhookSecret, 'secret'); }); },
          icon: <Lock size={12} color="white" />,
          iconBackground: 'linear-gradient(135deg, #d97706, #f59e0b)',
          valueColor: '#fbbf24',
        })}
      </div>

      {/* ─── Webhook endpoint ─── */}
      <div id="webhook" style={{ ...card(), marginBottom: '16px', scrollMarginTop: '80px' }}>
        {sectionHead(
          <Webhook size={16} color="white" />,
          'linear-gradient(135deg, #0ea5e9, #06b6d4)',
          isRtl ? 'رابط الويب هوك' : 'Webhook endpoint',
          isRtl ? 'إلى أين نرسل الأحداث الموقعة، وهل وصل آخر حدث.' : 'Where signed payment events are sent, and whether the last one arrived.',
          webhookReady
            ? <a href="#settings/webhooks" style={{
                padding: '7px 12px', borderRadius: '9px', fontSize: '12px', fontWeight: 700, textDecoration: 'none',
                color: textPrimary, backgroundColor: isDark ? '#1e293b' : '#ffffff',
                border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
              }}>{isRtl ? 'تغيير الرابط' : 'Change URL'}</a>
            : undefined,
        )}

        {webhookReady ? (
          <>
            <div style={{ display: 'flex', gap: '6px', alignItems: 'stretch' }}>
              <div style={{
                flex: 1, minWidth: 0, ...terminalBg, padding: '9px 12px',
                fontFamily: "'JetBrains Mono', 'Fira Code', monospace", fontSize: '12px',
                color: isDark ? '#e2e8f0' : '#cbd5e1', display: 'flex', alignItems: 'center',
                overflowX: 'auto', wordBreak: 'break-all',
              }}>
                {webhookUrl}
              </div>
              {copyButton(() => handleCopyValue(webhookUrl, 'webhook-url'), copiedValue === 'webhook-url')}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', flexWrap: 'wrap' }}>
              {lastDelivery ? (
                lastDelivery.isSuccess
                  ? pill('ok', isRtl ? 'آخر تسليم نجح' : 'Last delivery succeeded')
                  : pill('warn', isRtl ? 'آخر تسليم فشل' : 'Last delivery failed')
              ) : pill('off', isRtl ? 'لا تسليمات بعد' : 'No deliveries yet')}
              <span style={{ fontSize: '11.5px', color: textSecondary }}>
                {lastDelivery
                  ? `${lastDelivery.event}${lastDelivery.statusCode ? ` · HTTP ${lastDelivery.statusCode}` : ''} · ${timeAgo(lastDelivery.createdAt)}`
                  : (isRtl ? 'سيظهر هنا أول حدث يُرسل بعد أول عملية دفع.' : 'The first event appears here after the first payment.')}
              </span>
            </div>
          </>
        ) : (
          <div style={{
            ...subcard({ padding: '14px' }),
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap',
          }}>
            <div style={{ minWidth: 0 }}>
              <p style={{ fontSize: '12.5px', fontWeight: 700, color: textPrimary, margin: '0 0 3px 0' }}>
                {isRtl ? 'لا يوجد رابط مستقبِل محفوظ' : 'No receiver URL saved'}
              </p>
              <p style={{ fontSize: '12px', color: textSecondary, margin: 0, lineHeight: 1.5 }}>
                {isRtl ? 'أضف رابط HTTPS عاماً لخادمك حتى تصلك إشعارات الدفع.' : 'Add a public HTTPS URL on your server so payment events reach you.'}
              </p>
            </div>
            <a href="#settings/webhooks" style={{
              padding: '8px 14px', borderRadius: '9px', fontSize: '12px', fontWeight: 700, textDecoration: 'none',
              backgroundColor: '#0284c7', color: '#ffffff', whiteSpace: 'nowrap',
            }}>{isRtl ? 'ضبط الويب هوك' : 'Set up webhook'}</a>
          </div>
        )}
      </div>

      {/* ─── Detector app ─── */}
      <div id="detector-app" style={{ ...card(), marginBottom: '16px', scrollMarginTop: '80px' }}>
        {sectionHead(
          <Smartphone size={16} color="white" />,
          'linear-gradient(135deg, #8b5cf6, #6366f1)',
          isRtl ? 'تطبيق الكاشف' : 'Detector app',
          isRtl ? 'تطبيق أندرويد يقرأ إشعارات إنستاباي وفودافون كاش ويرسلها لنا.' : 'The Android app that reads InstaPay and Vodafone Cash notifications and reports them here.',
        )}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', minWidth: 0 }}>
            {latestDevice ? (
              <>
                {detectorListenerOff
                  ? pill('warn', isRtl ? 'متصل بدون إذن الإشعارات' : 'Online, notifications off')
                  : detectorOnline ? pill('ok', isRtl ? 'متصل' : 'Connected') : pill('off', isRtl ? 'غير متصل' : 'Offline')}
                <span style={{ fontSize: '12.5px', color: textPrimary, fontWeight: 600 }}>
                  {latestDevice.name || latestDevice.deviceId}
                </span>
                <span style={{ fontSize: '11.5px', color: textSecondary }}>
                  {isRtl ? 'آخر ظهور' : 'Last seen'} {timeAgo(latestDevice.lastSeenAt)}
                  {latestDevice.appVersion ? ` · v${latestDevice.appVersion}` : ''}
                </span>
              </>
            ) : (
              <>
                {pill('warn', isRtl ? 'لم يُسجَّل هاتف' : 'No phone enrolled')}
                <span style={{ fontSize: '12px', color: textSecondary }}>
                  {isRtl ? 'ثبّت التطبيق على هاتف يستقبل إشعارات الدفع.' : 'Install the app on the phone that receives your payment notifications.'}
                </span>
              </>
            )}
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <a
              href="/releases/nilepay-merchant.apk"
              download="NilePay-Merchant.apk"
              style={{
                display: 'inline-flex', alignItems: 'center', gap: '7px', padding: '8px 14px',
                borderRadius: '9px', fontSize: '12px', fontWeight: 700, textDecoration: 'none',
                background: 'linear-gradient(135deg, #2563eb, #4f46e5)', color: '#ffffff', whiteSpace: 'nowrap',
              }}
            >
              <Download size={14} />
              {isRtl ? 'تحميل APK' : 'Download APK'}
            </a>
            <a href="#detector/" style={{
              display: 'inline-flex', alignItems: 'center', gap: '7px', padding: '8px 14px',
              borderRadius: '9px', fontSize: '12px', fontWeight: 700, textDecoration: 'none',
              color: textPrimary, backgroundColor: isDark ? '#1e293b' : '#ffffff',
              border: isDark ? '1px solid #334155' : '1px solid #cbd5e1', whiteSpace: 'nowrap',
            }}>
              {isRtl ? 'حالة الكاشف' : 'Detector health'}
            </a>
          </div>
        </div>
      </div>

      {/* ─── Live checkout test ─── */}
      <div id="live-test" style={{ ...card(), marginBottom: '16px', scrollMarginTop: '80px' }}>
        {sectionHead(
          <Zap size={16} color="white" />,
          `linear-gradient(135deg, ${BRAND.green}, #059669)`,
          isRtl ? 'اختبار جلسة دفع حقيقية' : 'Test a live checkout',
          isRtl ? 'ينشئ جلسة حقيقية ويحجز حصة من خطتك. لا يحاكي تحويلاً بنكياً ولا يفعّل التجربة.' : 'Creates a real pending session and reserves plan quota. It does not simulate a bank payment or activate your trial.',
        )}

        <form onSubmit={handleRunSimulator}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: '12px', marginBottom: '12px' }}>
            <div>
              <label style={labelStyle}>{isRtl ? 'المبلغ (ج.م)' : 'Amount (EGP)'}</label>
              <input
                type="number"
                step="0.01"
                value={testAmount}
                onChange={(e) => setTestAmount(e.target.value)}
                style={{ ...inputStyle, fontWeight: 600, fontFamily: "'JetBrains Mono', 'Fira Code', monospace" }}
              />
            </div>
            <div>
              <label style={labelStyle}>
                {testPaymentMethod === 'VODAFONE_CASH'
                  ? (isRtl ? 'محفظة المرسل' : 'Sender wallet')
                  : (isRtl ? 'معرّف إنستاباي للمرسل' : 'Sender InstaPay handle')}
              </label>
              <input type="text" value={testSender} onChange={(e) => setTestSender(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>{isRtl ? 'ملاحظة / مرجع' : 'Note / reference'}</label>
              <input type="text" value={testNote} onChange={(e) => setTestNote(e.target.value)} style={inputStyle} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>{isRtl ? 'طريقة الدفع' : 'Payment method'}</label>
              <div style={{ display: 'flex', gap: '6px' }}>
                {(['INSTAPAY', 'VODAFONE_CASH'] as const).map((method) => {
                  const active = testPaymentMethod === method;
                  return (
                    <button
                      key={method}
                      type="button"
                      onClick={() => {
                        setTestPaymentMethod(method);
                        setTestSender(method === 'VODAFONE_CASH' ? '01062090731' : 'customer@instapay');
                      }}
                      style={{
                        flex: '0 1 220px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                        padding: '8px 14px', fontSize: '12px', fontWeight: 600, borderRadius: '10px', cursor: 'pointer',
                        border: active ? '1px solid #38bdf8' : (isDark ? '1px solid #334155' : '1px solid #cbd5e1'),
                        backgroundColor: active ? (isDark ? 'rgba(56, 189, 248, 0.14)' : '#eff6ff') : (isDark ? '#0f172a' : '#ffffff'),
                        color: textPrimary,
                      }}
                    >
                      <PaymentMethodLogo method={method} size={16} showLabel isRtl={isRtl} />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Product items stay available but out of the way */}
          <details style={{
            ...subcard({ padding: '10px 13px' }),
            marginBottom: '12px',
          }}>
            <summary style={{ cursor: 'pointer', fontSize: '12.5px', fontWeight: 600, color: textPrimary }}>
              {isRtl ? 'تفاصيل المنتجات والفئة' : 'Product items and category'}
              <span style={{ color: textMuted, fontWeight: 500 }}>
                {' — '}
                {useProductOrder
                  ? (isRtl
                    ? `مضمّنة: ${testItems.length} منتج بمجموع ${formatMoney(testItems.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0), isRtl)}`
                    : `included: ${testItems.length} items · ${formatMoney(testItems.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0), isRtl)}`)
                  : (isRtl ? 'غير مضمّنة' : 'not included')}
              </span>
            </summary>
            <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div>
                <label htmlFor="simulator-product-category" style={labelStyle}>
                  {isRtl ? 'فئة المنتج (اختياري)' : 'Product category (optional)'}
                </label>
                <input
                  id="simulator-product-category"
                  type="text"
                  maxLength={100}
                  value={testCategory}
                  onChange={event => setTestCategory(event.target.value)}
                  placeholder={isRtl ? 'مثال: إلكترونيات، ملابس، خدمات' : 'e.g. Electronics, clothing, services'}
                  style={inputStyle}
                />
              </div>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '12.5px', fontWeight: 600, color: textPrimary, margin: 0 }}>
                <input
                  type="checkbox"
                  checked={useProductOrder}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setUseProductOrder(checked);
                    if (checked && testItems.length > 0) {
                      const sum = testItems.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0);
                      setTestAmount(sum.toFixed(2));
                    }
                  }}
                  style={{ cursor: 'pointer', accentColor: '#2563eb' }}
                />
                <ShoppingBag size={14} color="#0284c7" />
                <span>{isRtl ? 'تضمين المنتجات والكميات والأسعار' : 'Include items, quantities and prices'}</span>
              </label>

              {useProductOrder && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
                  {testItems.map((item, idx) => (
                    <div
                      key={idx}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(0, 1fr) 62px 82px 28px',
                        gap: '6px',
                        alignItems: 'center',
                        backgroundColor: isDark ? '#0f172a' : '#ffffff',
                        padding: '6px 8px',
                        borderRadius: '8px',
                        border: isDark ? '1px solid #334155' : '1px solid #e2e8f0',
                      }}
                    >
                      <input
                        type="text"
                        placeholder={isRtl ? 'اسم المنتج' : 'Item name'}
                        value={item.name}
                        onChange={(e) => {
                          const updated = [...testItems];
                          updated[idx] = { ...updated[idx], name: e.target.value };
                          setTestItems(updated);
                        }}
                        style={{ ...inputStyle, padding: '5px 7px', fontSize: '11.5px', backgroundColor: 'transparent', border: isDark ? '1px solid #334155' : '1px solid #cbd5e1' }}
                      />
                      <input
                        type="number"
                        min="1"
                        placeholder="Qty"
                        value={item.quantity}
                        onChange={(e) => {
                          const qty = Math.max(1, parseInt(e.target.value) || 1);
                          const updated = [...testItems];
                          updated[idx] = { ...updated[idx], quantity: qty };
                          setTestItems(updated);
                          const sum = updated.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0);
                          setTestAmount(sum.toFixed(2));
                        }}
                        style={{ ...inputStyle, padding: '5px 4px', fontSize: '11.5px', textAlign: 'center', backgroundColor: 'transparent', border: isDark ? '1px solid #334155' : '1px solid #cbd5e1' }}
                      />
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="Price"
                        value={item.unitPrice}
                        onChange={(e) => {
                          const price = Math.max(0, parseFloat(e.target.value) || 0);
                          const updated = [...testItems];
                          updated[idx] = { ...updated[idx], unitPrice: price };
                          setTestItems(updated);
                          const sum = updated.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0);
                          setTestAmount(sum.toFixed(2));
                        }}
                        style={{ ...inputStyle, padding: '5px 4px', fontSize: '11.5px', textAlign: 'center', backgroundColor: 'transparent', border: isDark ? '1px solid #334155' : '1px solid #cbd5e1' }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (testItems.length <= 1) return;
                          const updated = testItems.filter((_, i) => i !== idx);
                          setTestItems(updated);
                          const sum = updated.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0);
                          setTestAmount(sum.toFixed(2));
                        }}
                        disabled={testItems.length <= 1}
                        style={{
                          border: 'none', background: 'transparent', padding: '2px',
                          color: testItems.length <= 1 ? textMuted : '#ef4444',
                          cursor: testItems.length <= 1 ? 'not-allowed' : 'pointer',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}
                        title={isRtl ? 'حذف' : 'Remove'}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => {
                        const updated = [...testItems, { name: `Product #${testItems.length + 1}`, quantity: 1, unitPrice: 50 }];
                        setTestItems(updated);
                        const sum = updated.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0);
                        setTestAmount(sum.toFixed(2));
                      }}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '5px 9px',
                        borderRadius: '7px', backgroundColor: '#2563eb', color: 'white', border: 'none',
                        fontSize: '11px', fontWeight: 600, cursor: 'pointer',
                      }}
                    >
                      <Plus size={12} />
                      {isRtl ? 'إضافة منتج' : 'Add item'}
                    </button>
                    <span style={{ fontSize: '11.5px', color: textSecondary }}>
                      {isRtl ? 'المجموع المحسوب:' : 'Calculated total:'}{' '}
                      <strong style={{ color: BRAND.accent, fontFamily: 'monospace' }}>
                        {formatMoney(testItems.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0), isRtl)}
                      </strong>
                    </span>
                  </div>
                </div>
              )}

              <div style={{ borderTop: isDark ? '1px solid rgba(51,65,85,0.5)' : '1px solid #e2e8f0', paddingTop: '10px' }}>
                <p style={{ fontSize: '11.5px', color: textSecondary, margin: '0 0 6px 0', lineHeight: 1.55 }}>
                  {isRtl
                    ? 'عند انقطاع الاتصال تبقى المحاولة محفوظة على هذا الجهاز. أعد نفس البيانات، أو راجع المعاملات قبل بدء محاولة جديدة.'
                    : 'If the connection fails, this device keeps the saved attempt. Retry the same details, or check Transactions before starting another one.'}
                </p>
                <button
                  type="button"
                  disabled={simLoading}
                  onClick={() => {
                    if (window.confirm(isRtl ? 'هل راجعت المعاملات؟ قد تكون المحاولة السابقة قد نجحت. مسح المحاولة المحفوظة يسمح بإنشاء جلسة جديدة.' : 'Have you checked Transactions? The previous request may have succeeded. Resetting permits a new live session.')) {
                      try { clearLiveCheckoutAttempt(localStorage, settings?.id); } catch { showToast?.('error', 'Could not clear saved attempt.'); }
                    }
                  }}
                  style={{
                    background: 'transparent', border: isDark ? '1px solid #475569' : '1px solid #cbd5e1',
                    color: textSecondary, borderRadius: 8, padding: '6px 10px', fontSize: '11.5px', fontWeight: 600, cursor: 'pointer',
                  }}
                >
                  {isRtl ? 'مسح المحاولة بعد المراجعة' : 'Reset saved attempt after review'}
                </button>
              </div>
            </div>
          </details>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '9px', marginBottom: '12px', color: textPrimary, fontSize: '12px', lineHeight: 1.55 }}>
            <input type="checkbox" checked={liveAcknowledged} onChange={e => setLiveAcknowledged(e.target.checked)} style={{ width: 16, minWidth: 16, marginTop: 2 }} />
            <span>{isRtl ? 'أفهم أن هذه جلسة حقيقية وقد تستهلك حصة خطتي.' : 'I understand this creates a real session and may consume my plan allowance.'}</span>
          </label>

          <button
            type="submit"
            disabled={simLoading || !liveAcknowledged}
            style={{
              width: '100%', padding: '11px 20px',
              background: simLoading ? (isDark ? '#1e293b' : '#94a3b8') : `linear-gradient(135deg, ${BRAND.green}, #059669)`,
              color: 'white', fontSize: '13.5px', fontWeight: 700, borderRadius: '11px', border: 'none',
              cursor: simLoading ? 'wait' : (liveAcknowledged ? 'pointer' : 'not-allowed'),
              opacity: !liveAcknowledged && !simLoading ? 0.6 : 1,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
            }}
          >
            {simLoading ? (
              <>
                <RefreshCw size={15} style={{ animation: 'spin 1s linear infinite' }} />
                {isRtl ? 'جاري الإنشاء...' : 'Creating...'}
              </>
            ) : (
              <>
                <Zap size={15} />
                {isRtl ? 'إنشاء جلسة دفع حقيقية' : 'Create live checkout'}
              </>
            )}
          </button>
        </form>

        {simResult && (
          <div style={{
            marginTop: '14px', padding: '13px 14px',
            backgroundColor: isDark ? 'rgba(16,185,129,0.1)' : '#f0fdf4',
            border: isDark ? '1px solid rgba(16,185,129,0.25)' : '1px solid #bbf7d0',
            borderRadius: '12px',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '9px', flexWrap: 'wrap', gap: '8px' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12.5px', fontWeight: 700, color: isDark ? BRAND.soft : '#166534' }}>
                <CheckCircle2 size={15} />
                {isRtl ? 'تم إنشاء الجلسة' : 'Checkout created'}
              </span>
              <a
                href={simResult.checkoutUrl}
                target="_blank"
                rel="noreferrer"
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '11.5px',
                  color: isDark ? '#38bdf8' : '#2563eb', fontWeight: 700, textDecoration: 'none',
                  padding: '4px 10px', borderRadius: '7px',
                  backgroundColor: isDark ? 'rgba(56,189,248,0.1)' : '#eff6ff',
                }}
              >
                {isRtl ? 'فتح صفحة الدفع' : 'Open checkout'} <ArrowRight size={12} style={{ transform: isRtl ? 'scaleX(-1)' : undefined }} />
              </a>
            </div>
            <div style={{
              ...terminalBg, padding: '9px 12px', fontSize: '11.5px',
              fontFamily: "'JetBrains Mono', 'Fira Code', monospace", color: '#94a3b8', overflowX: 'auto',
            }}>
              <span style={{ color: '#64748b' }}>session:</span>{' '}
              <span style={{ color: '#4ade80' }}>{simResult.sessionId}</span>
              {simResult.productCategory && <><br /><span style={{ color: '#64748b' }}>{isRtl ? 'الفئة:' : 'category:'}</span>{' '}<span style={{ color: '#cbd5e1' }}>{simResult.productCategory}</span></>}
              {simResult.items && simResult.items.length > 0 && (
                <>
                  <br />
                  <span style={{ color: '#64748b' }}>{isRtl ? 'المنتجات:' : 'items:'}</span>{' '}
                  <span style={{ color: '#fbbf24' }}>
                    {simResult.items.map((it: any) => `${it.name} (×${it.quantity})`).join(' + ')}
                  </span>
                </>
              )}
              <br />
              <span style={{ color: '#64748b' }}>url:</span>{' '}
              <span style={{ color: '#38bdf8' }}>{simResult.checkoutUrl}</span>
            </div>
          </div>
        )}
      </div>

      {/* ─── Quick start ─── */}
      <div id="quickstart" style={{ ...card(), marginBottom: '16px', scrollMarginTop: '80px' }}>
        {sectionHead(
          <Terminal size={16} color="white" />,
          'linear-gradient(135deg, #8b5cf6, #a78bfa)',
          isRtl ? 'أول طلب' : 'First request',
          isRtl ? 'طلب واحد من خادمك ينشئ جلسة دفع. احتفظ بمفتاح Idempotency-Key لإعادة المحاولة.' : 'One request from your server creates a checkout. Keep the Idempotency-Key for retries.',
          <button
            onClick={() => handleCopy(curlSnippet, 'snippet')}
            style={{
              display: 'flex', alignItems: 'center', gap: '5px', padding: '7px 12px',
              borderRadius: '9px', border: 'none',
              backgroundColor: isDark ? 'rgba(139,92,246,0.12)' : '#f5f3ff',
              color: isDark ? '#a78bfa' : '#7c3aed', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
            }}
          >
            {copiedSnippet ? <Check size={13} /> : <Clipboard size={13} />}
            {copiedSnippet ? (isRtl ? 'تم' : 'Copied') : (isRtl ? 'نسخ' : 'Copy')}
          </button>,
        )}

        <div style={{ ...terminalBg, overflow: 'hidden' }}>
          <div style={{
            display: 'flex', alignItems: 'center', gap: '8px', padding: '7px 12px',
            borderBottom: isDark ? '1px solid #1e293b' : '1px solid rgba(255,255,255,0.05)',
            backgroundColor: isDark ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.15)',
          }}>
            <Globe size={11} color="#64748b" />
            <span style={{ fontSize: '10.5px', color: '#64748b', fontFamily: "'JetBrains Mono', monospace" }} dir="ltr">
              checkout-create.sh
            </span>
          </div>
          <pre style={{
            padding: '12px 14px', fontSize: '11px', color: '#cbd5e1',
            fontFamily: "'JetBrains Mono', 'Fira Code', monospace", margin: 0,
            overflowX: 'auto', lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-all',
          }} dir="ltr">
            {curlSnippet}
          </pre>
        </div>

        <details style={{ marginTop: '12px', ...subcard({ padding: '10px 13px' }) }}>
          <summary style={{ cursor: 'pointer', fontSize: '12.5px', fontWeight: 600, color: textPrimary }}>
            {isRtl ? 'كل نقاط النهاية' : 'All endpoints'}
          </summary>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '11px' }}>
            {[
              { method: 'POST', path: '/api/v1/checkout/create', desc: isRtl ? 'إنشاء جلسة دفع' : 'Create checkout session' },
              { method: 'GET', path: '/api/v1/checkout/status', desc: isRtl ? 'حالة الجلسة عبر sessionId' : 'Check session status by sessionId' },
              { method: 'GET', path: '/api/v1/checkout/snippets', desc: isRtl ? 'توليد أمثلة الشيفرة' : 'Code snippets generator' },
              { method: 'POST', path: 'Merchant Webhook', desc: isRtl ? 'حدث موقّع HMAC-SHA256' : 'Signed HMAC-SHA256 event' },
            ].map((ep, i) => (
              <div
                key={i}
                style={{
                  ...subcard({ padding: '7px 11px' }),
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  gap: '8px', flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minWidth: 0 }}>
                  <span style={{
                    fontSize: '9.5px', fontWeight: 800, padding: '2px 6px', borderRadius: '5px',
                    fontFamily: "'JetBrains Mono', monospace",
                    backgroundColor: ep.method === 'POST'
                      ? (isDark ? 'rgba(16,185,129,0.15)' : '#d1fae5')
                      : (isDark ? 'rgba(56,189,248,0.15)' : '#dbeafe'),
                    color: ep.method === 'POST'
                      ? (isDark ? BRAND.soft : '#059669')
                      : (isDark ? '#38bdf8' : '#2563eb'),
                  }}>
                    {ep.method}
                  </span>
                  <span style={{ fontSize: '11.5px', fontWeight: 600, color: textPrimary, fontFamily: "'JetBrains Mono', monospace", overflowWrap: 'anywhere' }} dir="ltr">
                    {ep.path}
                  </span>
                  {copyButton(() => handleCopyValue(ep.path, `endpoint-${i}`), copiedValue === `endpoint-${i}`, true)}
                </div>
                <span style={{ fontSize: '10.5px', color: textMuted }}>{ep.desc}</span>
              </div>
            ))}
          </div>
        </details>
      </div>

      {/* ─── API reference ─── */}
      <div id="docs" style={{ scrollMarginTop: '80px' }}>
        <DocumentationSection
          apiKey={settings?.apiKey}
          webhookSecret={settings?.webhookSecret}
          onRequireRealKeys={async () => {
            const creds = await ensureRevealedCredentials();
            return Boolean(creds?.apiKey && !creds.apiKey.includes('•'));
          }}
          showToast={showToast}
        />
      </div>
    </div>
  );
}
