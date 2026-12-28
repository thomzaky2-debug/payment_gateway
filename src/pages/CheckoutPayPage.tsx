import React, { useEffect, useState, useMemo } from 'react';
import { formatAmount, formatMoney, currencyLabel } from '../utils/money';
import { useParams, useNavigate } from 'react-router-dom';
import { io, Socket } from 'socket.io-client';
import confetti from 'canvas-confetti';
import { PaymentMethodLogo } from '../components/PaymentMethodLogo';
import {
  ShieldCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Copy,
  AlertCircle,
  QrCode,
  Smartphone,
  Laptop,
  Share2,
  Download,
  RefreshCw,
  User,
  UserCheck,
  Edit2,
  Check,
  Sun,
  Moon,
  Globe,
  Lock,
  ArrowRight,
  ArrowLeft,
  Sparkles,
  Gift,
  ShoppingBag,
  Package,
  Receipt,
  Tag,
  FileDown,
  Store,
} from 'lucide-react';
import { useDevicePlatform } from '../hooks/useDevicePlatform';
import { useTheme } from '../context/ThemeContext';
import { BRAND } from '../theme/brand';
import { useLanguage } from '../context/LanguageContext';
import { apiOrigin, apiUrl } from '../services/api';
import { saveReceiptAsPdf } from '../utils/receiptPdf';

export interface OrderItem {
  name: string;
  quantity: number;
  unitPrice: number;
  totalPrice?: number;
  category?: string;
}

export function extractCheckoutItems(checkout?: { items?: OrderItem[] | null; productCategory?: string | null; amountEgp?: number; note?: string | null } | null): OrderItem[] {
  if (!checkout) return [];
  if (checkout.items && Array.isArray(checkout.items) && checkout.items.length > 0) {
    return checkout.items.map((it: any) => ({
      name: it.name || 'Product Item',
      quantity: Number(it.quantity) || 1,
      unitPrice: Number(it.unitPrice) || 0,
      totalPrice: it.totalPrice != null ? Number(it.totalPrice) : (Number(it.quantity) || 1) * (Number(it.unitPrice) || 0),
      category: it.category,
    }));
  }

  const note = String(checkout.note || '');
  if (note) {
    const cleaned = note.replace(/^Order\s+#[^\s—:]+[\s—:]*/i, '').trim();
    if (cleaned) {
      const parts = cleaned.split(/[,;\n]+/).map(p => p.trim()).filter(Boolean);
      const parsedItems: OrderItem[] = [];
      for (const part of parts) {
        const match = part.match(/^(.+?)\s*(?:[x×*]\s*(\d+)|\((\d+)\s*(?:pcs|units?)\))$/i) ||
                      part.match(/^(\d+)\s*[x×*]\s*(.+)$/i);
        if (match) {
          const name = (match[1] && isNaN(Number(match[1])) ? match[1] : match[2] || match[1]).trim();
          const qty = Number(match[2] && !isNaN(Number(match[2])) ? match[2] : match[3] || match[1]) || 1;
          if (name) {
            parsedItems.push({
              name,
              quantity: qty,
              unitPrice: 0,
              totalPrice: 0,
            });
          }
        }
      }
      if (parsedItems.length > 0) {
        const totalUnits = parsedItems.reduce((acc, it) => acc + it.quantity, 0);
        const totalAmount = Number(checkout.amountEgp || 0);
        return parsedItems.map(it => {
          const unitPrice = totalUnits > 0 ? Math.round((totalAmount / totalUnits) * 100) / 100 : 0;
          const totalPrice = Math.round(unitPrice * it.quantity * 100) / 100;
          return {
            ...it,
            unitPrice,
            totalPrice,
          };
        });
      }
    }
  }

  return [];
}

interface CheckoutData {
  productCategory?: string | null;
  items?: OrderItem[] | null;
  itemsCount?: number;
  subtotalEgp?: number;
  sessionId: string;
  businessName: string;
  profileImageData?: string | null;
  merchantWebsiteUrl?: string | null;
  returnUrl?: string | null;
  recipientHandle: string;
  senderHandle: string;
  paymentMethod?: 'INSTAPAY' | 'VODAFONE_CASH';
  canChoosePaymentMethod?: boolean;
  requiresPaymentSelection?: boolean;
  requiresSenderHandle?: boolean;
  amountEgp: number;
  /** Exact amount the gateway will collect, normalised to piasters by the server. */
  amountChargedEgp?: number;
  amountChargedCents?: number;
  currency: string;
  status: 'PENDING' | 'CONFIRMED' | 'EXPIRED' | 'UNDERPAID' | 'OVERPAID' | 'REJECTED';
  deepLinkUrl: string;
  expiresAt: string;
  secondsRemaining: number;
  checkoutTtlMin?: number;
  detectedRef?: string | null;
  detectedAt?: string | null;
  detectedAmountEgp?: number | null;
  purpose?: string | null;
  subscriptionPlanName?: string | null;
  bundleInfo?: { name: string; displayName: string; extraTx: number; priceEgp: number } | null;
  basePeriodDays?: number | null;
  bonusDays?: number | null;
  periodDays?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  checkoutUrl?: string | null;
}

export function CheckoutPayPage() {
  const { sessionId: paramSessionId } = useParams<{ sessionId?: string }>();
  const navigate = useNavigate();
  const device = useDevicePlatform();
  const { theme, toggleTheme, isDark } = useTheme();
  const { lang, setLang, isRtl } = useLanguage();

  // A payment page is valid only with a merchant-created checkout session.
  const effectiveSessionId = paramSessionId;

  const [checkout, setCheckout] = useState<CheckoutData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState<number>(0);
  const [showQrModal, setShowQrModal] = useState<boolean>(false);
  const [sessionLookupInput, setSessionLookupInput] = useState<string>('');
  const [showLookupModal, setShowLookupModal] = useState<boolean>(false);

  const orderItems = useMemo(() => extractCheckoutItems(checkout), [checkout]);

  // Customer InstaPay Sender Handle state
  const [senderInput, setSenderInput] = useState<string>('');
  const [chooseVodafone, setChooseVodafone] = useState(false);
  const [walletInput, setWalletInput] = useState('');
  const [isEditingSender, setIsEditingSender] = useState<boolean>(false);
  const [isSavingSender, setIsSavingSender] = useState<boolean>(false);
  const [senderSaveSuccess, setSenderSaveSuccess] = useState<boolean>(false);
  const [senderSaveError, setSenderSaveError] = useState<string | null>(null);
  const [returnedNotice, setReturnedNotice] = useState<boolean>(false);

  // Store the external referrer for returning back after confirmation. The
  // return URL itself comes only from the server-validated checkout session,
  // never from the query string, which anyone holding the link could rewrite.
  useEffect(() => {
    if (!effectiveSessionId) return;

    // Capture referrer if external
    if (document.referrer) {
      try {
        const refUrl = new URL(document.referrer);
        if (refUrl.origin !== window.location.origin && !refUrl.host.includes(window.location.host)) {
          sessionStorage.setItem(`np_referrer_${effectiveSessionId}`, document.referrer);
        }
      } catch {}
    }
  }, [effectiveSessionId]);

  // Only http(s) URLs or same-origin absolute paths; blocks javascript:, data:,
  // protocol-relative (//host) and backslash tricks.
  const isSafeReturnTarget = (url: string): boolean => {
    if (/[\\\u0000-\u001f\u007f]/.test(url)) return false;
    if (url.startsWith('/')) return !url.startsWith('//');
    try {
      const parsed = new URL(url);
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !parsed.username && !parsed.password;
    } catch {
      return false;
    }
  };

  const handleCloseAndReturn = () => {
    // 1. Subscription return to platform billing dashboard
    if (checkout?.purpose === 'SUBSCRIPTION') {
      const merchantHost = window.location.host.replace(/^checkout\./, '');
      window.location.href = `${window.location.protocol}//${merchantHost}/#settings/Billing`;
      return;
    }

    // 2. Resolve destination URL to return back to merchant's website or store
    let targetUrl: string | null = null;

    // A. Checkout session returnUrl (validated and stored by the API at creation)
    if (checkout?.returnUrl) {
      targetUrl = checkout.returnUrl;
    }

    // B. Cached external document.referrer in sessionStorage or current document.referrer
    if (!targetUrl && effectiveSessionId) {
      try {
        const cachedRef = sessionStorage.getItem(`np_referrer_${effectiveSessionId}`);
        if (cachedRef) targetUrl = cachedRef;
      } catch {}
    }
    if (!targetUrl && document.referrer) {
      try {
        const refUrl = new URL(document.referrer);
        if (refUrl.origin !== window.location.origin && !refUrl.host.includes(window.location.host)) {
          targetUrl = document.referrer;
        }
      } catch {}
    }

    // C. Merchant store website derived from webhookUrl
    if (!targetUrl && checkout?.merchantWebsiteUrl) {
      targetUrl = checkout.merchantWebsiteUrl;
    }

    if (targetUrl && !isSafeReturnTarget(targetUrl)) {
      targetUrl = null;
    }

    // Execution:
    // If opened in a popup/tab by the merchant store (window.opener exists)
    if (window.opener && !window.opener.closed) {
      try {
        window.close();
        if (targetUrl) {
          setTimeout(() => {
            window.location.href = targetUrl!;
          }, 250);
        }
        return;
      } catch {}
    }

    // If targetUrl is found, navigate back to merchant's store/website
    if (targetUrl) {
      window.location.href = targetUrl;
      return;
    }

    // If history length > 1 (customer came from store in the same tab)
    if (window.history.length > 1) {
      window.history.back();
      setTimeout(() => {
        window.close();
        setReturnedNotice(true);
      }, 500);
      return;
    }

    // Fallback: try window.close()
    try {
      window.close();
    } catch {}

    setReturnedNotice(true);
  };

  // Fetch Checkout Session
  useEffect(() => {
    setLoading(true);
    setError(null);

    if (!effectiveSessionId) {
      setError(isRtl ? 'رابط الدفع غير مكتمل أو غير صالح' : 'This payment link is incomplete or invalid');
      setLoading(false);
      return;
    }

    const initialUrl = apiUrl(`/api/checkout/${effectiveSessionId}`);

    fetch(initialUrl)
      .then((res) => res.json())
      .then((data) => {
        if (data.ok && data.checkout) {
          setCheckout(data.checkout);
          setTimeLeft(data.checkout.secondsRemaining || 0);
          if (data.checkout.senderHandle && data.checkout.senderHandle !== 'pending@instapay') {
            const usernameOnly = data.checkout.senderHandle.replace(/@instapay$/i, '').replace(/^@/, '');
            setSenderInput(usernameOnly);
          }
          if (data.checkout.status === 'CONFIRMED') {
            confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
          }
        } else {
          setError(data.error || (isRtl ? 'لم يتم العثور على جلسة الدفع المطلوبة' : 'Checkout session not found'));
        }
      })
      .catch(() => {
        setError(isRtl ? 'تعذر الاتصال ببوابة الدفع' : 'Failed to connect to checkout gateway');
      })
      .finally(() => setLoading(false));
  }, [effectiveSessionId, isRtl]);

  // Handle saving customer sender handle
  const handleSaveSender = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleanUser = senderInput.replace(/@instapay/gi, '').replace(/^@/, '').trim();
    if (!effectiveSessionId || !cleanUser) {
      setSenderSaveError(isRtl ? 'يرجى إدخال اسم مستخدم إنستاباي' : 'Please enter your InstaPay username');
      return;
    }

    const fullHandle = `${cleanUser}@instapay`;
    setIsSavingSender(true);
    setSenderSaveError(null);

    try {
      const res = await fetch(apiUrl(`/api/checkout/${effectiveSessionId}/sender`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderHandle: fullHandle }),
      });
      const data = await res.json();
      if (data.ok && data.senderHandle) {
        setCheckout(prev => prev && ({
          ...prev,
          senderHandle: data.senderHandle,
          deepLinkUrl: data.deepLinkUrl ?? prev.deepLinkUrl,
          canChoosePaymentMethod: false,
          requiresPaymentSelection: false,
          requiresSenderHandle: false,
        }));
        setSenderInput(data.senderHandle.replace(/@instapay$/i, '').replace(/^@/, ''));
        setIsEditingSender(false);
        setSenderSaveSuccess(true);
        setTimeout(() => setSenderSaveSuccess(false), 4000);
      } else {
        setSenderSaveError(data.error || (isRtl ? 'فشل حفظ اسم المستخدم' : 'Failed to update InstaPay username'));
      }
    } catch {
      setSenderSaveError(isRtl ? 'خطأ في الاتصال أثناء تحديث الحساب' : 'Connection error while updating username');
    } finally {
      setIsSavingSender(false);
    }
  };

  const handleSaveWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveSessionId || isSavingSender) return;
    setIsSavingSender(true);
    setSenderSaveError(null);
    try {
      const response = await fetch(apiUrl(`/api/checkout/${effectiveSessionId}/vodafone-cash`), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senderPhone: walletInput }),
      });
      const data = await response.json();
      if (!response.ok || !data.ok) {
        setSenderSaveError(isRtl ? 'تعذر حفظ المحفظة. تحقق من الرقم وحالة الجلسة.' : data.error || 'Could not save your wallet.');
        return;
      }
      setCheckout(prev => prev && ({
        ...prev, paymentMethod: 'VODAFONE_CASH', senderHandle: data.senderHandle,
        recipientHandle: data.recipientHandle, deepLinkUrl: data.deepLinkUrl || '',
        canChoosePaymentMethod: false, requiresPaymentSelection: false,
        requiresSenderHandle: false,
      }));
    } catch {
      setSenderSaveError(isRtl ? 'تعذر الاتصال. حاول مرة أخرى.' : 'Connection error. Please try again.');
    } finally {
      setIsSavingSender(false);
    }
  };

  // Polling fallback
  useEffect(() => {
    if (!effectiveSessionId || checkout?.status === 'CONFIRMED' || checkout?.status === 'EXPIRED') return;

    const poll = setInterval(() => {
      fetch(apiUrl(`/api/checkout/${effectiveSessionId}`))
        .then((res) => res.json())
        .then((data) => {
          if (data.ok && data.checkout) {
            setCheckout((prev) => {
              if (prev?.status !== 'CONFIRMED' && data.checkout.status === 'CONFIRMED') {
                  confetti({ particleCount: 120, spread: 80, origin: { y: 0.6 } });
              }
              if (prev?.status === 'CONFIRMED' || (prev && !prev.requiresPaymentSelection && data.checkout.requiresPaymentSelection)) return prev;
              return { ...prev, ...data.checkout };
            });
          }
        })
        .catch(() => {});
    }, 4000);

    return () => clearInterval(poll);
  }, [effectiveSessionId, checkout?.status]);

  // Socket.IO Real-time updates
  useEffect(() => {
    if (!effectiveSessionId) return;

    const socket: Socket = io(apiOrigin || undefined, { withCredentials: true });

    socket.on('connect', () => {
      socket.emit('checkout:join', effectiveSessionId);
    });

    socket.on('checkout:update', (payload: any) => {
      if (payload.sessionId === effectiveSessionId) {
        setCheckout((prev) =>
          prev
            ? {
                ...prev,
                status: payload.status,
                detectedRef: payload.detectedRef,
                detectedAt: payload.detectedAt,
                detectedAmountEgp: payload.detectedAmountEgp,
              }
            : null
        );

        if (payload.status === 'CONFIRMED') {
          confetti({
            particleCount: 130,
            spread: 80,
            origin: { y: 0.6 },
          });
        }
      }
    });

    return () => {
      socket.disconnect();
    };
  }, [effectiveSessionId]);

  // Countdown timer
  useEffect(() => {
    if (timeLeft <= 0 || checkout?.status !== 'PENDING') return;

    const timer = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [timeLeft, checkout?.status]);

  const copyToClipboard = (text: string, label: string) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text);
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(label);
    setTimeout(() => setCopied(null), 2000);
  };

  const handleShare = async () => {
    if (device.supportsWebShare && checkout) {
      try {
        await navigator.share({
          title: `NilePay checkout for ${checkout.businessName}`,
          text: `Pay ${formatMoney(checkout.amountChargedEgp ?? checkout.amountEgp, isRtl)} to ${checkout.businessName}`,
          url: window.location.href,
        });
      } catch {}
    } else {
      copyToClipboard(window.location.href, 'link');
    }
  };

  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (sessionLookupInput.trim()) {
      navigate(`/pay/${sessionLookupInput.trim()}`);
      setShowLookupModal(false);
    }
  };

  // Color tokens matching the merchant website
  const bgPage = isDark ? '#090d16' : '#f1f5f9';
  const bgCard = isDark ? '#111827' : '#ffffff';
  const bgSubCard = isDark ? '#162033' : '#f8fafc';
  const bgBox = isDark ? '#0f172a' : '#f1f5f9';
  const borderCard = isDark ? 'rgba(51, 65, 85, 0.6)' : '#e2e8f0';
  const borderSubtle = isDark ? '#334155' : '#cbd5e1';
  const textPrimary = isDark ? '#f8fafc' : '#0f172a';
  const textSecondary = isDark ? '#94a3b8' : '#64748b';

  if (loading) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          backgroundColor: bgPage,
          color: textPrimary,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          fontFamily: "'Inter', sans-serif",
          transition: 'all 0.25s ease',
        }}
      >
        <div
          style={{
            width: '64px',
            height: '64px',
            borderRadius: '16px',
            backgroundColor: '#081426',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 8px 24px rgba(0, 85, 255, 0.2)',
            marginBottom: '20px',
            padding: '8px',
          }}
        >
          <img
            src="/brand/nilepay-mark.png"
            alt="NilePay"
            style={{
              width: '46px',
              height: 'auto',
              maxWidth: '100%',
              objectFit: 'contain',
              display: 'block',
            }}
          />
        </div>
        <RefreshCw size={24} className="animate-spin" style={{ color: '#2563eb', marginBottom: '12px' }} />
        <p style={{ color: textSecondary, fontSize: '15px', fontWeight: 500 }}>
          {isRtl ? 'جاري تجهيز وتأمين بوابة الدفع...' : 'Preparing your checkout…'}
        </p>
      </div>
    );
  }

  if (error || !checkout) {
    return (
      <div
        style={{
          minHeight: '100dvh',
          backgroundColor: bgPage,
          color: textPrimary,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          fontFamily: "'Inter', sans-serif",
        }}
      >
        <div
          style={{
            backgroundColor: bgCard,
            border: `1px solid ${borderCard}`,
            borderRadius: '24px',
            padding: '36px',
            maxWidth: '480px',
            width: '100%',
            textAlign: 'center',
            boxShadow: '0 20px 40px rgba(0,0,0,0.15)',
          }}
        >
          <div
            style={{
              width: '56px',
              height: '56px',
              borderRadius: '16px',
              backgroundColor: 'rgba(239, 68, 68, 0.12)',
              color: '#ef4444',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px auto',
            }}
          >
            <AlertCircle size={28} />
          </div>
          <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '0 0 8px 0', color: textPrimary }}>
            {isRtl ? 'جلسة الدفع غير متوفرة' : 'Checkout Not Found'}
          </h2>
          <p style={{ fontSize: '13px', color: textSecondary, margin: '0 0 24px 0', lineHeight: 1.5 }}>
            {error || (isRtl ? 'الرابط غير صحيح أو انتهت صلاحية الجلسة' : 'The session ID is invalid or has expired.')}
          </p>

          {/* Quick Session Lookup Form */}
          <form onSubmit={handleLookupSubmit} style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
            <input
              type="text"
              value={sessionLookupInput}
              onChange={(e) => setSessionLookupInput(e.target.value)}
              placeholder={isRtl ? 'أدخل معرّف الجلسة (مثال: cmt_...)' : 'Enter Session ID (e.g. cmt_...)'}
              style={{
                flex: 1,
                padding: '10px 14px',
                borderRadius: '10px',
                border: `1px solid ${borderSubtle}`,
                backgroundColor: bgSubCard,
                color: textPrimary,
                fontSize: '13px',
                fontFamily: 'monospace',
                outline: 'none',
              }}
            />
            <button
              type="submit"
              style={{
                padding: '10px 18px',
                backgroundColor: '#2563eb',
                color: 'white',
                border: 'none',
                borderRadius: '10px',
                fontWeight: 600,
                fontSize: '13px',
                cursor: 'pointer',
              }}
            >
              {isRtl ? 'بحث' : 'Find'}
            </button>
          </form>

        </div>
      </div>
    );
  }

  const trimmedDeepLink = (checkout.deepLinkUrl || '').trim();
  const instaPayQrLink = /^https:\/\/ipn\.eg\/S\/[^/?#\s]+\/instapay\/[^/?#\s]+\/?$/i.test(trimmedDeepLink)
    ? trimmedDeepLink
    : '';
  const vodafoneQrLink = /^https:\/\/vf\.eg\/vfcash\?id=mt&qrId=[A-Za-z0-9_-]{1,128}$/.test(trimmedDeepLink)
    ? trimmedDeepLink
    : '';
  const qrData = instaPayQrLink || checkout.recipientHandle;
  const qrIsDeepLink = Boolean(instaPayQrLink);
  const trimmedDeepLink = (checkout.deepLinkUrl || '').trim();
  const instaPayQrLink = /^https:\/\/ipn\.eg\/S\/[^/?#\s]+\/instapay\/[^/?#\s]+\/?$/i.test(trimmedDeepLink)
    ? trimmedDeepLink
    : '';
  const qrData = instaPayQrLink || checkout.recipientHandle;
  const qrIsDeepLink = Boolean(instaPayQrLink);
  const qrImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=12&data=${encodeURIComponent(
    qrData
  )}`;
  const vodafoneQrImageUrl = vodafoneQrLink
    ? `https://api.qrserver.com/v1/create-qr-code/?size=260x260&margin=12&data=${encodeURIComponent(
        vodafoneQrLink
      )}`
    : '';

  const isBundle =
    checkout.purpose === 'SUBSCRIPTION' &&
    (Boolean(checkout.bundleInfo) || (checkout.subscriptionPlanName?.startsWith('BUNDLE:') ?? false));
  const bundleDisplayName =
    checkout.bundleInfo?.displayName ||
    (checkout.subscriptionPlanName ? checkout.subscriptionPlanName.replace('BUNDLE:', '') : 'Top-Up Bundle');
  const bundleExtraTx = checkout.bundleInfo?.extraTx;

  // The hosted page shows where to send money only after the customer has
  // confirmed the account they will pay from. The server withholds deepLinkUrl
  // for the same reason, so this gate cannot be bypassed by reading the payload.
  const payerConfirmed =
    !checkout.requiresPaymentSelection &&
    !checkout.requiresSenderHandle &&
    Boolean(checkout.senderHandle) &&
    checkout.senderHandle !== 'pending@instapay';
  const showVodafoneQr =
    checkout.paymentMethod === 'VODAFONE_CASH' &&
    checkout.status !== 'REJECTED' &&
    payerConfirmed &&
    Boolean(vodafoneQrLink);

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      style={{
        minHeight: '100dvh',
        width: '100%',
        backgroundColor: bgPage,
        color: textPrimary,
        display: 'flex',
        flexDirection: 'column',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
        transition: 'background-color 0.25s ease, color 0.25s ease',
        overflowX: 'hidden',
      }}
    >
      {/* ─── Top Header Bar (Matching Merchant Portal Design) ─── */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 30,
          backgroundColor: bgCard,
          borderBottom: `1px solid ${borderCard}`,
          padding: '12px clamp(12px, 3vw, 24px)',
          paddingTop: 'max(12px, env(safe-area-inset-top, 0px))',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          transition: 'all 0.25s ease',
          minHeight: '60px',
        }}
      >
        {/* Brand / Logo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              backgroundColor: '#081426',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
              boxShadow: '0 4px 12px rgba(0, 85, 255, 0.2)',
              padding: '4px',
            }}
          >
            <img
              src="/brand/nilepay-mark.png"
              alt="NilePay"
              style={{
                width: '30px',
                height: 'auto',
                maxWidth: '100%',
                objectFit: 'contain',
                display: 'block',
              }}
            />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
              <span style={{ fontSize: '16px', fontWeight: 800, color: textPrimary, whiteSpace: 'nowrap' }}>NilePay</span>
              <span
                style={{
                  fontSize: '9px',
                  fontWeight: 700,
                  padding: '1px 6px',
                  borderRadius: '4px',
                  backgroundColor: isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe',
                  color: isDark ? '#38bdf8' : '#0284c7',
                  border: isDark ? '1px solid rgba(56, 189, 248, 0.3)' : '1px solid #bae6fd',
                  flexShrink: 0,
                }}
              >
                GATEWAY
              </span>
            </div>
            <p style={{ fontSize: '11px', color: textSecondary, margin: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {isRtl ? 'بوابة الدفع الإلكتروني المباشر' : 'Direct Merchant Transfer'}
            </p>
          </div>
        </div>

        {/* Header Right Actions: Badges, Theme, Language, Share */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          {/* Subscription Return Link */}
          {checkout.purpose === 'SUBSCRIPTION' && (
            <button
              onClick={() => {
                const merchantHost = window.location.host.replace(/^checkout\./, '');
                window.location.href = `${window.location.protocol}//${merchantHost}/#settings/Billing`;
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '7px 12px',
                borderRadius: '8px',
                backgroundColor: bgSubCard,
                border: `1px solid ${borderSubtle}`,
                color: textPrimary,
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'all 0.2s',
              }}
            >
              <ArrowLeft size={13} />
              <span>{isRtl ? 'العودة للوحة التحكم' : 'Dashboard'}</span>
            </button>
          )}
          {/* Security Badge */}
          <div
            style={{
              display: 'none',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '20px',
              backgroundColor: isDark ? 'rgba(16, 185, 129, 0.1)' : '#ecfdf5',
              border: isDark ? '1px solid rgba(16, 185, 129, 0.25)' : '1px solid #a7f3d0',
              color: isDark ? BRAND.soft : '#059669',
              fontSize: '11px',
              fontWeight: 600,
            }}
            className="sm:flex"
          >
            <Lock size={12} />
            <span>{isRtl ? 'تشفير آمن 256-bit' : '256-bit SSL Verified'}</span>
          </div>

          {/* Share Button */}
          <button
            onClick={handleShare}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 12px',
              borderRadius: '8px',
              backgroundColor: bgSubCard,
              border: `1px solid ${borderSubtle}`,
              color: textPrimary,
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.2s',
            }}
            title={isRtl ? 'مشاركة رابط الدفع' : 'Share Checkout Link'}
          >
            <Share2 size={13} />
            <span className="hidden sm:inline">
              {copied === 'link' ? (isRtl ? 'تم النسخ!' : 'Copied!') : (isRtl ? 'مشاركة' : 'Share')}
            </span>
          </button>

          {/* Theme Toggle Button */}
          <button
            onClick={toggleTheme}
            style={{
              padding: '7px 10px',
              borderRadius: '8px',
              backgroundColor: bgSubCard,
              border: `1px solid ${borderSubtle}`,
              color: textPrimary,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              transition: 'all 0.2s',
            }}
            title={isDark ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
          >
            {isDark ? <Sun size={15} style={{ color: '#fbbf24' }} /> : <Moon size={15} style={{ color: '#6366f1' }} />}
          </button>

          {/* Language Toggle Button */}
          <button
            onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '7px 12px',
              borderRadius: '8px',
              backgroundColor: bgSubCard,
              border: `1px solid ${borderSubtle}`,
              color: textPrimary,
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              transition: 'all 0.2s',
            }}
            title={isRtl ? 'Switch to English' : 'التحويل إلى العربية'}
          >
            <Globe size={13} style={{ color: '#0ea5e9' }} />
            <span>{lang === 'en' ? 'عربي' : 'EN'}</span>
          </button>
        </div>
      </header>

      {/* ─── Main Container ─── */}
      <main style={{ flex: 1, padding: '24px 16px', maxWidth: orderItems.length > 0 ? '1280px' : '1000px', width: '100%', margin: '0 auto', transition: 'max-width 0.2s ease' }}>
        {/* ─── Status 1: CONFIRMED State ─── */}
        {checkout.status === 'CONFIRMED' ? (
          <div
            style={{
              backgroundColor: bgCard,
              border: isDark ? '1px solid rgba(16, 185, 129, 0.4)' : '1px solid #bbf7d0',
              borderRadius: '24px',
              padding: '40px 24px',
              textAlign: 'center',
              boxShadow: '0 20px 40px rgba(0,0,0,0.15)',
              maxWidth: '540px',
              margin: '20px auto',
              animation: 'fadeIn 0.3s ease-out',
            }}
          >
            <div
              style={{
                width: '72px',
                height: '72px',
                borderRadius: '50%',
                backgroundColor: 'rgba(16, 185, 129, 0.15)',
                border: `2px solid ${BRAND.green}`,
                color: BRAND.accent,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 20px auto',
                boxShadow: '0 0 24px rgba(16, 185, 129, 0.3)',
              }}
            >
              <CheckCircle2 size={40} />
            </div>

            <h2 style={{ fontSize: '26px', fontWeight: 800, margin: '0 0 6px 0', color: textPrimary }}>
              {isRtl ? 'تم تأكيد الدفع بنجاح!' : 'Payment Confirmed!'}
            </h2>
            <p style={{ fontSize: '14px', color: BRAND.accent, fontWeight: 600, margin: '0 0 24px 0' }}>
              {checkout.paymentMethod === 'VODAFONE_CASH'
                ? (isRtl ? 'تم التحقق من تحويل فودافون كاش' : 'Vodafone Cash transfer verified')
                : (isRtl ? 'تم التحقق من تحويل إنستاباي' : 'InstaPay transfer verified')}
            </p>

            {/* Receipt Summary Card */}
            <div
              style={{
                backgroundColor: bgSubCard,
                borderRadius: '16px',
                border: `1px solid ${borderCard}`,
                padding: '20px',
                textAlign: isRtl ? 'right' : 'left',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
                marginBottom: '24px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                <span style={{ color: textSecondary }}>{isRtl ? 'المبلغ المدفوع:' : 'Amount Paid:'}</span>
                <span style={{ fontWeight: 800, color: BRAND.accent, fontSize: '15px' }}>
                  {formatMoney(checkout.amountChargedEgp ?? checkout.amountEgp, isRtl)}
                </span>
              </div>
              {checkout.purpose === 'SUBSCRIPTION' ? (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                    <span style={{ color: textSecondary }}>
                      {isRtl ? (isBundle ? 'الحزمة المفعلة:' : 'الخطة المفعلة:') : (isBundle ? 'Activated Bundle:' : 'Activated Plan:')}
                    </span>
                    <span style={{ fontWeight: 700, color: isBundle ? '#f59e0b' : '#6366f1' }}>
                      {isBundle
                        ? `${bundleDisplayName}${bundleExtraTx ? ` (+${bundleExtraTx} ${isRtl ? 'معاملة إضافية' : 'extra tx'})` : ''}`
                        : `${checkout.subscriptionPlanName || 'Subscription'} (${checkout.periodDays || 30} ${isRtl ? 'يوم' : 'Days'})`}
                    </span>
                  </div>
                  {isBundle && bundleExtraTx && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                      <span style={{ color: textSecondary }}>{isRtl ? 'المعاملات المضافة فوراً:' : 'Quota Added Instantly:'}</span>
                      <span style={{ fontWeight: 700, color: BRAND.accent }}>
                        +{bundleExtraTx} {isRtl ? 'معاملة' : 'extra transactions'}
                      </span>
                    </div>
                  )}
                  {checkout.bonusDays && checkout.bonusDays > 0 && !isBundle && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                      <span style={{ color: textSecondary }}>{isRtl ? 'أيام التجربة المضافة:' : 'Trial Rollover Days:'}</span>
                      <span style={{ fontWeight: 700, color: BRAND.accent }}>
                        +{checkout.bonusDays} {isRtl ? 'يوم إضافي محفوظ' : 'Bonus Days Kept'}
                      </span>
                    </div>
                  )}
                  {checkout.endDate && !isBundle && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                      <span style={{ color: textSecondary }}>{isRtl ? 'تاريخ الانتهاء:' : 'Valid Until:'}</span>
                      <span style={{ fontFamily: 'monospace', color: textPrimary, fontWeight: 600 }}>
                        {new Date(checkout.endDate).toLocaleDateString(isRtl ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                      </span>
                    </div>
                  )}
                </>
              ) : (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                  <span style={{ color: textSecondary }}>{isRtl ? 'المتجر المستلم:' : 'Merchant:'}</span>
                  <span style={{ fontWeight: 600, color: textPrimary }}>{checkout.businessName}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                <span style={{ color: textSecondary }}>{isRtl ? 'حساب المرسل:' : 'Sender Account:'}</span>
                <span style={{ fontFamily: 'monospace', color: textPrimary, fontWeight: 600 }}>
                  {checkout.senderHandle}
                </span>
              </div>
              {checkout.detectedRef && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                  <span style={{ color: textSecondary }}>{isRtl ? 'رقم الإشعار المرجعي:' : 'Reference ID:'}</span>
                  <span style={{ fontFamily: 'monospace', color: isDark ? '#38bdf8' : '#0284c7', fontWeight: 700 }}>
                    {checkout.detectedRef}
                  </span>
                </div>
              )}
              {checkout.detectedAt && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                  <span style={{ color: textSecondary }}>{isRtl ? 'وقت التأكيد:' : 'Verified Time:'}</span>
                  <span style={{ color: textSecondary }}>
                    {new Date(checkout.detectedAt).toLocaleTimeString(isRtl ? 'ar-EG' : 'en-US')}
                  </span>
                </div>
              )}

              {/* Itemized Products Receipt Breakdown */}
              {checkout.items && checkout.items.length > 0 && (
                <div style={{ marginTop: '8px', paddingTop: '12px', borderTop: `1px dashed ${borderCard}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span style={{ fontSize: '12px', fontWeight: 700, color: textPrimary, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <ShoppingBag size={14} color={BRAND.green} />
                      <span>{isRtl ? 'الأصناف والمنتجات المدفوعة:' : 'Purchased Products:'}</span>
                    </span>
                    <span style={{ fontSize: '11px', color: textSecondary }}>
                      {checkout.items.length} {isRtl ? 'أصناف' : 'items'}
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {checkout.items.map((it, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '6px 10px',
                          borderRadius: '8px',
                          backgroundColor: isDark ? 'rgba(0,0,0,0.2)' : 'rgba(0,0,0,0.02)',
                          fontSize: '12px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
                          <span style={{ fontWeight: 600, color: textPrimary, wordBreak: 'break-word' }}>
                            {it.name}
                          </span>
                          <span
                            style={{
                              padding: '1px 6px',
                              borderRadius: '4px',
                              backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ecfdf5',
                              color: BRAND.accent,
                              fontSize: '10.5px',
                              fontWeight: 700,
                              fontFamily: 'monospace',
                            }}
                          >
                            ×{it.quantity}
                          </span>
                        </div>
                        <span style={{ fontFamily: 'monospace', color: BRAND.accent, fontWeight: 800 }}>
                          {formatMoney((it.totalPrice ?? (it.quantity * it.unitPrice)), isRtl)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={() => {
                  saveReceiptAsPdf(
                    {
                      sessionId: checkout.sessionId,
                      amountEgp: checkout.amountEgp,
                      status: checkout.status,
                      senderHandle: checkout.senderHandle,
                      recipientHandle: checkout.recipientHandle,
                      detectedRef: checkout.detectedRef,
                      detectedAt: checkout.detectedAt,
                      createdAt: checkout.startDate || new Date().toISOString(),
                      productCategory: checkout.productCategory,
                      businessName: checkout.businessName,
                      subtitle: checkout.businessName ? `${checkout.businessName} — Payment Confirmation` : null,
                      items: checkout.items,
                    },
                    isRtl
                  );
                }}
                style={{
                  flex: 1,
                  padding: '12px',
                  borderRadius: '12px',
                  backgroundColor: bgSubCard,
                  border: `1px solid ${borderSubtle}`,
                  color: textPrimary,
                  fontWeight: 600,
                  fontSize: '13px',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}
                title={isRtl ? 'حفظ الإيصال كملف PDF' : 'Save Receipt as PDF'}
              >
                <FileDown size={15} style={{ color: BRAND.accent }} />
                <span>{isRtl ? 'حفظ كـ PDF' : 'Save as PDF'}</span>
              </button>
              <button
                onClick={handleCloseAndReturn}
                style={{
                  flex: 1,
                  padding: '12px',
                  borderRadius: '12px',
                  backgroundColor: '#2563eb',
                  border: 'none',
                  color: 'white',
                  fontWeight: 700,
                  fontSize: '13px',
                  cursor: 'pointer',
                  boxShadow: '0 4px 14px rgba(37,99,235,0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                  transition: 'all 0.2s',
                }}
                title={
                  checkout.purpose === 'SUBSCRIPTION'
                    ? (isRtl ? 'العودة للوحة تحكم الحساب' : 'Return to Account Dashboard')
                    : (isRtl ? `إغلاق والعودة لمتجر ${checkout.businessName}` : `Close & Return to ${checkout.businessName}`)
                }
              >
                {checkout.purpose === 'SUBSCRIPTION' ? (
                  <>
                    <ExternalLink size={14} />
                    <span>{isRtl ? 'العودة للوحة التحكم' : 'Return to Dashboard'}</span>
                  </>
                ) : (
                  <>
                    <Store size={14} />
                    <span>{isRtl ? 'إغلاق والعودة للمتجر' : 'Close and Return'}</span>
                  </>
                )}
              </button>
            </div>

            {returnedNotice && (
              <div
                style={{
                  marginTop: '12px',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(16, 185, 129, 0.1)',
                  border: '1px solid rgba(16, 185, 129, 0.25)',
                  color: BRAND.accent,
                  fontSize: '12px',
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px',
                }}
              >
                <CheckCircle2 size={14} />
                <span>
                  {isRtl
                    ? `تم تأكيد دفع طلبك بنجاح! يمكنك الآن إغلاق هذه الصفحة والعودة لمتجر ${checkout.businessName}.`
                    : `Payment confirmed! You may now safely close this window and return to ${checkout.businessName}.`}
                </span>
              </div>
            )}
          </div>
        ) : checkout.status === 'UNDERPAID' ? (
          /* ─── Status 2: UNDERPAID State ─── */
          <div
            style={{
              backgroundColor: bgCard,
              border: isDark ? '1px solid rgba(245, 158, 11, 0.4)' : '1px solid #fde68a',
              borderRadius: '24px',
              padding: '36px 24px',
              textAlign: 'center',
              boxShadow: '0 20px 40px rgba(0,0,0,0.15)',
              maxWidth: '540px',
              margin: '20px auto',
            }}
          >
            <div
              style={{
                width: '64px',
                height: '64px',
                borderRadius: '50%',
                backgroundColor: 'rgba(245, 158, 11, 0.15)',
                color: '#f59e0b',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 16px auto',
              }}
            >
              <AlertCircle size={36} />
            </div>
            <h2 style={{ fontSize: '22px', fontWeight: 800, margin: '0 0 8px 0', color: textPrimary }}>
              {isRtl ? 'تم اكتشاف دفع جزئي' : 'Underpayment Detected'}
            </h2>
            <p style={{ fontSize: '14px', color: '#f59e0b', margin: '0 0 20px 0' }}>
              {isRtl
                ? `تم استلام ${(checkout.detectedAmountEgp || 0).toFixed(2)} جنيه، والمطلوب ${checkout.amountEgp.toFixed(2)} جنيه.`
                : `Received ${formatMoney((checkout.detectedAmountEgp || 0), isRtl)}, but ${formatMoney(checkout.amountEgp, isRtl)} was required.`}
            </p>

            <div
              style={{
                backgroundColor: bgSubCard,
                borderRadius: '16px',
                border: `1px solid ${borderCard}`,
                padding: '20px',
                textAlign: isRtl ? 'right' : 'left',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                marginBottom: '20px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                <span style={{ color: textSecondary }}>{isRtl ? 'المبلغ الإجمالي المطلوب:' : 'Total Required:'}</span>
                <span style={{ fontWeight: 600, color: textPrimary }}>{formatMoney(checkout.amountEgp, isRtl)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                <span style={{ color: textSecondary }}>{isRtl ? 'المبلغ المستلم:' : 'Amount Received:'}</span>
                <span style={{ fontWeight: 600, color: '#f59e0b' }}>
                  {formatMoney((checkout.detectedAmountEgp || 0), isRtl)}
                </span>
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: '14px',
                  fontWeight: 700,
                  borderTop: `1px solid ${borderCard}`,
                  paddingTop: '10px',
                  color: '#ef4444',
                }}
              >
                <span>{isRtl ? 'المبلغ المتبقي للتحويل:' : 'Remaining Balance:'}</span>
                <span>
                  {formatMoney(Math.max(0, checkout.amountEgp - (checkout.detectedAmountEgp || 0)), isRtl)}
                </span>
              </div>
            </div>

            <p style={{ fontSize: '12px', color: textSecondary }}>
              {isRtl
                ? `يرجى تحويل الفرق المتبقي إلى حساب ${checkout.recipientHandle} لإتمام الطلب فوراً.`
                : `Please transfer the remaining balance to ${checkout.recipientHandle} to complete your order.`}
            </p>
          </div>
        ) : checkout.status === 'OVERPAID' ? (
          /* ─── Status: OVERPAID — money arrived, the merchant reviews it ─── */
          <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '24px', padding: '32px 24px', textAlign: 'center', maxWidth: '540px', margin: '20px auto' }}>
            <h2 style={{ fontSize: '20px', fontWeight: 800, margin: '0 0 8px 0', color: textPrimary }}>
              {isRtl ? 'تم استلام الدفع' : 'Payment received'}
            </h2>
            <p style={{ fontSize: '14px', color: textSecondary, margin: 0 }}>
              {isRtl
                ? `وصل ${(checkout.detectedAmountEgp || 0).toFixed(2)} جنيه والمطلوب ${checkout.amountEgp.toFixed(2)} جنيه. المتجر هيراجع الدفع ويأكده.`
                : `Received ${formatMoney((checkout.detectedAmountEgp || 0), isRtl)} against ${formatMoney(checkout.amountEgp, isRtl)} due. The merchant will review and confirm this payment.`}
            </p>
          </div>
        ) : checkout.status === 'EXPIRED' || (checkout.status === 'PENDING' && timeLeft <= 0) ? (
          /* ─── Status 3: EXPIRED State ─── */
          <div
            style={{
              backgroundColor: bgCard,
              border: isDark ? '1px solid rgba(239, 68, 68, 0.4)' : '1px solid #fecaca',
              borderRadius: '24px',
              padding: '36px 24px',
              textAlign: 'center',
              boxShadow: '0 20px 40px rgba(0,0,0,0.15)',
              maxWidth: '540px',
              margin: '20px auto',
            }}
          >
            <div
              style={{
                width: '64px',
                height: '64px',
                borderRadius: '50%',
                backgroundColor: 'rgba(239, 68, 68, 0.15)',
                color: '#ef4444',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 16px auto',
              }}
            >
              <Clock size={36} />
            </div>
            <h2 style={{ fontSize: '22px', fontWeight: 800, margin: '0 0 8px 0', color: textPrimary }}>
              {isRtl ? 'انتهت صلاحية جلسة الدفع' : 'Session Expired'}
            </h2>
            <p style={{ fontSize: '13px', color: textSecondary, margin: '0 0 24px 0', lineHeight: 1.5 }}>
              {isRtl
                ? 'انتهى الوقت المحدد لإتمام هذه العملية. إذا قمت بالتحويل بالفعل، يرجى التواصل مع المتجر وتزويدهم بالرقم المرجعي.'
                : 'This checkout session has timed out. If you already sent the transfer, please contact the merchant with your reference number.'}
            </p>
          </div>
        ) : (
          /* ─── Status 4: Active PENDING State (Two-Column Layout) ─── */
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            {/* Top Hero Card: Merchant Name, Amount, & Live Timer */}
            <div
              style={{
                backgroundColor: bgCard,
                borderRadius: '20px',
                border: `1px solid ${borderCard}`,
                padding: '24px',
                boxShadow: isDark ? '0 10px 30px rgba(0,0,0,0.5)' : '0 10px 25px rgba(0,0,0,0.06)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: '16px',
              }}
            >
              {/* Merchant / Subscription Title & Details */}
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <span
                    style={{
                      fontSize: '11px',
                      textTransform: 'uppercase',
                      fontWeight: 700,
                      letterSpacing: '0.04em',
                      color: isBundle ? '#f59e0b' : (isDark ? '#38bdf8' : '#0284c7'),
                    }}
                  >
                    {isBundle
                      ? (isRtl ? 'حزمة معاملات إضافية' : 'EXTRA TOP-UP BUNDLE')
                      : checkout.purpose === 'SUBSCRIPTION'
                      ? (isRtl ? 'اشتراك باقة المنصة' : 'SUBSCRIPTION PLAN')
                      : (isRtl ? 'الدفع لصالح' : 'PAYING TO')}
                  </span>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      padding: '2px 8px',
                      borderRadius: '12px',
                      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ecfdf5',
                      color: BRAND.accent,
                      fontSize: '11px',
                      fontWeight: 700,
                    }}
                  >
                    <CheckCircle2 size={11} />{' '}
                    {checkout.purpose === 'SUBSCRIPTION'
                      ? (isRtl ? 'بوابة المنصة الرسمية' : 'Platform Subscription')
                      : (isRtl ? 'متجر معتمد' : 'Verified Merchant')}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '4px' }}>
                  {checkout.profileImageData ? (
                    <img
                      src={checkout.profileImageData}
                      alt={checkout.businessName || 'Merchant'}
                      style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '10px',
                        objectFit: 'cover',
                        border: isDark ? '1px solid rgba(51, 65, 85, 0.6)' : '1px solid #cbd5e1',
                        flexShrink: 0,
                        boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: '38px',
                        height: '38px',
                        borderRadius: '10px',
                        backgroundColor: isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe',
                        border: isDark ? '1px solid rgba(56, 189, 248, 0.3)' : '1px solid #bae6fd',
                        color: isDark ? '#38bdf8' : '#0284c7',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '17px',
                        fontWeight: 800,
                        flexShrink: 0,
                      }}
                    >
                      {(checkout.businessName || 'M').charAt(0).toUpperCase()}
                    </div>
                  )}
                  <h2 style={{ fontSize: '22px', fontWeight: 800, margin: 0, color: textPrimary }}>
                    {isBundle
                      ? bundleDisplayName
                      : checkout.purpose === 'SUBSCRIPTION' && checkout.subscriptionPlanName
                      ? `${checkout.subscriptionPlanName} Plan`
                      : checkout.businessName}
                  </h2>
                </div>
                {checkout.purpose === 'SUBSCRIPTION' && (
                  <>
                    <div style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                      {isBundle ? (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '3px 9px',
                            borderRadius: '6px',
                            backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : 'rgba(245, 158, 11, 0.1)',
                            color: isDark ? '#fbbf24' : '#d97706',
                            fontSize: '12px',
                            fontWeight: 700,
                          }}
                        >
                          <Sparkles size={12} />
                          +{bundleExtraTx || ''} {isRtl ? 'معاملة إضافية فورية' : 'Extra Transactions Stacked'}
                        </span>
                      ) : (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '3px 9px',
                            borderRadius: '6px',
                            backgroundColor: isDark ? 'rgba(99, 102, 241, 0.2)' : 'rgba(99, 102, 241, 0.1)',
                            color: isDark ? '#a5b4fc' : '#4f46e5',
                            fontSize: '12px',
                            fontWeight: 700,
                          }}
                        >
                          <Sparkles size={12} />
                          {checkout.periodDays || 30} {isRtl ? 'يوم صلاحية' : 'Days Validity'}
                        </span>
                      )}
                      {checkout.bonusDays && checkout.bonusDays > 0 && !isBundle ? (
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '3px 9px',
                            borderRadius: '6px',
                            backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : 'rgba(16, 185, 129, 0.1)',
                            color: isDark ? '#6ee7b7' : '#059669',
                            fontSize: '12px',
                            fontWeight: 700,
                          }}
                        >
                          <Gift size={12} />
                          +{checkout.bonusDays} {isRtl ? 'يوم ترحيل من التجربة' : 'Trial Rollover Days'}
                        </span>
                      ) : null}
                      {checkout.startDate && checkout.endDate && (
                        <span
                          style={{
                            fontSize: '12px',
                            color: textSecondary,
                            fontFamily: 'monospace',
                          }}
                        >
                          {new Date(checkout.startDate).toLocaleDateString(isRtl ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                          {' → '}
                          {new Date(checkout.endDate).toLocaleDateString(isRtl ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                        </span>
                      )}
                    </div>

                    {checkout.bonusDays && checkout.bonusDays > 0 ? (
                      <div
                        style={{
                          marginTop: '10px',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : '#ecfdf5',
                          border: isDark ? '1px solid rgba(16, 185, 129, 0.25)' : '1px solid #a7f3d0',
                          color: isDark ? BRAND.soft : '#047857',
                          fontSize: '12px',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          fontWeight: 600,
                        }}
                      >
                        <Gift size={14} />
                        <span>
                          {isRtl
                            ? `رصيد التجربة محفوظ: تمت إضافة +${checkout.bonusDays} يوم متبقية من فترتك التجريبية إلى باقة ${checkout.subscriptionPlanName} (${checkout.basePeriodDays || 30} باقة + ${checkout.bonusDays} تجربة = ${checkout.periodDays} يوم إجمالي).`
                            : `Trial Rollover: +${checkout.bonusDays} remaining trial days added onto your ${checkout.subscriptionPlanName} plan (${checkout.basePeriodDays || 30} plan + ${checkout.bonusDays} trial = ${checkout.periodDays} total days).`}
                        </span>
                      </div>
                    ) : null}
                  </>
                )}
              </div>

              {/* Category Badge & Amount/Timer Box */}
              {checkout.productCategory && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '8px',
                    padding: '8px 16px',
                    borderRadius: '12px',
                    backgroundColor: isDark ? 'rgba(56, 189, 248, 0.12)' : '#f0f9ff',
                    border: isDark ? '1px solid rgba(56, 189, 248, 0.3)' : '1px solid #bae6fd',
                    color: isDark ? '#38bdf8' : '#0284c7',
                    fontSize: '14.5px',
                    fontWeight: 600,
                    boxShadow: isDark ? '0 2px 8px rgba(0,0,0,0.25)' : '0 2px 6px rgba(56, 189, 248, 0.08)',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  <Tag size={16} style={{ flexShrink: 0, color: isDark ? '#38bdf8' : '#0284c7' }} />
                  <span>
                    <span style={{ color: textSecondary, fontWeight: 500, marginInlineEnd: '4px' }}>
                      {isRtl ? 'فئة المنتج:' : 'Product category:'}
                    </span>
                    <strong style={{ color: textPrimary, fontWeight: 800, fontSize: '15px' }}>
                      {checkout.productCategory}
                    </strong>
                  </span>
                </div>
              )}
              <div style={{ textAlign: isRtl ? 'left' : 'right', minWidth: '180px', flexShrink: 0 }}>
                <span
                  style={{
                    fontSize: '11px',
                    textTransform: 'uppercase',
                    fontWeight: 700,
                    letterSpacing: '0.04em',
                    color: textSecondary,
                  }}
                >
                  {isRtl ? 'المبلغ المطلوب' : 'TOTAL DUE'}
                </span>
                <div
                  style={{
                    fontSize: '30px',
                    fontWeight: 900,
                    color: BRAND.accent,
                    lineHeight: 1.1,
                    margin: '2px 0 6px 0',
                    fontFamily: 'monospace',
                  }}
                >
                  {formatAmount(checkout.amountEgp)} <span style={{ fontSize: '16px', fontWeight: 700 }}>{currencyLabel(isRtl)}</span>
                </div>

                {/* Countdown pill */}
                {checkout.status === 'PENDING' && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 10px',
                    borderRadius: '8px',
                    backgroundColor: timeLeft < 120
                      ? 'rgba(239, 68, 68, 0.15)'
                      : (isDark ? 'rgba(245, 158, 11, 0.15)' : '#fef3c7'),
                    color: timeLeft < 120 ? '#ef4444' : (isDark ? '#fbbf24' : '#b45309'),
                    fontSize: '12px',
                    fontWeight: 700,
                    fontFamily: 'monospace',
                    border: timeLeft < 120
                      ? '1px solid rgba(239, 68, 68, 0.3)'
                      : (isDark ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid #fde68a'),
                  }}
                >
                  <Clock size={13} />
                  <span>{formatTimer(timeLeft)}</span>
                  <span style={{ fontSize: '10px', fontWeight: 500, opacity: 0.8 }}>
                    {isRtl ? 'متبقي' : 'left'}
                  </span>
                  {checkout?.checkoutTtlMin && (
                    <span
                      style={{
                        fontSize: '10px',
                        fontWeight: 600,
                        padding: '1px 5px',
                        borderRadius: '4px',
                        backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.06)',
                        opacity: 0.85,
                      }}
                      title={isRtl ? `مدة صلاحية الجلسة المحددة: ${checkout.checkoutTtlMin} دقيقة` : `Merchant session limit: ${checkout.checkoutTtlMin} min`}
                    >
                      {checkout.checkoutTtlMin} {isRtl ? 'د' : 'm'}
                    </span>
                  )}
                </div>
                )}
              </div>
            </div>

            {/* ─── Main Payment Layout (Image 3 Side-by-Side with Product Order Details) ─── */}
            <div
              className={`checkout-content-grid ${orderItems.length > 0 ? 'has-items' : ''}`}
              style={{
                display: 'grid',
                gridTemplateColumns: orderItems.length > 0 ? 'minmax(0, 1.42fr) minmax(320px, 1fr)' : '1fr',
                gap: '24px',
                alignItems: 'start',
              }}
            >
              {/* Left / Main Section: Payment Steps & QR Code Scanner (Image 3) */}
              <div
                className="checkout-payment-box"
                style={{
                  display: 'grid',
                  // One full-width column until the payer is known: the QR column is
                  // hidden then, and a lone card must not sit in a third of the width.
                  gridTemplateColumns: payerConfirmed ? 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))' : 'minmax(0, 1fr)',
                  gap: '20px',
                  alignItems: 'start',
                  width: '100%',
                }}
              >
              {checkout.canChoosePaymentMethod && (
                <div role="group" aria-label={isRtl ? 'طريقة الدفع' : 'Payment method'}
                  style={{ gridColumn: '1 / -1', display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                  {[false, true].map(vodafone => (
                    <button key={String(vodafone)} type="button" disabled={isSavingSender}
                      aria-pressed={chooseVodafone === vodafone}
                      onClick={() => { setChooseVodafone(vodafone); setSenderSaveError(null); }}
                      style={{ padding: '10px 16px', borderRadius: '12px', fontWeight: 700, cursor: 'pointer',
                        display: 'inline-flex', alignItems: 'center', gap: '8px',
                        border: `1px solid ${chooseVodafone === vodafone ? '#2563eb' : borderCard}`,
                        background: bgCard, color: textPrimary }}>
                      <PaymentMethodLogo method={vodafone ? 'VODAFONE_CASH' : 'INSTAPAY'} size={20} showLabel isRtl={isRtl} />
                    </button>
                  ))}
                </div>
              )}
              {checkout.paymentMethod === 'VODAFONE_CASH' || (checkout.canChoosePaymentMethod && chooseVodafone) ? (
                <>
                <section style={{
                  gridColumn: showVodafoneQr ? undefined : '1 / -1',
                  background: bgCard,
                  border: `1px solid ${borderCard}`,
                  borderRadius: '20px',
                  padding: '24px',
                  display: 'grid',
                  gap: '18px',
                  boxShadow: isDark ? '0 10px 25px rgba(0,0,0,0.4)' : '0 10px 20px rgba(0,0,0,0.04)',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'wrap' }}>
                    <div style={{
                      width: '56px',
                      height: '56px',
                      borderRadius: '14px',
                      backgroundColor: '#ffffff',
                      border: '1px solid rgba(230, 0, 0, 0.28)',
                      boxShadow: '0 6px 16px rgba(230, 0, 0, 0.16)',
                      overflow: 'hidden',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      padding: '4px',
                      flexShrink: 0,
                    }}>
                      <PaymentMethodLogo method="VODAFONE_CASH" size={48} />
                    </div>
                    <div>
                      <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: textPrimary }}>
                        {isRtl ? 'الدفع عبر فودافون كاش' : 'Pay with Vodafone Cash'}
                      </h3>
                      <p style={{ margin: '3px 0 0 0', fontSize: '13px', color: textSecondary }}>
                        {isRtl
                          ? 'حوّل المبلغ المحدد من محفظة فودافون كاش الخاصة بك'
                          : 'Transfer the exact amount from your Vodafone Cash wallet'}
                      </p>
                    </div>
                  </div>
                  {checkout.paymentMethod !== 'VODAFONE_CASH' ? (
                    <form onSubmit={handleSaveWallet} style={{ display: 'grid', gap: '10px' }}>
                      <label htmlFor="sending-wallet" style={{ fontSize: '13px', fontWeight: 600, color: textPrimary }}>
                        {isRtl ? 'رقم المحفظة التي ستحوّل منها' : 'Wallet number you’ll send from'}
                      </label>
                      <input id="sending-wallet" autoComplete="tel" type="tel" dir="ltr" required maxLength={32} value={walletInput}
                        onChange={e => setWalletInput(e.target.value)} placeholder="01XXXXXXXXX"
                        style={{ color: textPrimary, background: bgSubCard, border: `1px solid ${borderCard}`, borderRadius: '10px', padding: '12px', fontFamily: 'monospace', fontSize: '15px' }} />
                      {senderSaveError && <div role="alert" style={{ color: '#ef4444', fontSize: '13px' }}>{senderSaveError}</div>}
                      <button type="submit" disabled={isSavingSender || !walletInput.trim()}
                        style={{ border: 0, borderRadius: '12px', padding: '12px 18px', background: '#E60000', color: '#fff', fontWeight: 700, cursor: 'pointer', width: 'fit-content' }}>
                        {isRtl ? 'تأكيد رقم المحفظة' : 'Confirm wallet number'}
                      </button>
                    </form>
                  ) : checkout.status === 'REJECTED' ? (
                    <div role="status" style={{ padding: '14px 16px', borderRadius: '12px', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#ef4444', fontWeight: 600 }}>
                      {isRtl ? 'تم رفض الدفع. تواصل مع المتجر.' : 'Payment was rejected. Contact the merchant.'}
                    </div>
                  ) : (
                    <>
                      <div style={{ background: bgSubCard, border: `1px solid ${borderCard}`, borderRadius: '14px', padding: '18px', display: 'grid', gap: '14px' }}>
                        <span style={{ fontSize: '13px', color: textSecondary, fontWeight: 600 }}>
                          {checkout.purpose === 'SUBSCRIPTION'
                            ? (isRtl ? 'حوّل المبلغ المحدد إلى محفظة المنصة' : 'Send the exact amount to the platform wallet')
                            : (isRtl ? 'حوّل المبلغ المحدد إلى محفظة المتجر' : 'Send the exact amount to the merchant wallet')}
                        </span>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px' }}>
                          <div style={{ padding: '12px 14px', borderRadius: '10px', background: bgCard, border: `1px solid ${borderCard}` }}>
                            <div style={{ fontSize: '11px', color: textSecondary, textTransform: 'uppercase', fontWeight: 700 }}>
                              {isRtl ? 'المبلغ المطلوب' : 'Exact Amount'}
                            </div>
                            <div dir="ltr" style={{ fontSize: '18px', fontWeight: 800, color: textPrimary, fontFamily: 'monospace', marginTop: '4px' }}>
                              {formatMoney(checkout.amountEgp, isRtl)}
                            </div>
                          </div>
                          <div style={{ padding: '12px 14px', borderRadius: '10px', background: bgCard, border: `1px solid ${borderCard}` }}>
                            <div style={{ fontSize: '11px', color: textSecondary, textTransform: 'uppercase', fontWeight: 700 }}>
                              {checkout.purpose === 'SUBSCRIPTION'
                                ? (isRtl ? 'محفظة المنصة' : 'Platform Wallet')
                                : (isRtl ? 'محفظة المتجر' : 'Merchant Wallet')}
                            </div>
                            <div dir="ltr" style={{ fontSize: '18px', fontWeight: 800, color: textPrimary, fontFamily: 'monospace', marginTop: '4px' }}>
                              {checkout.recipientHandle}
                            </div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                          {vodafoneQrLink && (
                            <a href={vodafoneQrLink} target="_blank" rel="noopener noreferrer"
                              style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 16px', background: '#E60000', color: '#fff',
                                fontWeight: 700, fontSize: '13.5px', borderRadius: '10px', textDecoration: 'none' }}>
                              <ExternalLink size={15} />
                              <span>{isRtl ? 'فتح أنا فودافون' : 'Open Ana Vodafone'}</span>
                            </a>
                          )}
                          <button type="button" onClick={() => copyToClipboard(checkout.recipientHandle, 'vodafone-wallet')}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 14px', color: textPrimary, border: `1px solid ${borderCard}`, borderRadius: '10px', background: bgCard, fontWeight: 600, fontSize: '13.5px', cursor: 'pointer' }}>
                            {copied === 'vodafone-wallet' ? <Check size={15} color={BRAND.green} /> : <Copy size={15} />}
                            <span>{copied === 'vodafone-wallet' ? (isRtl ? 'تم النسخ' : 'Copied') : (isRtl ? 'نسخ رقم المحفظة' : 'Copy wallet number')}</span>
                          </button>
                        </div>
                      </div>
                      <div role="status" style={{ display: 'flex', alignItems: 'center', gap: '8px', width: 'fit-content', padding: '10px 14px', borderRadius: '10px', background: bgSubCard, border: `1px solid ${borderCard}`, color: textSecondary, fontSize: '13px' }}>
                        <Clock size={15} />
                        <span>
                          {isRtl ? 'بانتظار التحويل من المحفظة' : 'Waiting for the transfer from wallet'}{' '}
                          <strong dir="ltr" style={{ color: textPrimary, fontFamily: 'monospace' }}><bdi>{checkout.senderHandle}</bdi></strong>
                        </span>
                      </div>
                    </>
                  )}
                </section>
                {showVodafoneQr && (
                  <div
                    style={{
                      backgroundColor: bgCard,
                      borderRadius: '20px',
                      border: `1px solid ${borderCard}`,
                      padding: '24px',
                      boxShadow: isDark ? '0 10px 25px rgba(0,0,0,0.4)' : '0 10px 20px rgba(0,0,0,0.04)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      textAlign: 'center',
                    }}
                  >
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 12px',
                        borderRadius: '20px',
                        backgroundColor: isDark ? 'rgba(230, 0, 0, 0.16)' : '#fee2e2',
                        color: isDark ? '#f87171' : '#dc2626',
                        fontSize: '11px',
                        fontWeight: 700,
                        marginBottom: '12px',
                      }}
                    >
                      <QrCode size={13} />
                      <span>{isRtl ? 'المسح السريع لفودافون كاش' : 'Vodafone Cash QR Scanner'}</span>
                    </div>

                    <h3 style={{ fontSize: '18px', fontWeight: 800, margin: '0 0 4px 0', color: textPrimary }}>
                      {isRtl ? 'امسح الرمز للتحويل عبر فودافون كاش' : 'Scan to Pay via Vodafone Cash'}
                    </h3>
                    <p style={{ fontSize: '12px', color: textSecondary, margin: '0 0 20px 0' }}>
                      {isRtl ? 'افتح تطبيق أنا فودافون أو كاميرا الهاتف لمسح الكود' : 'Scan with Ana Vodafone app or your phone camera'}
                    </p>

                    <div
                      style={{
                        backgroundColor: '#ffffff',
                        padding: '16px',
                        borderRadius: '20px',
                        boxShadow: '0 10px 30px rgba(0,0,0,0.15)',
                        position: 'relative',
                        marginBottom: '20px',
                        border: '1px solid rgba(230, 0, 0, 0.18)',
                      }}
                    >
                      <img
                        src={vodafoneQrImageUrl}
                        alt="Vodafone Cash QR Code"
                        style={{
                          width: '210px',
                          height: '210px',
                          borderRadius: '12px',
                          display: 'block',
                        }}
                      />
                    </div>

                    <div
                      style={{
                        width: '100%',
                        backgroundColor: bgSubCard,
                        border: `1px solid ${borderCard}`,
                        borderRadius: '12px',
                        padding: '10px 14px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        marginBottom: '16px',
                      }}
                    >
                      <div style={{ textAlign: isRtl ? 'right' : 'left', overflow: 'hidden', minWidth: 0, flex: 1 }}>
                        <span style={{ fontSize: '10px', color: textSecondary, textTransform: 'uppercase', display: 'block' }}>
                          {isRtl ? 'رابط فودافون كاش الممسوح' : 'SCANNED VODAFONE CASH LINK'}
                        </span>
                        <span
                          dir="ltr"
                          title={vodafoneQrLink}
                          style={{ fontFamily: 'monospace', fontSize: '12px', fontWeight: 700, color: textPrimary, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', display: 'block' }}
                        >
                          {vodafoneQrLink}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyToClipboard(vodafoneQrLink, 'vf-qr-link')}
                        style={{
                          padding: '6px 10px',
                          borderRadius: '6px',
                          backgroundColor: isDark ? '#1e293b' : '#e2e8f0',
                          border: 'none',
                          color: textPrimary,
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          flexShrink: 0,
                        }}
                      >
                        {copied === 'vf-qr-link' ? (isRtl ? 'تم!' : 'Copied!') : (isRtl ? 'نسخ' : 'Copy')}
                      </button>
                    </div>

                    <div
                      style={{
                        width: '100%',
                        backgroundColor: isDark ? 'rgba(16, 185, 129, 0.08)' : '#f0fdf4',
                        border: isDark ? '1px solid rgba(16, 185, 129, 0.2)' : '1px solid #bbf7d0',
                        borderRadius: '12px',
                        padding: '12px 14px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '10px',
                        textAlign: isRtl ? 'right' : 'left',
                      }}
                    >
                      <div
                        style={{
                          width: '10px',
                          height: '10px',
                          borderRadius: '50%',
                          backgroundColor: BRAND.green,
                          boxShadow: `0 0 8px ${BRAND.green}`,
                          animation: 'pulseGreen 2s ease-in-out infinite',
                          flexShrink: 0,
                        }}
                      />
                      <div style={{ fontSize: '11px', color: isDark ? '#86efac' : '#166534', lineHeight: 1.4 }}>
                        <strong>{isRtl ? 'نظام التحقق اللحظي نشط: ' : 'Live Verification Active: '}</strong>
                        {isRtl
                          ? 'فور إتمام التحويل، ستتحدث هذه الصفحة تلقائياً دون الحاجة لإعادة التحميل.'
                          : 'This screen updates automatically within 3 seconds of completing the transfer.'}
                      </div>
                    </div>
                  </div>
                )}
                </>
              ) : <>
              {/* ─── Column 1: Payment Steps & Account Input ─── */}
              <div
                style={{
                  backgroundColor: bgCard,
                  borderRadius: '20px',
                  border: `1px solid ${borderCard}`,
                  padding: '24px',
                  boxShadow: isDark ? '0 10px 25px rgba(0,0,0,0.4)' : '0 10px 20px rgba(0,0,0,0.04)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '18px',
                }}
              >
                {/* Step 1: Customer Sender Handle Input */}
                <div
                  style={{
                    backgroundColor: bgSubCard,
                    borderRadius: '16px',
                    border: `1px solid ${borderCard}`,
                    padding: '16px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div
                        style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '8px',
                          backgroundColor: '#2563eb',
                          color: 'white',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '13px',
                          fontWeight: 700,
                        }}
                      >
                        1
                      </div>
                      <span style={{ fontSize: '13px', fontWeight: 700, color: textPrimary }}>
                        {isRtl ? 'حسابك في إنستاباي (المُرسل)' : 'Your InstaPay Username (Sender)'}
                      </span>
                    </div>

                    {!isEditingSender && checkout.senderHandle && checkout.senderHandle !== 'pending@instapay' && (
                      <button
                        onClick={() => {
                          const usernameOnly = (checkout.senderHandle || '').replace(/@instapay$/i, '').replace(/^@/, '');
                          setSenderInput(usernameOnly);
                          setIsEditingSender(true);
                        }}
                        style={{
                          padding: '4px 8px',
                          borderRadius: '6px',
                          border: `1px solid ${borderSubtle}`,
                          backgroundColor: 'transparent',
                          color: isDark ? '#38bdf8' : '#0284c7',
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                        }}
                      >
                        <Edit2 size={11} /> {isRtl ? 'تعديل' : 'Edit'}
                      </button>
                    )}
                  </div>

                  {!checkout.requiresPaymentSelection && !isEditingSender && checkout.senderHandle && checkout.senderHandle !== 'pending@instapay' ? (
                    <div
                      style={{
                        padding: '11px 13px',
                        borderRadius: '12px',
                        backgroundColor: bgBox,
                        border: '1px solid rgba(16, 185, 129, 0.3)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: '1 1 auto' }}>
                        <UserCheck size={18} style={{ color: BRAND.accent, flexShrink: 0 }} />
                        <span
                          title={checkout.senderHandle}
                          style={{
                            fontFamily: 'monospace',
                            fontWeight: 700,
                            fontSize: '13.5px',
                            color: textPrimary,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {checkout.senderHandle}
                        </span>
                      </div>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '3px 9px',
                          borderRadius: '12px',
                          backgroundColor: 'rgba(16, 185, 129, 0.15)',
                          color: BRAND.accent,
                          whiteSpace: 'nowrap',
                          flexShrink: 0,
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <CheckCircle2 size={11} style={{ flexShrink: 0 }} />
                        {isRtl ? 'مربوط للمطابقة الآلية' : 'Auto-Match Ready'}
                      </span>
                    </div>
                  ) : (
                    <form onSubmit={handleSaveSender} style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      <p style={{ fontSize: '11px', color: textSecondary, margin: 0 }}>
                        {isRtl
                          ? 'أدخل اسم المستخدم فقط وسنربطه تلقائياً بـ @instapay ليتم تأكيد طلبك فوراً.'
                          : 'Enter your InstaPay username only (without @instapay) for automated instant verification.'}
                      </p>
                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <div
                          style={{
                            position: 'relative',
                            flex: 1,
                            minWidth: '220px',
                            display: 'flex',
                            alignItems: 'stretch',
                            borderRadius: '10px',
                            border: `1px solid ${borderSubtle}`,
                            backgroundColor: bgBox,
                            overflow: 'hidden',
                          }}
                        >
                          <input
                            type="text"
                            value={senderInput}
                            onChange={(e) => {
                              const cleaned = e.target.value.replace(/@instapay/gi, '').replace(/^@/, '');
                              setSenderInput(cleaned);
                              if (senderSaveError) setSenderSaveError(null);
                            }}
                            placeholder={isRtl ? 'اسم_المستخدم' : 'username'}
                            dir="ltr"
                            style={{
                              flex: 1,
                              padding: '10px 14px',
                              border: 'none',
                              backgroundColor: 'transparent',
                              color: textPrimary,
                              fontSize: '13px',
                              fontFamily: 'monospace',
                              outline: 'none',
                              minWidth: 0,
                            }}
                          />
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '0 12px',
                              backgroundColor: isDark ? 'rgba(99, 102, 241, 0.15)' : 'rgba(99, 102, 241, 0.08)',
                              color: isDark ? '#a5b4fc' : '#4f46e5',
                              borderInlineStart: `1px solid ${borderSubtle}`,
                              fontSize: '12px',
                              fontWeight: 700,
                              fontFamily: 'monospace',
                              userSelect: 'none',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            @instapay
                          </span>
                        </div>
                        <button
                          type="submit"
                          disabled={isSavingSender || !senderInput.trim()}
                          style={{
                            padding: '10px 16px',
                            backgroundColor: BRAND.green,
                            color: '#022c22',
                            border: 'none',
                            borderRadius: '10px',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px',
                          }}
                        >
                          {isSavingSender ? <RefreshCw size={13} className="animate-spin" /> : <Check size={14} />}
                          <span>{isSavingSender ? (isRtl ? 'جاري الحفظ...' : 'Saving...') : (isRtl ? 'تأكيد الحساب' : 'Confirm')}</span>
                        </button>
                        {isEditingSender && (
                          <button
                            type="button"
                            onClick={() => {
                              setIsEditingSender(false);
                              if (checkout.senderHandle) {
                                setSenderInput(checkout.senderHandle.replace(/@instapay$/i, '').replace(/^@/, ''));
                              }
                              setSenderSaveError(null);
                            }}
                            style={{
                              padding: '10px 12px',
                              backgroundColor: 'transparent',
                              color: textSecondary,
                              border: `1px solid ${borderSubtle}`,
                              borderRadius: '10px',
                              fontSize: '12px',
                              cursor: 'pointer',
                            }}
                          >
                            {isRtl ? 'إلغاء' : 'Cancel'}
                          </button>
                        )}
                      </div>

                      {senderSaveError && (
                        <div style={{ fontSize: '11px', color: '#ef4444', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <AlertCircle size={12} /> {senderSaveError}
                        </div>
                      )}
                      {senderSaveSuccess && (
                        <div style={{ fontSize: '11px', color: BRAND.accent, display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <CheckCircle2 size={12} /> {isRtl ? 'تم حفظ الحساب بنجاح!' : 'Username confirmed successfully!'}
                        </div>
                      )}
                    </form>
                  )}
                </div>

                {payerConfirmed && <>
                {/* Step 2: Transfer Details (Recipient IPA & Amount) */}
                <div
                  style={{
                    backgroundColor: bgSubCard,
                    borderRadius: '16px',
                    border: `1px solid ${borderCard}`,
                    padding: '16px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                    <div
                      style={{
                        width: '28px',
                        height: '28px',
                        borderRadius: '8px',
                        backgroundColor: '#2563eb',
                        color: 'white',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '13px',
                        fontWeight: 700,
                      }}
                    >
                      2
                    </div>
                    <span style={{ fontSize: '13px', fontWeight: 700, color: textPrimary }}>
                      {isRtl ? 'بيانات التحويل عبر إنستاباي' : 'Transfer Details (Recipient IPA)'}
                    </span>
                  </div>

                  {/* Recipient Handle Box */}
                  <div style={{ marginBottom: '10px' }}>
                    <span style={{ fontSize: '11px', color: textSecondary, display: 'block', marginBottom: '4px' }}>
                      {isRtl ? 'عنوان الدفع اللحظي (IPA):' : 'InstaPay Address (IPA):'}
                    </span>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        padding: '10px 14px',
                        borderRadius: '10px',
                        backgroundColor: bgBox,
                        border: `1px solid ${borderCard}`,
                      }}
                    >
                      <span
                        style={{
                          fontFamily: 'monospace',
                          fontWeight: 700,
                          fontSize: '13px',
                          color: textPrimary,
                          userSelect: 'all',
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {checkout.recipientHandle}
                      </span>
                      <button
                        onClick={() => copyToClipboard(checkout.recipientHandle, 'ipa')}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '6px',
                          backgroundColor: isDark ? '#1e293b' : '#e2e8f0',
                          border: 'none',
                          color: textPrimary,
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                          flexShrink: 0,
                        }}
                      >
                        <Copy size={12} />
                        <span>{copied === 'ipa' ? (isRtl ? 'تم النسخ' : 'Copied!') : (isRtl ? 'نسخ' : 'Copy')}</span>
                      </button>
                    </div>
                  </div>

                  {/* Exact Amount Box */}
                  <div>
                    <span style={{ fontSize: '11px', color: textSecondary, display: 'block', marginBottom: '4px' }}>
                      {isRtl ? 'المبلغ بالضبط بدون زيادة أو نقصان:' : 'Exact Amount to Transfer:'}
                    </span>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 14px',
                        borderRadius: '10px',
                        backgroundColor: bgBox,
                        border: `1px solid ${borderCard}`,
                      }}
                    >
                      <span style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: '14px', color: BRAND.accent }}>
                        {formatMoney(checkout.amountEgp, isRtl)}
                      </span>
                      <button
                        onClick={() => copyToClipboard(checkout.amountEgp.toString(), 'amount')}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '6px',
                          backgroundColor: isDark ? '#1e293b' : '#e2e8f0',
                          border: 'none',
                          color: textPrimary,
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '4px',
                        }}
                      >
                        <Copy size={12} />
                        <span>{copied === 'amount' ? (isRtl ? 'تم النسخ' : 'Copied!') : (isRtl ? 'نسخ المبلغ' : 'Copy')}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Primary Action Button: Open in InstaPay App */}
                {/^https:\/\/ipn\.eg\//i.test(checkout.deepLinkUrl || '') && (
                <a
                  href={checkout.deepLinkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    padding: '16px',
                    borderRadius: '14px',
                    background: `linear-gradient(135deg, ${BRAND.green}, #059669)`,
                    color: 'white',
                    fontWeight: 800,
                    fontSize: '15px',
                    textDecoration: 'none',
                    boxShadow: '0 8px 20px rgba(16, 185, 129, 0.3)',
                    transition: 'all 0.2s',
                  }}
                >
                  <Smartphone size={18} />
                  <span>
                    {isRtl
                      ? 'فتح تطبيق إنستاباي مباشرة للتحويل'
                      : device.isIOS
                      ? 'Open in InstaPay (iPhone)'
                      : device.isAndroid
                      ? 'Open in InstaPay (Android)'
                      : 'Open in InstaPay App'}
                  </span>
                  <ExternalLink size={15} />
                </a>
                )}
                </>}
              </div>

              {/* ─── Column 2: Instant QR Code Scanner Station ─── */}
              {payerConfirmed && (
              <div
                style={{
                  backgroundColor: bgCard,
                  borderRadius: '20px',
                  border: `1px solid ${borderCard}`,
                  padding: '24px',
                  boxShadow: isDark ? '0 10px 25px rgba(0,0,0,0.4)' : '0 10px 20px rgba(0,0,0,0.04)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  textAlign: 'center',
                }}
              >
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 12px',
                    borderRadius: '20px',
                    backgroundColor: isDark ? 'rgba(56, 189, 248, 0.12)' : '#e0f2fe',
                    color: isDark ? '#38bdf8' : '#0284c7',
                    fontSize: '11px',
                    fontWeight: 700,
                    marginBottom: '12px',
                  }}
                >
                  <QrCode size={13} />
                  <span>{isRtl ? 'المسح السريع عبر الهاتف' : 'Instant Phone Scanner'}</span>
                </div>

                <h3 style={{ fontSize: '18px', fontWeight: 800, margin: '0 0 4px 0', color: textPrimary }}>
                  {isRtl ? 'امسح الرمز بواسطة الكاميرا أو تطبيق البنك' : 'Scan to Transfer Instantly'}
                </h3>
                <p style={{ fontSize: '12px', color: textSecondary, margin: '0 0 20px 0' }}>
                  {isRtl ? 'افتح كاميرا هاتفك لمسح الكود والتحويل مباشرة' : 'Scan with your banking app or camera to pay'}
                </p>

                {/* QR Code Container with sleek border */}
                <div
                  style={{
                    backgroundColor: '#ffffff',
                    padding: '16px',
                    borderRadius: '20px',
                    boxShadow: '0 10px 30px rgba(0,0,0,0.15)',
                    position: 'relative',
                    marginBottom: '20px',
                  }}
                >
                  <img
                    src={qrImageUrl}
                    alt="InstaPay QR Code"
                    style={{
                      width: '210px',
                      height: '210px',
                      borderRadius: '12px',
                      display: 'block',
                    }}
                  />
                </div>

                {/* Handle Copy Bar */}
                <div
                  style={{
                    width: '100%',
                    backgroundColor: bgSubCard,
                    border: `1px solid ${borderCard}`,
                    borderRadius: '12px',
                    padding: '10px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    marginBottom: '16px',
                  }}
                >
                  <div style={{ textAlign: isRtl ? 'right' : 'left', overflow: 'hidden', minWidth: 0, flex: 1 }}>
                    <span style={{ fontSize: '10px', color: textSecondary, textTransform: 'uppercase', display: 'block' }}>
                      {qrIsDeepLink
                        ? (isRtl ? 'رابط إنستاباي الممسوح' : 'SCANNED INSTAPAY LINK')
                        : (isRtl ? 'العنوان الممسوح' : 'SCANNED IPA')}
                    </span>
                    <span
                      dir="ltr"
                      title={qrData}
                      style={{ fontFamily: 'monospace', fontSize: '12px', fontWeight: 700, color: textPrimary, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap', display: 'block' }}
                    >
                      {qrData}
                    </span>
                  </div>
                  <button
                    onClick={() => copyToClipboard(qrData, 'qr-handle')}
                    style={{
                      padding: '6px 10px',
                      borderRadius: '6px',
                      backgroundColor: isDark ? '#1e293b' : '#e2e8f0',
                      border: 'none',
                      color: textPrimary,
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      flexShrink: 0,
                    }}
                  >
                    {copied === 'qr-handle' ? (isRtl ? 'تم!' : 'Copied!') : (isRtl ? 'نسخ' : 'Copy')}
                  </button>
                </div>

                {/* Live Real-time Status Card */}
                <div
                  style={{
                    width: '100%',
                    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.08)' : '#f0fdf4',
                    border: isDark ? '1px solid rgba(16, 185, 129, 0.2)' : '1px solid #bbf7d0',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    textAlign: isRtl ? 'right' : 'left',
                  }}
                >
                  <div
                    style={{
                      width: '10px',
                      height: '10px',
                      borderRadius: '50%',
                      backgroundColor: BRAND.green,
                      boxShadow: `0 0 8px ${BRAND.green}`,
                      animation: 'pulseGreen 2s ease-in-out infinite',
                      flexShrink: 0,
                    }}
                  />
                  <div style={{ fontSize: '11px', color: isDark ? '#86efac' : '#166534', lineHeight: 1.4 }}>
                    <strong>{isRtl ? 'نظام التحقق اللحظي نشط: ' : 'Live Verification Active: '}</strong>
                    {isRtl
                      ? 'فور إتمام التحويل، ستتحدث هذه الصفحة تلقائياً دون الحاجة لإعادة التحميل.'
                      : 'This screen updates automatically within 3 seconds of completing the transfer.'}
                  </div>
                </div>
              </div>
              )}
              </>}
            </div>

            {/* ─── Product Order Details Card (Placed Beside Image 3) ─── */}
              {orderItems.length > 0 && (
                <div
                  className="checkout-order-details-pane"
                  style={{
                    backgroundColor: bgCard,
                    borderRadius: '20px',
                    border: `1px solid ${borderCard}`,
                    padding: '20px 24px',
                    boxShadow: isDark ? '0 10px 25px rgba(0,0,0,0.3)' : '0 10px 20px rgba(0,0,0,0.03)',
                    position: 'sticky',
                    top: '20px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      marginBottom: '14px',
                      paddingBottom: '12px',
                      borderBottom: `1px solid ${borderCard}`,
                      flexWrap: 'wrap',
                      gap: '10px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                      <div
                        style={{
                          width: '34px',
                          height: '34px',
                          borderRadius: '10px',
                          backgroundColor: isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe',
                          color: '#0284c7',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          flexShrink: 0,
                        }}
                      >
                        <ShoppingBag size={18} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800, color: textPrimary, whiteSpace: 'nowrap' }}>
                          {isRtl ? 'تفاصيل طلب المنتجات' : 'Product Order Details'}
                        </h3>
                        <span style={{ fontSize: '11.5px', color: textSecondary, whiteSpace: 'nowrap' }}>
                          {isRtl
                            ? `${orderItems.length} ${orderItems.length === 1 ? 'صنف' : 'أصناف'} (${orderItems.reduce((acc, it) => acc + (it.quantity || 1), 0)} قطعة)`
                            : `${orderItems.length} ${orderItems.length === 1 ? 'product' : 'products'} (${orderItems.reduce((acc, it) => acc + (it.quantity || 1), 0)} units)`}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      {checkout.productCategory && (
                        <div
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '4px 10px',
                            borderRadius: '8px',
                            backgroundColor: isDark ? 'rgba(56, 189, 248, 0.12)' : '#e0f2fe',
                            border: isDark ? '1px solid rgba(56, 189, 248, 0.25)' : '1px solid #bae6fd',
                            color: isDark ? '#38bdf8' : '#0284c7',
                            fontSize: '11.5px',
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                          }}
                        >
                          <Tag size={12} />
                          <span>{checkout.productCategory}</span>
                        </div>
                      )}
                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '4px 10px',
                          borderRadius: '8px',
                          backgroundColor: isDark ? '#1e293b' : '#f1f5f9',
                          border: `1px solid ${borderSubtle}`,
                          color: textSecondary,
                          fontSize: '11px',
                          fontWeight: 600,
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <Receipt size={12} />
                        <span>{isRtl ? 'فاتورة تفصيلية' : 'Itemized Receipt'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Items List */}
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {orderItems.map((item, idx) => {
                      const itemTotal = item.totalPrice ?? (item.quantity * item.unitPrice);
                      return (
                        <div
                          key={idx}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '12px',
                            padding: '12px 14px',
                            borderRadius: '12px',
                            backgroundColor: bgSubCard,
                            border: `1px solid ${borderSubtle}`,
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: '140px', flex: 1 }}>
                            <div
                              style={{
                                width: '28px',
                                height: '28px',
                                borderRadius: '7px',
                                backgroundColor: isDark ? '#0f172a' : '#ffffff',
                                border: `1px solid ${borderCard}`,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: isDark ? '#38bdf8' : '#2563eb',
                                fontSize: '11px',
                                fontWeight: 700,
                                flexShrink: 0,
                              }}
                            >
                              {idx + 1}
                            </div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: '13px', fontWeight: 700, color: textPrimary, wordBreak: 'break-word' }}>
                                {item.name}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px', fontSize: '11px', color: textSecondary, flexWrap: 'wrap' }}>
                                <span>
                                  {isRtl ? 'سعر القطعة:' : 'Unit price:'}{' '}
                                  <strong style={{ color: textPrimary, fontFamily: 'monospace' }}>{formatMoney(item.unitPrice, isRtl)}</strong>
                                </span>
                                {item.category && (
                                  <span
                                    style={{
                                      padding: '1px 6px',
                                      borderRadius: '4px',
                                      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                                      fontSize: '10px',
                                      color: textSecondary,
                                    }}
                                  >
                                    {item.category}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0, textAlign: isRtl ? 'left' : 'right' }}>
                            <span
                              style={{
                                padding: '4px 9px',
                                borderRadius: '6px',
                                backgroundColor: isDark ? 'rgba(56, 189, 248, 0.12)' : '#e0f2fe',
                                color: isDark ? '#38bdf8' : '#0284c7',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                fontFamily: 'monospace',
                              }}
                              title={isRtl ? `الكمية: ${item.quantity}` : `Quantity: ${item.quantity}`}
                            >
                              ×{item.quantity}
                            </span>
                            <div style={{ minWidth: '85px', textAlign: isRtl ? 'left' : 'right' }}>
                              <span
                                style={{
                                  fontSize: '14px',
                                  fontWeight: 800,
                                  color: BRAND.accent,
                                  fontFamily: 'monospace',
                                }}
                              >
                                {formatMoney(itemTotal, isRtl)}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Subtotal Footer */}
                  <div
                    style={{
                      marginTop: '14px',
                      paddingTop: '12px',
                      borderTop: `1px dashed ${borderCard}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '13px',
                    }}
                  >
                    <span style={{ color: textSecondary, fontWeight: 600 }}>
                      {isRtl ? 'إجمالي المنتجات المطلوب تحويله:' : 'Order Total to Transfer:'}
                    </span>
                    <span style={{ fontSize: '17px', fontWeight: 900, color: BRAND.accent, fontFamily: 'monospace' }}>
                      {formatMoney(checkout.amountEgp, isRtl)}
                    </span>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* ─── Footer (Consistent with Merchant Gateway) ─── */}
      <footer
        style={{
          borderTop: `1px solid ${borderCard}`,
          backgroundColor: bgCard,
          padding: '16px 24px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          fontSize: '12px',
          color: textSecondary,
          transition: 'all 0.25s ease',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span>Powered by</span>
          <strong style={{ color: textPrimary }}>NilePay</strong>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px' }}>
          <span>{device.platformLabel} • {device.browserLabel}</span>
          <span>•</span>
          <button
            onClick={() => setShowLookupModal(true)}
            style={{
              background: 'none',
              border: 'none',
              color: isDark ? '#38bdf8' : '#0284c7',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
              textDecoration: 'underline',
              padding: 0,
            }}
          >
            {isRtl ? 'معاينة جلسة أخرى' : 'Lookup Session'}
          </button>
        </div>
      </footer>

      {/* Lookup Modal */}
      {showLookupModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            backgroundColor: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
            backdropFilter: 'blur(3px)',
          }}
          onClick={() => setShowLookupModal(false)}
        >
          <div
            style={{
              backgroundColor: bgCard,
              border: `1px solid ${borderCard}`,
              borderRadius: '20px',
              padding: '24px',
              maxWidth: '420px',
              width: '100%',
              boxShadow: '0 25px 50px rgba(0,0,0,0.3)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ fontSize: '16px', fontWeight: 800, margin: '0 0 12px 0', color: textPrimary }}>
              {isRtl ? 'معاينة جلسة دفع أخرى' : 'Lookup Checkout Session'}
            </h3>
            <form onSubmit={handleLookupSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <input
                type="text"
                value={sessionLookupInput}
                onChange={(e) => setSessionLookupInput(e.target.value)}
                placeholder="cmt_..."
                style={{
                  padding: '10px 14px',
                  borderRadius: '10px',
                  border: `1px solid ${borderSubtle}`,
                  backgroundColor: bgSubCard,
                  color: textPrimary,
                  fontSize: '13px',
                  fontFamily: 'monospace',
                  outline: 'none',
                }}
              />
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="submit"
                  style={{
                    flex: 1,
                    padding: '10px',
                    backgroundColor: '#2563eb',
                    color: 'white',
                    border: 'none',
                    borderRadius: '10px',
                    fontWeight: 700,
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  {isRtl ? 'عرض الجلسة' : 'View Session'}
                </button>
                <button
                  type="button"
                  onClick={() => setShowLookupModal(false)}
                  style={{
                    padding: '10px 16px',
                    backgroundColor: bgSubCard,
                    border: `1px solid ${borderSubtle}`,
                    color: textPrimary,
                    borderRadius: '10px',
                    fontSize: '13px',
                    cursor: 'pointer',
                  }}
                >
                  {isRtl ? 'إلغاء' : 'Cancel'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
