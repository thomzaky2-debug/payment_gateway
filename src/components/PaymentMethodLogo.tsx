import React from 'react';

export type PaymentMethodType = 'INSTAPAY' | 'VODAFONE_CASH';

interface PaymentMethodLogoProps {
  method?: PaymentMethodType | string | null;
  size?: number;
  showLabel?: boolean;
  asPill?: boolean;
  isRtl?: boolean;
  className?: string;
}

export const PaymentMethodLogo: React.FC<PaymentMethodLogoProps> = ({
  method,
  size = 18,
  showLabel = false,
  asPill = false,
  isRtl = false,
  className,
}) => {
  const isVodafone = method === 'VODAFONE_CASH';
  const label = isVodafone
    ? isRtl
      ? 'فودافون كاش'
      : 'Vodafone Cash'
    : isRtl
    ? 'إنستاباي'
    : 'InstaPay';

  const pillStyle: React.CSSProperties = asPill
    ? {
        padding: '4px 10px',
        borderRadius: '999px',
        fontSize: '12px',
        fontWeight: 700,
        backgroundColor: isVodafone ? 'rgba(230, 0, 0, 0.12)' : 'rgba(124, 58, 237, 0.14)',
        border: isVodafone ? '1px solid rgba(239, 68, 68, 0.3)' : '1px solid rgba(139, 92, 246, 0.35)',
        color: isVodafone ? '#f87171' : '#c4b5fd',
        whiteSpace: 'nowrap',
      }
    : {};

  return (
    <span
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        verticalAlign: 'middle',
        ...pillStyle,
      }}
    >
      <img
        src={isVodafone ? '/brand/vodafone-cash-logo.png' : '/brand/instapay-logo.png'}
        alt={label}
        width={size}
        height={size}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          objectFit: 'contain',
          backgroundColor: '#ffffff',
          padding: '2px',
          borderRadius: '6px',
          flexShrink: 0,
        }}
      />
      {showLabel && <span>{label}</span>}
    </span>
  );
};
