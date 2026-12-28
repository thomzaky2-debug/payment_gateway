import React, { useState, useEffect, useMemo } from 'react';
import { dateLocale } from '../utils/dateLocale';
import { formatAmount, formatMoney, currencyLabel } from '../utils/money';
import { PaymentMethodLogo } from '../components/PaymentMethodLogo';
import {
  CheckCircle2,
  XCircle,
  AlertCircle,
  RefreshCw,
  Clock,
  ShieldAlert,
  ArrowRight,
  Check,
  User,
  Hash,
  TrendingUp,
  AlertTriangle,
  Repeat,
  DollarSign,
  HelpCircle,
  SlidersHorizontal,
  Link2,
  X,
  Copy,
  Search,
  ExternalLink,
  Sliders,
  Sparkles,
  ChevronRight,
  Info,
  ShieldCheck,
  ShoppingBag,
  ArrowUpRight,
  CreditCard,
  Calendar,
  TimerOff,
  ChevronDown,
} from 'lucide-react';
import { isAuthenticationFailure, retryTransientRead, transactionsApi } from '../services/api';
import { useLanguage } from '../context/LanguageContext';
import { BRAND } from '../theme/brand';
import { useTheme } from '../context/ThemeContext';

interface ReviewPageProps {
  showToast?: (type: 'success' | 'error' | 'warning' | 'info', message: string) => void;
  showConfirm?: (action: any) => void;
  onNavigate?: (page: any, subPath?: string) => void;
  subPath?: string;
  onSubPathChange?: (subPath?: string) => void;
}

function formatReviewDate(dateString: string | Date | undefined, isRtl: boolean): string {
  if (!dateString) return '—';
  try {
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString(isRtl ? 'ar-EG' : 'en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return String(dateString);
  }
}

function getRelativeTime(dateString: string | Date | undefined, isRtl: boolean): string {
  if (!dateString) return '';
  try {
    const d = new Date(dateString);
    const diffMs = Date.now() - d.getTime();
    if (isNaN(diffMs) || diffMs < 0) return '';
    const diffSec = Math.floor(diffMs / 1000);
    if (diffSec < 60) return isRtl ? 'الآن' : 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return isRtl ? `منذ ${diffMin} دقيقة` : `${diffMin}m ago`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return isRtl ? `منذ ${diffHours} ساعة` : `${diffHours}h ago`;
    const diffDays = Math.floor(diffHours / 24);
    if (diffDays === 1) return isRtl ? 'أمس' : 'Yesterday';
    if (diffDays < 7) return isRtl ? `منذ ${diffDays} أيام` : `${diffDays}d ago`;
    return d.toLocaleDateString(isRtl ? 'ar-EG' : 'en-US', { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

type CaseType =
  | 'ALL'
  | 'UNDERPAID'
  | 'OVERPAID'
  | 'LATE_PAYMENT'
  | 'HANDLE_MISMATCH'
  | 'DUPLICATE_SUSPECT'
  | 'HIGH_VALUE_REVIEW'
  | 'UNMATCHED';

function parseCaseTypeFromSubPath(sub?: string): CaseType {
  if (!sub) return 'ALL';
  const clean = sub.toLowerCase().replace(/[-_]/g, '');
  if (clean.includes('underpaid')) return 'UNDERPAID';
  if (clean.includes('overpaid')) return 'OVERPAID';
  if (clean.includes('late') || clean.includes('expired')) return 'LATE_PAYMENT';
  if (clean.includes('handle') || clean.includes('sender')) return 'HANDLE_MISMATCH';
  if (clean.includes('dup')) return 'DUPLICATE_SUSPECT';
  if (clean.includes('risk') || clean.includes('high')) return 'HIGH_VALUE_REVIEW';
  if (clean.includes('unmatch')) return 'UNMATCHED';
  return 'ALL';
}

function subPathFromCaseType(caseType: CaseType): string {
  switch (caseType) {
    case 'UNDERPAID':
      return 'underpaid';
    case 'OVERPAID':
      return 'overpaid';
    case 'LATE_PAYMENT':
      return 'late';
    case 'HANDLE_MISMATCH':
      return 'sender';
    case 'DUPLICATE_SUSPECT':
      return 'duplicate';
    case 'HIGH_VALUE_REVIEW':
      return 'risk';
    case 'UNMATCHED':
      return 'unmatched';
    default:
      return '';
  }
}

export function ReviewPage({ showToast, showConfirm, onNavigate, subPath, onSubPathChange }: ReviewPageProps) {
  const { isRtl } = useLanguage();
  const { isDark } = useTheme();

  const [mismatched, setMismatched] = useState<any[]>([]);
  const [openCheckouts, setOpenCheckouts] = useState<any[]>([]);
  const [attachFor, setAttachFor] = useState<any | null>(null);
  const [attachSession, setAttachSession] = useState('');
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [underpaid, setUnderpaid] = useState<any[]>([]);
  const [overpaid, setOverpaid] = useState<any[]>([]);
  const [latePayments, setLatePayments] = useState<any[]>([]);
  const [expiredCheckouts, setExpiredCheckouts] = useState<any[]>([]);
  const [handleMismatch, setHandleMismatch] = useState<any[]>([]);
  const [duplicateSuspect, setDuplicateSuspect] = useState<any[]>([]);
  const [highValueRisk, setHighValueRisk] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<CaseType>(() => parseCaseTypeFromSubPath(subPath));
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [processingId, setProcessingId] = useState<string | null>(null);

  useEffect(() => {
    if (subPath !== undefined) {
      setActiveTab(parseCaseTypeFromSubPath(subPath));
    }
  }, [subPath]);

  const handleTabClick = (caseType: CaseType) => {
    setActiveTab(caseType);
    onSubPathChange?.(subPathFromCaseType(caseType));
  };

  // Preselect the checkout whose amount matches the payment exactly, so the
  // common case is one tap plus a confirmation.
  const suggestCheckoutFor = (payment: any): string => {
    const exact = openCheckouts.find(
      (row) => Math.round(Number(row.amountEgp) * 100) === Math.round(Number(payment.amountEgp) * 100)
    );
    return exact?.sessionId || openCheckouts[0]?.sessionId || '';
  };

  const attachPayment = async (payment: any) => {
    if (!attachSession) return;
    setAttachBusy(true);
    setAttachError(null);
    try {
      const res = await transactionsApi.attachReviewItem(payment.id, attachSession);
      if (res?.ok) {
        if (showToast) {
          showToast(
            'success',
            isRtl
              ? 'تم ربط الدفعة بالطلب وتأكيده'
              : res.settledExpiredCheckout
                ? 'Payment attached and the expired checkout was settled'
                : 'Payment attached and the checkout confirmed'
          );
        }
        setAttachFor(null);
        setAttachSession('');
        fetchQueue();
      } else {
        setAttachError(res?.error || (isRtl ? 'تعذّر ربط الدفعة' : 'Could not attach the payment'));
      }
    } catch (err: any) {
      setAttachError(
        err?.response?.data?.error || (isRtl ? 'تعذّر ربط الدفعة' : 'Could not attach the payment')
      );
    } finally {
      setAttachBusy(false);
    }
  };

  const copyText = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => {
      setCopiedId(null);
    }, 2000);
    if (showToast) {
      showToast('info', isRtl ? 'تم النسخ للحافظة' : 'Copied to clipboard');
    }
  };

  const fetchQueue = async () => {
    setLoading(true);
    try {
      const data = await retryTransientRead(() => transactionsApi.getReviewQueue());
      if (data.ok && data.reviewQueue) {
        setMismatched(data.reviewQueue.mismatched || []);
        setOpenCheckouts(data.reviewQueue.openCheckouts || []);
        setUnderpaid(data.reviewQueue.underpaid || []);
        setOverpaid(data.reviewQueue.overpaid || []);
        setLatePayments(data.reviewQueue.latePayments || []);
        setExpiredCheckouts(data.reviewQueue.expiredCheckouts || []);
        setHandleMismatch(data.reviewQueue.handleMismatch || []);
        setDuplicateSuspect(data.reviewQueue.duplicateSuspect || []);
        setHighValueRisk(data.reviewQueue.highValueRisk || []);
      }
    } catch (err: any) {
      if (showToast) {
        showToast(
          isAuthenticationFailure(err) ? 'warning' : 'error',
          isAuthenticationFailure(err)
            ? (isRtl ? 'انتهت جلسة الدخول. سجّل الدخول مرة أخرى لعرض قائمة المراجعة.' : 'Your session has expired. Sign in again to view the review queue.')
            : (isRtl ? 'قائمة المراجعة غير متاحة مؤقتاً. أعد المحاولة بعد لحظات.' : 'The review queue is temporarily unavailable. Please retry in a moment.')
        );
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQueue();
  }, []);

  const totalPending =
    mismatched.length +
    underpaid.length +
    overpaid.length +
    latePayments.length +
    handleMismatch.length +
    duplicateSuspect.length +
    highValueRisk.length;

  // Filter helper based on search query
  const matchesSearch = (item: any) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase().trim();
    return (
      (item.sessionId && item.sessionId.toLowerCase().includes(q)) ||
      (item.senderHandle && item.senderHandle.toLowerCase().includes(q)) ||
      (item.detectedRef && item.detectedRef.toLowerCase().includes(q)) ||
      (item.reference && item.reference.toLowerCase().includes(q)) ||
      (item.note && item.note.toLowerCase().includes(q)) ||
      (item.amountEgp && String(item.amountEgp).includes(q))
    );
  };

  // Deduplicated Late / Expired combined list
  const lateAndExpiredList = useMemo(() => {
    const seen = new Set<string>();
    const combined: any[] = [];
    for (const item of [...latePayments, ...expiredCheckouts]) {
      const key = String(item?.sessionId || item?.id || '');
      if (key && seen.has(key)) continue;
      if (key) seen.add(key);
      combined.push(item);
    }
    return combined;
  }, [latePayments, expiredCheckouts]);

  // Filtered lists
  const filteredUnderpaid = useMemo(() => underpaid.filter(matchesSearch), [underpaid, searchQuery]);
  const filteredOverpaid = useMemo(() => overpaid.filter(matchesSearch), [overpaid, searchQuery]);
  const filteredLate = useMemo(() => lateAndExpiredList.filter(matchesSearch), [lateAndExpiredList, searchQuery]);
  const filteredHandle = useMemo(() => handleMismatch.filter(matchesSearch), [handleMismatch, searchQuery]);
  const filteredDuplicate = useMemo(() => duplicateSuspect.filter(matchesSearch), [duplicateSuspect, searchQuery]);
  const filteredRisk = useMemo(() => highValueRisk.filter(matchesSearch), [highValueRisk, searchQuery]);
  const filteredMismatched = useMemo(() => mismatched.filter(matchesSearch), [mismatched, searchQuery]);

  const totalFilteredCount =
    (activeTab === 'ALL' || activeTab === 'LATE_PAYMENT' ? filteredLate.length : 0) +
    (activeTab === 'ALL' || activeTab === 'HANDLE_MISMATCH' ? filteredHandle.length : 0) +
    (activeTab === 'ALL' || activeTab === 'DUPLICATE_SUSPECT' ? filteredDuplicate.length : 0) +
    (activeTab === 'ALL' || activeTab === 'HIGH_VALUE_REVIEW' ? filteredRisk.length : 0) +
    (activeTab === 'ALL' || activeTab === 'UNMATCHED' ? filteredMismatched.length : 0) +
    (activeTab === 'ALL' || activeTab === 'UNDERPAID' ? filteredUnderpaid.length : 0) +
    (activeTab === 'ALL' || activeTab === 'OVERPAID' ? filteredOverpaid.length : 0);

  // Handler for Confirm / Accept
  const handleConfirmSession = (item: any, caseTitle: string) => {
    const detected = Number(item.detectedAmountEgp || item.amountEgp || 0);

    const executeConfirm = async () => {
      setProcessingId(item.sessionId);
      try {
        const res = await transactionsApi.confirm(item.sessionId);
        if (res.ok) {
          if (showToast) {
            showToast(
              'success',
              isRtl ? `تم اعتماد وتأكيد الجلسة ${item.sessionId} بنجاح!` : `Session ${item.sessionId} confirmed!`
            );
          }
          fetchQueue();
        } else {
          if (showToast) showToast('error', res.error || (isRtl ? 'فشل التأكيد' : 'Failed to confirm'));
        }
      } catch {
        if (showToast) showToast('error', isRtl ? 'خطأ أثناء تأكيد المعاملة' : 'Error confirming payment');
      } finally {
        setProcessingId(null);
      }
    };

    const walletCheck = item.paymentMethod === 'VODAFONE_CASH'
      ? (isRtl
        ? 'هل تحققت من رقم العملية والمبلغ في سجل محفظة فودافون كاش؟ سيؤدي التأكيد إلى إتمام الطلب.'
        : 'Have you verified the reference and amount in your Vodafone Cash wallet history? Confirming will complete the order.')
      : null;
    if (!showConfirm) {
      if (
        window.confirm(
          walletCheck ?? (isRtl
            ? `تأكيد الجلسة ${item.sessionId} بمبلغ ${formatMoney(detected, isRtl)}؟`
            : `Confirm session ${item.sessionId} for ${formatMoney(detected, isRtl)}?`)
        )
      ) {
        void executeConfirm();
      }
      return;
    }

    showConfirm({
      title: isRtl ? `تأكيد المعاملة (${caseTitle})` : `Accept & Confirm (${caseTitle})`,
      message: walletCheck ?? (isRtl
        ? `هل أنت متأكد من رغبتك في اعتماد الجلسة ${item.sessionId} كمؤكدة بمبلغ ${formatMoney(detected, isRtl)}؟ سيتم إتمام الطلب وتفعيل إشعار الويب هوك الخاص بك.`
        : `Are you sure you want to mark session ${item.sessionId} as CONFIRMED for ${formatMoney(detected, isRtl)}? This will complete the order and trigger your webhook callback.`),
      confirmLabel: isRtl ? 'قبول وتأكيد' : 'Accept & Confirm',
      cancelLabel: isRtl ? 'إلغاء' : 'Cancel',
      variant: 'warning',
      onConfirm: executeConfirm,
    });
  };

  // Handler for Reject
  const handleRejectSession = (item: any) => {
    const executeReject = async () => {
      setProcessingId(item.sessionId);
      try {
        const res = await transactionsApi.reject(item.sessionId);
        if (res.ok) {
          if (showToast) {
            showToast(
              'info',
              isRtl ? `تم رفض الجلسة ${item.sessionId}` : `Session ${item.sessionId} rejected`
            );
          }
          fetchQueue();
        } else {
          if (showToast) showToast('error', res.error || (isRtl ? 'فشل الرفض' : 'Failed to reject'));
        }
      } catch {
        if (showToast) showToast('error', isRtl ? 'خطأ أثناء رفض المعاملة' : 'Error rejecting payment');
      } finally {
        setProcessingId(null);
      }
    };

    if (!showConfirm) {
      if (
        window.confirm(
          isRtl
            ? `هل أنت متأكد من رفض الجلسة ${item.sessionId}؟`
            : `Reject session ${item.sessionId}?`
        )
      ) {
        void executeReject();
      }
      return;
    }

    showConfirm({
      title: isRtl ? 'رفض المعاملة' : 'Reject Transaction',
      message: isRtl
        ? `هل أنت متأكد من رفض الجلسة ${item.sessionId} وإلغائها؟ سيتم وسمها كـ REJECTED.`
        : `Are you sure you want to reject and cancel session ${item.sessionId}? It will be marked as REJECTED.`,
      confirmLabel: isRtl ? 'رفض وإلغاء' : 'Reject & Cancel',
      cancelLabel: isRtl ? 'تراجع' : 'Back',
      variant: 'danger',
      onConfirm: executeReject,
    });
  };

  // Categories config
  const categories = [
    {
      type: 'ALL' as CaseType,
      labelEn: 'All Cases',
      labelAr: 'جميع الحالات',
      cardTitleEn: 'Awaiting Review (All)',
      cardTitleAr: 'بانتظار المراجعة (الكل)',
      count: totalPending,
      icon: SlidersHorizontal,
      color: '#3b82f6',
      lightBg: '#eff6ff',
      darkBg: 'rgba(59, 130, 246, 0.15)',
    },
    {
      type: 'LATE_PAYMENT' as CaseType,
      labelEn: 'Late / Expired',
      labelAr: 'متأخر / منتهي',
      cardTitleEn: 'Late / Expired',
      cardTitleAr: 'متأخر / منتهي',
      count: lateAndExpiredList.length,
      icon: Clock,
      color: '#a855f7',
      lightBg: '#faf5ff',
      darkBg: 'rgba(168, 85, 247, 0.15)',
    },
    {
      type: 'HANDLE_MISMATCH' as CaseType,
      labelEn: 'Sender Mismatch',
      labelAr: 'اختلاف المرسل',
      cardTitleEn: 'Sender Mismatch',
      cardTitleAr: 'اختلاف المرسل',
      count: handleMismatch.length,
      icon: User,
      color: '#0ea5e9',
      lightBg: '#f0f9ff',
      darkBg: 'rgba(14, 165, 233, 0.15)',
    },
    {
      type: 'DUPLICATE_SUSPECT' as CaseType,
      labelEn: 'Duplicate Suspect',
      labelAr: 'اشتباه تكرار',
      cardTitleEn: 'Duplicate Suspect',
      cardTitleAr: 'اشتباه تكرار',
      count: duplicateSuspect.length,
      icon: Repeat,
      color: '#f59e0b',
      lightBg: '#fffbeb',
      darkBg: 'rgba(245, 158, 11, 0.15)',
    },
    {
      type: 'HIGH_VALUE_REVIEW' as CaseType,
      labelEn: 'Risk Review',
      labelAr: 'مراجعة أمنية',
      cardTitleEn: 'Risk Review',
      cardTitleAr: 'مراجعة أمنية',
      count: highValueRisk.length,
      icon: ShieldAlert,
      color: '#ec4899',
      lightBg: '#fdf2f8',
      darkBg: 'rgba(236, 72, 153, 0.15)',
    },
    {
      type: 'UNMATCHED' as CaseType,
      labelEn: 'Direct Unmatched',
      labelAr: 'تحويلات يتيمة',
      cardTitleEn: 'Direct Unmatched',
      cardTitleAr: 'تحويلات يتيمة',
      count: mismatched.length,
      icon: HelpCircle,
      color: '#ef4444',
      lightBg: '#fef2f2',
      darkBg: 'rgba(239, 68, 68, 0.15)',
    },
    {
      type: 'UNDERPAID' as CaseType,
      labelEn: 'Underpaid',
      labelAr: 'مبالغ ناقصة',
      cardTitleEn: 'Underpaid',
      cardTitleAr: 'مبالغ ناقصة',
      count: underpaid.length,
      icon: AlertCircle,
      color: '#f97316',
      lightBg: '#fff7ed',
      darkBg: 'rgba(249, 115, 22, 0.15)',
    },
    {
      type: 'OVERPAID' as CaseType,
      labelEn: 'Overpaid',
      labelAr: 'مبالغ زائدة',
      cardTitleEn: 'Overpaid',
      cardTitleAr: 'مبالغ زائدة',
      count: overpaid.length,
      icon: TrendingUp,
      color: BRAND.accent,
      lightBg: '#ecfdf5',
      darkBg: 'rgba(16, 185, 129, 0.15)',
    },
  ];

  // Render a Transaction Card
  const renderTransactionCard = (
    item: any,
    index: number,
    cfg: {
      badgeText: string;
      badgeColor: string;
      badgeBg: string;
      badgeBorder: string;
      actionLabel: string;
      actionIcon: React.ReactNode;
      caseTitle: string;
      icon: React.ReactNode;
      explanationEn: string;
      explanationAr: string;
    }
  ) => {
    if (item.status === 'EXPIRED' && item.detectedAmountEgp == null) {
      const isSessCopied = copiedId === `sess-${item.sessionId}`;
      const isSenderCopied = copiedId === `sender-${item.id}`;
      const isLinkCopied = copiedId === `link-${item.sessionId}`;
      const checkoutUrl = `${window.location.origin}/pay/${item.sessionId}`;

      const noteRaw = item.note || '';
      const cleanNote = noteRaw
        .replace(/\s*\(Expected:\s*[^)]+\)/i, '')
        .replace(/\s*\(Duplicate[^\)]*\)/i, '')
        .replace(/\s*\(Flagged[^\)]*\)/i, '')
        .trim();

      const elapsed = getRelativeTime(item.expiresAt || item.createdAt, isRtl);

      return (
        <div
          key={item.id}
          className="review-tx-card review-expired-card"
          style={{
            backgroundColor: isDark ? '#111827' : '#ffffff',
            borderRadius: '16px',
            border: isDark ? '1px solid rgba(51, 65, 85, 0.45)' : '1px solid #e2e8f0',
            boxShadow: isDark
              ? '0 6px 20px -4px rgba(0,0,0,0.45)'
              : '0 4px 16px rgba(0,0,0,0.05)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            transition: 'transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease',
          }}
        >
          {/* Card Header: Expired Badge, Sequence #, Relative Elapsed */}
          <div
            style={{
              padding: '12px 16px',
              borderBottom: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid #f1f5f9',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              flexWrap: 'wrap',
              background: isDark
                ? 'linear-gradient(180deg, rgba(245, 158, 11, 0.04) 0%, transparent 100%)'
                : 'linear-gradient(180deg, #fffbeb 0%, #ffffff 100%)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flexWrap: 'wrap' }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '4px 9px',
                  borderRadius: '8px',
                  backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#fef3c7',
                  border: isDark ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid #fde68a',
                  color: '#f59e0b',
                  fontSize: '11px',
                  fontWeight: 700,
                  letterSpacing: '0.02em',
                  flexShrink: 0,
                }}
              >
                <Clock size={12} />
                <span>{isRtl ? 'جلسة منتهية الصلاحية' : 'EXPIRED SESSION'}</span>
              </span>

              <PaymentMethodLogo method={item.paymentMethod} size={14} showLabel asPill isRtl={isRtl} />

              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 700,
                  color: isDark ? '#64748b' : '#94a3b8',
                  fontFamily: 'monospace',
                }}
              >
                #{index + 1}
              </span>
            </div>

            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                fontSize: '11px',
                color: isDark ? '#94a3b8' : '#64748b',
                fontWeight: 500,
              }}
              title={`${isRtl ? 'انتهت في' : 'Expired at'}: ${formatReviewDate(item.expiresAt, isRtl)}`}
            >
              <Clock size={12} />
              <span>
                {item.expiresAt
                  ? `${isRtl ? 'انتهت' : 'Expired'} ${elapsed || formatReviewDate(item.expiresAt, isRtl)}`
                  : (isRtl ? 'منتهية' : 'Expired')}
              </span>
            </div>
          </div>

          {/* Card Body */}
          <div style={{ padding: '11px 13px', display: 'flex', flexDirection: 'column', gap: '9px', flex: 1 }}>
            {/* Session ID & Clean Note / Category */}
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                  <span style={{ fontSize: '11px', color: isDark ? '#64748b' : '#94a3b8', fontWeight: 600 }}>SESSION:</span>
                  <span
                    style={{
                      fontFamily: 'monospace',
                      fontSize: '13px',
                      fontWeight: 700,
                      color: isDark ? '#38bdf8' : '#0284c7',
                      wordBreak: 'break-all',
                    }}
                  >
                    {item.sessionId}
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText(item.sessionId, `sess-${item.sessionId}`)}
                    title={isRtl ? 'نسخ معرف الجلسة' : 'Copy Session ID'}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: '2px',
                      cursor: 'pointer',
                      color: isSessCopied ? BRAND.accent : (isDark ? '#64748b' : '#94a3b8'),
                      display: 'inline-flex',
                      alignItems: 'center',
                    }}
                  >
                    {isSessCopied ? <Check size={12} /> : <Copy size={12} />}
                  </button>
                </div>

                {item.productCategory && (
                  <span
                    style={{
                      fontSize: '11px',
                      fontWeight: 600,
                      padding: '2px 8px',
                      borderRadius: '6px',
                      backgroundColor: isDark ? 'rgba(56, 189, 248, 0.1)' : '#f0f9ff',
                      color: isDark ? '#38bdf8' : '#0284c7',
                      border: isDark ? '1px solid rgba(56, 189, 248, 0.25)' : '1px solid #bae6fd',
                    }}
                  >
                    {item.productCategory === 'PRODUCT_ORDER' ? (isRtl ? 'طلب منتجات' : 'Product Order') : item.productCategory}
                  </span>
                )}
              </div>

              {cleanNote && (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    marginTop: '6px',
                    fontSize: '12.5px',
                    fontWeight: 600,
                    color: isDark ? '#e2e8f0' : '#1e293b',
                  }}
                >
                  <ShoppingBag size={13} color={isDark ? '#94a3b8' : '#64748b'} />
                  <span>{cleanNote}</span>
                </div>
              )}
            </div>

            {/* Financial & Customer Cardlet */}
            <div
              style={{
                borderRadius: '12px',
                padding: '12px 14px',
                backgroundColor: isDark ? 'rgba(15, 23, 42, 0.65)' : '#f8fafc',
                border: isDark ? '1px solid rgba(51, 65, 85, 0.45)' : '1px solid #e2e8f0',
                display: 'grid',
                gridTemplateColumns: 'minmax(120px, 1fr) minmax(160px, 1.4fr)',
                gap: '12px',
                alignItems: 'center',
              }}
            >
              {/* Requested Amount */}
              <div>
                <div style={{ fontSize: '10px', fontWeight: 700, color: isDark ? '#94a3b8' : '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  {isRtl ? 'المبلغ المطلوب' : 'Requested Amount'}
                </div>
                <div style={{ fontSize: '18px', fontWeight: 800, color: isDark ? '#f8fafc' : '#0f172a', marginTop: '2px', fontFamily: 'monospace' }}>
                  {Number(item.amountEgp || 0).toFixed(2)}{' '}
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#f59e0b' }}>{currencyLabel(isRtl)}</span>
                </div>
              </div>

              {/* Intended Payer Handle */}
              <div style={{ borderInlineStart: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid #e2e8f0', paddingInlineStart: '12px' }}>
                <div style={{ fontSize: '10px', fontWeight: 700, color: isDark ? '#94a3b8' : '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                  {item.paymentMethod === 'VODAFONE_CASH'
                    ? (isRtl ? 'محفظة العميل المتوقعة' : 'Intended Payer Wallet')
                    : (isRtl ? 'حساب العميل المتوقع' : 'Intended Payer IPA')}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', marginTop: '3px' }}>
                  <User size={13} style={{ color: isDark ? '#94a3b8' : '#64748b', flexShrink: 0 }} />
                  <span
                    dir="ltr"
                    style={{
                      fontFamily: 'monospace',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      color: isDark ? '#cbd5e1' : '#334155',
                      unicodeBidi: 'isolate',
                      whiteSpace: 'nowrap',
                      textAlign: 'start',
                    }}
                    title={item.senderHandle}
                  >
                    {item.senderHandle || '—'}
                  </span>
                  {item.senderHandle && (
                    <button
                      type="button"
                      onClick={() => copyText(item.senderHandle, `sender-${item.id}`)}
                      title={isRtl ? 'نسخ الحساب' : 'Copy Handle'}
                      style={{
                        background: 'none',
                        border: 'none',
                        padding: '1px',
                        cursor: 'pointer',
                        color: isSenderCopied ? BRAND.accent : (isDark ? '#64748b' : '#94a3b8'),
                        display: 'inline-flex',
                        alignItems: 'center',
                        flexShrink: 0,
                      }}
                    >
                      {isSenderCopied ? <Check size={11} /> : <Copy size={11} />}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Timestamps Timeline */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                fontSize: '11.5px',
                color: isDark ? '#94a3b8' : '#64748b',
                padding: '7px 10px',
                borderRadius: '8px',
                backgroundColor: isDark ? 'rgba(30, 41, 59, 0.4)' : '#f1f5f9',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                <span style={{ fontWeight: 600 }}>{isRtl ? 'تم الإنشاء:' : 'Created:'}</span>
                <span>{formatReviewDate(item.createdAt, isRtl)}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', color: '#f59e0b' }}>
                <span style={{ fontWeight: 600 }}>{isRtl ? 'انتهت الصلاحية:' : 'Expired:'}</span>
                <span>{formatReviewDate(item.expiresAt, isRtl)}</span>
              </div>
            </div>

            {/* Advisory Status & Action Footer */}
            <div
              style={{
                marginTop: 'auto',
                paddingTop: '10px',
                borderTop: isDark ? '1px solid rgba(51, 65, 85, 0.35)' : '1px solid #f1f5f9',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '11.5px', color: isDark ? '#94a3b8' : '#64748b' }}>
                <AlertCircle size={13} style={{ color: '#f59e0b', flexShrink: 0 }} />
                <span>
                  {isRtl
                    ? 'لم يُرصد دفع بنكي ضمن مهلة الجلسة (للعرض فقط)'
                    : 'No payment detected within TTL (Read-only)'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <button
                  type="button"
                  onClick={() => copyText(checkoutUrl, `link-${item.sessionId}`)}
                  title={isRtl ? 'نسخ رابط صفحة الدفع' : 'Copy Checkout URL'}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '5px 9px',
                    borderRadius: '7px',
                    fontSize: '11px',
                    fontWeight: 600,
                    backgroundColor: isDark ? 'rgba(51, 65, 85, 0.4)' : '#f1f5f9',
                    border: isDark ? '1px solid rgba(71, 85, 105, 0.4)' : '1px solid #cbd5e1',
                    color: isLinkCopied ? BRAND.accent : (isDark ? '#cbd5e1' : '#475569'),
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  {isLinkCopied ? <Check size={11} /> : <Copy size={11} />}
                  <span>{isLinkCopied ? (isRtl ? 'تم النسخ' : 'Copied!') : (isRtl ? 'نسخ الرابط' : 'Copy Link')}</span>
                </button>

                <a
                  href={`/pay/${item.sessionId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={isRtl ? 'فتح صفحة الدفع المنتهية' : 'Open Expired Checkout Page'}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '5px 9px',
                    borderRadius: '7px',
                    fontSize: '11px',
                    fontWeight: 600,
                    backgroundColor: isDark ? 'rgba(56, 189, 248, 0.1)' : '#f0f9ff',
                    border: isDark ? '1px solid rgba(56, 189, 248, 0.25)' : '1px solid #bae6fd',
                    color: isDark ? '#38bdf8' : '#0284c7',
                    textDecoration: 'none',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease',
                  }}
                >
                  <ExternalLink size={11} />
                  <span>{isRtl ? 'معاينة' : 'Preview'}</span>
                </a>
              </div>
            </div>
          </div>
        </div>
      );
    }
    const expected = Number(item.amountEgp || 0);
    const detected = Number(item.detectedAmountEgp || item.amountEgp || 0);
    const diff = detected - expected;
    const isProcessing = processingId === item.sessionId;

    // Extract contextual hints from note if present
    const noteRaw = item.note || '';
    const expectedHandleMatch = noteRaw.match(/\(Expected:\s*([^)]+)\)/i);
    const dupNoteMatch = noteRaw.match(/\(Duplicate[^\)]*\)/i);

    const cleanNote = noteRaw
      .replace(/\s*\(Expected:\s*[^)]+\)/i, '')
      .replace(/\s*\(Duplicate[^\)]*\)/i, '')
      .replace(/\s*\(Flagged[^\)]*\)/i, '')
      .trim();

    const expectedHandle = expectedHandleMatch ? expectedHandleMatch[1].trim() : null;
    const dupNoteRaw = dupNoteMatch ? dupNoteMatch[0].replace(/[()]/g, '').trim() : null;
    // The duplicate warning is prose the gateway writes into the checkout note,
    // so it arrives in English. Render the known shape in Arabic instead.
    const localizeDuration = (value: string) => {
      const minutes = value.match(/^(\d+)\s*m$/i);
      if (minutes) return isRtl ? `${minutes[1]} دقائق` : value;
      const hours = value.match(/^(\d+)\s*h$/i);
      if (hours) return isRtl ? `${hours[1]} ساعة` : value;
      return value;
    };
    const dupNote = dupNoteRaw && isRtl
      ? (() => {
          const shape = dupNoteRaw.match(/^Duplicate transfer (.+?) apart$/i);
          return shape ? `تحويل مكرر بفارق ${localizeDuration(shape[1])}` : dupNoteRaw;
        })()
      : dupNoteRaw;

    return (
      <div
        key={item.id}
        className="review-tx-card"
        style={{
          backgroundColor: isDark ? '#111827' : '#ffffff',
          borderRadius: '16px',
          border: isDark ? '1px solid rgba(51, 65, 85, 0.45)' : '1px solid #e2e8f0',
          boxShadow: isDark
            ? '0 6px 20px -4px rgba(0,0,0,0.45)'
            : '0 4px 16px rgba(0,0,0,0.05)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          transition: 'transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease',
        }}
      >
        {/* Card Header: Type Badge, Index, Session ID, Relative Time */}
        <div
          style={{
            padding: '9px 13px',
            borderBottom: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid #f1f5f9',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            flexWrap: 'wrap',
            background: isDark
              ? 'linear-gradient(180deg, rgba(255,255,255,0.02) 0%, transparent 100%)'
              : 'linear-gradient(180deg, #f8fafc 0%, #ffffff 100%)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flexWrap: 'wrap' }}>
            {/* Category Pill */}
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '4px 9px',
                borderRadius: '8px',
                backgroundColor: cfg.badgeBg,
                border: `1px solid ${cfg.badgeBorder}`,
                color: cfg.badgeColor,
                fontSize: '11px',
                fontWeight: 700,
                letterSpacing: '0.02em',
                flexShrink: 0,
              }}
            >
              {cfg.icon}
              <span>{cfg.badgeText}</span>
            </span>

            <PaymentMethodLogo method={item.paymentMethod} size={14} showLabel asPill isRtl={isRtl} />

            {/* Sequence Counter */}
            <span
              style={{
                fontSize: '11px',
                fontWeight: 700,
                color: isDark ? '#64748b' : '#94a3b8',
                fontFamily: 'monospace',
              }}
            >
              #{index + 1}
            </span>
          </div>

          {/* Time Badge */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              fontSize: '11px',
              color: isDark ? '#94a3b8' : '#64748b',
              fontWeight: 500,
            }}
            title={formatReviewDate(item.createdAt, isRtl)}
          >
            <Clock size={12} />
            <span>{getRelativeTime(item.createdAt, isRtl) || formatReviewDate(item.createdAt, isRtl)}</span>
          </div>
        </div>

        {/* Card Body: two lines. Everything a decision needs (amounts, sender,
            reference, age) stays on the face; the long "why" sits behind the
            disclosure on the second line. */}
        <div style={{ padding: '11px 13px', display: 'flex', flexDirection: 'column', gap: '8px', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0 }}>
              <span style={{ fontSize: '10px', fontWeight: 700, color: isDark ? '#64748b' : '#94a3b8', letterSpacing: '0.03em' }}>SESSION</span>
              <span style={{ fontFamily: 'monospace', fontSize: '12px', fontWeight: 700, color: isDark ? '#38bdf8' : '#0284c7', overflowWrap: 'anywhere' }}>{item.sessionId}</span>
              <button
                type="button"
                onClick={() => copyText(item.sessionId, `sess-${item.sessionId}`)}
                title={isRtl ? 'نسخ معرف الجلسة' : 'Copy Session ID'}
                style={{ background: 'none', border: 'none', padding: '1px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', color: copiedId === `sess-${item.sessionId}` ? BRAND.green : (isDark ? '#64748b' : '#94a3b8') }}
              >
                {copiedId === `sess-${item.sessionId}` ? <Check size={11} /> : <Copy size={11} />}
              </button>
            </div>

            {cleanNote && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: 600, color: isDark ? '#e2e8f0' : '#1e293b', minWidth: 0 }}>
                <ShoppingBag size={12} color={isDark ? '#94a3b8' : '#64748b'} />
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{cleanNote}</span>
              </span>
            )}

            {item.productCategory && (
              <span style={{ fontSize: '10.5px', fontWeight: 600, padding: '1px 7px', borderRadius: '6px', backgroundColor: isDark ? 'rgba(56, 189, 248, 0.1)' : '#f0f9ff', color: isDark ? '#38bdf8' : '#0284c7', border: isDark ? '1px solid rgba(56, 189, 248, 0.25)' : '1px solid #bae6fd' }}>
                {item.productCategory === 'PRODUCT_ORDER' ? (isRtl ? 'طلب منتجات' : 'Product Order') : item.productCategory}
              </span>
            )}

            <div style={{ marginInlineStart: 'auto', display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '10px', fontWeight: 700, color: isDark ? '#94a3b8' : '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>{isRtl ? 'المطلوب' : 'Expected'}</span>
              <strong style={{ fontFamily: 'monospace', fontSize: '13px', fontWeight: 800, color: isDark ? '#f8fafc' : '#0f172a' }}>{formatMoney(expected, isRtl)}</strong>
              <ArrowRight size={12} color={isDark ? '#475569' : '#cbd5e1'} />
              <strong style={{ fontFamily: 'monospace', fontSize: '13px', fontWeight: 800, color: BRAND.accent }}>{formatMoney(detected, isRtl)}</strong>
              <span
                style={{
                  padding: '2px 7px',
                  borderRadius: '6px',
                  fontSize: '10.5px',
                  fontWeight: 800,
                  backgroundColor: diff === 0 ? (isDark ? 'rgba(100, 116, 139, 0.15)' : '#f1f5f9') : diff > 0 ? (isDark ? 'rgba(16, 185, 129, 0.15)' : '#d1fae5') : (isDark ? 'rgba(239, 68, 68, 0.15)' : '#fee2e2'),
                  color: diff === 0 ? (isDark ? '#94a3b8' : '#64748b') : diff > 0 ? BRAND.accent : '#ef4444',
                  border: diff === 0 ? (isDark ? '1px solid rgba(100, 116, 139, 0.3)' : '1px solid #cbd5e1') : diff > 0 ? (isDark ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid #a7f3d0') : (isDark ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid #fca5a5'),
                }}
              >
                {diff === 0 ? (isRtl ? 'مطابق تماماً' : 'Exact Match') : diff > 0 ? `+${formatMoney(diff, isRtl)}` : `-${formatMoney(Math.abs(diff), isRtl)}`}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', fontSize: '11px', color: isDark ? '#94a3b8' : '#64748b' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', minWidth: 0 }}>
              <User size={11} />
              <span>{isRtl ? 'المرسل:' : 'From:'}</span>
              <strong style={{ fontFamily: 'monospace', color: isDark ? '#f8fafc' : '#0f172a', overflowWrap: 'anywhere' }}>{item.senderHandle || '—'}</strong>
              {item.senderHandle && (
                <button
                  type="button"
                  onClick={() => copyText(item.senderHandle, `sender-${item.id}`)}
                  title={isRtl ? 'نسخ الحساب' : 'Copy Handle'}
                  style={{ background: 'none', border: 'none', padding: '1px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', color: copiedId === `sender-${item.id}` ? BRAND.green : (isDark ? '#64748b' : '#94a3b8') }}
                >
                  {copiedId === `sender-${item.id}` ? <Check size={11} /> : <Copy size={11} />}
                </button>
              )}
            </span>

            {item.paymentMethod === 'VODAFONE_CASH' && item.recipientHandle && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                <span>{isRtl ? 'المحفظة المستلمة' : 'Receiving wallet'}</span>
                <strong dir="ltr" style={{ fontFamily: 'monospace' }}>{item.recipientHandle}</strong>
              </span>
            )}

            {item.detectedRef && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                <span>REF:</span>
                <strong style={{ fontFamily: 'monospace', color: BRAND.accent }}>#{item.detectedRef}</strong>
                <button
                  type="button"
                  onClick={() => copyText(item.detectedRef, `ref-${item.id}`)}
                  title={isRtl ? 'نسخ المرجع' : 'Copy reference'}
                  style={{ background: 'none', border: 'none', padding: '1px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', color: copiedId === `ref-${item.id}` ? BRAND.green : (isDark ? '#64748b' : '#94a3b8') }}
                >
                  {copiedId === `ref-${item.id}` ? <Check size={11} /> : <Copy size={11} />}
                </button>
              </span>
            )}

            <details style={{ marginInlineStart: 'auto', maxWidth: '100%' }}>
              <summary style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', listStyle: 'none', fontSize: '11px', fontWeight: 700, color: cfg.badgeColor }}>
                <Info size={11} />
                <span>{cfg.caseTitle}</span>
                <ChevronDown size={11} />
              </summary>
              <div style={{ marginTop: '6px', maxWidth: '520px', fontSize: '11px', lineHeight: 1.45, color: isDark ? '#cbd5e1' : '#334155' }}>
                <div>{isRtl ? cfg.explanationAr : cfg.explanationEn}</div>
                {expectedHandle && (
                  <div style={{ marginTop: '5px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span>{isRtl ? 'المطلوب:' : 'Expected:'}</span>
                    <strong style={{ fontFamily: 'monospace' }}>{expectedHandle}</strong>
                    <ArrowRight size={10} />
                    <span>{isRtl ? 'المرسل الفعلي:' : 'Actual:'}</span>
                    <strong style={{ fontFamily: 'monospace', color: '#0ea5e9' }}>{item.senderHandle}</strong>
                  </div>
                )}
                {dupNote && (
                  <div style={{ marginTop: '5px', fontWeight: 600, color: '#f59e0b' }}>⚠️ {dupNote}</div>
                )}
              </div>
            </details>
          </div>
        </div>

        {/* Action Buttons Footer */}
        <div
          style={{
            padding: '12px 16px',
            backgroundColor: isDark ? 'rgba(15, 23, 42, 0.4)' : '#fafafa',
            borderTop: isDark ? '1px solid rgba(51, 65, 85, 0.35)' : '1px solid #f1f5f9',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => handleConfirmSession(item, cfg.caseTitle)}
            style={{
              flex: 2,
              minHeight: '40px',
              padding: '8px 16px',
              backgroundColor: BRAND.green,
              color: 'white',
              border: 'none',
              borderRadius: '10px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: isProcessing ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)',
              transition: 'all 0.15s ease',
              opacity: isProcessing ? 0.7 : 1,
            }}
          >
            {isProcessing ? (
              <RefreshCw size={14} className="animate-spin" />
            ) : (
              cfg.actionIcon
            )}
            <span>{cfg.actionLabel}</span>
          </button>

          <button
            type="button"
            disabled={isProcessing}
            onClick={() => handleRejectSession(item)}
            style={{
              flex: 1,
              minHeight: '40px',
              padding: '8px 14px',
              backgroundColor: isDark ? '#1e293b' : '#ffffff',
              color: isDark ? '#ef4444' : '#dc2626',
              border: isDark ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid #fecaca',
              borderRadius: '10px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: isProcessing ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '4px',
              transition: 'all 0.15s ease',
              opacity: isProcessing ? 0.7 : 1,
            }}
          >
            <X size={13} />
            <span>{isRtl ? 'رفض' : 'Reject'}</span>
          </button>
        </div>
      </div>
    );
  };

  const textPrimary = isDark ? '#f8fafc' : '#1e293b';
  const textSecondary = isDark ? '#94a3b8' : '#64748b';

  return (
    <div className="merchant-page-container" style={{ direction: isRtl ? 'rtl' : 'ltr' }}>
      {/* ─── Modern Top Header Row ─── */}
      <div
        className="review-header-row"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '20px',
          flexWrap: 'wrap',
          gap: '14px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '42px',
              height: '42px',
              borderRadius: '12px',
              background: totalPending > 0
                ? 'linear-gradient(135deg, #f59e0b, #ef4444)'
                : `linear-gradient(135deg, ${BRAND.green}, #06b6d4)`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: totalPending > 0
                ? '0 4px 14px rgba(245, 158, 11, 0.35)'
                : '0 4px 14px rgba(168, 85, 247, 0.35)',
              flexShrink: 0,
            }}
          >
            {totalPending > 0 ? (
              <ShieldAlert size={22} color="white" />
            ) : (
              <ShieldCheck size={22} color="white" />
            )}
          </div>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <h2
                style={{
                  fontSize: 'clamp(18px, 2.5vw, 22px)',
                  fontWeight: 800,
                  color: textPrimary,
                  margin: 0,
                  letterSpacing: '-0.3px',
                }}
              >
                {isRtl ? 'قائمة المراجعة اليدوية' : 'Manual Review Queue'}
              </h2>

              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '3px 9px',
                  backgroundColor:
                    totalPending > 0
                      ? isDark
                        ? 'rgba(234, 88, 12, 0.18)'
                        : '#fed7aa'
                      : isDark
                      ? 'rgba(16, 185, 129, 0.18)'
                      : '#d1fae5',
                  color: totalPending > 0 ? '#ea580c' : BRAND.accent,
                  fontSize: '11.5px',
                  fontWeight: 700,
                  borderRadius: '7px',
                  border:
                    totalPending > 0
                      ? isDark
                        ? '1px solid rgba(234, 88, 12, 0.3)'
                        : '1px solid #fdba74'
                      : isDark
                      ? '1px solid rgba(16, 185, 129, 0.3)'
                      : '1px solid #a7f3d0',
                }}
              >
                {totalPending > 0 ? (
                  <>
                    <span
                      style={{
                        width: '7px',
                        height: '7px',
                        borderRadius: '50%',
                        backgroundColor: '#ea580c',
                        animation: 'pulse 1.8s infinite',
                      }}
                    />
                    <span>{isRtl ? `${totalPending} حالات بحاجة لإجراء` : `${totalPending} Cases Requiring Action`}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={12} />
                    <span>{isRtl ? 'قائمة المراجعة فارغة' : 'Review queue clear'}</span>
                  </>
                )}
              </span>
            </div>
            <p style={{ fontSize: '12px', color: textSecondary, margin: '2px 0 0 0' }}>
              {isRtl
                ? 'مراجعة كافة حالات المدفوعات غير القياسية: مبالغ ناقصة، مبالغ زائدة، دفع متأخر، واختلاف اسم المرسل.'
                : 'Review payment discrepancies, late checkouts, sender mismatches, and orphan transfers.'}
            </p>
          </div>
        </div>

        {/* Top Actions: Settings precision link + Refresh */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('settings', 'Precision')}
              title={isRtl ? 'تعديل قواعد السماحية في الإعدادات' : 'Configure precision tolerances in Settings'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                backgroundColor: isDark ? 'rgba(30, 41, 59, 0.6)' : '#ffffff',
                border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
                color: textPrimary,
                borderRadius: '10px',
                fontSize: '12px',
                fontWeight: 600,
                cursor: 'pointer',
                transition: 'all 0.15s ease',
              }}
            >
              <Sliders size={13} color={BRAND.green} />
              <span>{isRtl ? 'قواعد السماحية' : 'Precision Rules'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={fetchQueue}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              padding: '8px 14px',
              backgroundColor: isDark ? '#1e293b' : 'white',
              border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
              color: textPrimary,
              borderRadius: '10px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all 0.2s ease',
              boxShadow: isDark ? 'none' : '0 2px 6px rgba(0,0,0,0.04)',
            }}
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>{isRtl ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* ─── Case filters: one row, each chip filters and carries its count ─── */}
      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '14px' }}>
        {categories.map((cat) => {
          const isActive = activeTab === cat.type;
          const Icon = cat.icon;
          return (
            <button
              key={cat.type}
              type="button"
              onClick={() => handleTabClick(cat.type)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '6px 11px',
                borderRadius: '999px',
                fontSize: '12px',
                fontWeight: isActive ? 700 : 500,
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                backgroundColor: isActive
                  ? (isDark ? cat.darkBg : cat.lightBg)
                  : 'transparent',
                border: `1px solid ${isActive ? cat.color : (isDark ? 'rgba(51, 65, 85, 0.5)' : '#e2e8f0')}`,
                color: isActive ? cat.color : textSecondary,
              }}
            >
              <Icon size={13} color={isActive ? cat.color : textSecondary} />
              <span>{isRtl ? cat.labelAr : cat.labelEn}</span>
              <span style={{
                padding: '0 5px',
                borderRadius: '5px',
                fontSize: '10.5px',
                fontWeight: 800,
                fontFamily: 'monospace',
                backgroundColor: isActive
                  ? (isDark ? cat.darkBg : cat.lightBg)
                  : (isDark ? '#1e293b' : '#f1f5f9'),
                color: isActive ? cat.color : textSecondary,
              }}>
                {cat.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* ─── Active Filter Summary & Search Controls Row ─── */}
      <div
        className="review-controls-row"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          marginBottom: '20px',
          flexWrap: 'wrap',
        }}
      >
        {/* Quick Search Input */}
        <div
          className="review-search-box"
          style={{
            position: 'relative',
            width: 'clamp(220px, 100%, 280px)',
          }}
        >
          <Search
            size={14}
            style={{
              position: 'absolute',
              top: '50%',
              transform: 'translateY(-50%)',
              [isRtl ? 'right' : 'left']: '12px',
              color: textSecondary,
              pointerEvents: 'none',
            }}
          />
          <input
            type="text"
            className="review-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={isRtl ? 'بحث برقم الجلسة أو الحساب أو المرجع...' : 'Search session, handle, ref...'}
            style={{
              width: '100%',
              height: '38px',
              paddingTop: '8px',
              paddingBottom: '8px',
              paddingLeft: isRtl ? '12px' : '36px',
              paddingRight: isRtl ? '36px' : '12px',
              borderRadius: '10px',
              backgroundColor: isDark ? '#111827' : '#ffffff',
              border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
              color: textPrimary,
              fontSize: '12px',
              outline: 'none',
              boxSizing: 'border-box',
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              style={{
                position: 'absolute',
                top: '50%',
                transform: 'translateY(-50%)',
                [isRtl ? 'left' : 'right']: '10px',
                background: 'none',
                border: 'none',
                color: textSecondary,
                cursor: 'pointer',
                padding: '2px',
                display: 'flex',
                alignItems: 'center',
              }}
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* ─── Content Area: Loading / Empty / Responsive Grid ─── */}
      {loading ? (
        <div
          style={{
            padding: '64px',
            textAlign: 'center',
            color: textSecondary,
            backgroundColor: isDark ? '#111827' : 'white',
            borderRadius: '16px',
            border: isDark ? '1px solid rgba(51, 65, 85, 0.5)' : '1px solid #e2e8f0',
          }}
        >
          <RefreshCw size={28} className="animate-spin" style={{ margin: '0 auto 12px auto', color: BRAND.accent }} />
          <div style={{ fontWeight: 600 }}>{isRtl ? 'جاري تحميل قائمة المراجعة...' : 'Loading review queue...'}</div>
        </div>
      ) : totalPending === 0 && !((activeTab === 'ALL' || activeTab === 'LATE_PAYMENT') && expiredCheckouts.length > 0) ? (
        <div
          style={{
            backgroundColor: isDark ? '#111827' : 'white',
            borderRadius: '20px',
            border: isDark ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid #a7f3d0',
            padding: '56px 24px',
            textAlign: 'center',
            boxShadow: isDark ? '0 10px 30px -5px rgba(0,0,0,0.5)' : '0 4px 20px rgba(0,0,0,0.04)',
          }}
        >
          <div
            style={{
              width: '64px',
              height: '64px',
              borderRadius: '20px',
              backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#d1fae5',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px',
              color: BRAND.accent,
            }}
          >
            <CheckCircle2 size={36} />
          </div>
          <h3 style={{ fontSize: '20px', fontWeight: 800, color: textPrimary, margin: '0 0 6px 0' }}>
            {isRtl ? 'لا توجد حالات تحتاج إلى مراجعة' : 'No payments need manual review'}
          </h3>
          <p style={{ fontSize: '13.5px', color: textSecondary, margin: '0 0 20px 0', maxWidth: '460px', marginLeft: 'auto', marginRight: 'auto' }}>
            {isRtl
              ? 'جلسات الدفع غير المدفوعة تظهر بشكل منفصل في المعاملات. خلو قائمة المراجعة لا يعني سداد جميع الجلسات.'
              : 'Unpaid checkout sessions are tracked separately in Transactions. An empty review queue does not mean every checkout has been paid.'}
          </p>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('overview')}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '9px 18px',
                backgroundColor: BRAND.green,
                color: 'white',
                border: 'none',
                borderRadius: '10px',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 4px 12px rgba(16, 185, 129, 0.35)',
              }}
            >
              <span>{isRtl ? 'العودة للوحة التحكم' : 'Return to Overview'}</span>
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      ) : searchQuery && totalFilteredCount === 0 ? (
        <div
          style={{
            backgroundColor: isDark ? '#111827' : 'white',
            borderRadius: '16px',
            border: isDark ? '1px solid rgba(51, 65, 85, 0.45)' : '1px solid #e2e8f0',
            padding: '48px 20px',
            textAlign: 'center',
          }}
        >
          <Search size={32} style={{ color: textSecondary, margin: '0 auto 12px' }} />
          <h4 style={{ fontSize: '16px', fontWeight: 700, color: textPrimary, margin: '0 0 6px' }}>
            {isRtl ? 'لا توجد نتائج مطابقة لبحثك' : 'No matching review cases found'}
          </h4>
          <p style={{ fontSize: '13px', color: textSecondary, margin: '0 0 16px' }}>
            {isRtl
              ? `لم يتم العثور على أي نتائج مطابقة لـ "${searchQuery}" في هذا القسم.`
              : `No cases matching "${searchQuery}" were found in this category.`}
          </p>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            style={{
              padding: '7px 14px',
              backgroundColor: isDark ? '#1e293b' : '#f1f5f9',
              color: textPrimary,
              border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            {isRtl ? 'مسح البحث' : 'Clear search'}
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
          {/* Section: Late / Expired Payments */}
          {(activeTab === 'ALL' || activeTab === 'LATE_PAYMENT') && filteredLate.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
                <Clock size={16} color="#a855f7" />
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: textPrimary, margin: 0 }}>
                  {isRtl ? 'جلسات متأخرة أو منتهية' : 'Late / Expired Session Checkouts'}
                </h3>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    backgroundColor: isDark ? 'rgba(168, 85, 247, 0.15)' : '#faf5ff',
                    color: '#a855f7',
                    border: isDark ? '1px solid rgba(168, 85, 247, 0.3)' : '1px solid #e9d5ff',
                  }}
                >
                  {filteredLate.length}
                </span>
              </div>

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  marginBottom: '16px',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  backgroundColor: isDark ? 'rgba(30, 41, 59, 0.45)' : '#f8fafc',
                  border: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid #e2e8f0',
                  color: textSecondary,
                  fontSize: '12.5px',
                  lineHeight: 1.5,
                }}
              >
                <Info size={15} style={{ color: '#f59e0b', flexShrink: 0 }} />
                <span>
                  {isRtl
                    ? 'تُعرض أحدث ١٠٠ جلسة منتهية بدون دفع. السجلات غير المدفوعة للعرض والتدقيق ولا تتطلب أي إجراء يدوي.'
                    : 'Includes the latest 100 unpaid expired checkouts. Unpaid records are read-only and need no manual intervention.'}
                </span>
              </div>
              <div className="review-cards-grid">
                {filteredLate.map((item, index) =>
                  renderTransactionCard(item, index, {
                    badgeText: isRtl ? 'دفع متأخر' : 'LATE PAYMENT',
                    badgeColor: '#a855f7',
                    badgeBg: isDark ? 'rgba(168, 85, 247, 0.15)' : '#faf5ff',
                    badgeBorder: isDark ? 'rgba(168, 85, 247, 0.3)' : '#e9d5ff',
                    actionLabel: isRtl ? 'اعتماد الطلب' : 'Honor & Confirm',
                    actionIcon: <Check size={14} />,
                    caseTitle: isRtl ? 'دفع متأخر بعد انتهاء صلاحية الجلسة' : 'Late Transfer Flagged',
                    icon: <Clock size={12} />,
                    explanationEn: 'The buyer initiated and completed the bank transfer after the checkout timer expired.',
                    explanationAr: 'قام العميل بإتمام التحويل البنكي بعد انتهاء وقت الجلسة المحدد.',
                  })
                )}
              </div>
            </div>
          )}

          {/* Section: Sender Handle Discrepancies */}
          {(activeTab === 'ALL' || activeTab === 'HANDLE_MISMATCH') && filteredHandle.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
                <User size={16} color="#0ea5e9" />
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: textPrimary, margin: 0 }}>
                  {isRtl ? 'اختلاف حساب المرسل (طرف ثالث)' : 'Sender Handle Discrepancy (Third-Party Payer)'}
                </h3>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    backgroundColor: isDark ? 'rgba(14, 165, 233, 0.15)' : '#f0f9ff',
                    color: '#0ea5e9',
                    border: isDark ? '1px solid rgba(14, 165, 233, 0.3)' : '1px solid #bae6fd',
                  }}
                >
                  {filteredHandle.length}
                </span>
              </div>

              <div className="review-cards-grid">
                {filteredHandle.map((item, index) =>
                  renderTransactionCard(item, index, {
                    badgeText: isRtl ? 'حساب مرسل مختلف' : 'SENDER MISMATCH',
                    badgeColor: '#0ea5e9',
                    badgeBg: isDark ? 'rgba(14, 165, 233, 0.15)' : '#f0f9ff',
                    badgeBorder: isDark ? 'rgba(14, 165, 233, 0.3)' : '#bae6fd',
                    actionLabel: isRtl ? 'اعتماد الحساب وتأكيد' : 'Approve & Confirm',
                    actionIcon: <Check size={14} />,
                    caseTitle: isRtl ? 'حساب مرسل مختلف عن المسجل' : 'Third-Party Payer Detected',
                    icon: <User size={12} />,
                    explanationEn: 'The detected transfer was sent from a different InstaPay wallet than what the customer provided during checkout.',
                    explanationAr: 'تم إرسال التحويل من محفظة انستاباي تختلف عن اسم الحساب المدخل أثناء بدء عملية الدفع.',
                  })
                )}
              </div>
            </div>
          )}

          {/* Section: Duplicate Suspects */}
          {(activeTab === 'ALL' || activeTab === 'DUPLICATE_SUSPECT') && filteredDuplicate.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
                <Repeat size={16} color="#f59e0b" />
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: textPrimary, margin: 0 }}>
                  {isRtl ? 'اشتباه تحويل مكرر' : 'Suspected Duplicate Transfers'}
                </h3>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#fef3c7',
                    color: '#f59e0b',
                    border: isDark ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid #fde68a',
                  }}
                >
                  {filteredDuplicate.length}
                </span>
              </div>

              <div className="review-cards-grid">
                {filteredDuplicate.map((item, index) =>
                  renderTransactionCard(item, index, {
                    badgeText: isRtl ? 'تكرار مشتبه' : 'DUPLICATE SUSPECT',
                    badgeColor: '#f59e0b',
                    badgeBg: isDark ? 'rgba(245, 158, 11, 0.15)' : '#fef3c7',
                    badgeBorder: isDark ? 'rgba(245, 158, 11, 0.3)' : '#fde68a',
                    actionLabel: isRtl ? 'تأكيد كطلب منفصل' : 'Confirm Separate',
                    actionIcon: <Repeat size={14} />,
                    caseTitle: isRtl ? 'اشتباه في تكرار تحويل سابق' : 'Duplicate Transfer Warning',
                    icon: <Repeat size={12} />,
                    explanationEn: 'Another transaction with an identical amount was recently logged from this sender handle.',
                    explanationAr: 'تم تسجيل تحويل آخر بنفس المبلغ ومن نفس الحساب خلال فترة زمنية متقاربة.',
                  })
                )}
              </div>
            </div>
          )}

          {/* Section: High-Value / Risk Clearances */}
          {(activeTab === 'ALL' || activeTab === 'HIGH_VALUE_REVIEW') && filteredRisk.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
                <ShieldAlert size={16} color="#ec4899" />
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: textPrimary, margin: 0 }}>
                  {isRtl ? 'مراجعة أمنية ومبالغ مرتفعة' : 'High-Value & Velocity Clearances'}
                </h3>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    backgroundColor: isDark ? 'rgba(236, 72, 153, 0.15)' : '#fdf2f8',
                    color: '#ec4899',
                    border: isDark ? '1px solid rgba(236, 72, 153, 0.3)' : '1px solid #fbcfe8',
                  }}
                >
                  {filteredRisk.length}
                </span>
              </div>

              <div className="review-cards-grid">
                {filteredRisk.map((item, index) =>
                  renderTransactionCard(item, index, {
                    badgeText: isRtl ? 'مبلغ كبير للمراجعة' : 'HIGH VALUE REVIEW',
                    badgeColor: '#ec4899',
                    badgeBg: isDark ? 'rgba(236, 72, 153, 0.15)' : '#fdf2f8',
                    badgeBorder: isDark ? 'rgba(236, 72, 153, 0.3)' : '#fbcfe8',
                    actionLabel: isRtl ? 'الموافقة والإفراج' : 'Approve Payment',
                    actionIcon: <ShieldCheck size={14} />,
                    caseTitle: isRtl ? 'مبلغ يتجاوز حد التأكيد التلقائي' : 'Exceeds Auto-Clearance Limit',
                    icon: <ShieldAlert size={12} />,
                    explanationEn: 'Transaction amount exceeds standard velocity threshold and requires manual clearance.',
                    explanationAr: 'قيمة المعاملة تتجاوز حد الأمان للمطابقة الآلية وتتطلب مراجعة يدوية.',
                  })
                )}
              </div>
            </div>
          )}

          {/* Section: Underpaid Checkouts */}
          {(activeTab === 'ALL' || activeTab === 'UNDERPAID') && filteredUnderpaid.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
                <AlertCircle size={16} color="#f97316" />
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: textPrimary, margin: 0 }}>
                  {isRtl ? 'مدفوعات بمبلغ ناقص عن المطلوب' : 'Underpaid Checkouts'}
                </h3>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    backgroundColor: isDark ? 'rgba(249, 115, 22, 0.15)' : '#fff7ed',
                    color: '#f97316',
                    border: isDark ? '1px solid rgba(249, 115, 22, 0.3)' : '1px solid #fed7aa',
                  }}
                >
                  {filteredUnderpaid.length}
                </span>
              </div>

              <div className="review-cards-grid">
                {filteredUnderpaid.map((item, index) =>
                  renderTransactionCard(item, index, {
                    badgeText: isRtl ? 'مبلغ ناقص' : 'UNDERPAID',
                    badgeColor: '#f97316',
                    badgeBg: isDark ? 'rgba(249, 115, 22, 0.15)' : '#fff7ed',
                    badgeBorder: isDark ? 'rgba(249, 115, 22, 0.3)' : '#fed7aa',
                    actionLabel: isRtl ? 'قبول وتأكيد' : 'Accept & Confirm',
                    actionIcon: <Check size={14} />,
                    caseTitle: isRtl ? 'مبلغ التحويل أقل من المطلوب' : 'Short Payment Received',
                    icon: <AlertCircle size={12} />,
                    explanationEn: 'The buyer transferred less than the requested order total.',
                    explanationAr: 'المبلغ المحول أقل من إجمالي قيمة الطلب المطلوب.',
                  })
                )}
              </div>
            </div>
          )}

          {/* Section: Overpaid Checkouts */}
          {(activeTab === 'ALL' || activeTab === 'OVERPAID') && filteredOverpaid.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
                <TrendingUp size={16} color={BRAND.green} />
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: textPrimary, margin: 0 }}>
                  {isRtl ? 'مدفوعات بمبلغ زائد عن المطلوب' : 'Overpaid Checkouts'}
                </h3>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#d1fae5',
                    color: BRAND.accent,
                    border: isDark ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid #a7f3d0',
                  }}
                >
                  {filteredOverpaid.length}
                </span>
              </div>

              <div className="review-cards-grid">
                {filteredOverpaid.map((item, index) =>
                  renderTransactionCard(item, index, {
                    badgeText: isRtl ? 'مبلغ زائد' : 'OVERPAID',
                    badgeColor: BRAND.green,
                    badgeBg: isDark ? 'rgba(16, 185, 129, 0.15)' : '#d1fae5',
                    badgeBorder: isDark ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid #a7f3d0',
                    actionLabel: isRtl ? 'قبول وإضافة الفائض' : 'Accept & Credit',
                    actionIcon: <Check size={14} />,
                    caseTitle: isRtl ? 'مبلغ التحويل أعلى من المطلوب' : 'Excess Payment Received',
                    icon: <TrendingUp size={12} />,
                    explanationEn: 'The buyer transferred more than the requested checkout amount.',
                    explanationAr: 'قام المشتري بتحويل مبلغ أكبر من قيمة الطلب.',
                  })
                )}
              </div>
            </div>
          )}

          {/* Section: Unmatched Direct Transfers */}
          {(activeTab === 'ALL' || activeTab === 'UNMATCHED') && filteredMismatched.length > 0 && (
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
                <HelpCircle size={16} color="#ef4444" />
                <h3 style={{ fontSize: '15px', fontWeight: 800, color: textPrimary, margin: 0 }}>
                  {isRtl ? 'تحويلات مباشرة بدون جلسة دفع مسبقة' : 'Direct Orphan Transfers'}
                </h3>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '6px',
                    fontSize: '11px',
                    fontWeight: 700,
                    backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#fee2e2',
                    color: '#ef4444',
                    border: isDark ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid #fca5a5',
                  }}
                >
                  {filteredMismatched.length}
                </span>
              </div>

              <div className="review-cards-grid">
                {filteredMismatched.map((item, index) => (
                  <div
                    key={item.id}
                    className="review-tx-card"
                    style={{
                      backgroundColor: isDark ? '#111827' : '#ffffff',
                      borderRadius: '16px',
                      border: isDark ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid #fecaca',
                      boxShadow: isDark
                        ? '0 6px 20px -4px rgba(0,0,0,0.45)'
                        : '0 4px 16px rgba(0,0,0,0.05)',
                      overflow: 'hidden',
                      display: 'flex',
                      flexDirection: 'column',
                    }}
                  >
                    {/* Header */}
                    <div
                      style={{
                        padding: '9px 13px',
                        borderBottom: isDark ? '1px solid rgba(51, 65, 85, 0.4)' : '1px solid #f1f5f9',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px',
                        background: isDark
                          ? 'linear-gradient(180deg, rgba(239,68,68,0.05) 0%, transparent 100%)'
                          : 'linear-gradient(180deg, #fef2f2 0%, #ffffff 100%)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 9px',
                            borderRadius: '8px',
                            backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#fee2e2',
                            border: isDark ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid #fca5a5',
                            color: '#ef4444',
                            fontSize: '11px',
                            fontWeight: 700,
                          }}
                        >
                          <HelpCircle size={12} />
                          <span>{item.paymentMethod === 'VODAFONE_CASH'
                            ? (isRtl ? 'تحويل فودافون كاش غير مطابق' : 'UNMATCHED VODAFONE CASH')
                            : (isRtl ? 'تحويل بدون طلب' : 'ORPHAN TRANSFER')}</span>
                        </span>
                        <PaymentMethodLogo method={item.paymentMethod} size={14} showLabel asPill isRtl={isRtl} />
                        <span style={{ fontSize: '11px', fontWeight: 700, color: isDark ? '#64748b' : '#94a3b8', fontFamily: 'monospace' }}>
                          #{index + 1}
                        </span>
                      </div>

                      <div
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '11px',
                          color: isDark ? '#94a3b8' : '#64748b',
                        }}
                      >
                        <Clock size={12} />
                        <span>{getRelativeTime(item.createdAt, isRtl) || formatReviewDate(item.createdAt, isRtl)}</span>
                      </div>
                    </div>

                    {/* Body: two lines - what arrived and whether it matched,
                        then who sent it and how to look it up. */}
                    <div style={{ padding: '11px 13px', display: 'flex', flexDirection: 'column', gap: '8px', flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '9px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '10px', fontWeight: 700, color: isDark ? '#94a3b8' : '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                          {isRtl ? 'المبلغ المستلم' : 'Amount received'}
                        </span>
                        <strong style={{ fontSize: '15px', fontWeight: 800, color: BRAND.accent, fontFamily: 'monospace' }}>
                          {formatMoney(Number(item.amountEgp), isRtl)}
                        </strong>
                        <span
                          style={{
                            padding: '2px 7px',
                            borderRadius: '6px',
                            fontSize: '10.5px',
                            fontWeight: 800,
                            backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#fee2e2',
                            color: '#ef4444',
                            border: isDark ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid #fca5a5',
                          }}
                        >
                          {isRtl ? 'غير مقترن بطلب' : 'No Order Match'}
                        </span>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', fontSize: '11px', color: isDark ? '#94a3b8' : '#64748b' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', minWidth: 0 }}>
                          <User size={11} />
                          <span>{isRtl ? 'من:' : 'From:'}</span>
                          <strong style={{ fontFamily: 'monospace', color: isDark ? '#f8fafc' : '#0f172a', overflowWrap: 'anywhere' }}>
                            {item.senderHandle || '—'}
                          </strong>
                          {item.senderHandle && (
                            <button
                              type="button"
                              onClick={() => copyText(item.senderHandle, `unmatch-sender-${item.id}`)}
                              title={isRtl ? 'نسخ الحساب' : 'Copy handle'}
                              style={{ background: 'none', border: 'none', padding: '1px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', color: copiedId === `unmatch-sender-${item.id}` ? BRAND.green : (isDark ? '#64748b' : '#94a3b8') }}
                            >
                              {copiedId === `unmatch-sender-${item.id}` ? <Check size={11} /> : <Copy size={11} />}
                            </button>
                          )}
                        </span>

                        {item.reference && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                            <span>REF:</span>
                            <strong style={{ fontFamily: 'monospace', color: BRAND.accent }}>#{item.reference}</strong>
                            <button
                              type="button"
                              onClick={() => copyText(item.reference, `unmatch-ref-${item.id}`)}
                              title={isRtl ? 'نسخ المرجع' : 'Copy reference'}
                              style={{ background: 'none', border: 'none', padding: '1px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', color: copiedId === `unmatch-ref-${item.id}` ? BRAND.green : (isDark ? '#64748b' : '#94a3b8') }}
                            >
                              {copiedId === `unmatch-ref-${item.id}` ? <Check size={11} /> : <Copy size={11} />}
                            </button>
                          </span>
                        )}

                        <details style={{ marginInlineStart: 'auto', maxWidth: '100%' }}>
                          <summary style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', listStyle: 'none', fontSize: '11px', fontWeight: 700, color: '#ef4444' }}>
                            <HelpCircle size={11} />
                            <span>{isRtl ? 'ليه الحالة دي ظاهرة؟' : 'Why this case'}</span>
                            <ChevronDown size={11} />
                          </summary>
                          <div style={{ marginTop: '6px', maxWidth: '520px', fontSize: '11px', lineHeight: 1.45, color: isDark ? '#cbd5e1' : '#334155' }}>
                            {isRtl
                              ? 'تحويل بنكي وصل إلى حسابك بدون وجود جلسة دفع مفتوحة أو باركود سداد مسجل في النظام.'
                              : 'Direct bank transfer was received on your account without an active checkout session or reference link.'}
                          </div>
                        </details>
                      </div>
                    </div>

                    {/* Action */}
                    <div
                      style={{
                        padding: '9px 13px',
                        backgroundColor: isDark ? 'rgba(15, 23, 42, 0.4)' : '#fafafa',
                        borderTop: isDark ? '1px solid rgba(51, 65, 85, 0.35)' : '1px solid #f1f5f9',
                      }}
                    >
                      {attachFor?.id === item.id ? (
                        <div
                          style={{
                            display: 'grid',
                            gap: '8px',
                            marginBottom: '10px',
                            padding: '12px',
                            borderRadius: '10px',
                            border: `1px solid ${isDark ? '#334155' : '#e2e8f0'}`,
                            backgroundColor: isDark ? 'rgba(30, 41, 59, 0.65)' : '#ffffff',
                          }}
                        >
                          <div style={{ fontSize: '12px', fontWeight: 800, color: isDark ? '#e2e8f0' : '#0f172a' }}>
                            {isRtl ? 'اربط هذه الدفعة بطلب مفتوح' : 'Attach this payment to an open checkout'}
                          </div>
                          <div style={{ fontSize: '11px', color: isDark ? '#94a3b8' : '#64748b' }}>
                            {isRtl
                              ? `الدفعة ${Number(item.amountEgp).toFixed(2)} جنيه من ${item.senderHandle}. اختر الطلب الذي تخصه.`
                              : `Payment of ${formatMoney(Number(item.amountEgp), isRtl)} from ${item.senderHandle}. Choose the checkout it belongs to.`}
                          </div>
                          <select
                            value={attachSession}
                            onChange={(e) => { setAttachSession(e.target.value); setAttachError(null); }}
                            style={{
                              width: '100%',
                              minHeight: '36px',
                              padding: '8px 10px',
                              borderRadius: '8px',
                              border: `1px solid ${isDark ? '#334155' : '#cbd5e1'}`,
                              backgroundColor: isDark ? '#0f172a' : '#ffffff',
                              color: isDark ? '#e2e8f0' : '#0f172a',
                              fontSize: '12px',
                            }}
                          >
                            {openCheckouts.length === 0 && (
                              <option value="">{isRtl ? 'لا يوجد طلب مفتوح' : 'No open checkout'}</option>
                            )}
                            {openCheckouts.map((row) => (
                              <option key={row.sessionId} value={row.sessionId}>
                                {isRtl
                                  ? `${Number(row.amountEgp).toFixed(2)} جنيه · ${new Date(row.createdAt).toLocaleString('ar-EG')} · \u2066${String(row.sessionId).slice(0, 14)}\u2069`
                                  : `${formatMoney(Number(row.amountEgp), isRtl)} · ${String(row.sessionId).slice(0, 14)} · ${new Date(row.createdAt).toLocaleString(dateLocale(isRtl))}`}
                              </option>
                            ))}
                          </select>
                          {(() => {
                            const chosen = openCheckouts.find((row) => row.sessionId === attachSession);
                            if (!chosen) return null;
                            const diff = Math.round(Number(item.amountEgp) * 100) - Math.round(Number(chosen.amountEgp) * 100);
                            return (
                              <div style={{ fontSize: '11px', fontWeight: 700, color: diff === 0 ? BRAND.accent : (isDark ? '#fbbf24' : '#b45309') }}>
                                {diff === 0
                                  ? (isRtl ? 'المبلغ مطابق تمامًا وسيتم تأكيد الطلب' : 'Amount matches exactly; the checkout will be confirmed')
                                  : (isRtl
                                      ? `فرق ${(Math.abs(diff) / 100).toFixed(2)} جنيه، لن يتم الربط إلا داخل حدود التسامح`
                                      : `${formatMoney((Math.abs(diff) / 100), isRtl)} difference; attaching only works within the merchant tolerance`)}
                              </div>
                            );
                          })()}
                          {attachError && (
                            <div style={{ fontSize: '11px', fontWeight: 700, color: '#ef4444', display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <AlertCircle size={12} /> {attachError}
                            </div>
                          )}
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button
                              type="button"
                              disabled={attachBusy || !attachSession}
                              onClick={() => attachPayment(item)}
                              style={{
                                flex: 1,
                                minHeight: '36px',
                                padding: '8px 14px',
                                backgroundColor: BRAND.green,
                                color: '#022c22',
                                border: 'none',
                                borderRadius: '10px',
                                fontSize: '12px',
                                fontWeight: 800,
                                cursor: attachBusy || !attachSession ? 'not-allowed' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '6px',
                              }}
                            >
                              {attachBusy ? <RefreshCw size={13} className="animate-spin" /> : <Check size={13} />}
                              <span>{attachBusy ? (isRtl ? 'جارٍ الربط...' : 'Attaching...') : (isRtl ? 'تأكيد الربط والتأكيد' : 'Attach and confirm')}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => { setAttachFor(null); setAttachSession(''); setAttachError(null); }}
                              style={{
                                padding: '8px 14px',
                                backgroundColor: 'transparent',
                                color: isDark ? '#cbd5e1' : '#475569',
                                border: `1px solid ${isDark ? '#334155' : '#cbd5e1'}`,
                                borderRadius: '10px',
                                fontSize: '12px',
                                fontWeight: 600,
                                cursor: 'pointer',
                              }}
                            >
                              {isRtl ? 'إلغاء' : 'Cancel'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={openCheckouts.length === 0}
                          onClick={() => {
                            setAttachFor(item);
                            setAttachSession(suggestCheckoutFor(item));
                            setAttachError(null);
                          }}
                          style={{
                            width: '100%',
                            minHeight: '38px',
                            marginBottom: '8px',
                            padding: '8px 14px',
                            backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ecfdf5',
                            color: isDark ? '#6ee7b7' : '#047857',
                            border: `1px solid ${isDark ? 'rgba(16, 185, 129, 0.35)' : '#a7f3d0'}`,
                            borderRadius: '10px',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: openCheckouts.length === 0 ? 'not-allowed' : 'pointer',
                            opacity: openCheckouts.length === 0 ? 0.6 : 1,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                          }}
                        >
                          <Link2 size={13} />
                          <span>{isRtl ? 'اربطه بطلب مفتوح' : 'Attach to an open checkout'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await transactionsApi.dismissReviewItem(item.id);
                            if (res.ok) {
                              if (showToast) {
                                showToast('info', isRtl ? 'تم تجاهل السجل وحفظه' : 'Unmatched record dismissed');
                              }
                              fetchQueue();
                            }
                          } catch {
                            if (showToast) showToast('error', isRtl ? 'فشل تجاهل السجل' : 'Failed to dismiss item');
                          }
                        }}
                        style={{
                          width: '100%',
                          minHeight: '38px',
                          padding: '8px 14px',
                          backgroundColor: isDark ? '#1e293b' : '#ffffff',
                          color: isDark ? '#cbd5e1' : '#475569',
                          border: isDark ? '1px solid #334155' : '1px solid #cbd5e1',
                          borderRadius: '10px',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        <X size={13} />
                        <span>{isRtl ? 'تجاهل السجل وأرشفته' : 'Dismiss & Archive Record'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
