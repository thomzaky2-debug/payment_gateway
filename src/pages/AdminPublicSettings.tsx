import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  ExternalLink,
  Eye,
  Facebook,
  Globe,
  Mail,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
} from 'lucide-react';
import { adminApi, apiUrl, type PublicSiteContent } from '../services/api';
import { useTheme } from '../context/ThemeContext';

const FIELD_META: Array<{
  key: Exclude<keyof PublicSiteContent, 'privacyText'>;
  label: string;
  type: 'text' | 'email' | 'url';
  placeholder: string;
  hint: string;
  required: boolean;
  ltr?: boolean;
  mono?: boolean;
  icon: ReactNode;
}> = [
  {
    key: 'operatorName',
    label: 'Business / operator name',
    type: 'text',
    placeholder: 'Premium Service',
    hint: 'Displayed on public legal notices and support modals.',
    required: true,
    icon: <Building2 size={14} />,
  },
  {
    key: 'supportEmail',
    label: 'Support email',
    type: 'email',
    placeholder: 'nilepay.customers@gmail.com',
    hint: 'Used for email links on Support, Privacy, and Enterprise modals.',
    required: true,
    ltr: true,
    mono: true,
    icon: <Mail size={14} />,
  },
  {
    key: 'whatsappNumber',
    label: 'WhatsApp number',
    type: 'text',
    placeholder: '+201114671033',
    hint: 'International format, e.g. +201114671033',
    required: true,
    ltr: true,
    mono: true,
    icon: <MessageSquare size={14} />,
  },
  {
    key: 'facebookName',
    label: 'Facebook page name',
    type: 'text',
    placeholder: 'NilePay',
    hint: 'Shown as the label for your official Facebook channel.',
    required: true,
    icon: <Facebook size={14} />,
  },
  {
    key: 'facebookUrl',
    label: 'Facebook page URL (optional)',
    type: 'url',
    placeholder: 'https://www.facebook.com/...',
    hint: 'HTTPS facebook.com URL. Leave blank to hide the external link.',
    required: false,
    ltr: true,
    mono: true,
    icon: <ExternalLink size={14} />,
  },
];

export function AdminPublicSettings() {
  const { isDark } = useTheme();
  const [content, setContent] = useState<PublicSiteContent | null>(null);
  const [savedContent, setSavedContent] = useState<PublicSiteContent | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    setMessage(null);
    adminApi
      .getPublicSiteSettings()
      .then((data) => {
        if (active) {
          setContent(data);
          setSavedContent(data);
        }
      })
      .catch(() => {
        if (active) {
          setMessage({
            type: 'error',
            text: 'Could not load website settings. Check the API and database migration.',
          });
        }
      });
    return () => {
      active = false;
    };
  }, [reload]);

  const cardBg = isDark ? '#111827' : '#ffffff';
  const cardBorder = isDark ? '1px solid rgba(51, 65, 85, 0.5)' : '1px solid #e2e8f0';
  const cardShadow = isDark
    ? '0 10px 25px -5px rgba(0,0,0,0.45), 0 8px 10px -6px rgba(0,0,0,0.3)'
    : '0 4px 16px rgba(0,0,0,0.06)';
  const textPrimary = isDark ? '#f8fafc' : '#0f172a';
  const textSecondary = isDark ? '#94a3b8' : '#64748b';
  const inputBg = isDark ? '#0f172a' : '#f8fafc';
  const inputBorder = isDark ? '1px solid rgba(71, 85, 105, 0.65)' : '1px solid #cbd5e1';

  const cardStyle: CSSProperties = {
    backgroundColor: cardBg,
    border: cardBorder,
    borderRadius: 16,
    padding: 20,
    boxShadow: cardShadow,
  };

  if (!content) {
    return (
      <div
        role="status"
        style={{
          ...cardStyle,
          maxWidth: 680,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
          borderColor: message?.type === 'error'
            ? isDark ? 'rgba(239, 68, 68, 0.4)' : '#fecaca'
            : isDark ? 'rgba(51, 65, 85, 0.5)' : '#e2e8f0',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, color: message?.type === 'error' ? '#ef4444' : textSecondary }}>
          {message?.type === 'error' ? (
            <AlertCircle size={20} style={{ flexShrink: 0 }} />
          ) : (
            <RefreshCw size={18} className="animate-spin" style={{ color: '#3b82f6', flexShrink: 0 }} />
          )}
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>
            {message?.text || 'Loading website settings…'}
          </span>
        </div>
        {message?.type === 'error' && (
          <button
            type="button"
            onClick={() => setReload((v) => v + 1)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '8px 14px',
              borderRadius: 10,
              border: 'none',
              backgroundColor: '#2563eb',
              color: '#ffffff',
              fontSize: 12.5,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} />
            Retry
          </button>
        )}
      </div>
    );
  }

  const isDirty = savedContent ? JSON.stringify(content) !== JSON.stringify(savedContent) : false;
  const isCustomPolicy = content.privacyText.trim().length > 0;

  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        setSaving(true);
        setMessage(null);
        try {
          const updated = await adminApi.savePublicSiteSettings(content);
          setContent(updated);
          setSavedContent(updated);
          setMessage({
            type: 'success',
            text: 'Saved. Public pages, Support, and the Enterprise modal will use these details when opened or refreshed.',
          });
        } catch (error: any) {
          setMessage({
            type: 'error',
            text: error.response?.data?.error || 'Unable to save changes. Please try again.',
          });
        } finally {
          setSaving(false);
        }
      }}
      style={{ maxWidth: 1120, display: 'grid', gap: 18 }}
    >
      {/* Top Info & Quick-Action Strip */}
      <div
        style={{
          ...cardStyle,
          padding: '16px 20px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          flexWrap: 'wrap',
          background: isDark
            ? 'linear-gradient(135deg, rgba(37, 99, 235, 0.12), rgba(16, 185, 129, 0.06))'
            : 'linear-gradient(135deg, #eff6ff, #ecfdf5)',
          border: isDark ? '1px solid rgba(59, 130, 246, 0.28)' : '1px solid #bfdbfe',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 300px' }}>
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: 11,
              backgroundColor: isDark ? 'rgba(59, 130, 246, 0.2)' : '#dbeafe',
              color: isDark ? '#60a5fa' : '#2563eb',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Globe size={19} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: textPrimary }}>
              Live Public Contact &amp; Policy Controls
            </div>
            <p style={{ margin: '2px 0 0 0', fontSize: 12.5, color: textSecondary, lineHeight: 1.45 }}>
              Changes apply to the public <strong>/privacy</strong> page, merchant Support page, and Enterprise Customer Service modal without signing in.
            </p>
          </div>
        </div>
        <a
          href={apiUrl('/privacy')}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 7,
            padding: '9px 14px',
            borderRadius: 999,
            backgroundColor: isDark ? 'rgba(15, 23, 42, 0.75)' : '#ffffff',
            border: isDark ? '1px solid rgba(96, 165, 250, 0.35)' : '1px solid #93c5fd',
            color: isDark ? '#93c5fd' : '#1d4ed8',
            fontSize: 12.5,
            fontWeight: 700,
            textDecoration: 'none',
            whiteSpace: 'nowrap',
          }}
        >
          <span>View published privacy policy</span>
          <ExternalLink size={13} />
        </a>
      </div>

      <fieldset disabled={saving} style={{ border: 0, padding: 0, margin: 0, display: 'grid', gap: 18 }}>
        {/* 2-Column Contacts + Live Preview */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))',
            gap: 18,
            alignItems: 'start',
          }}
        >
          {/* Card 1: Public Support Contacts */}
          <div style={{ ...cardStyle, display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  backgroundColor: isDark ? 'rgba(16, 185, 129, 0.14)' : '#d1fae5',
                  color: isDark ? '#34d399' : '#059669',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Globe size={17} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: textPrimary }}>
                  Public Support Contacts
                </h3>
                <p style={{ margin: '1px 0 0 0', fontSize: 12, color: textSecondary }}>
                  Verified channels displayed to merchants and visitors
                </p>
              </div>
            </div>

            <div style={{ display: 'grid', gap: 14 }}>
              {FIELD_META.map((field) => (
                <label key={field.key} style={{ display: 'grid', gap: 6 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12.5,
                      fontWeight: 600,
                      color: textPrimary,
                    }}
                  >
                    <span style={{ color: textSecondary, display: 'inline-flex' }}>{field.icon}</span>
                    <span>{field.label}</span>
                    {field.required && <span style={{ color: '#f59e0b' }}>*</span>}
                  </span>
                  <input
                    type={field.type}
                    required={field.required}
                    maxLength={320}
                    dir={field.ltr ? 'ltr' : undefined}
                    placeholder={field.placeholder}
                    value={content[field.key]}
                    onChange={(event) => setContent({ ...content, [field.key]: event.target.value })}
                    style={{
                      padding: '10px 13px',
                      borderRadius: 10,
                      border: inputBorder,
                      backgroundColor: inputBg,
                      color: textPrimary,
                      width: '100%',
                      fontSize: 13.5,
                      fontFamily: field.mono ? "'JetBrains Mono', monospace" : 'inherit',
                      boxSizing: 'border-box',
                      outline: 'none',
                    }}
                  />
                  <span style={{ fontSize: 11.5, color: textSecondary }}>{field.hint}</span>
                </label>
              ))}
            </div>
          </div>

          {/* Card 2: Live Merchant Preview */}
          <div style={{ ...cardStyle, display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 10,
                    backgroundColor: isDark ? 'rgba(139, 92, 246, 0.16)' : '#ede9fe',
                    color: isDark ? '#a78bfa' : '#7c3aed',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <Eye size={17} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: textPrimary }}>
                    Live Merchant Preview
                  </h3>
                  <p style={{ margin: '1px 0 0 0', fontSize: 12, color: textSecondary }}>
                    How Support &amp; Enterprise cards render
                  </p>
                </div>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 9px',
                  borderRadius: 999,
                  backgroundColor: isDirty
                    ? isDark ? 'rgba(245, 158, 11, 0.16)' : '#fef3c7'
                    : isDark ? 'rgba(16, 185, 129, 0.15)' : '#d1fae5',
                  color: isDirty
                    ? isDark ? '#fbbf24' : '#b45309'
                    : isDark ? '#34d399' : '#047857',
                  border: isDirty
                    ? isDark ? '1px solid rgba(245, 158, 11, 0.35)' : '1px solid #fcd34d'
                    : isDark ? '1px solid rgba(16, 185, 129, 0.3)' : '1px solid #a7f3d0',
                }}
              >
                {isDirty ? 'Unsaved draft' : 'Matches published'}
              </span>
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              {/* WhatsApp Preview */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 12,
                  backgroundColor: isDark ? 'rgba(16, 185, 129, 0.1)' : '#ecfdf5',
                  border: isDark ? '1px solid rgba(16, 185, 129, 0.28)' : '1px solid #a7f3d0',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <MessageSquare size={18} color={isDark ? '#34d399' : '#059669'} style={{ flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: isDark ? '#34d399' : '#047857' }}>
                      WhatsApp (VIP)
                    </div>
                    <div
                      dir="ltr"
                      style={{
                        fontSize: 12,
                        fontFamily: "'JetBrains Mono', monospace",
                        color: textPrimary,
                        marginTop: 1,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {content.whatsappNumber || 'Not set'}
                    </div>
                  </div>
                </div>
                <ExternalLink size={14} color={isDark ? '#34d399' : '#059669'} style={{ flexShrink: 0 }} />
              </div>

              {/* Email Preview */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 12,
                  backgroundColor: isDark ? 'rgba(56, 189, 248, 0.1)' : '#eff6ff',
                  border: isDark ? '1px solid rgba(56, 189, 248, 0.28)' : '1px solid #bfdbfe',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Mail size={18} color={isDark ? '#38bdf8' : '#0284c7'} style={{ flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: isDark ? '#38bdf8' : '#0284c7' }}>
                      Email Customer Service
                    </div>
                    <div
                      dir="ltr"
                      style={{
                        fontSize: 12,
                        fontFamily: "'JetBrains Mono', monospace",
                        color: textPrimary,
                        marginTop: 1,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {content.supportEmail || 'Not set'}
                    </div>
                  </div>
                </div>
                <ExternalLink size={14} color={isDark ? '#38bdf8' : '#0284c7'} style={{ flexShrink: 0 }} />
              </div>

              {/* Facebook Preview */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 12,
                  backgroundColor: isDark ? 'rgba(99, 102, 241, 0.1)' : '#eef2ff',
                  border: isDark ? '1px solid rgba(99, 102, 241, 0.28)' : '1px solid #c7d2fe',
                  opacity: content.facebookUrl ? 1 : 0.65,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <Facebook size={18} color={isDark ? '#a5b4fc' : '#4338ca'} style={{ flexShrink: 0 }} />
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: isDark ? '#a5b4fc' : '#4338ca' }}>
                      Facebook Page
                    </div>
                    <div style={{ fontSize: 12, color: textPrimary, marginTop: 1, overflowWrap: 'anywhere' }}>
                      {content.facebookName || 'Not set'}
                      {!content.facebookUrl ? ' (link hidden)' : ''}
                    </div>
                  </div>
                </div>
                {content.facebookUrl && (
                  <ExternalLink size={14} color={isDark ? '#a5b4fc' : '#4338ca'} style={{ flexShrink: 0 }} />
                )}
              </div>
            </div>

            <div
              style={{
                padding: '12px 14px',
                borderRadius: 12,
                backgroundColor: isDark ? 'rgba(15, 23, 42, 0.65)' : '#f8fafc',
                border: cardBorder,
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, color: textSecondary }}>
                <Building2 size={14} />
                <span>Operator:</span>
                <strong style={{ color: textPrimary }}>{content.operatorName || '—'}</strong>
              </div>
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 8px',
                  borderRadius: 6,
                  backgroundColor: isCustomPolicy
                    ? isDark ? 'rgba(59, 130, 246, 0.16)' : '#dbeafe'
                    : isDark ? 'rgba(148, 163, 184, 0.15)' : '#e2e8f0',
                  color: isCustomPolicy
                    ? isDark ? '#93c5fd' : '#1d4ed8'
                    : textSecondary,
                }}
              >
                {isCustomPolicy ? 'Custom policy' : 'Built-in NilePay policy'}
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Public Privacy Policy */}
        <div style={{ ...cardStyle, display: 'grid', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 10,
                  backgroundColor: isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe',
                  color: isDark ? '#38bdf8' : '#0284c7',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Shield size={17} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: textPrimary }}>
                  Privacy Policy Text
                </h3>
                <p style={{ margin: '1px 0 0 0', fontSize: 12, color: textSecondary }}>
                  Plain text replacement for the public privacy notice
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span
                style={{
                  fontSize: 11.5,
                  fontFamily: "'JetBrains Mono', monospace",
                  color: textSecondary,
                  padding: '4px 9px',
                  borderRadius: 8,
                  backgroundColor: isDark ? '#0f172a' : '#f1f5f9',
                  border: cardBorder,
                }}
              >
                {content.privacyText.length.toLocaleString()} / 40,000
              </span>
              {isCustomPolicy && (
                <button
                  type="button"
                  onClick={() => setContent({ ...content, privacyText: '' })}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5,
                    padding: '5px 10px',
                    borderRadius: 8,
                    border: inputBorder,
                    backgroundColor: 'transparent',
                    color: textSecondary,
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  <RotateCcw size={13} />
                  Use built-in policy
                </button>
              )}
            </div>
          </div>

          <textarea
            rows={14}
            maxLength={40000}
            aria-label="Privacy policy text"
            placeholder="Leave blank to publish the built-in NilePay privacy policy, or enter plain text to replace it…"
            value={content.privacyText}
            onChange={(event) => setContent({ ...content, privacyText: event.target.value })}
            style={{
              padding: '13px 14px',
              borderRadius: 12,
              border: inputBorder,
              backgroundColor: inputBg,
              color: textPrimary,
              width: '100%',
              fontSize: 13.5,
              lineHeight: 1.6,
              resize: 'vertical',
              boxSizing: 'border-box',
              outline: 'none',
            }}
          />

          <p style={{ margin: 0, fontSize: 12, color: textSecondary, lineHeight: 1.5 }}>
            Leave blank to use the built-in NilePay policy. Enter plain text to replace it. HTML is displayed as text. Policy edits do not change actual retention or processing behavior.
          </p>
        </div>

        {/* Status Banner */}
        {message && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              padding: '12px 16px',
              borderRadius: 12,
              fontSize: 13,
              fontWeight: 600,
              backgroundColor:
                message.type === 'success'
                  ? isDark ? 'rgba(16, 185, 129, 0.14)' : '#ecfdf5'
                  : isDark ? 'rgba(239, 68, 68, 0.14)' : '#fef2f2',
              border:
                message.type === 'success'
                  ? isDark ? '1px solid rgba(16, 185, 129, 0.35)' : '1px solid #a7f3d0'
                  : isDark ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid #fecaca',
              color:
                message.type === 'success'
                  ? isDark ? '#34d399' : '#047857'
                  : isDark ? '#f87171' : '#b91c1c',
            }}
          >
            {message.type === 'success' ? (
              <CheckCircle2 size={17} style={{ flexShrink: 0 }} />
            ) : (
              <AlertCircle size={17} style={{ flexShrink: 0 }} />
            )}
            <span>{message.text}</span>
          </div>
        )}

        {/* Action Footer */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
            <button
              type="submit"
              disabled={saving || !isDirty}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '11px 22px',
                borderRadius: 11,
                border: 'none',
                background: saving || !isDirty
                  ? isDark ? '#334155' : '#cbd5e1'
                  : 'linear-gradient(135deg, #2563eb, #4f46e5)',
                color: saving || !isDirty ? textSecondary : '#ffffff',
                fontSize: 13.5,
                fontWeight: 700,
                cursor: saving || !isDirty ? 'not-allowed' : 'pointer',
                boxShadow: saving || !isDirty ? 'none' : '0 6px 16px rgba(37, 99, 235, 0.32)',
              }}
            >
              {saving ? (
                <RefreshCw size={15} className="animate-spin" />
              ) : (
                <Save size={15} />
              )}
              <span>{saving ? 'Saving…' : 'Save public settings'}</span>
            </button>

            {isDirty && (
              <button
                type="button"
                onClick={() => {
                  if (savedContent) setContent(savedContent);
                  setMessage(null);
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '11px 18px',
                  borderRadius: 11,
                  border: inputBorder,
                  backgroundColor: cardBg,
                  color: textPrimary,
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                <RotateCcw size={14} />
                <span>Discard changes</span>
              </button>
            )}
          </div>

          <a
            href={apiUrl('/privacy')}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              fontSize: 12.5,
              fontWeight: 600,
              color: isDark ? '#60a5fa' : '#2563eb',
              textDecoration: 'none',
            }}
          >
            <span>Open published privacy policy</span>
            <ExternalLink size={13} />
          </a>
        </div>
      </fieldset>
    </form>
  );
}
