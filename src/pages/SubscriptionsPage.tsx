import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { formatAmount, formatMoney, currencyLabel } from '../utils/money';
import {
  RefreshCw,
  Plus,
  Play,
  Pause,
  X,
  Copy,
  Check,
  Calendar,
  Mail,
  User,
  CreditCard,
  AlertCircle,
  Clock,
  CheckCircle2,
  ExternalLink,
  Send,
  Sliders,
  DollarSign,
  TrendingUp,
  Search,
  ChevronRight,
  ChevronLeft,
  ShieldAlert,
  Edit2,
  Trash2,
  Eye,
  Phone,
  Receipt,
  Zap,
  Tag,
  ArrowRight,
  ArrowLeft,
  FileText,
  UserCheck,
  MessageSquare,
  Download,
  Printer,
  FilePlus2,
  Ban,
  RotateCcw,
} from 'lucide-react';
import { customerSubscriptionsApi, authApi, settingsApi } from '../services/api';
import { useLanguage } from '../context/LanguageContext';
import { BRAND } from '../theme/brand';
import { useTheme } from '../context/ThemeContext';
import { PaymentMethodLogo } from '../components/PaymentMethodLogo';

interface SubscriptionsPageProps {
  showToast?: (type: 'success' | 'error' | 'warning' | 'info', message: string) => void;
  subPath?: string;
}

export function SubscriptionsPage({ showToast, subPath }: SubscriptionsPageProps) {
  const { isRtl } = useLanguage();
  const { isDark } = useTheme();

  // Active Tab
  const [activeTab, setActiveTab] = useState<'subscriptions' | 'invoices' | 'plans' | 'platform'>('subscriptions');

  // Sync subPath
  useEffect(() => {
    if (subPath) {
      const clean = subPath.replace(/^\//, '').toLowerCase();
      if (clean === 'invoices') setActiveTab('invoices');
      else if (clean === 'plans') setActiveTab('plans');
      else if (clean === 'platform') setActiveTab('platform');
      else if (clean === 'subscriptions' || clean === 'subscribers') setActiveTab('subscriptions');
    }
  }, [subPath]);

  // Overall States
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);

  // Lists & Pagination
  const [subscriptions, setSubscriptions] = useState<any[]>([]);
  const [subTotal, setSubTotal] = useState(0);
  const [subPage, setSubPage] = useState(1);
  const subLimit = 15;

  const [invoices, setInvoices] = useState<any[]>([]);
  const [invTotal, setInvTotal] = useState(0);
  const [invPage, setInvPage] = useState(1);
  const invLimit = 15;

  const [plans, setPlans] = useState<any[]>([]);
  const [platformClient, setPlatformClient] = useState<any>(null);

  // Search & Filters
  const [subSearch, setSubSearch] = useState('');
  const [subStatusFilter, setSubStatusFilter] = useState('ALL');
  const [subMethodFilter, setSubMethodFilter] = useState('ALL');
  const [subPaymentFilter, setSubPaymentFilter] = useState<'ALL' | 'PAID' | 'UNPAID' | 'OVERDUE' | 'NONE'>('ALL');

  const [invSearch, setInvSearch] = useState('');
  const [invStatusFilter, setInvStatusFilter] = useState('ALL');
  const [invMethodFilter, setInvMethodFilter] = useState('ALL');

  // Bulk selections
  const [selectedSubIds, setSelectedSubIds] = useState<string[]>([]);
  const [selectedInvIds, setSelectedInvIds] = useState<string[]>([]);

  // Modals
  const [showNewSubModal, setShowNewSubModal] = useState(false);
  const [showNewPlanModal, setShowNewPlanModal] = useState(false);
  const [showOneTimeInvModal, setShowOneTimeInvModal] = useState(false);
  const [selectedInvoice, setSelectedInvoice] = useState<any>(null);
  const [selectedSubscriber, setSelectedSubscriber] = useState<any>(null);
  const [subscriberInvoices, setSubscriberInvoices] = useState<any[]>([]);
  const [loadingSubInvoices, setLoadingSubInvoices] = useState(false);
  const [editingPlan, setEditingPlan] = useState<any>(null);
  const [editingSubscriber, setEditingSubscriber] = useState<any>(null);

  // Form states for New Subscription
  const [subCustomerName, setSubCustomerName] = useState('');
  const [subCustomerEmail, setSubCustomerEmail] = useState('');
  const [subCustomerPhone, setSubCustomerPhone] = useState('');
  const [subVodafoneWallet, setSubVodafoneWallet] = useState('');
  const [subSenderHandle, setSubSenderHandle] = useState('');
  const [subPaymentMethod, setSubPaymentMethod] = useState<'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH'>('INSTAPAY');
  const [subPlanId, setSubPlanId] = useState('');
  const [subCustomAmount, setSubCustomAmount] = useState('');
  const [subInterval, setSubInterval] = useState('MONTHLY');
  const [subIntervalDays, setSubIntervalDays] = useState('30');
  const [subReminderDays, setSubReminderDays] = useState('2');
  const [subFirstBillingDate, setSubFirstBillingDate] = useState('');
  const [subDesc, setSubDesc] = useState('');
  const [subGenerateFirstNow, setSubGenerateFirstNow] = useState(true);
  const [subUpfrontCycles, setSubUpfrontCycles] = useState('1');
  const [subReturnUrl, setSubReturnUrl] = useState('');

  // Form states for One-Time Immediate Invoice
  const [otCustomerName, setOtCustomerName] = useState('');
  const [otCustomerEmail, setOtCustomerEmail] = useState('');
  const [otCustomerPhone, setOtCustomerPhone] = useState('');
  const [otVodafoneWallet, setOtVodafoneWallet] = useState('');
  const [otSenderHandle, setOtSenderHandle] = useState('');
  const [otPaymentMethod, setOtPaymentMethod] = useState<'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH'>('INSTAPAY');
  const [otAmount, setOtAmount] = useState('');
  const [otDueInDays, setOtDueInDays] = useState('7');
  const [otDesc, setOtDesc] = useState('');
  const [otReturnUrl, setOtReturnUrl] = useState('');

  // Form states for Edit Subscriber
  const [editSubName, setEditSubName] = useState('');
  const [editSubEmail, setEditSubEmail] = useState('');
  const [editSubPhone, setEditSubPhone] = useState('');
  const [editSubVodafoneWallet, setEditSubVodafoneWallet] = useState('');
  const [editSubSenderHandle, setEditSubSenderHandle] = useState('');
  const [editSubPaymentMethod, setEditSubPaymentMethod] = useState<'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH'>('INSTAPAY');
  const [editSubAmount, setEditSubAmount] = useState('');
  const [editSubInterval, setEditSubInterval] = useState('MONTHLY');
  const [editSubIntervalDays, setEditSubIntervalDays] = useState('30');
  const [editSubReminderDays, setEditSubReminderDays] = useState('2');
  const [editSubDesc, setEditSubDesc] = useState('');

  // Form states for New Plan
  const [planName, setPlanName] = useState('');
  const [planDesc, setPlanDesc] = useState('');
  const [planAmount, setPlanAmount] = useState('');
  const [planInterval, setPlanInterval] = useState('MONTHLY');
  const [planIntervalDays, setPlanIntervalDays] = useState('30');

  // Form states for Edit Plan
  const [editPlanName, setEditPlanName] = useState('');
  const [editPlanDesc, setEditPlanDesc] = useState('');
  const [editPlanIsActive, setEditPlanIsActive] = useState(true);

  // Copied indicator
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyToClipboard = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
    if (showToast) showToast('success', isRtl ? 'تم النسخ إلى الحافظة' : 'Copied to clipboard');
  };

  const hasInstaPay = Boolean(
    (platformClient?.instapayPaymentUrl && String(platformClient.instapayPaymentUrl).trim()) ||
    (platformClient?.instapayHandle &&
      String(platformClient.instapayHandle).trim() &&
      !/^pending_/i.test(String(platformClient.instapayHandle).trim()) &&
      String(platformClient.instapayHandle).trim().toLowerCase() !== 'pending@instapay')
  );
  const hasVodafoneWallet = Boolean(
    platformClient?.vodafoneCashNumber && String(platformClient.vodafoneCashNumber).trim()
  );
  const defaultPaymentMethod: 'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH' =
    hasInstaPay && hasVodafoneWallet
      ? 'CUSTOMER_CHOICE'
      : hasVodafoneWallet && !hasInstaPay
      ? 'VODAFONE_CASH'
      : 'INSTAPAY';

  useEffect(() => {
    if (showNewSubModal) {
      setSubPaymentMethod(defaultPaymentMethod);
    }
  }, [showNewSubModal, defaultPaymentMethod]);

  useEffect(() => {
    if (showOneTimeInvModal) {
      setOtPaymentMethod(defaultPaymentMethod);
    }
  }, [showOneTimeInvModal, defaultPaymentMethod]);

  useEffect(() => {
    if (!selectedSubscriber?.id) {
      setSubscriberInvoices([]);
      return;
    }
    let active = true;
    setLoadingSubInvoices(true);
    setSubscriberInvoices(selectedSubscriber.invoices || []);
    customerSubscriptionsApi
      .getSubscription(selectedSubscriber.id)
      .then((res) => {
        if (active && res?.ok && res.subscription?.invoices) {
          setSubscriberInvoices(res.subscription.invoices);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingSubInvoices(false);
      });
    return () => {
      active = false;
    };
  }, [selectedSubscriber?.id]);

  const getInvoiceCheckoutUrl = (inv: any): string | null => {
    if (!inv) return null;
    const sessionId = inv.sessionId || inv.transaction?.sessionId;
    if (sessionId) return `${window.location.origin}/pay/${sessionId}`;
    return inv.checkoutUrl || null;
  };

  const getWhatsAppShareUrl = (inv: any, phone?: string | null): string | null => {
    const url = getInvoiceCheckoutUrl(inv);
    if (!url) return null;
    const cleanDigits = String(phone || inv.customerPhone || '').replace(/\D/g, '');
    const normalizedDigits = cleanDigits.startsWith('01') && cleanDigits.length === 11
      ? `2${cleanDigits}`
      : cleanDigits;
    const invMetaMethod = String(inv.metadata?.paymentMethod || '').trim().toUpperCase();
    const isBoth = Boolean(inv.transaction?.allowPaymentChoice || invMetaMethod === 'CUSTOMER_CHOICE');
    const isVodafoneOnly = !isBoth && (inv.transaction?.paymentMethod === 'VODAFONE_CASH' || invMetaMethod === 'VODAFONE_CASH');
    const methodLabelAr = isBoth
      ? 'إنستاباي أو فودافون كاش'
      : isVodafoneOnly
        ? 'فودافون كاش'
        : 'إنستاباي';
    const methodLabelEn = isBoth
      ? 'InstaPay or Vodafone Cash'
      : isVodafoneOnly
        ? 'Vodafone Cash'
        : 'InstaPay';
    const msg = isRtl
      ? `مرحباً ${inv.customerName || ''}،\nفاتورة رقم ${inv.invoiceNumber || ''} بمبلغ ${formatMoney(Number(inv.amountEgp || 0), true)}.\nيمكنك الدفع عبر ${methodLabelAr} من الرابط التالي:\n${url}`
      : `Hello ${inv.customerName || ''},\nYour invoice ${inv.invoiceNumber || ''} for ${formatMoney(Number(inv.amountEgp || 0), false)} is ready.\nPay securely via ${methodLabelEn} here:\n${url}`;
    const encoded = encodeURIComponent(msg);
    return normalizedDigits ? `https://wa.me/${normalizedDigits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  };

  const renderPaymentMethodBadge = (method?: string | null, allowChoice?: boolean) => {
    const isBoth = allowChoice || method === 'CUSTOMER_CHOICE';
    if (isBoth) {
      return (
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '5px',
            padding: '3px 8px',
            borderRadius: '999px',
            fontSize: '11px',
            fontWeight: 700,
            backgroundColor: isDark ? 'rgba(56, 189, 248, 0.12)' : '#f0f9ff',
            border: isDark ? '1px solid rgba(56, 189, 248, 0.3)' : '1px solid #bae6fd',
            color: isDark ? '#7dd3fc' : '#0369a1',
            whiteSpace: 'nowrap',
          }}
        >
          <PaymentMethodLogo method="INSTAPAY" size={13} />
          <PaymentMethodLogo method="VODAFONE_CASH" size={13} />
          <span>{isRtl ? 'إنستاباي / فودافون كاش' : 'InstaPay / Vodafone Cash'}</span>
        </span>
      );
    }
    return <PaymentMethodLogo method={method || 'INSTAPAY'} size={13} showLabel asPill isRtl={isRtl} />;
  };

  // Theme tokens
  const bgCard = isDark ? '#111827' : '#ffffff';
  const bgSubCard = isDark ? '#0b101e' : '#f8fafc';
  const borderCard = isDark ? 'rgba(51, 65, 85, 0.6)' : '#e2e8f0';
  const borderSubtle = isDark ? 'rgba(51, 65, 85, 0.35)' : '#f1f5f9';
  const textPrimary = isDark ? '#f8fafc' : '#0f172a';
  const textSecondary = isDark ? '#94a3b8' : '#64748b';

  // Load stats, plans, platform info
  const loadBaseData = useCallback(async () => {
    try {
      const [statsRes, plansRes, sessionRes, settingsRes] = await Promise.allSettled([
        customerSubscriptionsApi.getStats(),
        customerSubscriptionsApi.getPlans(),
        authApi.getSession(),
        settingsApi.get(),
      ]);

      if (statsRes.status === 'fulfilled' && statsRes.value?.ok) {
        setStats(statsRes.value.stats);
      }
      if (plansRes.status === 'fulfilled' && plansRes.value?.ok) {
        setPlans(plansRes.value.plans || []);
      }
      const sessionClient = sessionRes.status === 'fulfilled' ? sessionRes.value?.client : null;
      const merchantSettings = settingsRes.status === 'fulfilled' && settingsRes.value?.ok ? settingsRes.value.settings : null;
      if (sessionClient || merchantSettings) {
        setPlatformClient((prev: any) => ({
          ...(prev || {}),
          ...(sessionClient || {}),
          ...(merchantSettings
            ? {
                instapayHandle: merchantSettings.instapayHandle ?? sessionClient?.instapayHandle ?? null,
                instapayPaymentUrl: merchantSettings.instapayPaymentUrl ?? sessionClient?.instapayPaymentUrl ?? null,
                vodafoneCashNumber: merchantSettings.vodafoneCashNumber ?? sessionClient?.vodafoneCashNumber ?? null,
                vodafoneCashPaymentUrl: merchantSettings.vodafoneCashPaymentUrl ?? sessionClient?.vodafoneCashPaymentUrl ?? null,
              }
            : {}),
        }));
      }
    } catch {
      // ignore
    }
  }, []);

  // Load subscriptions list
  const loadSubscriptions = useCallback(async () => {
    try {
      const res = await customerSubscriptionsApi.listSubscriptions({
        status: subStatusFilter,
        search: subSearch.trim() || undefined,
        page: subPage,
        limit: subLimit,
      });
      if (res?.ok) {
        setSubscriptions(res.subscriptions || []);
        setSubTotal(res.pagination?.total || 0);
      }
    } catch {
      // ignore
    }
  }, [subStatusFilter, subSearch, subPage]);

  // Load invoices list
  const loadInvoices = useCallback(async () => {
    try {
      const res = await customerSubscriptionsApi.listInvoices({
        status: invStatusFilter,
        search: invSearch.trim() || undefined,
        page: invPage,
        limit: invLimit,
      });
      if (res?.ok) {
        setInvoices(res.invoices || []);
        setInvTotal(res.pagination?.total || 0);
      }
    } catch {
      // ignore
    }
  }, [invStatusFilter, invSearch, invPage]);

  // Unified Refresh
  const handleRefreshAll = async () => {
    setRefreshing(true);
    await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
    setRefreshing(false);
    if (showToast) showToast('info', isRtl ? 'تم تحديث البيانات' : 'Subscriptions data refreshed');
  };

  useEffect(() => {
    setLoading(true);
    Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]).finally(() => {
      setLoading(false);
    });
  }, [loadBaseData, loadSubscriptions, loadInvoices]);

  // Manual Scheduler
  const handleRunScheduler = async () => {
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.runSchedulerCycle();
      if (res.ok) {
        if (showToast) {
          showToast(
            'success',
            isRtl
              ? `تم تشغيل المجدول بنجاح: تم إنشاء ${res.result?.invoicesGenerated ?? 0} فاتورة`
              : `Scheduler cycle completed: ${res.result?.invoicesGenerated ?? 0} invoice(s) generated`
          );
        }
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || 'Failed to trigger scheduler');
    } finally {
      setActionLoading(false);
    }
  };

  // Create Plan
  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!planName || !planAmount) return;

    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.createPlan({
        name: planName.trim(),
        description: planDesc.trim() || undefined,
        amountEgp: parseFloat(planAmount),
        billingInterval: planInterval,
        intervalDays: parseInt(planIntervalDays, 10) || 30,
      });
      if (res.ok) {
        if (showToast) showToast('success', isRtl ? 'تم إنشاء الخطة بنجاح' : 'Plan created successfully');
        setShowNewPlanModal(false);
        setPlanName('');
        setPlanDesc('');
        setPlanAmount('');
        await loadBaseData();
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || 'Failed to create plan');
    } finally {
      setActionLoading(false);
    }
  };

  // Update Plan
  const handleUpdatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPlan || !editPlanName.trim()) return;

    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.updatePlan(editingPlan.id, {
        name: editPlanName.trim(),
        description: editPlanDesc.trim() || undefined,
        isActive: editPlanIsActive,
      });
      if (res.ok) {
        if (showToast) showToast('success', isRtl ? 'تم تعديل الخطة بنجاح' : 'Plan updated successfully');
        setEditingPlan(null);
        await loadBaseData();
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || 'Failed to update plan');
    } finally {
      setActionLoading(false);
    }
  };

  // Deactivate Plan
  const handleDeactivatePlan = async (planId: string) => {
    if (!window.confirm(isRtl ? 'هل تريد تعطيل هذه الخطة؟ لن يتمكن مشتركون جدد من الانضمام إليها.' : 'Deactivate this plan? New subscribers will not be able to choose it.')) {
      return;
    }
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.deletePlan(planId);
      if (res.ok) {
        if (showToast) showToast('info', isRtl ? 'تم تعطيل الخطة' : 'Plan deactivated');
        setEditingPlan(null);
        await loadBaseData();
      }
    } catch (err: any) {
      if (showToast) showToast('error', 'Failed to deactivate plan');
    } finally {
      setActionLoading(false);
    }
  };

  // Create Subscription
  const handleCreateSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subCustomerName || !subCustomerEmail) return;

    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.createSubscription({
        customerName: subCustomerName.trim(),
        customerEmail: subCustomerEmail.trim(),
        customerPhone: subCustomerPhone.trim() || undefined,
        vodafoneCashWallet: subPaymentMethod !== 'INSTAPAY' ? subVodafoneWallet.trim() || undefined : undefined,
        senderHandle: subPaymentMethod !== 'VODAFONE_CASH' ? subSenderHandle.trim() || undefined : undefined,
        paymentMethod: subPaymentMethod,
        planId: subPlanId || undefined,
        amountEgp: subCustomAmount ? parseFloat(subCustomAmount) : undefined,
        billingInterval: subInterval,
        intervalDays: parseInt(subIntervalDays, 10) || 30,
        reminderDaysBefore: Math.min(30, Math.max(0, parseInt(subReminderDays, 10) || 0)),
        firstBillingDate: !subGenerateFirstNow && subFirstBillingDate ? subFirstBillingDate : undefined,
        description: subDesc.trim() || undefined,
        generateFirstInvoiceNow: subGenerateFirstNow,
        upfrontCycles: subGenerateFirstNow ? Math.min(36, Math.max(1, parseInt(subUpfrontCycles, 10) || 1)) : 1,
        returnUrl: subReturnUrl.trim() || undefined,
      });

      if (res.ok) {
        if (showToast) {
          showToast(
            'success',
            isRtl
              ? 'تم إنشاء الاشتراك وجدولة الفاتورة بنجاح'
              : 'Subscription created and invoice scheduled successfully'
          );
        }
        setShowNewSubModal(false);
        setSubCustomerName('');
        setSubCustomerEmail('');
        setSubCustomerPhone('');
        setSubVodafoneWallet('');
        setSubSenderHandle('');
        setSubPlanId('');
        setSubCustomAmount('');
        setSubReminderDays('2');
        setSubFirstBillingDate('');
        setSubDesc('');
        setSubUpfrontCycles('1');
        setSubReturnUrl('');
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
        if (res.firstInvoice?.invoice) {
          setSelectedInvoice({
            ...res.firstInvoice.invoice,
            transaction: res.firstInvoice.transaction,
          });
        }
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || 'Failed to create subscription');
    } finally {
      setActionLoading(false);
    }
  };

  // Create One-Time Immediate Invoice
  const handleCreateOneTimeInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!otCustomerName.trim() || !otCustomerEmail.trim()) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.createOneTimeInvoice({
        customerName: otCustomerName.trim(),
        customerEmail: otCustomerEmail.trim(),
        customerPhone: otCustomerPhone.trim() || undefined,
        vodafoneCashWallet: otPaymentMethod !== 'INSTAPAY' ? otVodafoneWallet.trim() || undefined : undefined,
        senderHandle: otPaymentMethod !== 'VODAFONE_CASH' ? otSenderHandle.trim() || undefined : undefined,
        paymentMethod: otPaymentMethod,
        amountEgp: parseFloat(otAmount),
        dueInDays: Math.min(90, Math.max(1, parseInt(otDueInDays, 10) || 7)),
        description: otDesc.trim() || undefined,
        returnUrl: otReturnUrl.trim() || undefined,
      });
      if (res?.ok) {
        if (showToast) {
          showToast(
            'success',
            isRtl
              ? `تم إصدار الفاتورة الفورية ${res.invoice?.invoiceNumber}`
              : `One-time invoice ${res.invoice?.invoiceNumber} created`
          );
        }
        setShowOneTimeInvModal(false);
        setOtCustomerName('');
        setOtCustomerEmail('');
        setOtCustomerPhone('');
        setOtVodafoneWallet('');
        setOtSenderHandle('');
        setOtAmount('');
        setOtDueInDays('7');
        setOtDesc('');
        setOtReturnUrl('');
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
        if (res.invoice) {
          setSelectedInvoice({ ...res.invoice, transaction: res.transaction });
        }
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر إصدار الفاتورة' : 'Failed to create one-time invoice'));
    } finally {
      setActionLoading(false);
    }
  };

  // Toggle Pause/Resume Subscription
  const handleTogglePause = async (sub: any) => {
    setActionLoading(true);
    try {
      if (sub.status === 'PAUSED') {
        await customerSubscriptionsApi.resumeSubscription(sub.id);
        if (showToast) showToast('success', isRtl ? 'تم استئناف الاشتراك' : 'Subscription resumed');
      } else {
        await customerSubscriptionsApi.pauseSubscription(sub.id);
        if (showToast) showToast('info', isRtl ? 'تم إيقاف الاشتراك مؤقتاً' : 'Subscription paused');
      }
      await loadSubscriptions();
      if (selectedSubscriber && selectedSubscriber.id === sub.id) {
        setSelectedSubscriber((prev: any) => ({ ...prev, status: prev.status === 'PAUSED' ? 'ACTIVE' : 'PAUSED' }));
      }
    } catch {
      if (showToast) showToast('error', 'Action failed');
    } finally {
      setActionLoading(false);
    }
  };

  // Cancel Subscription
  const handleCancelSub = async (id: string) => {
    if (!window.confirm(isRtl ? 'هل أنت متأكد من إلغاء هذا الاشتراك؟' : 'Are you sure you want to cancel this subscription?')) {
      return;
    }
    setActionLoading(true);
    try {
      await customerSubscriptionsApi.cancelSubscription(id);
      if (showToast) showToast('info', isRtl ? 'تم إلغاء الاشتراك' : 'Subscription cancelled');
      await loadSubscriptions();
      if (selectedSubscriber && selectedSubscriber.id === id) {
        setSelectedSubscriber((prev: any) => ({ ...prev, status: 'CANCELLED' }));
      }
    } catch {
      if (showToast) showToast('error', 'Failed to cancel subscription');
    } finally {
      setActionLoading(false);
    }
  };

  // Resend Invoice
  const handleResendInvoice = async (invoiceId: string) => {
    try {
      const res = await customerSubscriptionsApi.resendInvoice(invoiceId);
      if (res.ok && showToast) {
        showToast('success', isRtl ? 'تم إرسال تذكير الفاتورة بالبريد الإلكتروني' : 'Invoice reminder sent by email');
      }
    } catch {
      if (showToast) showToast('error', isRtl ? 'فشل إرسال التذكير' : 'Failed to resend reminder');
    }
  };

  // Open Edit Subscriber modal
  const openEditSubscriber = (sub: any) => {
    setEditingSubscriber(sub);
    setEditSubName(sub.customerName || '');
    setEditSubEmail(sub.customerEmail || '');
    setEditSubPhone(sub.customerPhone || '');
    setEditSubVodafoneWallet(sub.metadata?.vodafoneCashWallet || '');
    setEditSubSenderHandle(sub.senderHandle || '');
    const storedMethod = String(sub.metadata?.paymentMethod || '').toUpperCase();
    setEditSubPaymentMethod(
      (storedMethod === 'VODAFONE_CASH' && hasVodafoneWallet) ||
      (storedMethod === 'INSTAPAY' && hasInstaPay) ||
      (storedMethod === 'CUSTOMER_CHOICE' && hasInstaPay && hasVodafoneWallet)
        ? (storedMethod as 'CUSTOMER_CHOICE' | 'INSTAPAY' | 'VODAFONE_CASH')
        : defaultPaymentMethod
    );
    setEditSubAmount(String(sub.amountEgp ?? ''));
    setEditSubInterval(sub.billingInterval || 'MONTHLY');
    setEditSubIntervalDays(String(sub.intervalDays || 30));
    setEditSubReminderDays(String(sub.reminderDaysBefore ?? 2));
    setEditSubDesc(sub.description || '');
  };

  // Save Subscriber edits
  const handleUpdateSubscriber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSubscriber) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.updateSubscription(editingSubscriber.id, {
        customerName: editSubName.trim(),
        customerEmail: editSubEmail.trim(),
        customerPhone: editSubPhone.trim(),
        vodafoneCashWallet: editSubVodafoneWallet.trim(),
        senderHandle: editSubSenderHandle.trim(),
        paymentMethod: editSubPaymentMethod,
        amountEgp: parseFloat(editSubAmount),
        billingInterval: editSubInterval,
        intervalDays: Math.max(1, parseInt(editSubIntervalDays, 10) || 30),
        reminderDaysBefore: Math.min(30, Math.max(0, parseInt(editSubReminderDays, 10) || 0)),
        description: editSubDesc.trim(),
      });
      if (res?.ok) {
        if (showToast) showToast('success', isRtl ? 'تم تحديث بيانات المشترك' : 'Subscriber updated successfully');
        setEditingSubscriber(null);
        await Promise.all([loadBaseData(), loadSubscriptions()]);
        if (selectedSubscriber?.id === editingSubscriber.id) {
          setSelectedSubscriber((prev: any) => ({ ...prev, ...res.subscription }));
        }
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر تحديث المشترك' : 'Failed to update subscriber'));
    } finally {
      setActionLoading(false);
    }
  };

  // Issue invoice immediately for a subscriber
  const handleGenerateInvoiceNow = async (sub: any) => {
    if (!window.confirm(
      isRtl
        ? `إصدار فاتورة فورية بقيمة ${formatMoney(sub.amountEgp, true)} للعميل ${sub.customerName}؟`
        : `Generate an invoice now for ${formatMoney(sub.amountEgp, false)} to ${sub.customerName}?`
    )) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.generateInvoiceNow(sub.id);
      if (res?.ok) {
        if (showToast) showToast('success', isRtl ? `تم إصدار الفاتورة ${res.invoice?.invoiceNumber}` : `Invoice ${res.invoice?.invoiceNumber} generated`);
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
        if (res.invoice) {
          setSelectedInvoice({ ...res.invoice, transaction: res.transaction });
        }
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'فشل إصدار الفاتورة' : 'Failed to generate invoice'));
    } finally {
      setActionLoading(false);
    }
  };

  // Manually mark invoice as PAID
  const handleMarkInvoicePaid = async (inv: any) => {
    if (!window.confirm(
      isRtl
        ? `تأكيد استلام مبلغ ${formatMoney(inv.amountEgp, true)} ووضع علامة مدفوعة على الفاتورة ${inv.invoiceNumber}؟`
        : `Confirm receipt of ${formatMoney(inv.amountEgp, false)} and mark invoice ${inv.invoiceNumber} as PAID?`
    )) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.markInvoicePaid(inv.id);
      if (res?.ok) {
        if (showToast) showToast('success', isRtl ? 'تم تسجيل الفاتورة كمدفوعة' : 'Invoice marked as PAID');
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
        if (selectedInvoice?.id === inv.id) setSelectedInvoice(res.invoice);
        setSubscriberInvoices((prev) => prev.map((it) => (it.id === inv.id ? { ...it, ...res.invoice } : it)));
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر تحديث الفاتورة' : 'Failed to mark invoice paid'));
    } finally {
      setActionLoading(false);
    }
  };

  // Mark invoice as UNPAID (PENDING)
  const handleMarkInvoiceUnpaid = async (inv: any) => {
    if (!window.confirm(
      isRtl
        ? `تغيير حالة الفاتورة ${inv.invoiceNumber} إلى غير مدفوعة (قيد الانتظار)؟`
        : `Mark invoice ${inv.invoiceNumber} as UNPAID (pending)?`
    )) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.markInvoiceUnpaid(inv.id);
      if (res?.ok) {
        if (showToast) showToast('info', isRtl ? 'تم تغيير الفاتورة إلى غير مدفوعة' : 'Invoice marked as UNPAID');
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
        if (selectedInvoice?.id === inv.id) setSelectedInvoice(res.invoice);
        setSubscriberInvoices((prev) => prev.map((it) => (it.id === inv.id ? { ...it, ...res.invoice } : it)));
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر تحديث الفاتورة' : 'Failed to mark invoice unpaid'));
    } finally {
      setActionLoading(false);
    }
  };

  // Permanently delete invoice
  const handleDeleteInvoice = async (inv: any) => {
    if (!window.confirm(
      isRtl
        ? `حذف الفاتورة ${inv.invoiceNumber} نهائياً؟ لا يمكن التراجع عن هذا الإجراء.`
        : `Permanently delete invoice ${inv.invoiceNumber}? This cannot be undone.`
    )) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.deleteInvoice(inv.id);
      if (res?.ok) {
        if (showToast) showToast('success', isRtl ? 'تم حذف الفاتورة نهائياً' : 'Invoice deleted');
        if (selectedInvoice?.id === inv.id) setSelectedInvoice(null);
        setSubscriberInvoices((prev) => prev.filter((it) => it.id !== inv.id));
        setSelectedInvIds((prev) => prev.filter((id) => id !== inv.id));
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر حذف الفاتورة' : 'Failed to delete invoice'));
    } finally {
      setActionLoading(false);
    }
  };

  // Reactivate cancelled subscriber
  const handleReactivateSubscriber = async (sub: any) => {
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.resumeSubscription(sub.id);
      if (res?.ok) {
        if (showToast) showToast('success', isRtl ? 'تم إعادة تفعيل الاشتراك' : 'Subscription reactivated');
        await Promise.all([loadBaseData(), loadSubscriptions()]);
        if (selectedSubscriber?.id === sub.id) {
          setSelectedSubscriber((prev: any) => ({ ...prev, status: 'ACTIVE', canceledAt: null }));
        }
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر إعادة التفعيل' : 'Failed to reactivate subscription'));
    } finally {
      setActionLoading(false);
    }
  };

  // Permanently delete subscriber (and its invoices)
  const handleDeleteSubscriber = async (sub: any) => {
    if (!window.confirm(
      isRtl
        ? `حذف المشترك "${sub.customerName}" وجميع فواتيره نهائياً؟ لا يمكن التراجع عن هذا الإجراء.`
        : `Permanently delete "${sub.customerName}" and all their invoices? This cannot be undone.`
    )) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.deleteSubscriptionPermanently(sub.id);
      if (res?.ok) {
        if (showToast) showToast('success', isRtl ? 'تم حذف المشترك نهائياً' : 'Subscriber permanently deleted');
        if (selectedSubscriber?.id === sub.id) setSelectedSubscriber(null);
        setSelectedSubIds((prev) => prev.filter((id) => id !== sub.id));
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر حذف المشترك' : 'Failed to delete subscriber'));
    } finally {
      setActionLoading(false);
    }
  };

  // Toggle Plan Active / Paused
  const handleTogglePlanActive = async (plan: any) => {
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.updatePlan(plan.id, { isActive: !plan.isActive });
      if (res?.ok) {
        if (showToast) {
          showToast(
            'success',
            !plan.isActive
              ? (isRtl ? 'تم تفعيل الخطة' : 'Plan activated')
              : (isRtl ? 'تم إيقاف الخطة مؤقتاً' : 'Plan paused')
          );
        }
        await loadBaseData();
        if (editingPlan?.id === plan.id) setEditingPlan(res.plan);
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر تحديث الخطة' : 'Failed to update plan'));
    } finally {
      setActionLoading(false);
    }
  };

  // Permanently delete plan
  const handleDeletePlanPermanently = async (plan: any) => {
    if (!window.confirm(
      isRtl
        ? `حذف الخطة "${plan.name}" نهائياً؟ المشتركون الحاليون سيبقون كخطط مخصصة.`
        : `Permanently delete plan "${plan.name}"? Existing subscribers will remain as Custom.`
    )) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.deletePlanPermanently(plan.id);
      if (res?.ok) {
        if (showToast) showToast('success', isRtl ? 'تم حذف الخطة نهائياً' : 'Plan permanently deleted');
        if (editingPlan?.id === plan.id) setEditingPlan(null);
        await Promise.all([loadBaseData(), loadSubscriptions()]);
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر حذف الخطة' : 'Failed to delete plan'));
    } finally {
      setActionLoading(false);
    }
  };

  // Bulk subscriber actions
  const handleBulkSubscribers = async (action: 'PAUSE' | 'RESUME' | 'CANCEL' | 'DELETE' | 'MARK_PAID' | 'MARK_UNPAID') => {
    if (selectedSubIds.length === 0) return;
    if (action === 'DELETE' && !window.confirm(
      isRtl
        ? `حذف ${selectedSubIds.length} مشترك نهائياً مع جميع فواتيرهم؟ لا يمكن التراجع.`
        : `Permanently delete ${selectedSubIds.length} subscriber(s) and all their invoices? This cannot be undone.`
    )) return;
    if (action === 'CANCEL' && !window.confirm(
      isRtl
        ? `إلغاء ${selectedSubIds.length} اشتراك؟`
        : `Cancel ${selectedSubIds.length} subscription(s)?`
    )) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.bulkSubscribers(selectedSubIds, action);
      if (res?.ok) {
        if (showToast) {
          showToast('success', isRtl ? `تم تنفيذ الإجراء على ${res.affected} عنصر` : `Updated ${res.affected} subscriber(s)`);
        }
        setSelectedSubIds([]);
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'فشل الإجراء الجماعي' : 'Bulk action failed'));
    } finally {
      setActionLoading(false);
    }
  };

  // Bulk invoice actions
  const handleBulkInvoices = async (action: 'MARK_PAID' | 'MARK_UNPAID' | 'CANCEL' | 'DELETE') => {
    if (selectedInvIds.length === 0) return;
    if (action === 'DELETE' && !window.confirm(
      isRtl
        ? `حذف ${selectedInvIds.length} فاتورة نهائياً؟ لا يمكن التراجع.`
        : `Permanently delete ${selectedInvIds.length} invoice(s)? This cannot be undone.`
    )) return;
    if (action === 'CANCEL' && !window.confirm(
      isRtl
        ? `إلغاء ${selectedInvIds.length} فاتورة؟`
        : `Void ${selectedInvIds.length} invoice(s)?`
    )) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.bulkInvoices(selectedInvIds, action);
      if (res?.ok) {
        if (showToast) {
          showToast('success', isRtl ? `تم تنفيذ الإجراء على ${res.affected} فاتورة` : `Updated ${res.affected} invoice(s)`);
        }
        setSelectedInvIds([]);
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'فشل الإجراء الجماعي' : 'Bulk action failed'));
    } finally {
      setActionLoading(false);
    }
  };

  // Void/cancel unpaid invoice
  const handleCancelInvoice = async (inv: any) => {
    if (!window.confirm(
      isRtl
        ? `إلغاء الفاتورة ${inv.invoiceNumber} وإغلاق رابط الدفع الخاص بها؟`
        : `Void invoice ${inv.invoiceNumber} and disable its checkout link?`
    )) return;
    setActionLoading(true);
    try {
      const res = await customerSubscriptionsApi.cancelInvoice(inv.id);
      if (res?.ok) {
        if (showToast) showToast('info', isRtl ? 'تم إلغاء الفاتورة' : 'Invoice cancelled');
        await Promise.all([loadBaseData(), loadSubscriptions(), loadInvoices()]);
        if (selectedInvoice?.id === inv.id) setSelectedInvoice(res.invoice);
        setSubscriberInvoices((prev) => prev.map((it) => (it.id === inv.id ? { ...it, ...res.invoice } : it)));
      }
    } catch (err: any) {
      if (showToast) showToast('error', err.response?.data?.error || (isRtl ? 'تعذّر إلغاء الفاتورة' : 'Failed to cancel invoice'));
    } finally {
      setActionLoading(false);
    }
  };

  // Printable invoice receipt
  const handlePrintInvoice = (inv: any) => {
    const esc = (v: unknown) =>
      String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
    const url = getInvoiceCheckoutUrl(inv);
    const win = window.open('', '_blank', 'width=720,height=840');
    if (!win) return;
    win.document.write(`<!doctype html><html lang="${isRtl ? 'ar' : 'en'}" dir="${isRtl ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${esc(inv.invoiceNumber)}</title>
      <style>body{font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;padding:32px;color:#0f172a;max-width:640px;margin:0 auto;}
      .hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #e2e8f0;padding-bottom:16px;margin-bottom:20px;}
      .amt{font-size:28px;font-weight:800;color:#059669;margin:8px 0;}
      .badge{display:inline-block;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700;background:#f1f5f9;}
      table{width:100%;border-collapse:collapse;margin-top:16px;}td{padding:9px 8px;border-bottom:1px solid #e2e8f0;font-size:13px;}
      td:first-child{color:#64748b;width:40%;font-weight:600;}</style></head><body>
      <div class="hdr"><div><h2 style="margin:0">${esc(platformClient?.businessName || 'NilePay Merchant')}</h2><div style="color:#64748b;font-size:13px;margin-top:4px">${esc(inv.invoiceNumber)}</div></div><span class="badge">${esc(inv.status)}</span></div>
      <div class="amt">${esc(formatMoney(Number(inv.amountEgp || 0), isRtl))}</div>
      <table>
        <tr><td>${isRtl ? 'العميل' : 'Customer'}</td><td>${esc(inv.customerName)}</td></tr>
        <tr><td>${isRtl ? 'البريد الإلكتروني' : 'Email'}</td><td>${esc(inv.customerEmail)}</td></tr>
        ${inv.customerPhone ? `<tr><td>${isRtl ? 'الهاتف' : 'Phone'}</td><td dir="ltr">${esc(inv.customerPhone)}</td></tr>` : ''}
        <tr><td>${isRtl ? 'فترة الفوترة' : 'Billing Period'}</td><td>${esc(formatDate(inv.billingPeriodStart))} → ${esc(formatDate(inv.billingPeriodEnd))}</td></tr>
        <tr><td>${isRtl ? 'تاريخ الاستحقاق' : 'Due Date'}</td><td>${esc(formatDate(inv.dueDate))}</td></tr>
        ${inv.paidAt ? `<tr><td>${isRtl ? 'تاريخ الدفع' : 'Paid At'}</td><td>${esc(formatDate(inv.paidAt))}</td></tr>` : ''}
        ${url ? `<tr><td>${isRtl ? 'رابط الدفع' : 'Checkout URL'}</td><td style="font-family:monospace;font-size:11px;word-break:break-all">${esc(url)}</td></tr>` : ''}
      </table>
      <script>window.onload=function(){window.print();}</script></body></html>`);
    win.document.close();
  };

  // Formula-safe CSV export helpers
  const downloadCsv = (filename: string, headers: string[], rows: unknown[][]) => {
    const cell = (raw: unknown) => {
      const s = String(raw ?? '');
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csv = '\uFEFF' + [headers.map(cell).join(','), ...rows.map((r) => r.map(cell).join(','))].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(link.href);
    if (showToast) showToast('success', isRtl ? 'تم تصدير ملف CSV بنجاح' : 'CSV exported successfully');
  };

  const exportSubscribersCsv = () => {
    downloadCsv(
      `nilepay-subscribers-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Name', 'Email', 'Phone', 'InstaPay Handle', 'Payment Method', 'Amount EGP', 'Interval', 'Status', 'Next Billing', 'Invoices Count'],
      filteredSubscriptions.map((sub) => [
        sub.customerName,
        sub.customerEmail,
        sub.customerPhone || '',
        sub.senderHandle || '',
        sub.metadata?.paymentMethod || sub.invoices?.[0]?.transaction?.paymentMethod || 'INSTAPAY',
        sub.amountEgp,
        sub.billingInterval === 'CUSTOM_DAYS' ? `${sub.intervalDays}d` : sub.billingInterval,
        sub.status,
        sub.nextBillingAt || '',
        sub._count?.invoices || 0,
      ])
    );
  };

  const exportInvoicesCsv = () => {
    downloadCsv(
      `nilepay-invoices-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Invoice #', 'Customer', 'Email', 'Phone', 'Amount EGP', 'Status', 'Payment Method', 'Due Date', 'Paid At', 'Checkout URL'],
      filteredInvoices.map((inv) => [
        inv.invoiceNumber,
        inv.customerName,
        inv.customerEmail,
        inv.customerPhone || '',
        inv.amountEgp,
        inv.status,
        inv.transaction?.allowPaymentChoice ? 'CUSTOMER_CHOICE' : (inv.transaction?.paymentMethod || 'INSTAPAY'),
        inv.dueDate || '',
        inv.paidAt || '',
        getInvoiceCheckoutUrl(inv) || '',
      ])
    );
  };

  const filteredSubscriptions = useMemo(() => {
    return subscriptions.filter((sub) => {
      if (subMethodFilter !== 'ALL') {
        const m = String(sub.metadata?.paymentMethod || sub.invoices?.[0]?.transaction?.paymentMethod || 'INSTAPAY').toUpperCase();
        if (m !== subMethodFilter) return false;
      }
      if (subPaymentFilter !== 'ALL') {
        const latest = sub.invoices?.[0];
        if (subPaymentFilter === 'PAID' && latest?.status !== 'PAID') return false;
        if (subPaymentFilter === 'UNPAID' && latest?.status !== 'PENDING') return false;
        if (subPaymentFilter === 'OVERDUE' && latest?.status !== 'OVERDUE') return false;
        if (subPaymentFilter === 'NONE' && latest) return false;
      }
      return true;
    });
  }, [subscriptions, subMethodFilter, subPaymentFilter]);

  const filteredInvoices = useMemo(() => {
    if (invMethodFilter === 'ALL') return invoices;
    return invoices.filter((inv) => {
      const isBoth = Boolean(inv.transaction?.allowPaymentChoice);
      const m = isBoth ? 'CUSTOMER_CHOICE' : String(inv.transaction?.paymentMethod || 'INSTAPAY').toUpperCase();
      return m === invMethodFilter;
    });
  }, [invoices, invMethodFilter]);

  useEffect(() => {
    setSelectedSubIds([]);
  }, [subSearch, subStatusFilter, subMethodFilter, subPaymentFilter, subPage]);

  useEffect(() => {
    setSelectedInvIds([]);
  }, [invSearch, invStatusFilter, invMethodFilter, invPage]);

  const renderLatestPaymentBadge = (inv?: any) => {
    if (!inv) {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? '#1e293b' : '#f1f5f9', color: textSecondary, border: `1px solid ${borderSubtle}`, whiteSpace: 'nowrap' }}>
          {isRtl ? 'بدون فاتورة' : 'No Invoice'}
        </span>
      );
    }
    if (inv.status === 'PAID') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', width: 'fit-content', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ecfdf5', color: BRAND.green, border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0', whiteSpace: 'nowrap' }}>
            <CheckCircle2 size={11} />
            {isRtl ? 'مدفوعة' : 'Paid'}
          </span>
          {inv.paidAt && (
            <span style={{ fontSize: '10px', color: textSecondary, fontFamily: 'monospace' }}>
              {formatDate(inv.paidAt)}
            </span>
          )}
        </div>
      );
    }
    if (inv.status === 'OVERDUE') {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#fef2f2', color: '#ef4444', border: isDark ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid #fecaca', whiteSpace: 'nowrap' }}>
          <AlertCircle size={11} />
          {isRtl ? 'متأخرة' : 'Overdue'}
        </span>
      );
    }
    if (inv.status === 'CANCELLED') {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? '#1e293b' : '#f1f5f9', color: textSecondary, border: `1px solid ${borderSubtle}`, whiteSpace: 'nowrap' }}>
          <Ban size={11} />
          {isRtl ? 'ملغاة' : 'Voided'}
        </span>
      );
    }
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#fffbeb', color: isDark ? '#fbbf24' : '#d97706', border: isDark ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid #fde68a', whiteSpace: 'nowrap' }}>
        <Clock size={11} />
        {isRtl ? 'غير مدفوعة' : 'Unpaid'}
      </span>
    );
  };

  const formatEgp = (amount: number) => {
    return formatMoney(amount || 0, isRtl);
  };

  const formatDate = (dateStr: string | null | undefined) => {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleDateString(isRtl ? 'ar-EG' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const renderStatusBadge = (status: string) => {
    switch (status) {
      case 'ACTIVE':
      case 'PAID':
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? 'rgba(16, 185, 129, 0.2)' : '#ecfdf5', color: BRAND.green, border: isDark ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid #a7f3d0' }}>
            <CheckCircle2 size={12} />
            {status}
          </span>
        );
      case 'PENDING':
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#fffbeb', color: isDark ? '#fbbf24' : '#d97706', border: isDark ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid #fde68a' }}>
            <Clock size={12} />
            {status}
          </span>
        );
      case 'OVERDUE':
      case 'PAST_DUE':
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? 'rgba(239, 68, 68, 0.2)' : '#fef2f2', color: '#ef4444', border: isDark ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid #fecaca' }}>
            <AlertCircle size={12} />
            {status}
          </span>
        );
      case 'PAUSED':
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? 'rgba(56, 189, 248, 0.2)' : '#f0f9ff', color: isDark ? '#38bdf8' : '#0284c7', border: isDark ? '1px solid rgba(56, 189, 248, 0.3)' : '1px solid #bae6fd' }}>
            <Pause size={12} />
            {status}
          </span>
        );
      case 'CANCELLED':
      default:
        return (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 9px', borderRadius: '12px', fontSize: '11px', fontWeight: 700, backgroundColor: isDark ? '#1e293b' : '#f1f5f9', color: textSecondary, border: `1px solid ${borderSubtle}` }}>
            <X size={12} />
            {status}
          </span>
        );
    }
  };

  // Platform expiry check
  const isPlatformExpiringSoon = useMemo(() => {
    if (!platformClient?.subscriptionEndsAt) return false;
    const diffDays = (new Date(platformClient.subscriptionEndsAt).getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    return diffDays <= 5;
  }, [platformClient]);

  const subTotalPages = Math.ceil(subTotal / subLimit) || 1;
  const invTotalPages = Math.ceil(invTotal / invLimit) || 1;

  return (
    <div className={`merchant-page-container ${isRtl ? 'rtl' : 'ltr'}`} style={{ padding: '24px', maxWidth: '1440px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* ─── Platform Renewal Warning Banner ─── */}
      {isPlatformExpiringSoon && (
        <div
          style={{
            padding: '16px 20px',
            borderRadius: '16px',
            backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#fffbeb',
            border: isDark ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid #fde68a',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '16px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: isDark ? 'rgba(245, 158, 11, 0.2)' : '#fef3c7', color: '#f59e0b', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <ShieldAlert size={22} />
            </div>
            <div>
              <h4 style={{ margin: 0, fontSize: '14.5px', fontWeight: 800, color: textPrimary }}>
                {isRtl ? 'اشتراك منصة نايل باي الخاص بك على وشك الانتهاء' : 'Your NilePay Platform Subscription is Expiring Soon'}
              </h4>
              <p style={{ margin: '2px 0 0 0', fontSize: '12.5px', color: textSecondary }}>
                {isRtl
                  ? `ينتهي في ${formatDate(platformClient?.subscriptionEndsAt)}. جدد الآن لتجنب انقطاع معالجة المدفوعات.`
                  : `Expires on ${formatDate(platformClient?.subscriptionEndsAt)}. Renew now to ensure continuous gateway operation.`}
              </p>
            </div>
          </div>
          <button
            onClick={() => setActiveTab('platform')}
            style={{
              padding: '8px 18px',
              borderRadius: '10px',
              backgroundColor: '#f59e0b',
              color: '#000000',
              fontWeight: 700,
              fontSize: '13px',
              border: 'none',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {isRtl ? 'تجديد الاشتراك الآن' : 'Renew Subscription'}
          </button>
        </div>
      )}

      {/* ─── Page Header & Global Actions ─── */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 900, color: textPrimary }}>
              {isRtl ? 'الاشتراكات المتكررة والفواتير' : 'Recurring Subscriptions & Invoices'}
            </h1>
            <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(99, 102, 241, 0.15)' : '#e0e7ff', color: isDark ? '#a5b4fc' : '#4f46e5', border: isDark ? '1px solid rgba(99, 102, 241, 0.3)' : '1px solid #c7d2fe' }}>
              NilePay Automated Schedules
            </span>
          </div>
          <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: textSecondary }}>
            {isRtl
              ? 'إدارة جداول الاشتراكات الدورية، إصدار الفواتير الآلية، إرسال تذكيرات الدفع، والتحصيل عبر إنستاباي وفودافون كاش'
              : 'Automated recurring billing schedules, smart invoice links, WhatsApp/email reminders, and InstaPay / Vodafone Cash collection'}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <button
            onClick={handleRefreshAll}
            disabled={refreshing}
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              backgroundColor: bgCard,
              border: `1px solid ${borderCard}`,
              color: textPrimary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: refreshing ? 'wait' : 'pointer',
              transition: 'all 0.2s',
            }}
            title={isRtl ? 'تحديث' : 'Refresh'}
          >
            <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
          </button>

          <button
            onClick={handleRunScheduler}
            disabled={actionLoading}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '9px 16px',
              borderRadius: '10px',
              backgroundColor: isDark ? 'rgba(99, 102, 241, 0.15)' : '#e0e7ff',
              border: isDark ? '1px solid rgba(99, 102, 241, 0.3)' : '1px solid #c7d2fe',
              color: isDark ? '#a5b4fc' : '#4f46e5',
              fontSize: '13px',
              fontWeight: 700,
              cursor: actionLoading ? 'wait' : 'pointer',
            }}
          >
            <Play size={14} />
            <span>{isRtl ? 'تشغيل المجدول الآن' : 'Run Scheduler Cycle'}</span>
          </button>

          <button
            type="button"
            onClick={() => { window.location.hash = '#docs/endpoint-subscriptions'; }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '9px 14px',
              borderRadius: '10px',
              backgroundColor: bgCard,
              border: `1px solid ${borderCard}`,
              color: isDark ? '#7dd3fc' : '#0284c7',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
            title={isRtl ? 'عرض توثيق ربط الاشتراكات عبر API' : 'Open Subscriptions API docs'}
          >
            <ExternalLink size={14} />
            <span>{isRtl ? 'توثيق API' : 'API Docs'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowOneTimeInvModal(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '9px 14px',
              borderRadius: '10px',
              backgroundColor: isDark ? 'rgba(56, 189, 248, 0.14)' : '#f0f9ff',
              border: isDark ? '1px solid rgba(56, 189, 248, 0.35)' : '1px solid #bae6fd',
              color: isDark ? '#7dd3fc' : '#0369a1',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Receipt size={14} />
            <span>{isRtl ? 'فاتورة فورية' : 'One-Time Invoice'}</span>
          </button>

          <button
            onClick={() => setShowNewPlanModal(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '9px 16px',
              borderRadius: '10px',
              backgroundColor: isDark ? '#1e293b' : '#f1f5f9',
              border: `1px solid ${borderCard}`,
              color: textPrimary,
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <Sliders size={14} />
            <span>{isRtl ? 'خطة جديدة' : 'New Plan'}</span>
          </button>

          <button
            onClick={() => setShowNewSubModal(true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '9px 18px',
              borderRadius: '10px',
              background: `linear-gradient(135deg, ${BRAND.green}, #059669)`,
              border: 'none',
              color: '#ffffff',
              fontSize: '13px',
              fontWeight: 800,
              cursor: 'pointer',
              boxShadow: '0 4px 14px rgba(16, 185, 129, 0.3)',
            }}
          >
            <Plus size={16} />
            <span>{isRtl ? 'إضافة مشترك جديد' : 'New Subscriber'}</span>
          </button>
        </div>
      </div>

      {/* ─── 4 Metrics Cards ─── */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
        <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '16px', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '8px', boxShadow: isDark ? '0 4px 15px rgba(0,0,0,0.3)' : '0 2px 8px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: textSecondary }}>
              {isRtl ? 'المشتركون النشطون' : 'Active Subscribers'}
            </span>
            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ecfdf5', color: BRAND.green, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <UserCheck size={16} />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 900, color: textPrimary, fontFamily: 'monospace' }}>
            {stats?.activeSubscribers ?? 0}
          </div>
          <div style={{ fontSize: '11.5px', color: textSecondary }}>
            {isRtl ? `${stats?.plansCount ?? 0} خطط مفعلة` : `${stats?.plansCount ?? 0} active plans`}
          </div>
        </div>

        <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '16px', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '8px', boxShadow: isDark ? '0 4px 15px rgba(0,0,0,0.3)' : '0 2px 8px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: textSecondary }}>
              {isRtl ? 'الإيراد الشهري المتكرر (MRR)' : 'Monthly Recurring (MRR)'}
            </span>
            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(99, 102, 241, 0.15)' : '#e0e7ff', color: '#6366f1', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <TrendingUp size={16} />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 900, color: isDark ? '#a5b4fc' : '#4f46e5', fontFamily: 'monospace' }}>
            {formatEgp(stats?.monthlyRecurringRevenueEgp || 0)}
          </div>
          <div style={{ fontSize: '11.5px', color: textSecondary }}>
            {isRtl ? 'تقدير الإيراد الدوري التلقائي' : 'Estimated recurring revenue run-rate'}
          </div>
        </div>

        <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '16px', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '8px', boxShadow: isDark ? '0 4px 15px rgba(0,0,0,0.3)' : '0 2px 8px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: textSecondary }}>
              {isRtl ? 'الفواتير المعلقة' : 'Pending Invoices'}
            </span>
            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#fef3c7', color: '#f59e0b', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Clock size={16} />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 900, color: textPrimary, fontFamily: 'monospace' }}>
            {stats?.pendingInvoicesCount ?? 0}
          </div>
          <div style={{ fontSize: '11.5px', color: isDark ? '#fbbf24' : '#d97706', fontWeight: 600 }}>
            {formatEgp(stats?.pendingInvoicesTotalEgp || 0)} {isRtl ? 'قيد التحصيل' : 'in collection'}
          </div>
        </div>

        <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '16px', padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '8px', boxShadow: isDark ? '0 4px 15px rgba(0,0,0,0.3)' : '0 2px 8px rgba(0,0,0,0.03)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.04em', color: textSecondary }}>
              {isRtl ? 'الفواتير المتأخرة' : 'Overdue Invoices'}
            </span>
            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : '#fee2e2', color: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <AlertCircle size={16} />
            </div>
          </div>
          <div style={{ fontSize: '28px', fontWeight: 900, color: '#ef4444', fontFamily: 'monospace' }}>
            {stats?.overdueInvoicesCount ?? 0}
          </div>
          <div style={{ fontSize: '11.5px', color: '#ef4444', fontWeight: 600 }}>
            {isRtl ? 'تتطلب تذكير ومتابعة فورية' : 'Requires reminder follow-up'}
          </div>
        </div>
      </div>

      {/* ─── Revenue & Collection Insights Strip ─── */}
      <div
        style={{
          backgroundColor: bgCard,
          border: `1px solid ${borderCard}`,
          borderRadius: '14px',
          padding: '14px 18px',
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: '16px',
          alignItems: 'center',
        }}
      >
        <div>
          <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', color: textSecondary, letterSpacing: '0.04em' }}>
            {isRtl ? 'إجمالي المحصّل' : 'Total Collected'}
          </div>
          <div style={{ fontSize: '17px', fontWeight: 800, color: BRAND.accent, fontFamily: 'monospace', marginTop: '2px' }}>
            {formatEgp(stats?.collectedTotalEgp || 0)}
          </div>
          <div style={{ fontSize: '11px', color: textSecondary }}>
            {stats?.paidInvoicesCount ?? 0} {isRtl ? 'فاتورة مدفوعة' : 'paid invoices'}
          </div>
        </div>

        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', color: textSecondary, letterSpacing: '0.04em' }}>
            <span>{isRtl ? 'معدل التحصيل' : 'Collection Rate'}</span>
            <span style={{ color: textPrimary, fontFamily: 'monospace' }}>{stats?.collectionRatePercent ?? 100}%</span>
          </div>
          <div style={{ marginTop: '7px', height: '7px', borderRadius: '999px', backgroundColor: isDark ? '#1e293b' : '#e2e8f0', overflow: 'hidden' }}>
            <div
              style={{
                width: `${Math.min(100, Math.max(0, stats?.collectionRatePercent ?? 100))}%`,
                height: '100%',
                borderRadius: '999px',
                background: `linear-gradient(90deg, ${BRAND.green}, #38bdf8)`,
                transition: 'width 0.3s ease',
              }}
            />
          </div>
        </div>

        <div>
          <div style={{ fontSize: '10.5px', fontWeight: 700, textTransform: 'uppercase', color: textSecondary, letterSpacing: '0.04em' }}>
            {isRtl ? 'المستحق خلال ٧ أيام' : 'Next 7 Days Forecast'}
          </div>
          <div style={{ fontSize: '17px', fontWeight: 800, color: textPrimary, fontFamily: 'monospace', marginTop: '2px' }}>
            {formatEgp(stats?.upcoming7DaysTotalEgp || 0)}
          </div>
          <div style={{ fontSize: '11px', color: textSecondary }}>
            {stats?.upcoming7DaysCount ?? 0} {isRtl ? 'تجديد قادم' : 'upcoming renewals'}
          </div>
        </div>

        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '11.5px', fontWeight: 700, padding: '5px 10px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(56, 189, 248, 0.14)' : '#f0f9ff', color: isDark ? '#38bdf8' : '#0284c7', border: isDark ? '1px solid rgba(56, 189, 248, 0.25)' : '1px solid #bae6fd' }}>
            {stats?.pausedSubscribers ?? 0} {isRtl ? 'متوقف مؤقتاً' : 'paused'}
          </span>
          <span style={{ fontSize: '11.5px', fontWeight: 700, padding: '5px 10px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#fef2f2', color: '#ef4444', border: isDark ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid #fecaca' }}>
            {stats?.pastDueSubscribers ?? 0} {isRtl ? 'متأخر' : 'past due'}
          </span>
        </div>
      </div>

      {/* ─── Navigation Tabs ─── */}
      <div style={{ borderBottom: `1px solid ${borderCard}`, display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '2px' }}>
        <button
          onClick={() => setActiveTab('subscriptions')}
          style={{
            padding: '10px 16px',
            fontSize: '13.5px',
            fontWeight: activeTab === 'subscriptions' ? 800 : 600,
            borderBottom: activeTab === 'subscriptions' ? '2px solid #2563eb' : '2px solid transparent',
            color: activeTab === 'subscriptions' ? (isDark ? '#60a5fa' : '#2563eb') : textSecondary,
            backgroundColor: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            whiteSpace: 'nowrap',
          }}
        >
          <User size={15} />
          <span>{isRtl ? 'المشتركون' : 'Subscribers'}</span>
          <span style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '10px', backgroundColor: isDark ? '#1e293b' : '#f1f5f9' }}>{subTotal}</span>
        </button>

        <button
          onClick={() => setActiveTab('invoices')}
          style={{
            padding: '10px 16px',
            fontSize: '13.5px',
            fontWeight: activeTab === 'invoices' ? 800 : 600,
            borderBottom: activeTab === 'invoices' ? '2px solid #2563eb' : '2px solid transparent',
            color: activeTab === 'invoices' ? (isDark ? '#60a5fa' : '#2563eb') : textSecondary,
            backgroundColor: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            whiteSpace: 'nowrap',
          }}
        >
          <Receipt size={15} />
          <span>{isRtl ? 'الفواتير الدورية' : 'Recurring Invoices'}</span>
          <span style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '10px', backgroundColor: isDark ? '#1e293b' : '#f1f5f9' }}>{invTotal}</span>
        </button>

        <button
          onClick={() => setActiveTab('plans')}
          style={{
            padding: '10px 16px',
            fontSize: '13.5px',
            fontWeight: activeTab === 'plans' ? 800 : 600,
            borderBottom: activeTab === 'plans' ? '2px solid #2563eb' : '2px solid transparent',
            color: activeTab === 'plans' ? (isDark ? '#60a5fa' : '#2563eb') : textSecondary,
            backgroundColor: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            whiteSpace: 'nowrap',
          }}
        >
          <Sliders size={15} />
          <span>{isRtl ? 'خطط الاشتراك' : 'Subscription Plans'}</span>
          <span style={{ fontSize: '11px', padding: '1px 6px', borderRadius: '10px', backgroundColor: isDark ? '#1e293b' : '#f1f5f9' }}>{plans.length}</span>
        </button>

        <button
          onClick={() => setActiveTab('platform')}
          style={{
            padding: '10px 16px',
            fontSize: '13.5px',
            fontWeight: activeTab === 'platform' ? 800 : 600,
            borderBottom: activeTab === 'platform' ? '2px solid #2563eb' : '2px solid transparent',
            color: activeTab === 'platform' ? (isDark ? '#60a5fa' : '#2563eb') : textSecondary,
            backgroundColor: 'transparent',
            borderTop: 'none',
            borderLeft: 'none',
            borderRight: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            whiteSpace: 'nowrap',
          }}
        >
          <CreditCard size={15} />
          <span>{isRtl ? 'اشتراك المنصة' : 'Platform Subscription'}</span>
          {isPlatformExpiringSoon && <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#f59e0b' }} className="animate-pulse" />}
        </button>
      </div>

      {/* ─── TAB 1: Subscriptions Table ─── */}
      {activeTab === 'subscriptions' && (
        <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '16px', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {/* Controls Bar */}
          <div style={{ padding: '14px 18px', borderBottom: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '240px', flex: 1 }}>
              <div style={{ position: 'relative', width: '100%', maxWidth: '320px' }}>
                <Search size={15} style={{ position: 'absolute', top: '10px', [isRtl ? 'right' : 'left']: '10px', color: textSecondary }} />
                <input
                  type="text"
                  placeholder={isRtl ? 'بحث بالاسم، البريد أو المعرف...' : 'Search subscriber name, email, or handle...'}
                  value={subSearch}
                  onChange={(e) => {
                    setSubSearch(e.target.value);
                    setSubPage(1);
                  }}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    paddingInlineStart: '32px',
                    borderRadius: '8px',
                    border: `1px solid ${borderCard}`,
                    backgroundColor: bgSubCard,
                    color: textPrimary,
                    fontSize: '12.5px',
                    outline: 'none',
                  }}
                />
              </div>

              <select
                value={subStatusFilter}
                onChange={(e) => {
                  setSubStatusFilter(e.target.value);
                  setSubPage(1);
                }}
                style={{
                  padding: '8px 12px',
                  borderRadius: '8px',
                  border: `1px solid ${borderCard}`,
                  backgroundColor: bgSubCard,
                  color: textPrimary,
                  fontSize: '12.5px',
                  outline: 'none',
                }}
              >
                <option value="ALL">{isRtl ? 'كل الحالات' : 'All Statuses'}</option>
                <option value="ACTIVE">ACTIVE (نشط)</option>
                <option value="PAUSED">PAUSED (موقف مؤقتاً)</option>
                <option value="PAST_DUE">PAST_DUE (متأخر)</option>
                <option value="CANCELLED">CANCELLED (ملغي)</option>
              </select>

              <select
                value={subMethodFilter}
                onChange={(e) => setSubMethodFilter(e.target.value)}
                style={{
                  padding: '8px 12px',
                  borderRadius: '8px',
                  border: `1px solid ${borderCard}`,
                  backgroundColor: bgSubCard,
                  color: textPrimary,
                  fontSize: '12.5px',
                  outline: 'none',
                }}
              >
                <option value="ALL">{isRtl ? 'كل طرق الدفع' : 'All Methods'}</option>
                <option value="CUSTOMER_CHOICE">{isRtl ? 'العميل يختار' : 'Both (Choice)'}</option>
                <option value="INSTAPAY">{isRtl ? 'إنستاباي' : 'InstaPay'}</option>
                <option value="VODAFONE_CASH">{isRtl ? 'فودافون كاش' : 'Vodafone Cash'}</option>
              </select>

              <select
                value={subPaymentFilter}
                onChange={(e) => setSubPaymentFilter(e.target.value as 'ALL' | 'PAID' | 'UNPAID' | 'OVERDUE' | 'NONE')}
                style={{
                  padding: '8px 12px',
                  borderRadius: '8px',
                  border: `1px solid ${borderCard}`,
                  backgroundColor: bgSubCard,
                  color: textPrimary,
                  fontSize: '12.5px',
                  outline: 'none',
                }}
              >
                <option value="ALL">{isRtl ? 'كل حالات الدفع' : 'All Payment States'}</option>
                <option value="PAID">{isRtl ? 'مدفوعة' : 'Paid'}</option>
                <option value="UNPAID">{isRtl ? 'غير مدفوعة' : 'Unpaid'}</option>
                <option value="OVERDUE">{isRtl ? 'متأخرة' : 'Overdue'}</option>
                <option value="NONE">{isRtl ? 'بدون فاتورة' : 'No Invoice'}</option>
              </select>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={exportSubscribersCsv}
                disabled={filteredSubscriptions.length === 0}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 12px',
                  borderRadius: '8px',
                  backgroundColor: 'transparent',
                  border: `1px solid ${borderCard}`,
                  color: textPrimary,
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: filteredSubscriptions.length === 0 ? 'not-allowed' : 'pointer',
                  opacity: filteredSubscriptions.length === 0 ? 0.5 : 1,
                }}
              >
                <Download size={13} />
                <span>{isRtl ? 'تصدير CSV' : 'Export CSV'}</span>
              </button>

              <button
                onClick={() => setShowNewSubModal(true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 14px',
                  borderRadius: '8px',
                  backgroundColor: BRAND.green,
                  border: 'none',
                  color: '#ffffff',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <Plus size={14} />
                <span>{isRtl ? 'مشترك جديد' : 'New Subscriber'}</span>
              </button>
            </div>
          </div>

          {/* Contextual Bulk Action Bar */}
          {selectedSubIds.length > 0 && (
            <div style={{ padding: '10px 18px', borderBottom: `1px solid ${borderCard}`, backgroundColor: isDark ? 'rgba(37, 99, 235, 0.14)' : '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '12.5px', fontWeight: 700, color: isDark ? '#93c5fd' : '#1d4ed8' }}>
                {isRtl ? `تم تحديد ${selectedSubIds.length} مشترك` : `${selectedSubIds.length} selected`}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkSubscribers('MARK_PAID')} style={{ padding: '5px 10px', borderRadius: '7px', border: '1px solid rgba(16, 185, 129, 0.35)', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ecfdf5', color: BRAND.green, fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <CheckCircle2 size={12} />{isRtl ? 'مدفوعة' : 'Mark Paid'}
                </button>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkSubscribers('MARK_UNPAID')} style={{ padding: '5px 10px', borderRadius: '7px', border: '1px solid rgba(245, 158, 11, 0.35)', backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#fffbeb', color: isDark ? '#fbbf24' : '#d97706', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <RotateCcw size={12} />{isRtl ? 'غير مدفوعة' : 'Mark Unpaid'}
                </button>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkSubscribers('PAUSE')} style={{ padding: '5px 10px', borderRadius: '7px', border: `1px solid ${borderCard}`, backgroundColor: bgCard, color: '#f59e0b', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Pause size={12} />{isRtl ? 'إيقاف مؤقت' : 'Pause'}
                </button>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkSubscribers('RESUME')} style={{ padding: '5px 10px', borderRadius: '7px', border: `1px solid ${borderCard}`, backgroundColor: bgCard, color: BRAND.green, fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Play size={12} />{isRtl ? 'تفعيل' : 'Resume'}
                </button>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkSubscribers('CANCEL')} style={{ padding: '5px 10px', borderRadius: '7px', border: `1px solid ${borderCard}`, backgroundColor: bgCard, color: textPrimary, fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Ban size={12} />{isRtl ? 'إلغاء' : 'Cancel'}
                </button>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkSubscribers('DELETE')} style={{ padding: '5px 10px', borderRadius: '7px', border: '1px solid rgba(239, 68, 68, 0.35)', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#fee2e2', color: '#ef4444', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Trash2 size={12} />{isRtl ? 'حذف' : 'Delete'}
                </button>
                <button type="button" onClick={() => setSelectedSubIds([])} style={{ padding: '5px 9px', borderRadius: '7px', border: 'none', backgroundColor: 'transparent', color: textSecondary, fontSize: '11.5px', fontWeight: 600, cursor: 'pointer' }}>
                  {isRtl ? 'مسح' : 'Clear'}
                </button>
              </div>
            </div>
          )}

          {/* Table */}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '13px' }}>
              <thead>
                <tr style={{ backgroundColor: bgSubCard, borderBottom: `1px solid ${borderCard}`, color: textSecondary, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  <th style={{ padding: '12px 10px 12px 16px', width: '36px' }}>
                    <input
                      type="checkbox"
                      aria-label={isRtl ? 'تحديد الكل' : 'Select all subscribers'}
                      checked={filteredSubscriptions.length > 0 && filteredSubscriptions.every((s) => selectedSubIds.includes(s.id))}
                      onChange={(e) => {
                        if (e.target.checked) setSelectedSubIds(filteredSubscriptions.map((s) => s.id));
                        else setSelectedSubIds([]);
                      }}
                      style={{ width: '15px', height: '15px', cursor: 'pointer' }}
                    />
                  </th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'المشترك' : 'Subscriber'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'الخطة والمبلغ' : 'Plan & Amount'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'الفترة' : 'Interval'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'الحالة' : 'Status'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'الدفع' : 'Payment'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'تاريخ الفوترة القادم' : 'Next Billing'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700, textAlign: isRtl ? 'left' : 'right' }}>{isRtl ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody>
                {filteredSubscriptions.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ padding: '48px 16px', textAlign: 'center' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                        <div style={{ width: '48px', height: '48px', borderRadius: '12px', backgroundColor: isDark ? '#1e293b' : '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: textSecondary }}>
                          <User size={24} />
                        </div>
                        <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: textPrimary }}>
                          {isRtl ? 'لا يوجد مشتركون مطابقون' : 'No subscriptions found'}
                        </h4>
                        <p style={{ margin: 0, fontSize: '12px', color: textSecondary }}>
                          {isRtl ? 'أنشئ أول اشتراك لجدولة الفواتير والتحصيل عبر إنستاباي.' : 'Add your first recurring customer to schedule automated invoices.'}
                        </p>
                        <button
                          onClick={() => setShowNewSubModal(true)}
                          style={{
                            marginTop: '8px',
                            padding: '8px 16px',
                            borderRadius: '8px',
                            backgroundColor: '#2563eb',
                            border: 'none',
                            color: '#ffffff',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                          }}
                        >
                          + {isRtl ? 'إضافة مشترك جديد' : 'Add New Subscriber'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredSubscriptions.map((sub) => {
                    const latestInvoice = sub.invoices?.[0];
                    const latestCheckoutUrl = getInvoiceCheckoutUrl(latestInvoice);
                    const latestWaUrl = latestInvoice ? getWhatsAppShareUrl(latestInvoice, sub.customerPhone) : null;
                    const subMethod = sub.metadata?.paymentMethod || latestInvoice?.transaction?.paymentMethod || 'INSTAPAY';
                    const subAllowChoice = Boolean(latestInvoice?.transaction?.allowPaymentChoice || subMethod === 'CUSTOMER_CHOICE');
                    return (
                    <tr
                      key={sub.id}
                      style={{ borderBottom: `1px solid ${borderSubtle}`, transition: 'background-color 0.15s', backgroundColor: selectedSubIds.includes(sub.id) ? (isDark ? 'rgba(37, 99, 235, 0.1)' : '#f0f7ff') : 'transparent' }}
                      onMouseEnter={(e) => { if (!selectedSubIds.includes(sub.id)) e.currentTarget.style.backgroundColor = isDark ? '#1e293b' : '#f8fafc'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = selectedSubIds.includes(sub.id) ? (isDark ? 'rgba(37, 99, 235, 0.1)' : '#f0f7ff') : 'transparent'; }}
                    >
                      <td style={{ padding: '12px 10px 12px 16px', width: '36px' }}>
                        <input
                          type="checkbox"
                          aria-label={sub.customerName}
                          checked={selectedSubIds.includes(sub.id)}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedSubIds((prev) => Array.from(new Set([...prev, sub.id])));
                            else setSelectedSubIds((prev) => prev.filter((id) => id !== sub.id));
                          }}
                          style={{ width: '15px', height: '15px', cursor: 'pointer' }}
                        />
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe', color: '#0284c7', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '13px', flexShrink: 0 }}>
                            {(sub.customerName || 'U').charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div style={{ fontWeight: 800, color: textPrimary, cursor: 'pointer' }} onClick={() => setSelectedSubscriber(sub)}>
                              {sub.customerName}
                            </div>
                            <div style={{ fontSize: '11px', color: textSecondary }}>{sub.customerEmail}</div>
                            {sub.senderHandle && (
                              <div style={{ fontSize: '11px', fontFamily: 'monospace', color: isDark ? '#38bdf8' : '#0284c7', marginTop: '1px' }}>
                                {sub.senderHandle}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <div style={{ fontWeight: 800, color: textPrimary, fontFamily: 'monospace' }}>
                          {formatEgp(sub.amountEgp)}
                        </div>
                        <div style={{ fontSize: '11px', color: textSecondary, marginBottom: '5px' }}>
                          {sub.plan?.name || sub.description || (isRtl ? 'خطة مخصصة' : 'Custom')}
                        </div>
                        {renderPaymentMethodBadge(subMethod, subAllowChoice)}
                      </td>
                      <td style={{ padding: '12px 16px', fontSize: '12px', fontWeight: 600 }}>
                        {sub.billingInterval === 'CUSTOM_DAYS' ? `${sub.intervalDays} ${isRtl ? 'أيام' : 'days'}` : sub.billingInterval}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        {renderStatusBadge(sub.status)}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        {renderLatestPaymentBadge(latestInvoice)}
                      </td>
                      <td style={{ padding: '12px 16px', fontSize: '12px' }}>
                        <div style={{ fontWeight: 700, color: textPrimary, fontFamily: 'monospace' }}>
                          {formatDate(sub.nextBillingAt)}
                        </div>
                        <div style={{ fontSize: '11px', color: textSecondary }}>
                          {sub._count?.invoices || 0} {isRtl ? 'فواتير تم إصدارها' : 'invoices generated'}
                        </div>
                      </td>
                      <td style={{ padding: '12px 16px', textAlign: isRtl ? 'left' : 'right' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: isRtl ? 'flex-start' : 'flex-end', gap: '6px', flexWrap: 'wrap' }}>
                          {latestCheckoutUrl && (
                            <button
                              type="button"
                              onClick={() => copyToClipboard(latestCheckoutUrl, `sub-copy-${sub.id}`)}
                              style={{
                                padding: '6px 10px',
                                borderRadius: '6px',
                                border: copiedId === `sub-copy-${sub.id}`
                                  ? `1px solid ${BRAND.green}`
                                  : isDark ? '1px solid rgba(56, 189, 248, 0.35)' : '1px solid #93c5fd',
                                backgroundColor: copiedId === `sub-copy-${sub.id}`
                                  ? isDark ? 'rgba(16, 185, 129, 0.16)' : '#ecfdf5'
                                  : isDark ? 'rgba(37, 99, 235, 0.14)' : '#eff6ff',
                                color: copiedId === `sub-copy-${sub.id}`
                                  ? BRAND.green
                                  : isDark ? '#7dd3fc' : '#1d4ed8',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                whiteSpace: 'nowrap',
                              }}
                              title={isRtl ? 'نسخ رابط دفع أحدث فاتورة لإرساله للعميل' : 'Copy latest invoice checkout link to send to client'}
                            >
                              {copiedId === `sub-copy-${sub.id}` ? <Check size={13} /> : <Copy size={13} />}
                              <span>{copiedId === `sub-copy-${sub.id}` ? (isRtl ? 'تم النسخ' : 'Copied') : (isRtl ? 'نسخ الرابط' : 'Copy Link')}</span>
                            </button>
                          )}
                          {latestWaUrl && (
                            <a
                              href={latestWaUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                padding: '6px 8px',
                                borderRadius: '6px',
                                border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0',
                                backgroundColor: isDark ? 'rgba(16, 185, 129, 0.1)' : '#ecfdf5',
                                color: BRAND.green,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                              title={isRtl ? 'إرسال رابط الفاتورة عبر واتساب' : 'Send invoice link on WhatsApp'}
                            >
                              <MessageSquare size={13} />
                            </a>
                          )}
                          <button
                            onClick={() => setSelectedSubscriber(sub)}
                            style={{ padding: '6px 10px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textPrimary, fontSize: '11.5px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                            title={isRtl ? 'عرض التفاصيل وسجل الفواتير' : 'View Details & Invoices'}
                          >
                            <Eye size={13} />
                            <span>{isRtl ? 'التفاصيل' : 'Details'}</span>
                          </button>
                          {latestInvoice && latestInvoice.status !== 'PAID' && (
                            <button
                              type="button"
                              onClick={() => handleMarkInvoicePaid(latestInvoice)}
                              disabled={actionLoading}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.1)' : '#ecfdf5', color: BRAND.green, cursor: 'pointer' }}
                              title={isRtl ? 'تسجيل أحدث فاتورة كمدفوعة' : 'Mark latest invoice Paid'}
                            >
                              <CheckCircle2 size={13} />
                            </button>
                          )}
                          {latestInvoice && latestInvoice.status === 'PAID' && (
                            <button
                              type="button"
                              onClick={() => handleMarkInvoiceUnpaid(latestInvoice)}
                              disabled={actionLoading}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: isDark ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid #fde68a', backgroundColor: isDark ? 'rgba(245, 158, 11, 0.1)' : '#fffbeb', color: isDark ? '#fbbf24' : '#d97706', cursor: 'pointer' }}
                              title={isRtl ? 'تغيير أحدث فاتورة إلى غير مدفوعة' : 'Mark latest invoice Unpaid'}
                            >
                              <RotateCcw size={13} />
                            </button>
                          )}
                          {(sub.status === 'ACTIVE' || sub.status === 'PAST_DUE') && (
                            <button
                              type="button"
                              onClick={() => handleGenerateInvoiceNow(sub)}
                              disabled={actionLoading}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: isDark ? '#a5b4fc' : '#4f46e5', cursor: 'pointer' }}
                              title={isRtl ? 'إصدار فاتورة جديدة الآن' : 'Issue Invoice Now'}
                            >
                              <FilePlus2 size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditSubscriber(sub)}
                            style={{ padding: '6px 8px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textPrimary, cursor: 'pointer' }}
                            title={isRtl ? 'تعديل بيانات المشترك' : 'Edit Subscriber'}
                          >
                            <Edit2 size={13} />
                          </button>
                          {sub.status !== 'CANCELLED' ? (
                            <button
                              onClick={() => handleTogglePause(sub)}
                              disabled={actionLoading}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: sub.status === 'PAUSED' ? BRAND.green : '#f59e0b', cursor: 'pointer' }}
                              title={sub.status === 'PAUSED' ? (isRtl ? 'استئناف الاشتراك' : 'Resume') : (isRtl ? 'إيقاف مؤقت' : 'Pause')}
                            >
                              {sub.status === 'PAUSED' ? <Play size={13} /> : <Pause size={13} />}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleReactivateSubscriber(sub)}
                              disabled={actionLoading}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.1)' : '#ecfdf5', color: BRAND.green, cursor: 'pointer' }}
                              title={isRtl ? 'إعادة تفعيل الاشتراك' : 'Reactivate Subscription'}
                            >
                              <Play size={13} />
                            </button>
                          )}
                          {sub.status !== 'CANCELLED' && (
                            <button
                              onClick={() => handleCancelSub(sub.id)}
                              disabled={actionLoading}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: '#f59e0b', cursor: 'pointer' }}
                              title={isRtl ? 'إلغاء الاشتراك' : 'Cancel Subscription'}
                            >
                              <Ban size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteSubscriber(sub)}
                            disabled={actionLoading}
                            style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.35)', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.1)' : '#fee2e2', color: '#ef4444', cursor: 'pointer' }}
                            title={isRtl ? 'حذف المشترك نهائياً' : 'Delete Permanently'}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {subTotalPages > 1 && (
            <div style={{ padding: '12px 18px', borderTop: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px', color: textSecondary }}>
              <span>{isRtl ? `صفحة ${subPage} من ${subTotalPages} (${subTotal} مشترك)` : `Page ${subPage} of ${subTotalPages} (${subTotal} subscribers)`}</span>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  disabled={subPage <= 1}
                  onClick={() => setSubPage((p) => Math.max(1, p - 1))}
                  style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textPrimary, cursor: subPage <= 1 ? 'not-allowed' : 'pointer', opacity: subPage <= 1 ? 0.4 : 1 }}
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  disabled={subPage >= subTotalPages}
                  onClick={() => setSubPage((p) => Math.min(subTotalPages, p + 1))}
                  style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textPrimary, cursor: subPage >= subTotalPages ? 'not-allowed' : 'pointer', opacity: subPage >= subTotalPages ? 0.4 : 1 }}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── TAB 2: Invoices Table ─── */}
      {activeTab === 'invoices' && (
        <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '16px', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
          {/* Controls Bar */}
          <div style={{ padding: '14px 18px', borderBottom: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: '240px', flex: 1 }}>
              <div style={{ position: 'relative', width: '100%', maxWidth: '320px' }}>
                <Search size={15} style={{ position: 'absolute', top: '10px', [isRtl ? 'right' : 'left']: '10px', color: textSecondary }} />
                <input
                  type="text"
                  placeholder={isRtl ? 'بحث برقم الفاتورة، العميل أو البريد...' : 'Search invoice #, customer name, email...'}
                  value={invSearch}
                  onChange={(e) => {
                    setInvSearch(e.target.value);
                    setInvPage(1);
                  }}
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    paddingInlineStart: '32px',
                    borderRadius: '8px',
                    border: `1px solid ${borderCard}`,
                    backgroundColor: bgSubCard,
                    color: textPrimary,
                    fontSize: '12.5px',
                    outline: 'none',
                  }}
                />
              </div>

              <select
                value={invStatusFilter}
                onChange={(e) => {
                  setInvStatusFilter(e.target.value);
                  setInvPage(1);
                }}
                style={{
                  padding: '8px 12px',
                  borderRadius: '8px',
                  border: `1px solid ${borderCard}`,
                  backgroundColor: bgSubCard,
                  color: textPrimary,
                  fontSize: '12.5px',
                  outline: 'none',
                }}
              >
                <option value="ALL">{isRtl ? 'كل الحالات' : 'All Statuses'}</option>
                <option value="PENDING">PENDING (قيد الانتظار)</option>
                <option value="PAID">PAID (تم الدفع)</option>
                <option value="OVERDUE">OVERDUE (متأخرة)</option>
                <option value="CANCELLED">CANCELLED (ملغية)</option>
              </select>

              <select
                value={invMethodFilter}
                onChange={(e) => setInvMethodFilter(e.target.value)}
                style={{
                  padding: '8px 12px',
                  borderRadius: '8px',
                  border: `1px solid ${borderCard}`,
                  backgroundColor: bgSubCard,
                  color: textPrimary,
                  fontSize: '12.5px',
                  outline: 'none',
                }}
              >
                <option value="ALL">{isRtl ? 'كل طرق الدفع' : 'All Methods'}</option>
                <option value="CUSTOMER_CHOICE">{isRtl ? 'العميل يختار' : 'Both (Choice)'}</option>
                <option value="INSTAPAY">{isRtl ? 'إنستاباي' : 'InstaPay'}</option>
                <option value="VODAFONE_CASH">{isRtl ? 'فودافون كاش' : 'Vodafone Cash'}</option>
              </select>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={exportInvoicesCsv}
                disabled={filteredInvoices.length === 0}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 12px',
                  borderRadius: '8px',
                  backgroundColor: 'transparent',
                  border: `1px solid ${borderCard}`,
                  color: textPrimary,
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: filteredInvoices.length === 0 ? 'not-allowed' : 'pointer',
                  opacity: filteredInvoices.length === 0 ? 0.5 : 1,
                }}
              >
                <Download size={13} />
                <span>{isRtl ? 'تصدير CSV' : 'Export CSV'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowOneTimeInvModal(true)}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 14px',
                  borderRadius: '8px',
                  backgroundColor: BRAND.green,
                  border: 'none',
                  color: '#ffffff',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <Plus size={14} />
                <span>{isRtl ? 'فاتورة فورية' : 'One-Time Invoice'}</span>
              </button>

              <button
                onClick={handleRunScheduler}
                disabled={actionLoading}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '8px 14px',
                  borderRadius: '8px',
                  backgroundColor: isDark ? 'rgba(99, 102, 241, 0.15)' : '#e0e7ff',
                  border: isDark ? '1px solid rgba(99, 102, 241, 0.3)' : '1px solid #c7d2fe',
                  color: isDark ? '#a5b4fc' : '#4f46e5',
                  fontSize: '12.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                <Zap size={14} />
                <span>{isRtl ? 'توليد الفواتير المستحقة' : 'Generate Due Invoices'}</span>
              </button>
            </div>
          </div>

          {/* Contextual Bulk Action Bar (Invoices) */}
          {selectedInvIds.length > 0 && (
            <div style={{ padding: '10px 18px', borderBottom: `1px solid ${borderCard}`, backgroundColor: isDark ? 'rgba(37, 99, 235, 0.14)' : '#eff6ff', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '12.5px', fontWeight: 700, color: isDark ? '#93c5fd' : '#1d4ed8' }}>
                {isRtl ? `تم تحديد ${selectedInvIds.length} فاتورة` : `${selectedInvIds.length} selected`}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkInvoices('MARK_PAID')} style={{ padding: '5px 10px', borderRadius: '7px', border: '1px solid rgba(16, 185, 129, 0.35)', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ecfdf5', color: BRAND.green, fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <CheckCircle2 size={12} />{isRtl ? 'مدفوعة' : 'Mark Paid'}
                </button>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkInvoices('MARK_UNPAID')} style={{ padding: '5px 10px', borderRadius: '7px', border: '1px solid rgba(245, 158, 11, 0.35)', backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#fffbeb', color: isDark ? '#fbbf24' : '#d97706', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <RotateCcw size={12} />{isRtl ? 'غير مدفوعة' : 'Mark Unpaid'}
                </button>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkInvoices('CANCEL')} style={{ padding: '5px 10px', borderRadius: '7px', border: `1px solid ${borderCard}`, backgroundColor: bgCard, color: textPrimary, fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Ban size={12} />{isRtl ? 'إلغاء' : 'Void'}
                </button>
                <button type="button" disabled={actionLoading} onClick={() => handleBulkInvoices('DELETE')} style={{ padding: '5px 10px', borderRadius: '7px', border: '1px solid rgba(239, 68, 68, 0.35)', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.14)' : '#fee2e2', color: '#ef4444', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                  <Trash2 size={12} />{isRtl ? 'حذف' : 'Delete'}
                </button>
                <button type="button" onClick={() => setSelectedInvIds([])} style={{ padding: '5px 9px', borderRadius: '7px', border: 'none', backgroundColor: 'transparent', color: textSecondary, fontSize: '11.5px', fontWeight: 600, cursor: 'pointer' }}>
                  {isRtl ? 'مسح' : 'Clear'}
                </button>
              </div>
            </div>
          )}

          {/* Table */}
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: isRtl ? 'right' : 'left', fontSize: '13px' }}>
              <thead>
                <tr style={{ backgroundColor: bgSubCard, borderBottom: `1px solid ${borderCard}`, color: textSecondary, fontSize: '11px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  <th style={{ padding: '12px 10px 12px 16px', width: '36px' }}>
                    <input
                      type="checkbox"
                      aria-label={isRtl ? 'تحديد الكل' : 'Select all invoices'}
                      checked={filteredInvoices.length > 0 && filteredInvoices.every((i) => selectedInvIds.includes(i.id))}
                      onChange={(e) => {
                        if (e.target.checked) setSelectedInvIds(filteredInvoices.map((i) => i.id));
                        else setSelectedInvIds([]);
                      }}
                      style={{ width: '15px', height: '15px', cursor: 'pointer' }}
                    />
                  </th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'رقم الفاتورة' : 'Invoice #'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'العميل' : 'Customer'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'المبلغ' : 'Amount'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'الحالة' : 'Status'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700 }}>{isRtl ? 'تاريخ الاستحقاق' : 'Due Date'}</th>
                  <th style={{ padding: '12px 16px', fontWeight: 700, textAlign: isRtl ? 'left' : 'right' }}>{isRtl ? 'إجراءات' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody>
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ padding: '48px 16px', textAlign: 'center' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                        <div style={{ width: '48px', height: '48px', borderRadius: '12px', backgroundColor: isDark ? '#1e293b' : '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: textSecondary }}>
                          <Receipt size={24} />
                        </div>
                        <h4 style={{ margin: 0, fontSize: '15px', fontWeight: 700, color: textPrimary }}>
                          {isRtl ? 'لا توجد فواتير دورية مسجلة' : 'No invoices generated yet'}
                        </h4>
                        <p style={{ margin: 0, fontSize: '12px', color: textSecondary }}>
                          {isRtl ? 'يتم إصدار الفواتير تلقائياً حسب دورة الفوترة لكل مشترك.' : 'Recurring invoices will automatically be created when due dates arrive.'}
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((inv) => (
                    <tr
                      key={inv.id}
                      style={{ borderBottom: `1px solid ${borderSubtle}`, transition: 'background-color 0.15s', backgroundColor: selectedInvIds.includes(inv.id) ? (isDark ? 'rgba(37, 99, 235, 0.1)' : '#f0f7ff') : 'transparent' }}
                      onMouseEnter={(e) => { if (!selectedInvIds.includes(inv.id)) e.currentTarget.style.backgroundColor = isDark ? '#1e293b' : '#f8fafc'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = selectedInvIds.includes(inv.id) ? (isDark ? 'rgba(37, 99, 235, 0.1)' : '#f0f7ff') : 'transparent'; }}
                    >
                      <td style={{ padding: '12px 10px 12px 16px', width: '36px' }}>
                        <input
                          type="checkbox"
                          aria-label={inv.invoiceNumber}
                          checked={selectedInvIds.includes(inv.id)}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedInvIds((prev) => Array.from(new Set([...prev, inv.id])));
                            else setSelectedInvIds((prev) => prev.filter((id) => id !== inv.id));
                          }}
                          style={{ width: '15px', height: '15px', cursor: 'pointer' }}
                        />
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <button
                          onClick={() => setSelectedInvoice(inv)}
                          style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontFamily: 'monospace', fontWeight: 800, fontSize: '13px', color: isDark ? '#38bdf8' : '#0284c7', display: 'flex', alignItems: 'center', gap: '4px' }}
                        >
                          <FileText size={13} />
                          <span>{inv.invoiceNumber}</span>
                        </button>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '2px' }}>
                          <span style={{ fontSize: '11px', color: textSecondary }}>
                            {formatDate(inv.createdAt)}
                          </span>
                          {(!inv.subscriptionId || inv.metadata?.oneTime) && (
                            <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '6px', backgroundColor: isDark ? 'rgba(56, 189, 248, 0.14)' : '#e0f2fe', color: isDark ? '#7dd3fc' : '#0369a1' }}>
                              {isRtl ? 'لمرة واحدة' : 'One-Time'}
                            </span>
                          )}
                          {Number(inv.metadata?.cycles) > 1 && (
                            <span style={{ fontSize: '10px', fontWeight: 700, padding: '1px 6px', borderRadius: '6px', backgroundColor: isDark ? 'rgba(168, 85, 247, 0.16)' : '#f3e8ff', color: isDark ? '#d8b4fe' : '#7e22ce' }}>
                              {inv.metadata.cycles} {isRtl ? 'دورات' : 'cycles'}
                            </span>
                          )}
                        </div>
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <div style={{ fontWeight: 700, color: textPrimary }}>{inv.customerName}</div>
                        <div style={{ fontSize: '11px', color: textSecondary }}>{inv.customerEmail}</div>
                        {inv.senderHandle && (
                          <div style={{ fontSize: '11px', fontFamily: 'monospace', color: isDark ? '#38bdf8' : '#0284c7' }}>
                            {inv.senderHandle}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        <div style={{ fontWeight: 800, color: textPrimary, fontFamily: 'monospace', marginBottom: '5px' }}>
                          {formatEgp(inv.amountEgp)}
                        </div>
                        {renderPaymentMethodBadge(inv.transaction?.paymentMethod, inv.transaction?.allowPaymentChoice)}
                      </td>
                      <td style={{ padding: '12px 16px' }}>
                        {renderStatusBadge(inv.status)}
                      </td>
                      <td style={{ padding: '12px 16px', fontSize: '12px' }}>
                        <div style={{ fontWeight: 700, color: textPrimary, fontFamily: 'monospace' }}>
                          {formatDate(inv.dueDate)}
                        </div>
                        {inv.paidAt && (
                          <div style={{ fontSize: '11px', color: BRAND.accent, fontWeight: 600 }}>
                            {isRtl ? 'تم الدفع في: ' : 'Paid: '}{formatDate(inv.paidAt)}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px 16px', textAlign: isRtl ? 'left' : 'right' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: isRtl ? 'flex-start' : 'flex-end', gap: '6px', flexWrap: 'wrap' }}>
                          <button
                            onClick={() => setSelectedInvoice(inv)}
                            style={{ padding: '6px 10px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textPrimary, fontSize: '11.5px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                            title={isRtl ? 'عرض الفاتورة وإيصال الدفع' : 'View Full Invoice'}
                          >
                            <Eye size={13} />
                            <span>{isRtl ? 'عرض' : 'View'}</span>
                          </button>
                          {getInvoiceCheckoutUrl(inv) && (
                            <button
                              type="button"
                              onClick={() => copyToClipboard(getInvoiceCheckoutUrl(inv)!, inv.id)}
                              style={{
                                padding: '6px 10px',
                                borderRadius: '6px',
                                border: copiedId === inv.id
                                  ? `1px solid ${BRAND.green}`
                                  : isDark ? '1px solid rgba(56, 189, 248, 0.35)' : '1px solid #93c5fd',
                                backgroundColor: copiedId === inv.id
                                  ? isDark ? 'rgba(16, 185, 129, 0.16)' : '#ecfdf5'
                                  : isDark ? 'rgba(37, 99, 235, 0.14)' : '#eff6ff',
                                color: copiedId === inv.id
                                  ? BRAND.green
                                  : isDark ? '#7dd3fc' : '#1d4ed8',
                                fontSize: '11.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                whiteSpace: 'nowrap',
                              }}
                              title={isRtl ? 'نسخ رابط الدفع المباشر' : 'Copy Direct Checkout URL'}
                            >
                              {copiedId === inv.id ? <Check size={13} /> : <Copy size={13} />}
                              <span>{copiedId === inv.id ? (isRtl ? 'تم النسخ' : 'Copied') : (isRtl ? 'نسخ الرابط' : 'Copy Link')}</span>
                            </button>
                          )}
                          {getWhatsAppShareUrl(inv, inv.customerPhone) && (
                            <a
                              href={getWhatsAppShareUrl(inv, inv.customerPhone)!}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                padding: '6px 8px',
                                borderRadius: '6px',
                                border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0',
                                backgroundColor: isDark ? 'rgba(16, 185, 129, 0.1)' : '#ecfdf5',
                                color: BRAND.green,
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                              title={isRtl ? 'إرسال الفاتورة عبر واتساب' : 'Send invoice on WhatsApp'}
                            >
                              <MessageSquare size={13} />
                            </a>
                          )}
                          {inv.status !== 'PAID' && (
                            <button
                              type="button"
                              onClick={() => handleMarkInvoicePaid(inv)}
                              disabled={actionLoading}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.1)' : '#ecfdf5', color: BRAND.green, cursor: 'pointer' }}
                              title={isRtl ? 'تسجيل الفاتورة كمدفوعة يدوياً' : 'Mark as Paid'}
                            >
                              <CheckCircle2 size={13} />
                            </button>
                          )}
                          {(inv.status === 'PAID' || inv.status === 'CANCELLED') && (
                            <button
                              type="button"
                              onClick={() => handleMarkInvoiceUnpaid(inv)}
                              disabled={actionLoading}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: isDark ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid #fde68a', backgroundColor: isDark ? 'rgba(245, 158, 11, 0.1)' : '#fffbeb', color: isDark ? '#fbbf24' : '#d97706', cursor: 'pointer' }}
                              title={isRtl ? 'تغيير الفاتورة إلى غير مدفوعة' : 'Mark as Unpaid'}
                            >
                              <RotateCcw size={13} />
                            </button>
                          )}
                          {(inv.status === 'PENDING' || inv.status === 'OVERDUE') && (
                            <button
                              onClick={() => handleResendInvoice(inv.id)}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: '#f59e0b', cursor: 'pointer' }}
                              title={isRtl ? 'إعادة إرسال تذكير الدفع بالبريد' : 'Resend Email Reminder'}
                            >
                              <Send size={13} />
                            </button>
                          )}
                          {(inv.status === 'PENDING' || inv.status === 'OVERDUE') && (
                            <button
                              type="button"
                              onClick={() => handleCancelInvoice(inv)}
                              disabled={actionLoading}
                              style={{ padding: '6px 8px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: '#f59e0b', cursor: 'pointer' }}
                              title={isRtl ? 'إلغاء الفاتورة' : 'Void Invoice'}
                            >
                              <Ban size={13} />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteInvoice(inv)}
                            disabled={actionLoading}
                            style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.35)', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.1)' : '#fee2e2', color: '#ef4444', cursor: 'pointer' }}
                            title={isRtl ? 'حذف الفاتورة نهائياً' : 'Delete Invoice'}
                          >
                            <Trash2 size={13} />
                          </button>
                          {getInvoiceCheckoutUrl(inv) && (
                            <a
                              href={getInvoiceCheckoutUrl(inv)!}
                              target="_blank"
                              rel="noreferrer"
                              style={{ padding: '6px 8px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: isDark ? '#38bdf8' : '#0284c7', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                              title={isRtl ? 'فتح صفحة الدفع' : 'Open Checkout Page'}
                            >
                              <ExternalLink size={13} />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          {invTotalPages > 1 && (
            <div style={{ padding: '12px 18px', borderTop: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '12px', color: textSecondary }}>
              <span>{isRtl ? `صفحة ${invPage} من ${invTotalPages} (${invTotal} فاتورة)` : `Page ${invPage} of ${invTotalPages} (${invTotal} invoices)`}</span>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button
                  disabled={invPage <= 1}
                  onClick={() => setInvPage((p) => Math.max(1, p - 1))}
                  style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textPrimary, cursor: invPage <= 1 ? 'not-allowed' : 'pointer', opacity: invPage <= 1 ? 0.4 : 1 }}
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  disabled={invPage >= invTotalPages}
                  onClick={() => setInvPage((p) => Math.min(invTotalPages, p + 1))}
                  style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textPrimary, cursor: invPage >= invTotalPages ? 'not-allowed' : 'pointer', opacity: invPage >= invTotalPages ? 0.4 : 1 }}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ─── TAB 3: Plans Grid ─── */}
      {activeTab === 'plans' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '20px' }}>
          {plans.map((plan) => (
            <div
              key={plan.id}
              style={{
                backgroundColor: bgCard,
                border: plan.isActive ? `1px solid ${borderCard}` : `1px dashed ${borderCard}`,
                borderRadius: '16px',
                padding: '24px',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                opacity: plan.isActive ? 1 : 0.65,
                boxShadow: isDark ? '0 4px 15px rgba(0,0,0,0.3)' : '0 2px 8px rgba(0,0,0,0.03)',
                transition: 'transform 0.2s, box-shadow 0.2s',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px', gap: '8px' }}>
                  <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: textPrimary }}>{plan.name}</h3>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                    <span style={{ fontSize: '10.5px', fontWeight: 700, padding: '2px 7px', borderRadius: '8px', backgroundColor: plan.isActive ? (isDark ? 'rgba(16, 185, 129, 0.16)' : '#ecfdf5') : (isDark ? '#1e293b' : '#f1f5f9'), color: plan.isActive ? BRAND.green : textSecondary }}>
                      {plan.isActive ? (isRtl ? 'نشطة' : 'Active') : (isRtl ? 'متوقفة' : 'Paused')}
                    </span>
                    <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(99, 102, 241, 0.15)' : '#e0e7ff', color: isDark ? '#a5b4fc' : '#4f46e5' }}>
                      {plan.billingInterval}
                    </span>
                  </div>
                </div>
                <p style={{ margin: '0 0 16px 0', fontSize: '12.5px', color: textSecondary, minHeight: '36px', lineHeight: 1.4 }}>
                  {plan.description || (isRtl ? 'لا يوجد وصف للخطة' : 'No description provided')}
                </p>
                <div style={{ fontSize: '26px', fontWeight: 900, color: textPrimary, fontFamily: 'monospace', margin: '12px 0' }}>
                  {formatEgp(plan.amountEgp)}
                  <span style={{ fontSize: '12px', fontWeight: 500, color: textSecondary, marginInlineStart: '4px' }}>
                    /{plan.billingInterval.toLowerCase()}
                  </span>
                </div>
              </div>

              <div style={{ paddingTop: '16px', borderTop: `1px solid ${borderSubtle}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '12px', color: textSecondary }}>
                  {plan._count?.subscriptions || 0} {isRtl ? 'مشترك نشط' : 'subscribers'}
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(plan.id, `plan-id-${plan.id}`)}
                    style={{ padding: '5px 8px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: copiedId === `plan-id-${plan.id}` ? BRAND.green : (isDark ? '#7dd3fc' : '#0284c7'), fontSize: '11px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                    title={isRtl ? 'نسخ معرّف الخطة للربط عبر API' : 'Copy Plan ID for API integration'}
                  >
                    {copiedId === `plan-id-${plan.id}` ? <Check size={11} /> : <Copy size={11} />}
                    <span>{copiedId === `plan-id-${plan.id}` ? (isRtl ? 'تم!' : 'Copied') : 'ID'}</span>
                  </button>
                  <button
                    onClick={() => {
                      setEditingPlan(plan);
                      setEditPlanName(plan.name);
                      setEditPlanDesc(plan.description || '');
                      setEditPlanIsActive(plan.isActive);
                    }}
                    style={{ padding: '5px 10px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textPrimary, fontSize: '11.5px', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Edit2 size={12} />
                    <span>{isRtl ? 'تعديل' : 'Edit'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => handleTogglePlanActive(plan)}
                    style={{ padding: '5px 8px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: plan.isActive ? '#f59e0b' : BRAND.green, fontSize: '11.5px', cursor: 'pointer' }}
                    title={plan.isActive ? (isRtl ? 'إيقاف الخطة مؤقتاً' : 'Pause Plan') : (isRtl ? 'تفعيل الخطة' : 'Activate Plan')}
                  >
                    {plan.isActive ? <Pause size={12} /> : <Play size={12} />}
                  </button>
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => handleDeletePlanPermanently(plan)}
                    style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid rgba(239, 68, 68, 0.35)', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.1)' : '#fee2e2', color: '#ef4444', fontSize: '11.5px', cursor: 'pointer' }}
                    title={isRtl ? 'حذف الخطة نهائياً' : 'Delete Plan Permanently'}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            </div>
          ))}

          {/* New Plan Dashed Card */}
          <div
            onClick={() => setShowNewPlanModal(true)}
            style={{
              border: `2px dashed ${borderCard}`,
              borderRadius: '16px',
              padding: '32px 24px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              cursor: 'pointer',
              minHeight: '220px',
              backgroundColor: isDark ? 'rgba(255,255,255,0.01)' : 'rgba(0,0,0,0.01)',
              transition: 'all 0.2s',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.borderColor = '#2563eb'; }}
            onMouseLeave={(e) => { e.currentTarget.style.borderColor = borderCard; }}
          >
            <div style={{ width: '48px', height: '48px', borderRadius: '12px', backgroundColor: isDark ? 'rgba(99, 102, 241, 0.15)' : '#e0e7ff', color: '#6366f1', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: '12px' }}>
              <Plus size={24} />
            </div>
            <div style={{ fontWeight: 800, fontSize: '15px', color: textPrimary }}>
              {isRtl ? 'إنشاء خطة اشتراك جديدة' : 'Add New Subscription Plan'}
            </div>
            <p style={{ margin: '4px 0 0 0', fontSize: '12px', color: textSecondary }}>
              {isRtl ? 'حدد السعر، التكرار، والمدة الزمنية' : 'Define recurring rate, billing cycles, and duration'}
            </p>
          </div>
        </div>
      )}

      {/* ─── TAB 4: Platform Subscription Status ─── */}
      {activeTab === 'platform' && (
        <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '20px', padding: '28px', maxWidth: '640px', margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: '20px', boxShadow: isDark ? '0 10px 30px rgba(0,0,0,0.4)' : '0 4px 15px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px', borderBottom: `1px solid ${borderCard}`, paddingBottom: '16px' }}>
            <div style={{ width: '46px', height: '46px', borderRadius: '12px', backgroundColor: isDark ? 'rgba(99, 102, 241, 0.15)' : '#e0e7ff', color: '#6366f1', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <CreditCard size={24} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 800, color: textPrimary }}>
                {isRtl ? 'اشتراك منصتك في نايل باي' : 'Your NilePay Platform Subscription'}
              </h3>
              <p style={{ margin: '2px 0 0 0', fontSize: '12px', color: textSecondary }}>
                {isRtl ? 'إدارة خطة ترقية البوابة، حد المعاملات، وتاريخ التجديد' : 'Manage your merchant portal engine plan, quota, and auto-renewal'}
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderRadius: '12px', backgroundColor: bgSubCard, border: `1px solid ${borderSubtle}` }}>
              <span style={{ fontSize: '13px', color: textSecondary }}>{isRtl ? 'الخطة الحالية:' : 'Current Plan:'}</span>
              <span style={{ fontWeight: 800, fontSize: '14px', color: isDark ? '#38bdf8' : '#0284c7' }}>
                {platformClient?.subscriptionPlan || 'FREE_TRIAL'}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderRadius: '12px', backgroundColor: bgSubCard, border: `1px solid ${borderSubtle}` }}>
              <span style={{ fontSize: '13px', color: textSecondary }}>{isRtl ? 'تاريخ انتهاء الصلاحية:' : 'Expiry Date:'}</span>
              <span style={{ fontWeight: 800, fontSize: '14px', fontFamily: 'monospace', color: textPrimary }}>
                {formatDate(platformClient?.subscriptionEndsAt)}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 16px', borderRadius: '12px', backgroundColor: bgSubCard, border: `1px solid ${borderSubtle}` }}>
              <span style={{ fontSize: '13px', color: textSecondary }}>{isRtl ? 'استهلاك المعاملات:' : 'Transactions Used:'}</span>
              <span style={{ fontWeight: 800, fontSize: '14px', fontFamily: 'monospace', color: textPrimary }}>
                {platformClient?.txCount || 0} / {platformClient?.txLimit || '∞'}
              </span>
            </div>
          </div>

          <div style={{ paddingTop: '12px', borderTop: `1px solid ${borderCard}`, display: 'flex', justifyContent: 'center' }}>
            <a
              href="#billing/"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                padding: '11px 24px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
                color: '#ffffff',
                textDecoration: 'none',
                fontWeight: 800,
                fontSize: '13.5px',
                boxShadow: '0 4px 14px rgba(37, 99, 235, 0.3)',
              }}
            >
              <span>{isRtl ? 'ترقية أو تجديد الباقة في صفحة الفواتير' : 'Upgrade or Renew Plan'}</span>
              <ChevronRight size={15} className="rtl:rotate-180" />
            </a>
          </div>
        </div>
      )}

      {/* ─── MODAL 1: Invoice Details & Receipt ─── */}
      {selectedInvoice && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '20px', width: '100%', maxWidth: '580px', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column' }}>
            {/* Modal Header */}
            <div style={{ padding: '18px 24px', borderBottom: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ width: '36px', height: '36px', borderRadius: '10px', backgroundColor: isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe', color: '#0284c7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Receipt size={18} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: textPrimary, fontFamily: 'monospace' }}>
                    {selectedInvoice.invoiceNumber}
                  </h3>
                  <span style={{ fontSize: '11.5px', color: textSecondary }}>
                    {isRtl ? 'تفاصيل الفاتورة الدورية' : 'Recurring Invoice Breakdown'}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setSelectedInvoice(null)}
                style={{ background: 'none', border: 'none', color: textSecondary, cursor: 'pointer', padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '18px', maxHeight: '75vh', overflowY: 'auto' }}>
              {/* Amount & Status Top Banner */}
              <div style={{ padding: '16px 20px', borderRadius: '14px', backgroundColor: bgSubCard, border: `1px solid ${borderSubtle}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <span style={{ fontSize: '11px', textTransform: 'uppercase', fontWeight: 700, color: textSecondary }}>
                    {isRtl ? 'المبلغ المطلوب' : 'AMOUNT DUE'}
                  </span>
                  <div style={{ fontSize: '26px', fontWeight: 900, color: BRAND.accent, fontFamily: 'monospace' }}>
                    {formatEgp(selectedInvoice.amountEgp)}
                  </div>
                </div>
                <div>{renderStatusBadge(selectedInvoice.status)}</div>
              </div>

              {/* Customer Info Card */}
              <div style={{ padding: '16px', borderRadius: '14px', border: `1px solid ${borderCard}`, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <span style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: textSecondary }}>
                  {isRtl ? 'بيانات العميل المشترك' : 'CUSTOMER DETAILS'}
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px', fontSize: '13px' }}>
                  <div>
                    <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'الاسم:' : 'Name:'}</span>
                    <strong style={{ color: textPrimary }}>{selectedInvoice.customerName}</strong>
                  </div>
                  <div>
                    <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'البريد الإلكتروني:' : 'Email:'}</span>
                    <strong style={{ color: textPrimary }}>{selectedInvoice.customerEmail}</strong>
                  </div>
                  {selectedInvoice.customerPhone && (
                    <div>
                      <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'الهاتف (واتساب):' : 'Phone:'}</span>
                      <strong style={{ color: textPrimary }}>{selectedInvoice.customerPhone}</strong>
                    </div>
                  )}
                  {selectedInvoice.senderHandle && (
                    <div>
                      <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'حساب إنستاباي للمطابقة:' : 'InstaPay Sender:'}</span>
                      <strong style={{ color: isDark ? '#38bdf8' : '#0284c7', fontFamily: 'monospace' }}>{selectedInvoice.senderHandle}</strong>
                    </div>
                  )}
                </div>
              </div>

              {/* Dates & Period Card */}
              <div style={{ padding: '16px', borderRadius: '14px', border: `1px solid ${borderCard}`, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', fontSize: '12.5px' }}>
                <div>
                  <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'فترة الفوترة:' : 'Billing Period:'}</span>
                  <strong style={{ color: textPrimary, fontFamily: 'monospace' }}>
                    {formatDate(selectedInvoice.billingPeriodStart)} → {formatDate(selectedInvoice.billingPeriodEnd)}
                  </strong>
                </div>
                <div>
                  <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'تاريخ الاستحقاق:' : 'Due Date:'}</span>
                  <strong style={{ color: textPrimary, fontFamily: 'monospace' }}>{formatDate(selectedInvoice.dueDate)}</strong>
                </div>
                {selectedInvoice.paidAt && (
                  <div>
                    <span style={{ color: BRAND.accent, fontSize: '11px', display: 'block' }}>{isRtl ? 'تم الدفع في:' : 'Paid At:'}</span>
                    <strong style={{ color: BRAND.accent, fontFamily: 'monospace' }}>{formatDate(selectedInvoice.paidAt)}</strong>
                  </div>
                )}
              </div>

              {/* Checkout Link Box */}
              {getInvoiceCheckoutUrl(selectedInvoice) && (
                <div style={{ padding: '14px', borderRadius: '12px', backgroundColor: bgSubCard, border: `1px solid ${borderCard}`, display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: textSecondary }}>
                      {isRtl ? 'رابط الدفع المباشر للعميل' : 'DIRECT CHECKOUT LINK'}
                    </span>
                    {renderPaymentMethodBadge(
                      selectedInvoice.transaction?.paymentMethod,
                      selectedInvoice.transaction?.allowPaymentChoice
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      readOnly
                      value={getInvoiceCheckoutUrl(selectedInvoice)!}
                      style={{ flex: '1 1 220px', padding: '8px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: isDark ? '#111827' : '#ffffff', color: textPrimary, fontSize: '12px', fontFamily: 'monospace', outline: 'none' }}
                    />
                    <button
                      type="button"
                      onClick={() => copyToClipboard(getInvoiceCheckoutUrl(selectedInvoice)!, 'modal-checkout')}
                      style={{ padding: '8px 12px', borderRadius: '8px', backgroundColor: '#2563eb', border: 'none', color: '#ffffff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
                    >
                      {copiedId === 'modal-checkout' ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copiedId === 'modal-checkout' ? (isRtl ? 'تم!' : 'Copied!') : (isRtl ? 'نسخ' : 'Copy')}</span>
                    </button>
                    {getWhatsAppShareUrl(selectedInvoice, selectedInvoice.customerPhone) && (
                      <a
                        href={getWhatsAppShareUrl(selectedInvoice, selectedInvoice.customerPhone)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ padding: '8px 12px', borderRadius: '8px', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.16)' : '#ecfdf5', border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0', color: BRAND.green, textDecoration: 'none', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '4px' }}
                      >
                        <MessageSquare size={13} />
                        <span>{isRtl ? 'واتساب' : 'WhatsApp'}</span>
                      </a>
                    )}
                    <a
                      href={getInvoiceCheckoutUrl(selectedInvoice)!}
                      target="_blank"
                      rel="noreferrer"
                      style={{ padding: '8px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, color: textPrimary, textDecoration: 'none', fontSize: '12px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}
                    >
                      <ExternalLink size={13} />
                      <span>{isRtl ? 'فتح' : 'Open'}</span>
                    </a>
                  </div>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div style={{ padding: '16px 24px', borderTop: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {selectedInvoice.status !== 'PAID' && (
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => handleMarkInvoicePaid(selectedInvoice)}
                    style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '9px 14px', borderRadius: '10px', backgroundColor: BRAND.green, border: 'none', color: '#ffffff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    <CheckCircle2 size={14} />
                    <span>{isRtl ? 'تأكيد الدفع' : 'Mark Paid'}</span>
                  </button>
                )}
                {(selectedInvoice.status === 'PAID' || selectedInvoice.status === 'CANCELLED') && (
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => handleMarkInvoiceUnpaid(selectedInvoice)}
                    style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '9px 14px', borderRadius: '10px', backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#fef3c7', border: isDark ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid #fde68a', color: isDark ? '#fbbf24' : '#d97706', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    <RotateCcw size={14} />
                    <span>{isRtl ? 'تغيير لغير مدفوعة' : 'Mark Unpaid'}</span>
                  </button>
                )}
                {(selectedInvoice.status === 'PENDING' || selectedInvoice.status === 'OVERDUE') && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleResendInvoice(selectedInvoice.id)}
                      style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '9px 14px', borderRadius: '10px', backgroundColor: isDark ? 'rgba(245, 158, 11, 0.15)' : '#fef3c7', border: isDark ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid #fde68a', color: isDark ? '#fbbf24' : '#d97706', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}
                    >
                      <Send size={14} />
                      <span>{isRtl ? 'تذكير بالبريد' : 'Resend Reminder'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={actionLoading}
                      onClick={() => handleCancelInvoice(selectedInvoice)}
                      style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '9px 14px', borderRadius: '10px', backgroundColor: 'transparent', border: `1px solid ${borderCard}`, color: '#f59e0b', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}
                    >
                      <Ban size={14} />
                      <span>{isRtl ? 'إلغاء' : 'Void'}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={actionLoading}
                  onClick={() => handleDeleteInvoice(selectedInvoice)}
                  style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '9px 14px', borderRadius: '10px', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.1)' : '#fee2e2', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#ef4444', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}
                >
                  <Trash2 size={14} />
                  <span>{isRtl ? 'حذف' : 'Delete'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintInvoice(selectedInvoice)}
                  style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '9px 14px', borderRadius: '10px', backgroundColor: 'transparent', border: `1px solid ${borderCard}`, color: textPrimary, fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}
                >
                  <Printer size={14} />
                  <span>{isRtl ? 'طباعة' : 'Print'}</span>
                </button>
              </div>

              <button
                onClick={() => setSelectedInvoice(null)}
                style={{ padding: '9px 18px', borderRadius: '10px', backgroundColor: isDark ? '#1e293b' : '#f1f5f9', border: `1px solid ${borderCard}`, color: textPrimary, fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}
              >
                {isRtl ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL 2: Subscriber Details & History ─── */}
      {selectedSubscriber && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '20px', width: '100%', maxWidth: '640px', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column' }}>
            {/* Header */}
            <div style={{ padding: '18px 24px', borderBottom: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : '#ecfdf5', color: BRAND.green, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800 }}>
                  <UserCheck size={20} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: textPrimary }}>
                    {selectedSubscriber.customerName}
                  </h3>
                  <span style={{ fontSize: '12px', color: textSecondary }}>{selectedSubscriber.customerEmail}</span>
                </div>
              </div>
              <button
                onClick={() => setSelectedSubscriber(null)}
                style={{ background: 'none', border: 'none', color: textSecondary, cursor: 'pointer', padding: '4px' }}
              >
                <X size={18} />
              </button>
            </div>

            {/* Body */}
            <div style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', maxHeight: '75vh', overflowY: 'auto' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', padding: '16px', borderRadius: '14px', backgroundColor: bgSubCard, border: `1px solid ${borderSubtle}`, fontSize: '13px' }}>
                <div>
                  <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'الحالة:' : 'Status:'}</span>
                  {renderStatusBadge(selectedSubscriber.status)}
                </div>
                <div>
                  <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'المبلغ والدورة:' : 'Rate & Interval:'}</span>
                  <strong style={{ color: textPrimary, fontFamily: 'monospace' }}>
                    {formatEgp(selectedSubscriber.amountEgp)} / {selectedSubscriber.billingInterval}
                  </strong>
                </div>
                <div>
                  <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'معرف إنستاباي:' : 'InstaPay Handle:'}</span>
                  <strong style={{ color: isDark ? '#38bdf8' : '#0284c7', fontFamily: 'monospace' }}>
                    {selectedSubscriber.senderHandle || '—'}
                  </strong>
                </div>
                {selectedSubscriber.customerPhone && (
                  <div>
                    <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'هاتف واتساب:' : 'WhatsApp Phone:'}</span>
                    <strong dir="ltr" style={{ color: textPrimary, fontFamily: 'monospace' }}>
                      {selectedSubscriber.customerPhone}
                    </strong>
                  </div>
                )}
                {selectedSubscriber.metadata?.vodafoneCashWallet && (
                  <div>
                    <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'محفظة فودافون كاش:' : 'Vodafone Cash Wallet:'}</span>
                    <strong dir="ltr" style={{ color: isDark ? '#f87171' : '#dc2626', fontFamily: 'monospace' }}>
                      {selectedSubscriber.metadata.vodafoneCashWallet}
                    </strong>
                  </div>
                )}
                <div>
                  <span style={{ color: textSecondary, fontSize: '11px', display: 'block' }}>{isRtl ? 'الفوترة القادمة:' : 'Next Billing:'}</span>
                  <strong style={{ color: textPrimary, fontFamily: 'monospace' }}>
                    {formatDate(selectedSubscriber.nextBillingAt)}
                  </strong>
                </div>
                <div>
                  <span style={{ color: textSecondary, fontSize: '11px', display: 'block', marginBottom: '4px' }}>{isRtl ? 'حالة الدفع:' : 'Payment Status:'}</span>
                  {renderLatestPaymentBadge(subscriberInvoices[0])}
                </div>
                <div>
                  <span style={{ color: textSecondary, fontSize: '11px', display: 'block', marginBottom: '4px' }}>{isRtl ? 'طريقة الدفع:' : 'Payment Method:'}</span>
                  {renderPaymentMethodBadge(
                    selectedSubscriber.metadata?.paymentMethod || subscriberInvoices[0]?.transaction?.paymentMethod,
                    subscriberInvoices[0]?.transaction?.allowPaymentChoice
                  )}
                </div>
              </div>

              {/* Subscriber Invoices & Checkout Links */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{ fontSize: '11.5px', fontWeight: 800, textTransform: 'uppercase', color: textSecondary, letterSpacing: '0.03em' }}>
                  {isRtl ? 'الفواتير وروابط الدفع' : 'Invoices & Checkout Links'}
                </div>
                {loadingSubInvoices && subscriberInvoices.length === 0 ? (
                  <div style={{ padding: '14px', borderRadius: '12px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textSecondary, fontSize: '12.5px' }}>
                    {isRtl ? 'جاري تحميل الفواتير…' : 'Loading invoices…'}
                  </div>
                ) : subscriberInvoices.length === 0 ? (
                  <div style={{ padding: '14px', borderRadius: '12px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textSecondary, fontSize: '12.5px' }}>
                    {isRtl ? 'لا توجد فواتير صادرة لهذا المشترك بعد.' : 'No invoices generated for this subscriber yet.'}
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {subscriberInvoices.map((inv: any) => {
                      const invUrl = getInvoiceCheckoutUrl(inv);
                      const waUrl = getWhatsAppShareUrl(inv, selectedSubscriber.customerPhone);
                      return (
                        <div
                          key={inv.id}
                          style={{
                            padding: '12px 14px',
                            borderRadius: '12px',
                            border: `1px solid ${borderCard}`,
                            backgroundColor: bgSubCard,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '10px',
                            flexWrap: 'wrap',
                          }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <strong style={{ fontFamily: 'monospace', fontSize: '12.5px', color: isDark ? '#38bdf8' : '#0284c7' }}>
                                {inv.invoiceNumber}
                              </strong>
                              {renderStatusBadge(inv.status)}
                            </div>
                            <div style={{ fontSize: '11.5px', color: textSecondary }}>
                              <strong style={{ color: textPrimary, fontFamily: 'monospace' }}>{formatEgp(inv.amountEgp)}</strong>
                              {' · '}{isRtl ? 'الاستحقاق:' : 'Due:'} {formatDate(inv.dueDate)}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            {inv.status !== 'PAID' ? (
                              <button
                                type="button"
                                disabled={actionLoading}
                                onClick={() => handleMarkInvoicePaid(inv)}
                                style={{ padding: '6px 8px', borderRadius: '7px', border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : '#ecfdf5', color: BRAND.green, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '11px', fontWeight: 700 }}
                                title={isRtl ? 'تسجيل كمدفوعة' : 'Mark Paid'}
                              >
                                <CheckCircle2 size={12} />
                                <span>{isRtl ? 'مدفوعة' : 'Paid'}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={actionLoading}
                                onClick={() => handleMarkInvoiceUnpaid(inv)}
                                style={{ padding: '6px 8px', borderRadius: '7px', border: isDark ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid #fde68a', backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#fffbeb', color: isDark ? '#fbbf24' : '#d97706', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '11px', fontWeight: 700 }}
                                title={isRtl ? 'تغيير إلى غير مدفوعة' : 'Mark Unpaid'}
                              >
                                <RotateCcw size={12} />
                                <span>{isRtl ? 'غير مدفوعة' : 'Unpaid'}</span>
                              </button>
                            )}
                            {invUrl && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => copyToClipboard(invUrl, `sub-modal-${inv.id}`)}
                                  style={{
                                    padding: '6px 10px',
                                    borderRadius: '7px',
                                    border: 'none',
                                    backgroundColor: copiedId === `sub-modal-${inv.id}` ? BRAND.green : '#2563eb',
                                    color: '#ffffff',
                                    fontSize: '11.5px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                  }}
                                >
                                  {copiedId === `sub-modal-${inv.id}` ? <Check size={12} /> : <Copy size={12} />}
                                  <span>{copiedId === `sub-modal-${inv.id}` ? (isRtl ? 'تم النسخ' : 'Copied') : (isRtl ? 'نسخ الرابط' : 'Copy Link')}</span>
                                </button>
                                {waUrl && (
                                  <a
                                    href={waUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    style={{
                                      padding: '6px 9px',
                                      borderRadius: '7px',
                                      border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0',
                                      backgroundColor: isDark ? 'rgba(16, 185, 129, 0.12)' : '#ecfdf5',
                                      color: BRAND.green,
                                      textDecoration: 'none',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                    }}
                                    title={isRtl ? 'إرسال عبر واتساب' : 'Send on WhatsApp'}
                                  >
                                    <MessageSquare size={13} />
                                  </a>
                                )}
                                <a
                                  href={invUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{
                                    padding: '6px 9px',
                                    borderRadius: '7px',
                                    border: `1px solid ${borderCard}`,
                                    color: textPrimary,
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                  }}
                                  title={isRtl ? 'فتح رابط الدفع' : 'Open checkout link'}
                                >
                                  <ExternalLink size={13} />
                                </a>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={actionLoading}
                              onClick={() => handleDeleteInvoice(inv)}
                              style={{ padding: '6px 8px', borderRadius: '7px', border: '1px solid rgba(239, 68, 68, 0.35)', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.1)' : '#fee2e2', color: '#ef4444', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' }}
                              title={isRtl ? 'حذف الفاتورة' : 'Delete Invoice'}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {(selectedSubscriber.status === 'ACTIVE' || selectedSubscriber.status === 'PAST_DUE') && (
                  <button
                    type="button"
                    onClick={() => handleGenerateInvoiceNow(selectedSubscriber)}
                    disabled={actionLoading}
                    style={{ padding: '10px 14px', borderRadius: '10px', border: 'none', backgroundColor: '#2563eb', color: '#ffffff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  >
                    <FilePlus2 size={14} />
                    <span>{isRtl ? 'إصدار فاتورة الآن' : 'Issue Invoice'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => openEditSubscriber(selectedSubscriber)}
                  style={{ padding: '10px 14px', borderRadius: '10px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                >
                  <Edit2 size={14} />
                  <span>{isRtl ? 'تعديل' : 'Edit'}</span>
                </button>
                {selectedSubscriber.status !== 'CANCELLED' ? (
                  <button
                    onClick={() => handleTogglePause(selectedSubscriber)}
                    disabled={actionLoading}
                    style={{ flex: 1, padding: '10px', borderRadius: '10px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  >
                    {selectedSubscriber.status === 'PAUSED' ? <Play size={14} /> : <Pause size={14} />}
                    <span>{selectedSubscriber.status === 'PAUSED' ? (isRtl ? 'استئناف الاشتراك' : 'Resume') : (isRtl ? 'إيقاف مؤقت' : 'Pause')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleReactivateSubscriber(selectedSubscriber)}
                    disabled={actionLoading}
                    style={{ flex: 1, padding: '10px', borderRadius: '10px', border: isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0', backgroundColor: isDark ? 'rgba(16, 185, 129, 0.14)' : '#ecfdf5', color: BRAND.green, fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                  >
                    <Play size={14} />
                    <span>{isRtl ? 'إعادة تفعيل' : 'Reactivate'}</span>
                  </button>
                )}
                {selectedSubscriber.status !== 'CANCELLED' && (
                  <button
                    onClick={() => handleCancelSub(selectedSubscriber.id)}
                    disabled={actionLoading}
                    style={{ padding: '10px 14px', borderRadius: '10px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: '#f59e0b', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}
                  >
                    {isRtl ? 'إلغاء الاشتراك' : 'Cancel'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleDeleteSubscriber(selectedSubscriber)}
                  disabled={actionLoading}
                  style={{ padding: '10px 14px', borderRadius: '10px', border: '1px solid rgba(239, 68, 68, 0.3)', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.1)' : '#fee2e2', color: '#ef4444', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                >
                  <Trash2 size={14} />
                  <span>{isRtl ? 'حذف نهائي' : 'Delete Permanently'}</span>
                </button>
              </div>
            </div>

            {/* Footer */}
            <div style={{ padding: '16px 24px', borderTop: `1px solid ${borderCard}`, display: 'flex', justifyContent: 'flex-end' }}>
              <button
                onClick={() => setSelectedSubscriber(null)}
                style={{ padding: '9px 18px', borderRadius: '10px', backgroundColor: isDark ? '#1e293b' : '#f1f5f9', border: `1px solid ${borderCard}`, color: textPrimary, fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}
              >
                {isRtl ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── MODAL 3: New Subscription Form ─── */}
      {showNewSubModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '20px', width: '100%', maxWidth: '540px', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '18px 24px', borderBottom: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Plus size={18} style={{ color: BRAND.accent }} />
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: textPrimary }}>
                  {isRtl ? 'إنشاء اشتراك دوري جديد' : 'New Recurring Subscription'}
                </h3>
              </div>
              <button onClick={() => setShowNewSubModal(false)} style={{ background: 'none', border: 'none', color: textSecondary, cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateSubscription} style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px', maxHeight: '75vh', overflowY: 'auto' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                    {isRtl ? 'اسم المشترك *' : 'Customer Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Ahmed Ali"
                    value={subCustomerName}
                    onChange={(e) => setSubCustomerName(e.target.value)}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                    {isRtl ? 'البريد الإلكتروني *' : 'Customer Email *'}
                  </label>
                  <input
                    type="email"
                    required
                    placeholder="customer@example.com"
                    value={subCustomerEmail}
                    onChange={(e) => setSubCustomerEmail(e.target.value)}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '8px' }}>
                  {isRtl ? 'طريقة الدفع المتاحة للعميل' : 'Payment Method'}
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
                  {(
                    [
                      { id: 'CUSTOMER_CHOICE', label: isRtl ? 'العميل يختار' : 'Both (Choice)', disabled: !(hasInstaPay && hasVodafoneWallet) },
                      { id: 'INSTAPAY', label: isRtl ? 'إنستاباي' : 'InstaPay', disabled: !hasInstaPay },
                      { id: 'VODAFONE_CASH', label: isRtl ? 'فودافون كاش' : 'Vodafone Cash', disabled: !hasVodafoneWallet },
                    ] as const
                  ).map((opt) => {
                    const active = subPaymentMethod === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={opt.disabled}
                        onClick={() => setSubPaymentMethod(opt.id)}
                        style={{
                          padding: '9px 10px',
                          borderRadius: '10px',
                          border: active
                            ? '1.5px solid #2563eb'
                            : `1px solid ${borderCard}`,
                          backgroundColor: active
                            ? isDark ? 'rgba(37, 99, 235, 0.16)' : '#eff6ff'
                            : bgSubCard,
                          color: opt.disabled ? textSecondary : textPrimary,
                          opacity: opt.disabled ? 0.5 : 1,
                          cursor: opt.disabled ? 'not-allowed' : 'pointer',
                          fontSize: '12px',
                          fontWeight: 700,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '6px',
                        }}
                      >
                        {opt.id === 'CUSTOMER_CHOICE' ? (
                          <>
                            <PaymentMethodLogo method="INSTAPAY" size={14} />
                            <PaymentMethodLogo method="VODAFONE_CASH" size={14} />
                          </>
                        ) : (
                          <PaymentMethodLogo method={opt.id} size={14} />
                        )}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                {(!hasInstaPay || !hasVodafoneWallet) && (
                  <p style={{ margin: '6px 0 0 0', fontSize: '11px', color: !hasInstaPay && !hasVodafoneWallet ? '#ef4444' : textSecondary }}>
                    {!hasInstaPay && !hasVodafoneWallet
                      ? (isRtl
                          ? 'يرجى إعداد إنستاباي أو فودافون كاش في صفحة الإعدادات قبل إنشاء اشتراكات.'
                          : 'Configure InstaPay or Vodafone Cash in Settings before creating subscriptions.')
                      : !hasVodafoneWallet
                      ? (isRtl
                          ? 'لتفعيل فودافون كاش أو خيار الدفعين، أضف رقم محفظتك في صفحة الإعدادات.'
                          : 'Add your Vodafone Cash wallet number in Settings to enable Vodafone Cash or Both.')
                      : (isRtl
                          ? 'لتفعيل إنستاباي أو خيار الدفعين، أضف رابط إنستاباي في صفحة الإعدادات.'
                          : 'Add your InstaPay payment link in Settings to enable InstaPay or Both.')}
                  </p>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                    {isRtl ? 'الهاتف (واتساب)' : 'Phone (WhatsApp)'}
                  </label>
                  <input
                    type="text"
                    placeholder="010XXXXXXXX"
                    dir="ltr"
                    value={subCustomerPhone}
                    onChange={(e) => setSubCustomerPhone(e.target.value)}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                  />
                </div>

                {subPaymentMethod !== 'VODAFONE_CASH' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                      {isRtl ? 'عنوان إنستاباي للعميل للمطابقة' : 'Customer InstaPay Handle'}
                    </label>
                    <input
                      type="text"
                      placeholder="customer@instapay"
                      dir="ltr"
                      value={subSenderHandle}
                      onChange={(e) => setSubSenderHandle(e.target.value)}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none', fontFamily: 'monospace' }}
                    />
                  </div>
                )}

                {subPaymentMethod !== 'INSTAPAY' && (
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginBottom: '6px' }}>
                      <label style={{ fontSize: '12px', fontWeight: 700, color: textSecondary }}>
                        {isRtl ? 'محفظة فودافون كاش للعميل' : 'Customer Vodafone Cash Wallet'}
                      </label>
                      {subCustomerPhone.trim() && subCustomerPhone.trim() !== subVodafoneWallet.trim() && (
                        <button
                          type="button"
                          onClick={() => setSubVodafoneWallet(subCustomerPhone.trim())}
                          style={{ padding: '2px 7px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: isDark ? '#38bdf8' : '#0284c7', fontSize: '10.5px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          {isRtl ? 'نفس رقم واتساب' : 'Same as WhatsApp'}
                        </button>
                      )}
                    </div>
                    <input
                      type="tel"
                      placeholder="010XXXXXXXX"
                      dir="ltr"
                      value={subVodafoneWallet}
                      onChange={(e) => setSubVodafoneWallet(e.target.value)}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none', fontFamily: 'monospace' }}
                    />
                    <p style={{ margin: '4px 0 0 0', fontSize: '10.5px', color: textSecondary }}>
                      {isRtl
                        ? 'اتركه فارغاً إذا كان مختلفاً عن واتساب أو ليدخله العميل عند الدفع'
                        : 'Leave blank if different from WhatsApp or customer will enter at checkout'}
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                  {isRtl ? 'اختر خطة الاشتراك' : 'Select Subscription Plan'}
                </label>
                <select
                  value={subPlanId}
                  onChange={(e) => setSubPlanId(e.target.value)}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                >
                  <option value="">{isRtl ? 'خطة مخصصة (حدد المبلغ والفترة يدوياً)' : 'Custom Amount & Interval'}</option>
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {formatMoney(p.amountEgp, isRtl)} ({p.billingInterval})
                    </option>
                  ))}
                </select>
              </div>

              {!subPlanId && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', padding: '14px', borderRadius: '12px', backgroundColor: bgSubCard, border: `1px solid ${borderSubtle}` }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                      {isRtl ? 'المبلغ بالجنيه المصري *' : 'Amount (EGP) *'}
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      required={!subPlanId}
                      placeholder="e.g. 250"
                      value={subCustomAmount}
                      onChange={(e) => setSubCustomAmount(e.target.value)}
                      style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                      {isRtl ? 'فترة التكرار' : 'Billing Interval'}
                    </label>
                    <select
                      value={subInterval}
                      onChange={(e) => setSubInterval(e.target.value)}
                      style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                    >
                      <option value="MONTHLY">Monthly (شهرياً)</option>
                      <option value="WEEKLY">Weekly (أسبوعياً)</option>
                      <option value="YEARLY">Yearly (سنوياً)</option>
                      <option value="DAILY">Daily (يومياً)</option>
                      <option value="CUSTOM_DAYS">Custom Days (أيام محددة)</option>
                    </select>
                  </div>

                  {subInterval === 'CUSTOM_DAYS' && (
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                        {isRtl ? 'عدد الأيام *' : 'Every N Days *'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        required
                        value={subIntervalDays}
                        onChange={(e) => setSubIntervalDays(e.target.value)}
                        style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                      />
                    </div>
                  )}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                    {isRtl ? 'التذكير قبل الاستحقاق (أيام)' : 'Remind Days Before Due'}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={subReminderDays}
                    onChange={(e) => setSubReminderDays(e.target.value)}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                  />
                </div>
                {!subGenerateFirstNow && (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                      {isRtl ? 'تاريخ أول فاتورة' : 'First Billing Date'}
                    </label>
                    <input
                      type="date"
                      value={subFirstBillingDate}
                      onChange={(e) => setSubFirstBillingDate(e.target.value)}
                      style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                    />
                  </div>
                )}
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                  {isRtl ? 'وصف / ملاحظة (اختياري)' : 'Description / Note (optional)'}
                </label>
                <input
                  type="text"
                  maxLength={300}
                  placeholder={isRtl ? 'مثال: اشتراك شهري في باقة الصيانة' : 'e.g. Monthly retainer or membership'}
                  value={subDesc}
                  onChange={(e) => setSubDesc(e.target.value)}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingTop: '4px' }}>
                <input
                  type="checkbox"
                  id="genFirstModal"
                  checked={subGenerateFirstNow}
                  onChange={(e) => setSubGenerateFirstNow(e.target.checked)}
                  style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                />
                <label htmlFor="genFirstModal" style={{ fontSize: '12.5px', color: textPrimary, cursor: 'pointer', fontWeight: 600 }}>
                  {isRtl ? 'إصدار الفاتورة الأولى ورابط الدفع فوراً وإرساله بالبريد' : 'Generate first invoice and checkout link immediately'}
                </label>
              </div>

              {subGenerateFirstNow && (() => {
                const selectedPlanObj = plans.find((p) => p.id === subPlanId);
                const unitAmount = selectedPlanObj ? Number(selectedPlanObj.amountEgp) : (parseFloat(subCustomAmount) || 0);
                const cyclesNum = Math.min(36, Math.max(1, parseInt(subUpfrontCycles, 10) || 1));
                const totalUpfront = Math.round(unitAmount * cyclesNum * 100) / 100;
                return (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', padding: '12px 14px', borderRadius: '12px', backgroundColor: bgSubCard, border: `1px solid ${borderSubtle}` }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: textSecondary, marginBottom: '5px' }}>
                        {isRtl ? 'عدد الدورات المطلوب تحصيلها دفعة واحدة' : 'Collect Cycles at Once (Upfront)'}
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={36}
                        value={subUpfrontCycles}
                        onChange={(e) => setSubUpfrontCycles(e.target.value)}
                        style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                      />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                      <span style={{ fontSize: '11px', color: textSecondary }}>{isRtl ? 'إجمالي أول فاتورة:' : 'Immediate invoice total:'}</span>
                      <strong style={{ fontSize: '15px', color: BRAND.green, fontFamily: 'monospace' }}>
                        {unitAmount > 0
                          ? (cyclesNum > 1
                              ? `${cyclesNum} × ${formatEgp(unitAmount)} = ${formatEgp(totalUpfront)}`
                              : formatEgp(totalUpfront))
                          : '—'}
                      </strong>
                    </div>
                  </div>
                );
              })()}

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                  {isRtl ? 'رابط العودة بعد الدفع (اختياري)' : 'Return URL after payment (optional)'}
                </label>
                <input
                  type="url"
                  dir="ltr"
                  placeholder="https://your-store.example/billing/success"
                  value={subReturnUrl}
                  onChange={(e) => setSubReturnUrl(e.target.value)}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '12.5px', fontFamily: 'monospace', outline: 'none' }}
                />
              </div>

              <div style={{ paddingTop: '16px', borderTop: `1px solid ${borderCard}`, display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowNewSubModal(false)}
                  style={{ padding: '9px 16px', borderRadius: '10px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textSecondary, fontSize: '13px', cursor: 'pointer' }}
                >
                  {isRtl ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={actionLoading || (!hasInstaPay && !hasVodafoneWallet)}
                  style={{ padding: '9px 20px', borderRadius: '10px', backgroundColor: BRAND.green, border: 'none', color: '#ffffff', fontSize: '13px', fontWeight: 800, cursor: actionLoading ? 'wait' : (!hasInstaPay && !hasVodafoneWallet) ? 'not-allowed' : 'pointer', opacity: (!hasInstaPay && !hasVodafoneWallet) ? 0.5 : 1 }}
                >
                  {actionLoading ? (isRtl ? 'جاري الحفظ...' : 'Saving...') : (isRtl ? 'إنشاء الاشتراك' : 'Create Subscription')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL 4: New Plan Form ─── */}
      {showOneTimeInvModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 10000, backgroundColor: 'rgba(0,0,0,0.72)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '20px', width: '100%', maxWidth: '540px', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '18px 24px', borderBottom: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Receipt size={18} style={{ color: isDark ? '#38bdf8' : '#0284c7' }} />
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: textPrimary }}>
                  {isRtl ? 'فاتورة فورية لمرة واحدة' : 'New One-Time Immediate Invoice'}
                </h3>
              </div>
              <button type="button" onClick={() => setShowOneTimeInvModal(false)} style={{ background: 'none', border: 'none', color: textSecondary, cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateOneTimeInvoice} style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '14px', maxHeight: '75vh', overflowY: 'auto' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'اسم العميل *' : 'Customer Name *'}</label>
                  <input type="text" required placeholder="e.g. Ahmed Ali" value={otCustomerName} onChange={(e) => setOtCustomerName(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'البريد الإلكتروني *' : 'Customer Email *'}</label>
                  <input type="email" required placeholder="customer@example.com" value={otCustomerEmail} onChange={(e) => setOtCustomerEmail(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '8px' }}>{isRtl ? 'طريقة الدفع المتاحة للعميل' : 'Payment Method'}</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
                  {([
                    { id: 'CUSTOMER_CHOICE', label: isRtl ? 'العميل يختار' : 'Both (Choice)', disabled: !(hasInstaPay && hasVodafoneWallet) },
                    { id: 'INSTAPAY', label: isRtl ? 'إنستاباي' : 'InstaPay', disabled: !hasInstaPay },
                    { id: 'VODAFONE_CASH', label: isRtl ? 'فودافون كاش' : 'Vodafone Cash', disabled: !hasVodafoneWallet },
                  ] as const).map((opt) => {
                    const active = otPaymentMethod === opt.id;
                    return (
                      <button key={opt.id} type="button" disabled={opt.disabled} onClick={() => setOtPaymentMethod(opt.id)}
                        style={{ padding: '8px 10px', borderRadius: '9px', border: active ? '1.5px solid #2563eb' : `1px solid ${borderCard}`, backgroundColor: active ? (isDark ? 'rgba(37, 99, 235, 0.16)' : '#eff6ff') : bgSubCard, color: opt.disabled ? textSecondary : textPrimary, opacity: opt.disabled ? 0.5 : 1, cursor: opt.disabled ? 'not-allowed' : 'pointer', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                        {opt.id === 'CUSTOMER_CHOICE' ? (<><PaymentMethodLogo method="INSTAPAY" size={14} /><PaymentMethodLogo method="VODAFONE_CASH" size={14} /></>) : <PaymentMethodLogo method={opt.id} size={14} />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'الهاتف (واتساب)' : 'Phone (WhatsApp)'}</label>
                  <input type="text" dir="ltr" placeholder="010XXXXXXXX" value={otCustomerPhone} onChange={(e) => setOtCustomerPhone(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
                {otPaymentMethod !== 'VODAFONE_CASH' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'عنوان إنستاباي (اختياري)' : 'InstaPay Handle (optional)'}</label>
                    <input type="text" dir="ltr" placeholder="customer@instapay" value={otSenderHandle} onChange={(e) => setOtSenderHandle(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', fontFamily: 'monospace', outline: 'none' }} />
                  </div>
                )}
                {otPaymentMethod !== 'INSTAPAY' && (
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginBottom: '6px' }}>
                      <label style={{ fontSize: '12px', fontWeight: 700, color: textSecondary }}>{isRtl ? 'محفظة فودافون كاش (اختياري)' : 'Vodafone Cash Wallet (optional)'}</label>
                      {otCustomerPhone.trim() && otCustomerPhone.trim() !== otVodafoneWallet.trim() && (
                        <button type="button" onClick={() => setOtVodafoneWallet(otCustomerPhone.trim())}
                          style={{ padding: '2px 7px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: isDark ? '#38bdf8' : '#0284c7', fontSize: '10.5px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                          {isRtl ? 'نفس رقم واتساب' : 'Same as WhatsApp'}
                        </button>
                      )}
                    </div>
                    <input type="tel" dir="ltr" placeholder="010XXXXXXXX" value={otVodafoneWallet} onChange={(e) => setOtVodafoneWallet(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', fontFamily: 'monospace', outline: 'none' }} />
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'المبلغ (ج.م) *' : 'Amount (EGP) *'}</label>
                  <input type="number" step="0.01" min="0.01" required placeholder="e.g. 500" value={otAmount} onChange={(e) => setOtAmount(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'مهلة السداد (أيام)' : 'Due in Days'}</label>
                  <input type="number" min={1} max={90} value={otDueInDays} onChange={(e) => setOtDueInDays(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'الوصف / الملاحظة' : 'Description / Note'}</label>
                <input type="text" maxLength={300} placeholder={isRtl ? 'مثال: فاتورة استشارة أو دفعة مقدمة' : 'e.g. Setup fee or one-time payment'} value={otDesc} onChange={(e) => setOtDesc(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'رابط العودة بعد الدفع (اختياري)' : 'Return URL after payment (optional)'}</label>
                <input type="url" dir="ltr" placeholder="https://your-store.example/invoice/paid" value={otReturnUrl} onChange={(e) => setOtReturnUrl(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '12.5px', fontFamily: 'monospace', outline: 'none' }} />
              </div>

              <div style={{ paddingTop: '14px', borderTop: `1px solid ${borderCard}`, display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" onClick={() => setShowOneTimeInvModal(false)} style={{ padding: '9px 16px', borderRadius: '10px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textSecondary, fontSize: '13px', cursor: 'pointer' }}>
                  {isRtl ? 'إلغاء' : 'Cancel'}
                </button>
                <button type="submit" disabled={actionLoading || (!hasInstaPay && !hasVodafoneWallet)} style={{ padding: '9px 20px', borderRadius: '10px', backgroundColor: BRAND.green, border: 'none', color: '#ffffff', fontSize: '13px', fontWeight: 800, cursor: actionLoading ? 'wait' : (!hasInstaPay && !hasVodafoneWallet) ? 'not-allowed' : 'pointer', opacity: (!hasInstaPay && !hasVodafoneWallet) ? 0.5 : 1 }}>
                  {actionLoading ? (isRtl ? 'جاري الإصدار...' : 'Creating...') : (isRtl ? 'إصدار الفاتورة الفورية' : 'Create One-Time Invoice')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL 4: New Plan Form ─── */}
      {showNewPlanModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '20px', width: '100%', maxWidth: '460px', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '18px 24px', borderBottom: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Sliders size={18} style={{ color: '#2563eb' }} />
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: textPrimary }}>
                  {isRtl ? 'إنشاء خطة اشتراك جديدة' : 'Create Subscription Plan'}
                </h3>
              </div>
              <button onClick={() => setShowNewPlanModal(false)} style={{ background: 'none', border: 'none', color: textSecondary, cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreatePlan} style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                  {isRtl ? 'اسم الخطة *' : 'Plan Name *'}
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. VIP Club, Monthly Mentorship"
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                  {isRtl ? 'الوصف' : 'Description'}
                </label>
                <textarea
                  rows={2}
                  placeholder="e.g. Full access to premium services and monthly perks"
                  value={planDesc}
                  onChange={(e) => setPlanDesc(e.target.value)}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none', resize: 'vertical' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                    {isRtl ? 'السعر (EGP) *' : 'Price (EGP) *'}
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    placeholder="350"
                    value={planAmount}
                    onChange={(e) => setPlanAmount(e.target.value)}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                    {isRtl ? 'التكرار' : 'Interval'}
                  </label>
                  <select
                    value={planInterval}
                    onChange={(e) => setPlanInterval(e.target.value)}
                    style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="YEARLY">Yearly</option>
                    <option value="DAILY">Daily</option>
                    <option value="CUSTOM_DAYS">Custom Days</option>
                  </select>
                </div>
              </div>

              <div style={{ paddingTop: '16px', borderTop: `1px solid ${borderCard}`, display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button
                  type="button"
                  onClick={() => setShowNewPlanModal(false)}
                  style={{ padding: '9px 16px', borderRadius: '10px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textSecondary, fontSize: '13px', cursor: 'pointer' }}
                >
                  {isRtl ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={actionLoading}
                  style={{ padding: '9px 20px', borderRadius: '10px', backgroundColor: '#2563eb', border: 'none', color: '#ffffff', fontSize: '13px', fontWeight: 800, cursor: actionLoading ? 'wait' : 'pointer' }}
                >
                  {actionLoading ? (isRtl ? 'جاري الحفظ...' : 'Saving...') : (isRtl ? 'حفظ الخطة' : 'Save Plan')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL 5: Edit Plan Form ─── */}
      {editingPlan && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, backgroundColor: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '20px', width: '100%', maxWidth: '460px', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '18px 24px', borderBottom: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Edit2 size={18} style={{ color: '#2563eb' }} />
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: textPrimary }}>
                  {isRtl ? 'تعديل خطة الاشتراك' : 'Edit Subscription Plan'}
                </h3>
              </div>
              <button onClick={() => setEditingPlan(null)} style={{ background: 'none', border: 'none', color: textSecondary, cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleUpdatePlan} style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                  {isRtl ? 'اسم الخطة *' : 'Plan Name *'}
                </label>
                <input
                  type="text"
                  required
                  value={editPlanName}
                  onChange={(e) => setEditPlanName(e.target.value)}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>
                  {isRtl ? 'الوصف' : 'Description'}
                </label>
                <textarea
                  rows={2}
                  value={editPlanDesc}
                  onChange={(e) => setEditPlanDesc(e.target.value)}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none', resize: 'vertical' }}
                />
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', paddingTop: '4px' }}>
                <input
                  type="checkbox"
                  id="planActiveCheck"
                  checked={editPlanIsActive}
                  onChange={(e) => setEditPlanIsActive(e.target.checked)}
                  style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                />
                <label htmlFor="planActiveCheck" style={{ fontSize: '12.5px', color: textPrimary, cursor: 'pointer', fontWeight: 600 }}>
                  {isRtl ? 'الخطة نشطة ومتاحة للاشتراك' : 'Plan is Active & available for new subscribers'}
                </label>
              </div>

              <div style={{ paddingTop: '16px', borderTop: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => handleTogglePlanActive(editingPlan)}
                    style={{ padding: '8px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: editingPlan.isActive ? '#f59e0b' : BRAND.green, fontSize: '12px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    {editingPlan.isActive ? <Pause size={12} /> : <Play size={12} />}
                    <span>{editingPlan.isActive ? (isRtl ? 'إيقاف مؤقت' : 'Pause') : (isRtl ? 'تفعيل' : 'Activate')}</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionLoading}
                    onClick={() => handleDeletePlanPermanently(editingPlan)}
                    style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid rgba(239, 68, 68, 0.3)', backgroundColor: isDark ? 'rgba(239, 68, 68, 0.1)' : '#fee2e2', color: '#ef4444', fontSize: '12px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                  >
                    <Trash2 size={12} />
                    <span>{isRtl ? 'حذف نهائي' : 'Delete'}</span>
                  </button>
                </div>

                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    type="button"
                    onClick={() => setEditingPlan(null)}
                    style={{ padding: '9px 16px', borderRadius: '10px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textSecondary, fontSize: '13px', cursor: 'pointer' }}
                  >
                    {isRtl ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={actionLoading}
                    style={{ padding: '9px 20px', borderRadius: '10px', backgroundColor: '#2563eb', border: 'none', color: '#ffffff', fontSize: '13px', fontWeight: 800, cursor: actionLoading ? 'wait' : 'pointer' }}
                  >
                    {actionLoading ? (isRtl ? 'جاري الحفظ...' : 'Saving...') : (isRtl ? 'حفظ التعديلات' : 'Save Changes')}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ─── MODAL 6: Edit Subscriber Form ─── */}
      {editingSubscriber && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 10000, backgroundColor: 'rgba(0,0,0,0.72)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <div style={{ backgroundColor: bgCard, border: `1px solid ${borderCard}`, borderRadius: '20px', width: '100%', maxWidth: '540px', overflow: 'hidden', boxShadow: '0 20px 50px rgba(0,0,0,0.5)', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '18px 24px', borderBottom: `1px solid ${borderCard}`, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Edit2 size={18} style={{ color: '#2563eb' }} />
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: textPrimary }}>
                  {isRtl ? 'تعديل بيانات المشترك' : 'Edit Subscriber'}
                </h3>
              </div>
              <button onClick={() => setEditingSubscriber(null)} style={{ background: 'none', border: 'none', color: textSecondary, cursor: 'pointer' }}>
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleUpdateSubscriber} style={{ padding: '24px', display: 'flex', flexDirection: 'column', gap: '14px', maxHeight: '75vh', overflowY: 'auto' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'اسم المشترك *' : 'Customer Name *'}</label>
                  <input type="text" required value={editSubName} onChange={(e) => setEditSubName(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'البريد الإلكتروني *' : 'Email *'}</label>
                  <input type="email" required value={editSubEmail} onChange={(e) => setEditSubEmail(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '8px' }}>{isRtl ? 'طريقة الدفع' : 'Payment Method'}</label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '8px' }}>
                  {([
                    { id: 'CUSTOMER_CHOICE', label: isRtl ? 'العميل يختار' : 'Both (Choice)', disabled: !(hasInstaPay && hasVodafoneWallet) },
                    { id: 'INSTAPAY', label: isRtl ? 'إنستاباي' : 'InstaPay', disabled: !hasInstaPay },
                    { id: 'VODAFONE_CASH', label: isRtl ? 'فودافون كاش' : 'Vodafone Cash', disabled: !hasVodafoneWallet },
                  ] as const).map((opt) => {
                    const active = editSubPaymentMethod === opt.id;
                    return (
                      <button key={opt.id} type="button" disabled={opt.disabled} onClick={() => setEditSubPaymentMethod(opt.id)}
                        style={{ padding: '8px 10px', borderRadius: '9px', border: active ? '1.5px solid #2563eb' : `1px solid ${borderCard}`, backgroundColor: active ? (isDark ? 'rgba(37, 99, 235, 0.16)' : '#eff6ff') : bgSubCard, color: opt.disabled ? textSecondary : textPrimary, opacity: opt.disabled ? 0.5 : 1, cursor: opt.disabled ? 'not-allowed' : 'pointer', fontSize: '12px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                        {opt.id === 'CUSTOMER_CHOICE' ? (<><PaymentMethodLogo method="INSTAPAY" size={14} /><PaymentMethodLogo method="VODAFONE_CASH" size={14} /></>) : <PaymentMethodLogo method={opt.id} size={14} />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
                {(!hasInstaPay || !hasVodafoneWallet) && (
                  <p style={{ margin: '6px 0 0 0', fontSize: '11px', color: !hasInstaPay && !hasVodafoneWallet ? '#ef4444' : textSecondary }}>
                    {!hasInstaPay && !hasVodafoneWallet
                      ? (isRtl
                          ? 'يرجى إعداد إنستاباي أو فودافون كاش في صفحة الإعدادات.'
                          : 'Configure InstaPay or Vodafone Cash in Settings.')
                      : !hasVodafoneWallet
                      ? (isRtl
                          ? 'لتفعيل فودافون كاش أو خيار الدفعين، أضف رقم محفظتك في صفحة الإعدادات.'
                          : 'Add your Vodafone Cash wallet number in Settings to enable Vodafone Cash or Both.')
                      : (isRtl
                          ? 'لتفعيل إنستاباي أو خيار الدفعين، أضف رابط إنستاباي في صفحة الإعدادات.'
                          : 'Add your InstaPay payment link in Settings to enable InstaPay or Both.')}
                  </p>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'الهاتف (واتساب)' : 'Phone (WhatsApp)'}</label>
                  <input type="text" dir="ltr" value={editSubPhone} onChange={(e) => setEditSubPhone(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
                {editSubPaymentMethod !== 'VODAFONE_CASH' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'عنوان إنستاباي' : 'InstaPay Handle'}</label>
                    <input type="text" dir="ltr" value={editSubSenderHandle} onChange={(e) => setEditSubSenderHandle(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', fontFamily: 'monospace', outline: 'none' }} />
                  </div>
                )}
                {editSubPaymentMethod !== 'INSTAPAY' && (
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginBottom: '6px' }}>
                      <label style={{ fontSize: '12px', fontWeight: 700, color: textSecondary }}>{isRtl ? 'محفظة فودافون كاش' : 'Vodafone Cash Wallet'}</label>
                      {editSubPhone.trim() && editSubPhone.trim() !== editSubVodafoneWallet.trim() && (
                        <button
                          type="button"
                          onClick={() => setEditSubVodafoneWallet(editSubPhone.trim())}
                          style={{ padding: '2px 7px', borderRadius: '6px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: isDark ? '#38bdf8' : '#0284c7', fontSize: '10.5px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          {isRtl ? 'نفس رقم واتساب' : 'Same as WhatsApp'}
                        </button>
                      )}
                    </div>
                    <input type="tel" dir="ltr" placeholder="010XXXXXXXX" value={editSubVodafoneWallet} onChange={(e) => setEditSubVodafoneWallet(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', fontFamily: 'monospace', outline: 'none' }} />
                    <p style={{ margin: '4px 0 0 0', fontSize: '10.5px', color: textSecondary }}>
                      {isRtl
                        ? 'اتركه فارغاً إذا كان مختلفاً عن واتساب أو ليدخله العميل عند الدفع'
                        : 'Leave blank if different from WhatsApp or customer will enter at checkout'}
                    </p>
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'المبلغ (ج.م) *' : 'Amount (EGP) *'}</label>
                  <input type="number" step="0.01" min="0.01" required value={editSubAmount} onChange={(e) => setEditSubAmount(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'الدورة' : 'Interval'}</label>
                  <select value={editSubInterval} onChange={(e) => setEditSubInterval(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }}>
                    <option value="MONTHLY">Monthly</option>
                    <option value="WEEKLY">Weekly</option>
                    <option value="YEARLY">Yearly</option>
                    <option value="DAILY">Daily</option>
                    <option value="CUSTOM_DAYS">Custom Days</option>
                  </select>
                </div>
                {editSubInterval === 'CUSTOM_DAYS' && (
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'عدد الأيام' : 'Days'}</label>
                    <input type="number" min={1} max={365} value={editSubIntervalDays} onChange={(e) => setEditSubIntervalDays(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                  </div>
                )}
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'التذكير (أيام قبل)' : 'Remind (days before)'}</label>
                  <input type="number" min={0} max={30} value={editSubReminderDays} onChange={(e) => setEditSubReminderDays(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: textSecondary, marginBottom: '6px' }}>{isRtl ? 'الوصف / الملاحظة' : 'Description / Note'}</label>
                <input type="text" maxLength={300} value={editSubDesc} onChange={(e) => setEditSubDesc(e.target.value)} style={{ width: '100%', padding: '9px 12px', borderRadius: '8px', border: `1px solid ${borderCard}`, backgroundColor: bgSubCard, color: textPrimary, fontSize: '13px', outline: 'none' }} />
              </div>

              <div style={{ paddingTop: '14px', borderTop: `1px solid ${borderCard}`, display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                <button type="button" onClick={() => setEditingSubscriber(null)} style={{ padding: '9px 16px', borderRadius: '10px', border: `1px solid ${borderCard}`, backgroundColor: 'transparent', color: textSecondary, fontSize: '13px', cursor: 'pointer' }}>{isRtl ? 'إلغاء' : 'Cancel'}</button>
                <button type="submit" disabled={actionLoading} style={{ padding: '9px 20px', borderRadius: '10px', backgroundColor: '#2563eb', border: 'none', color: '#ffffff', fontSize: '13px', fontWeight: 800, cursor: actionLoading ? 'wait' : 'pointer' }}>{actionLoading ? (isRtl ? 'جاري الحفظ...' : 'Saving...') : (isRtl ? 'حفظ التعديلات' : 'Save Changes')}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
