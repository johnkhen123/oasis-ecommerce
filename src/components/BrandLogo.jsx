import React, { useId } from 'react';

// Oasis House editorial palette. The same values live in public/favicon.svg
// and public/oasis-logo.svg, so the tab icon and the in-app emblem match.
const BRAND_COLORS = {
  forest: '#1C2B22',
  forestDeep: '#18261E',
  cream: '#F7F4EC',
  creamSoft: '#EDE8DC',
  brass: '#C5B388'
};

/**
 * Oasis House "OH" monogram emblem.
 *
 * variant="light" — warm cream monogram on a deep forest olive badge
 *                   (for dark backgrounds such as the admin sidebar).
 * variant="dark"  — deep forest monogram on a warm cream badge
 *                   (for light backgrounds such as the storefront header).
 */
export default function BrandLogo({
  variant = 'dark',
  size = 40,
  className = '',
  title = 'Oasis House'
}) {
  const titleId = useId();
  const isLight = variant === 'light';
  const badge = isLight ? BRAND_COLORS.forest : BRAND_COLORS.creamSoft;
  const ink = isLight ? BRAND_COLORS.cream : BRAND_COLORS.forest;
  const edge = isLight ? BRAND_COLORS.cream : BRAND_COLORS.forest;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      role="img"
      aria-labelledby={titleId}
      className={className}
    >
      <title id={titleId}>{title}</title>
      <circle cx="32" cy="32" r="31" fill={badge} />
      <circle cx="32" cy="32" r="28.3" fill="none" stroke={BRAND_COLORS.brass} strokeWidth="0.8" opacity={isLight ? 0.6 : 0.85} />
      <circle cx="32" cy="32" r="30.5" fill="none" stroke={edge} strokeWidth="0.6" opacity="0.14" />
      <circle cx="32" cy="3.7" r="1.05" fill={BRAND_COLORS.brass} />
      <circle cx="32" cy="60.3" r="1.05" fill={BRAND_COLORS.brass} />
      {/* O */}
      <ellipse cx="23.5" cy="32" rx="6.8" ry="9.5" fill="none" stroke={ink} strokeWidth="3" />
      {/* H */}
      <g fill={ink}>
        <rect x="38.2" y="22.5" width="2.8" height="19" />
        <rect x="45.2" y="22.5" width="2.8" height="19" />
        <rect x="40" y="31" width="8" height="2" />
      </g>
    </svg>
  );
}
