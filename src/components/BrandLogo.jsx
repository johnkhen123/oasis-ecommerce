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
  const halo = isLight ? BRAND_COLORS.forestDeep : BRAND_COLORS.creamSoft;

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
      <g stroke={ink} fill={ink}>
        <ellipse cx="24.9" cy="32" rx="8.2" ry="10.2" fill="none" />
        {/* Halo shapes override the stroke colour with the badge colour. */}
        <g stroke={halo} fill={halo} strokeWidth="5.2" strokeLinejoin="miter">
          <rect x="32.9" y="21.7" width="3" height="18.6" />
          <rect x="30.1" y="21.9" width="8.6" height="1.6" />
          <rect x="30.1" y="40.5" width="8.6" height="1.6" />
          <rect x="43.3" y="21.7" width="3" height="18.6" />
          <rect x="40.5" y="21.9" width="8.6" height="1.6" />
          <rect x="40.5" y="40.5" width="8.6" height="1.6" />
          <rect x="34" y="31.05" width="11.2" height="1.9" />
        </g>
        <g stroke="none">
          <rect x="32.9" y="21.7" width="3" height="18.6" />
          <rect x="30.1" y="21.9" width="8.6" height="1.6" />
          <rect x="30.1" y="40.5" width="8.6" height="1.6" />
          <rect x="43.3" y="21.7" width="3" height="18.6" />
          <rect x="40.5" y="21.9" width="8.6" height="1.6" />
          <rect x="40.5" y="40.5" width="8.6" height="1.6" />
          <rect x="34" y="31.05" width="11.2" height="1.9" />
        </g>
      </g>
    </svg>
  );
}
