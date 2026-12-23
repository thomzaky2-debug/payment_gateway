import { getLiveCheckoutAttempt, clearLiveCheckoutAttempt } from '../utils/liveCheckoutAttempt';
import React, { useState, useEffect, useCallback } from 'react';
import {
  Key, Copy, Eye, EyeOff, CheckCircle2, Play, ExternalLink,
  RefreshCw, Terminal, Code2, Shield, Zap, BookOpen, Hash,
  ArrowRight, Lock, Unlock, RotateCcw, Braces, Check, Clipboard,
  FileCode2, Globe, ChevronRight, AlertTriangle, ShoppingBag, Plus, Trash2
} from 'lucide-react';
import { apiOrigin, apiUrl, settingsApi } from '../services/api';
import { useTheme } from '../context/ThemeContext';
import { useLanguage } from '../context/LanguageContext';
import { DocumentationSection } from '../components/DocumentationSection';
import { PaymentMethodLogo } from '../components/PaymentMethodLogo';

interface DevelopersPageProps {
  showToast?: (type: 'success' | 'error' | 'warning' | 'info', message: string) => void;
  showConfirm?: (action: any) => void;
}

export function DevelopersPage({ showToast, showConfirm }: DevelopersPageProps) {
  const { isDark } = useTheme();
  const { lang, isRtl } = useLanguage();

  const [showApiKey, setShowApiKey] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Simulator state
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

  const card = (extra?: React.CSSProperties): React.CSSProperties => {
    const { padding, borderRadius, ...rest } = extra || {};
    return {
      backgroundColor: isDark ? '#111827' : '#ffffff',
      borderRadius: borderRadius || '16px',
      border: isDark ? '1px solid rgba(51, 65, 85, 0.5)' : '1px solid #e2e8f0',
      boxShadow: isDark
        ? '0 10px 25px -5px rgba(0,0,0,0.45), 0 8px 10px -6px rgba(0,0,0,0.3)'
        : '0 4px 16px rgba(0,0,0,0.06)',
      padding: padding || 'clamp(12px, 3.5vw, 22px)',
      transition: 'all 0.3s ease',
      ...rest,
    };
  };

  const subcard = (extra?: React.CSSProperties): React.CSSProperties => ({
    backgroundColor: isDark ? '#162033' : '#f8fafc',
    borderRadius: '14px',
    border: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid #e2e8f0',
    ...extra,
  });

  const terminalBg: React.CSSProperties = {
    backgroundColor: isDark ? '#070b14' : '#0f172a',
    borderRadius: '12px',
    border: isDark ? '1px solid #1e293b' : 'none',
  };

  /* ──────────────── Data fetching ──────────────── */
  const fetchSettings = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const data = await settingsApi.get();
      if (data.ok) {
        setSettings(data.settings);
      }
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

  const handleCopy = (text: string, type: 'key' | 'secret' | 'snippet') => {
    navigator.clipboard.writeText(text);
    if (type === 'key') { setCopiedKey(true); setTimeout(() => setCopiedKey(false), 2000); }
    else if (type === 'secret') { setCopiedSecret(true); setTimeout(() => setCopiedSecret(false), 2000); }
    else { setCopiedSnippet(true); setTimeout(() => setCopiedSnippet(false), 2000); }
    if (showToast) showToast('success', isRtl ? 'تم النسخ' : 'Copied to clipboard');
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

  const apiKey = settings?.apiKey || (isRtl ? 'في انتظار موافقة الحساب...' : 'Waiting for account approval...');
  const webhookSecret = settings?.webhookSecret || (isRtl ? 'في انتظار موافقة الحساب...' : 'Waiting for account approval...');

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

  /* ──────────────── Shared secret/key field component ──────────────── */
  const SecretField = ({
    label,
    sublabel,
    value,
    show,
    setShow,
    copied: isCopied,
    onCopy,
    icon,
    iconBg,
    iconColor,
    valueColor,
  }: {
    label: string;
    sublabel: string;
    value: string;
    show: boolean;
    setShow: (v: boolean) => void;
    copied: boolean;
    onCopy: () => void;
    icon: React.ReactNode;
    iconBg: string;
    iconColor: string;
    valueColor: string;
  }) => (
    <div style={{ ...card({ padding: 'clamp(12px, 3.5vw, 20px)', marginBottom: '16px' }) }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{
            width: '36px', height: '36px', borderRadius: '10px',
            background: iconBg,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: `0 4px 12px ${iconColor}30`,
            flexShrink: 0,
          }}>
            {icon}
          </div>
          <div>
            <h3 style={{ fontSize: '14px', fontWeight: 700, color: textPrimary, margin: 0 }}>{label}</h3>
            <p style={{ fontSize: '11px', color: textSecondary, margin: '2px 0 0 0', fontFamily: "'JetBrains Mono', 'Fira Code', monospace", letterSpacing: '-0.2px' }}>
              {sublabel}
            </p>
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '6px', alignItems: 'stretch' }}>
        <div style={{
          flex: 1,
          ...terminalBg,
          padding: '9px 12px',
          fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
          fontSize: '11.5px',
          color: valueColor,
          overflowX: 'auto',
          display: 'flex',
          alignItems: 'center',
          letterSpacing: show ? '0.2px' : '1.5px',
          transition: 'letter-spacing 0.2s ease',
          wordBreak: 'break-all',
        }}>
          {show ? value : '•'.repeat(28)}
        </div>
        <button
          onClick={() => setShow(!show)}
          style={{
            padding: '8px 10px',
            ...subcard(),
            border: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid #e2e8f0',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: textSecondary,
            borderRadius: '8px',
            transition: 'all 0.2s',
          }}
          title={show ? (isRtl ? 'إخفاء' : 'Hide') : (isRtl ? 'إظهار' : 'Show')}
        >
          {show ? <EyeOff size={14} /> : <Eye size={14} />}
        </button>
        <button
          onClick={onCopy}
          style={{
            padding: '8px 12px',
            borderRadius: '8px',
            backgroundColor: isCopied ? '#10b981' : (isDark ? '#2563eb' : '#3b82f6'),
            color: '#ffffff',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            fontSize: '11px',
            fontWeight: 600,
            transition: 'all 0.2s',
          }}
          title={isRtl ? 'نسخ' : 'Copy'}
        >
          {isCopied ? <Check size={14} /> : <Copy size={14} />}
          <span>{isCopied ? (isRtl ? 'تم' : 'Done') : (isRtl ? 'نسخ' : 'Copy')}</span>
        </button>
      </div>
    </div>
  );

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

  /* ──────────────── Render ──────────────── */
  return (
    <div className="merchant-page-container" style={{ maxWidth: '1400px', margin: '0 auto', padding: '24px', direction: isRtl ? 'rtl' : 'ltr' }}>
      {/* ─── Header ─── */}
      <div style={{ marginBottom: '28px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{
            width: '42px', height: '42px', borderRadius: '12px',
            background: 'linear-gradient(135deg, #2563eb, #06b6d4)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            boxShadow: '0 4px 14px rgba(37, 99, 235, 0.35)',
          }}>
            <Code2 size={22} color="white" />
          </div>
          <div>
            <h2 style={{ fontSize: '22px', fontWeight: 800, color: textPrimary, margin: 0, letterSpacing: '-0.3px' }}>
              {isRtl ? 'بوابة المطورين' : 'Developer Portal'}
            </h2>
            <p style={{ fontSize: '13px', color: textSecondary, margin: 0 }}>
              {isRtl ? 'مفاتيح API، أداة إنشاء الدفع المباشر، ووثائق التكامل' : 'API credentials, live checkout tool & integration docs'}
            </p>
          </div>
        </div>
        <div style={{ display: 'flex', gap: '10px' }}>
          <button
            onClick={() => fetchSettings(true)}
            disabled={refreshing}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 20px',
              backgroundColor: isDark ? '#1e293b' : '#ffffff',
              border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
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
            onClick={handleRotateKeys}
            disabled={!settings?.apiKey}
            title={!settings?.apiKey ? (isRtl ? 'المفاتيح غير مفعّلة حتى موافقة الإدارة' : 'Keys will be generated once approved by admin') : undefined}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '10px 20px',
              backgroundColor: isDark ? 'rgba(239,68,68,0.12)' : '#fef2f2',
              border: isDark ? '1px solid rgba(239,68,68,0.3)' : '1px solid #fecaca',
              borderRadius: '12px',
              fontSize: '13px',
              fontWeight: 700,
              cursor: !settings?.apiKey ? 'not-allowed' : 'pointer',
              opacity: !settings?.apiKey ? 0.5 : 1,
              color: isDark ? '#f87171' : '#dc2626',
              transition: 'all 0.25s ease',
            }}
          >
            <RotateCcw size={14} />
            {isRtl ? 'تدوير المفاتيح' : 'Rotate Keys'}
          </button>
        </div>
      </div>

      {/* ─── Pending Approval Notification Banner ─── */}
      {!loading && !settings?.apiKey && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          padding: '14px 18px',
          borderRadius: '12px',
          backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#fef3c7',
          border: isDark ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid #fde68a',
          marginBottom: '20px',
          color: isDark ? '#fbbf24' : '#b45309',
          fontSize: '13px',
          fontWeight: 600,
          boxShadow: isDark ? 'none' : '0 2px 8px rgba(245, 158, 11, 0.08)',
        }}>
          <AlertTriangle size={18} style={{ flexShrink: 0 }} />
          <span>
            {isRtl
              ? 'حسابك في وضع المعاينة بانتظار اعتماد الإدارة. يمكنك تصفح التوثيق وتهيئة الإعدادات، وسيتم تفعيل وتوليد مفاتيح الربط الحية (API Key و Webhook Secret) تلقائياً فور اعتماد الحساب.'
              : 'Your merchant account is in preview mode pending admin approval. You can browse the portal and explore documentation; your live API Key and Webhook Signing Secret will be generated upon approval.'}
          </span>
        </div>
      )}

      {/* ─── Hero Banner ─── */}
      <div style={{
        ...card(),
        background: isDark
          ? 'linear-gradient(135deg, rgba(37,99,235,0.12), rgba(6,182,212,0.08))'
          : 'linear-gradient(135deg, #2563eb, #0ea5e9)',
        border: isDark ? '1px solid rgba(37,99,235,0.25)' : 'none',
        padding: 'clamp(14px, 3.5vw, 24px)',
        marginBottom: '20px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: '14px',
        overflow: 'hidden',
        position: 'relative',
      }}>
        {/* Decorative elements */}
        <div style={{ position: 'absolute', top: '-20px', right: isRtl ? 'auto' : '-20px', left: isRtl ? '-20px' : 'auto', width: '100px', height: '100px', borderRadius: '50%', background: 'rgba(255,255,255,0.06)' }} />
        <div style={{ position: 'absolute', bottom: '-40px', right: isRtl ? 'auto' : '80px', left: isRtl ? '80px' : 'auto', width: '140px', height: '140px', borderRadius: '50%', background: 'rgba(255,255,255,0.04)' }} />
        <div style={{ position: 'absolute', top: '10px', left: isRtl ? 'auto' : '40%', right: isRtl ? '40%' : 'auto', width: '60px', height: '60px', borderRadius: '50%', background: 'rgba(255,255,255,0.03)' }} />

        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', position: 'relative', zIndex: 1, minWidth: 0, flex: 1 }}>
          <div style={{
            width: '42px', height: '42px', borderRadius: '12px',
            background: isDark ? 'rgba(37,99,235,0.25)' : 'rgba(255,255,255,0.2)',
            backdropFilter: 'blur(10px)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: isDark ? '1px solid rgba(56,189,248,0.15)' : '1px solid rgba(255,255,255,0.25)',
            flexShrink: 0,
          }}>
            <Braces size={22} color={isDark ? '#38bdf8' : 'white'} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h3 style={{ fontSize: '16px', fontWeight: 800, margin: 0, color: isDark ? '#e0f2fe' : 'white' }}>
              {isRtl ? 'واجهة برمجة REST API' : 'REST API Integration'}
            </h3>
            <p style={{ fontSize: '12px', color: isDark ? '#7dd3fc' : 'rgba(255,255,255,0.85)', margin: '4px 0 0 0', lineHeight: 1.45 }}>
              {isRtl
                ? 'إنشاء جلسات دفع، تلقي ردود الويب هوك، والتحقق من حالة المعاملات برمجياً.'
                : 'Create checkout sessions, receive webhook callbacks, and verify transaction status programmatically.'}
            </p>
          </div>
        </div>

        {/* Quick stats */}
        <div style={{ display: 'flex', gap: '8px', position: 'relative', zIndex: 1, flexWrap: 'wrap' }}>
          {[
            { label: 'API', value: settings?.apiKey ? (isRtl ? 'مُفعّل' : 'Active') : (isRtl ? 'معلّق' : 'Pending'), color: settings?.apiKey ? '#34d399' : '#fbbf24' },
            { label: 'Webhook', value: settings?.webhookSecret ? (isRtl ? 'مُهيّأ' : 'Configured') : (isRtl ? 'معلّق' : 'Pending'), color: settings?.webhookSecret ? '#34d399' : '#fbbf24' },
          ].map((s, i) => (
            <div key={i} style={{
              padding: '6px 12px',
              backgroundColor: isDark ? 'rgba(0,0,0,0.3)' : 'rgba(255,255,255,0.15)',
              borderRadius: '8px',
              backdropFilter: 'blur(10px)',
              border: isDark ? '1px solid rgba(255,255,255,0.08)' : '1px solid rgba(255,255,255,0.2)',
              textAlign: 'center',
              minWidth: '70px',
            }}>
              <div style={{ fontSize: '10.5px', fontWeight: 600, color: isDark ? '#94a3b8' : 'rgba(255,255,255,0.7)', marginBottom: '2px', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                {s.label}
              </div>
              <div style={{ fontSize: '13px', fontWeight: 800, color: s.color }}>
                {s.value}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* ─── API Key ─── */}
      <SecretField
        label={isRtl ? 'مفتاح API التجاري الحي' : 'Live Merchant API Key'}
        sublabel={isRtl ? 'أرسل في ترويسة Authorization: Bearer <KEY>' : 'Pass in Authorization: Bearer <KEY> header'}
        value={apiKey}
        show={showApiKey}
        setShow={(next) => {
          if (next) {
            void ensureRevealedCredentials().then((creds) => {
              if (creds?.apiKey) setShowApiKey(true);
            });
          } else {
            setShowApiKey(false);
          }
        }}
        copied={copiedKey}
        onCopy={() => {
          void ensureRevealedCredentials().then((creds) => {
            if (creds?.apiKey) handleCopy(creds.apiKey, 'key');
          });
        }}
        icon={<Key size={18} color="white" />}
        iconBg="linear-gradient(135deg, #2563eb, #3b82f6)"
        iconColor="#2563eb"
        valueColor="#4ade80"
      />

      {/* ─── Webhook Secret ─── */}
      <SecretField
        label={isRtl ? 'مفتاح توقيع HMAC للويب هوك' : 'Webhook HMAC Signing Secret'}
        sublabel={isRtl ? 'للتحقق من ترويسة X-Instapay-Signature' : 'Verify X-Instapay-Signature header on callbacks'}
        value={webhookSecret}
        show={showWebhookSecret}
        setShow={(next) => {
          if (next) {
            void ensureRevealedCredentials().then((creds) => {
              if (creds?.webhookSecret) setShowWebhookSecret(true);
            });
          } else {
            setShowWebhookSecret(false);
          }
        }}
        copied={copiedSecret}
        onCopy={() => {
          void ensureRevealedCredentials().then((creds) => {
            if (creds?.webhookSecret) handleCopy(creds.webhookSecret, 'secret');
          });
        }}
        icon={<Lock size={18} color="white" />}
        iconBg="linear-gradient(135deg, #d97706, #f59e0b)"
        iconColor="#d97706"
        valueColor="#fbbf24"
      />

      {/* ─── Two-column: Simulator + cURL ─── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 290px), 1fr))', gap: '16px', marginBottom: '20px' }}>
        {/* Simulator */}
        <div style={{ ...card() }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
            <div style={{
              width: '34px', height: '34px', borderRadius: '10px',
              background: 'linear-gradient(135deg, #10b981, #059669)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 4px 12px rgba(16,185,129,0.3)',
              flexShrink: 0,
            }}>
              <Zap size={16} color="white" />
            </div>
            <div>
              <h3 style={{ fontSize: '15px', fontWeight: 700, color: textPrimary, margin: 0 }}>
                {isRtl ? 'أداة إنشاء جلسة دفع حقيقية' : 'Live checkout tool'}
              </h3>
              <p style={{ fontSize: '11.5px', color: textSecondary, margin: '2px 0 0 0' }}>
                {isRtl ? 'تنشئ جلسة حقيقية وتحجز حصة؛ لا تحاكي تحويلاً بنكياً ولا تفعّل التجربة تلقائياً.' : 'Creates real pending sessions and reserves quota. Does not simulate a bank payment or activate your trial.'}
              </p>
            </div>
          </div>

          <div style={{ marginBottom: 14, fontSize: 12, color: textSecondary, lineHeight: 1.6 }}>
            <p>{isRtl ? 'عند انقطاع الاتصال، تبقى المحاولة محفوظة على هذا الجهاز. أعد نفس البيانات، أو راجع المعاملات قبل بدء محاولة جديدة.' : 'If the connection fails, this device keeps the saved attempt. Retry the same details, or check Transactions before starting another attempt.'}</p>
            <button type="button" disabled={simLoading} onClick={() => { if (window.confirm(isRtl ? 'هل راجعت المعاملات؟ قد تكون المحاولة السابقة قد نجحت. مسح المحاولة المحفوظة يسمح بإنشاء جلسة جديدة.' : 'Have you checked Transactions? The previous request may have succeeded. Resetting permits a new live session.')) { try { clearLiveCheckoutAttempt(localStorage, settings?.id); } catch { showToast?.('error', 'Could not clear saved attempt.'); } } }} style={{ background: 'transparent', border: '1px solid #64748b', color: textPrimary, borderRadius: 8, padding: '8px 10px' }}>{isRtl ? 'مسح المحاولة بعد المراجعة' : 'Reset saved attempt after review'}</button>
          </div>
          <form onSubmit={handleRunSimulator}>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 18, color: textPrimary, fontSize: 13, lineHeight: 1.6 }}>
              <input type="checkbox" checked={liveAcknowledged} onChange={e => setLiveAcknowledged(e.target.checked)} style={{ width: 18, minWidth: 18, marginTop: 4 }} />
              <span>{isRtl ? 'أفهم أن هذه جلسة حقيقية وقد تستهلك حصة خطتي. للتعلم دون دفع، استخدم المثال المحلي في دليل التكامل.' : 'I understand this creates a real session and may consume my plan allowance. For learning without payments, use the local mock in the integration guide.'}</span>
            </label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '18px' }}>
              {/* Amount */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: textSecondary, marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  {isRtl ? 'المبلغ (ج.م)' : 'Amount (EGP)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={testAmount}
                  onChange={(e) => setTestAmount(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    fontSize: '13px',
                    fontWeight: 600,
                    borderRadius: '10px',
                    border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
                    backgroundColor: isDark ? '#0f172a' : '#ffffff',
                    color: textPrimary,
                    outline: 'none',
                    transition: 'border-color 0.2s',
                    fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                  }}
                />
              </div>

              {/* Payment Method */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: textSecondary, marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  {isRtl ? 'طريقة الدفع' : 'Payment Method'}
                </label>
                <div style={{ display: 'flex', gap: '8px' }}>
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
                          flex: 1,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '8px',
                          padding: '9px 12px',
                          fontSize: '13px',
                          fontWeight: 600,
                          borderRadius: '10px',
                          cursor: 'pointer',
                          border: active
                            ? '1px solid #38bdf8'
                            : isDark
                            ? '1px solid #334155'
                            : '1px solid #cbd5e1',
                          backgroundColor: active
                            ? isDark
                              ? 'rgba(56, 189, 248, 0.14)'
                              : '#eff6ff'
                            : isDark
                            ? '#0f172a'
                            : '#ffffff',
                          color: textPrimary,
                        }}
                      >
                        <PaymentMethodLogo method={method} size={18} showLabel isRtl={isRtl} />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sender */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: textSecondary, marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  {testPaymentMethod === 'VODAFONE_CASH'
                    ? (isRtl ? 'رقم محفظة فودافون كاش للمرسل' : 'Sender Vodafone Cash Wallet')
                    : (isRtl ? 'معرّف إنستاباي للمرسل' : 'Sender InstaPay Handle')}
                </label>
                <input
                  type="text"
                  value={testSender}
                  onChange={(e) => setTestSender(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    fontSize: '13px',
                    borderRadius: '10px',
                    border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
                    backgroundColor: isDark ? '#0f172a' : '#ffffff',
                    color: textPrimary,
                    outline: 'none',
                    transition: 'border-color 0.2s',
                  }}
                />
              </div>

              {/* Note */}
              <div>
                <label htmlFor="simulator-product-category" style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: textSecondary, marginBottom: '6px' }}>
                  {isRtl ? 'فئة المنتج (اختياري)' : 'Product category (optional)'}
                </label>
                <input id="simulator-product-category" type="text" maxLength={100} value={testCategory} onChange={event => setTestCategory(event.target.value)}
                  placeholder={isRtl ? 'مثال: إلكترونيات، ملابس، خدمات' : 'e.g. Electronics, clothing, services'}
                  style={{ width: '100%', padding: '10px 14px', fontSize: '13px', borderRadius: '10px', border: isDark ? '1px solid #334155' : '1px solid #cbd5e1', background: isDark ? '#0f172a' : '#ffffff', color: textPrimary }} />
              </div>

              {/* Product Order Items Section */}
              <div style={{
                padding: '12px 14px',
                borderRadius: '12px',
                backgroundColor: isDark ? 'rgba(56, 189, 248, 0.05)' : '#f0f9ff',
                border: isDark ? '1px solid rgba(56, 189, 248, 0.2)' : '1px solid #bae6fd',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '12.5px', fontWeight: 700, color: textPrimary, margin: 0 }}>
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
                    <span>{isRtl ? 'تضمين تفاصيل المنتجات والكميات والأسعار' : 'Include Product Order Details (Items & Prices)'}</span>
                  </label>

                  {useProductOrder && (
                    <button
                      type="button"
                      onClick={() => {
                        const updated = [...testItems, { name: `Product #${testItems.length + 1}`, quantity: 1, unitPrice: 50 }];
                        setTestItems(updated);
                        const sum = updated.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0);
                        setTestAmount(sum.toFixed(2));
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '4px 8px',
                        borderRadius: '6px',
                        backgroundColor: '#2563eb',
                        color: 'white',
                        border: 'none',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: 'pointer',
                      }}
                    >
                      <Plus size={12} />
                      <span>{isRtl ? 'إضافة منتج' : 'Add Item'}</span>
                    </button>
                  )}
                </div>

                {useProductOrder && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {testItems.map((item, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 70px 85px 30px',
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
                          style={{
                            fontSize: '11.5px',
                            padding: '4px 6px',
                            borderRadius: '5px',
                            border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
                            backgroundColor: 'transparent',
                            color: textPrimary,
                            outline: 'none',
                          }}
                        />
                        <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                          <span style={{ fontSize: '10px', color: textSecondary }}>×</span>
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
                            style={{
                              width: '100%',
                              fontSize: '11.5px',
                              padding: '4px 6px',
                              borderRadius: '5px',
                              border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
                              backgroundColor: 'transparent',
                              color: textPrimary,
                              outline: 'none',
                              textAlign: 'center',
                            }}
                          />
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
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
                            style={{
                              width: '100%',
                              fontSize: '11.5px',
                              padding: '4px 6px',
                              borderRadius: '5px',
                              border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
                              backgroundColor: 'transparent',
                              color: textPrimary,
                              outline: 'none',
                              textAlign: 'center',
                            }}
                          />
                        </div>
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
                            border: 'none',
                            background: 'transparent',
                            color: testItems.length <= 1 ? textMuted : '#ef4444',
                            cursor: testItems.length <= 1 ? 'not-allowed' : 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '2px',
                          }}
                          title={isRtl ? 'حذف' : 'Remove'}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                    <div style={{ display: 'flex', justifyContent: 'flex-end', fontSize: '11.5px', color: textSecondary, marginTop: '2px' }}>
                      <span>
                        {isRtl ? 'المجموع المحسوب تلقائياً:' : 'Auto Calculated Sum:'}{' '}
                        <strong style={{ color: '#10b981', fontFamily: 'monospace' }}>
                          {testItems.reduce((acc, it) => acc + (it.quantity * it.unitPrice), 0).toFixed(2)} EGP
                        </strong>
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {/* Note / reference */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: textSecondary, marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
                  {isRtl ? 'ملاحظة / مرجع' : 'Note / Reference'}
                </label>
                <input
                  type="text"
                  value={testNote}
                  onChange={(e) => setTestNote(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    fontSize: '13px',
                    borderRadius: '10px',
                    border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
                    backgroundColor: isDark ? '#0f172a' : '#ffffff',
                    color: textPrimary,
                    outline: 'none',
                    transition: 'border-color 0.2s',
                  }}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={simLoading || !liveAcknowledged}
              style={{
                width: '100%',
                padding: '12px 20px',
                background: simLoading
                  ? (isDark ? '#1e293b' : '#94a3b8')
                  : 'linear-gradient(135deg, #10b981, #059669)',
                color: 'white',
                fontSize: '14px',
                fontWeight: 700,
                borderRadius: '12px',
                border: 'none',
                cursor: simLoading ? 'wait' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                boxShadow: simLoading ? 'none' : '0 4px 14px rgba(16,185,129,0.35)',
                transition: 'all 0.25s ease',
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

          {/* Simulator Result */}
          {simResult && (
            <div style={{
              marginTop: '18px',
              padding: '18px',
              backgroundColor: isDark ? 'rgba(16,185,129,0.1)' : '#f0fdf4',
              border: isDark ? '1px solid rgba(16,185,129,0.25)' : '1px solid #bbf7d0',
              borderRadius: '14px',
              animation: 'fadeIn 0.3s ease-out',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 700, color: isDark ? '#34d399' : '#166534' }}>
                  <CheckCircle2 size={15} />
                  {isRtl ? 'تم الإنشاء' : 'Checkout Created'}
                </span>
                <a
                  href={simResult.checkoutUrl}
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    fontSize: '12px',
                    color: isDark ? '#38bdf8' : '#2563eb',
                    fontWeight: 700,
                    textDecoration: 'none',
                    padding: '4px 10px',
                    borderRadius: '8px',
                    backgroundColor: isDark ? 'rgba(56,189,248,0.1)' : '#eff6ff',
                    transition: 'all 0.2s',
                  }}
                >
                  {isRtl ? 'فتح صفحة الدفع' : 'Open Checkout'} <ExternalLink size={12} />
                </a>
              </div>
              <div style={{
                ...terminalBg,
                padding: '10px 14px',
                fontSize: '11.5px',
                fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
                color: '#94a3b8',
                overflowX: 'auto',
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

        {/* cURL Quick Start */}
        <div style={{ ...card() }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{
                width: '34px', height: '34px', borderRadius: '10px',
                background: 'linear-gradient(135deg, #8b5cf6, #a78bfa)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(139,92,246,0.3)',
                flexShrink: 0,
              }}>
                <Terminal size={16} color="white" />
              </div>
              <div>
                <h3 style={{ fontSize: '15px', fontWeight: 700, color: textPrimary, margin: 0 }}>
                  {isRtl ? 'البدء السريع — cURL' : 'Quick Start — cURL'}
                </h3>
                <p style={{ fontSize: '11.5px', color: textSecondary, margin: '2px 0 0 0' }}>
                  {isRtl ? 'إنشاء جلسة دفع عبر الطرفية' : 'Create checkout via terminal'}
                </p>
              </div>
            </div>
            <button
              onClick={() => handleCopy(curlSnippet, 'snippet')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                padding: '6px 12px',
                borderRadius: '8px',
                border: 'none',
                backgroundColor: isDark ? 'rgba(139,92,246,0.12)' : '#f5f3ff',
                color: isDark ? '#a78bfa' : '#7c3aed',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'all 0.2s',
              }}
            >
              {copiedSnippet ? <Check size={12} /> : <Clipboard size={12} />}
              {copiedSnippet ? (isRtl ? 'تم!' : 'Copied!') : (isRtl ? 'نسخ' : 'Copy')}
            </button>
          </div>

          {/* Terminal window */}
          <div style={{
            ...terminalBg,
            overflow: 'hidden',
          }}>
            {/* Terminal header bar */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '8px 12px',
              borderBottom: isDark ? '1px solid #1e293b' : '1px solid rgba(255,255,255,0.05)',
              backgroundColor: isDark ? 'rgba(0,0,0,0.3)' : 'rgba(0,0,0,0.15)',
            }}>
              <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#ef4444' }} />
              <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#f59e0b' }} />
              <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#22c55e' }} />
              <span style={{ marginLeft: '8px', fontSize: '10.5px', color: '#64748b', fontFamily: "'JetBrains Mono', monospace" }}>
                bash — checkout/create
              </span>
            </div>
            <pre style={{
              padding: '12px 14px',
              fontSize: '11px',
              color: '#cbd5e1',
              fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
              margin: 0,
              overflowX: 'auto',
              lineHeight: 1.6,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-all',
            }}>
              {curlSnippet}
            </pre>
          </div>

          {/* API Endpoints Reference */}
          <div style={{ marginTop: '16px' }}>
            <h4 style={{ fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '0.4px' }}>
              {isRtl ? 'نقاط النهاية المتاحة' : 'Available Endpoints'}
            </h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {[
                { method: 'POST', path: '/api/v1/checkout/create', desc: isRtl ? 'إنشاء جلسة دفع' : 'Create checkout session' },
                { method: 'GET', path: '/api/v1/checkout/status', desc: isRtl ? 'التحقق من حالة الجلسة عبر المعرّف' : 'Check session status by sessionId' },
                { method: 'GET', path: '/api/v1/checkout/snippets', desc: isRtl ? 'توليد أمثلة الشيفرة البرمجية' : 'Code snippets generator' },
                { method: 'POST', path: 'Merchant Webhook', desc: isRtl ? 'إشعار توقيع HMAC-SHA256' : 'Signed HMAC-SHA256 event' },
              ].map((ep, i) => (
                <div
                  key={i}
                  style={{
                    ...subcard({ padding: '8px 12px' }),
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{
                      fontSize: '9.5px',
                      fontWeight: 800,
                      padding: '2px 6px',
                      borderRadius: '5px',
                      fontFamily: "'JetBrains Mono', monospace",
                      backgroundColor: ep.method === 'POST'
                        ? (isDark ? 'rgba(16,185,129,0.15)' : '#d1fae5')
                        : (isDark ? 'rgba(56,189,248,0.15)' : '#dbeafe'),
                      color: ep.method === 'POST'
                        ? (isDark ? '#34d399' : '#059669')
                        : (isDark ? '#38bdf8' : '#2563eb'),
                    }}>
                      {ep.method}
                    </span>
                    <span style={{ fontSize: '11.5px', fontWeight: 600, color: textPrimary, fontFamily: "'JetBrains Mono', monospace" }}>
                      {ep.path}
                    </span>
                  </div>
                  <span style={{ fontSize: '10.5px', color: textMuted }}>
                    {ep.desc}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ─── Documentation & Integration Support ─── */}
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
  );
}
