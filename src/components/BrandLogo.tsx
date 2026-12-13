import React, { useId } from 'react';

interface BrandLogoProps {
  className?: string;
  size?: number;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ className = 'h-8 w-8 shrink-0', size }) => {
  const uid = useId().replace(/:/g, '');
  const skyGradId = `brand-sky-${uid}`;
  const sparkGradId = `brand-spark-${uid}`;

  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={skyGradId} x1="8%" y1="6%" x2="92%" y2="94%">
          <stop offset="0%" stopColor="#0ea5e9" />
          <stop offset="58%" stopColor="#0277b5" />
          <stop offset="100%" stopColor="#075985" />
        </linearGradient>
        <linearGradient id={sparkGradId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#faeb88" />
          <stop offset="48%" stopColor="#f96714" />
          <stop offset="100%" stopColor="#dc2626" />
        </linearGradient>
      </defs>

      <rect x="2" y="2" width="60" height="60" rx="16" fill={`url(#${skyGradId})`} />
      <rect
        x="2.75"
        y="2.75"
        width="58.5"
        height="58.5"
        rx="15.25"
        fill="none"
        stroke="#b5e2ff"
        strokeOpacity="0.35"
        strokeWidth="1.5"
      />

      <rect x="17" y="13" width="30" height="10" rx="3" fill="#22984b" />
      <rect x="14" y="17" width="36" height="10" rx="3.5" fill="#ecc01a" />

      <path
        d="M11 23.5C11 21.567 12.567 20 14.5 20H25.2C26.35 20 27.43 20.56 28.09 21.5L29.6 23.5H49.5C51.433 23.5 53 25.067 53 27V46.5C53 49.538 50.538 52 47.5 52H16.5C13.462 52 11 49.538 11 46.5V23.5Z"
        fill="#f4f9fd"
      />

      <rect x="17" y="28" width="16" height="3" rx="1.5" fill="#7cd0ff" />
      <rect x="17" y="34" width="11" height="3" rx="1.5" fill="#b9d2e8" />

      <path
        d="M40.5 29.5C41.15 34.45 43.05 36.35 48 37C43.05 37.65 41.15 39.55 40.5 44.5C39.85 39.55 37.95 37.65 33 37C37.95 36.35 39.85 34.45 40.5 29.5Z"
        fill={`url(#${sparkGradId})`}
      />

      <circle cx="20.5" cy="43.5" r="3" fill="#1b7f3e" />
    </svg>
  );
};
