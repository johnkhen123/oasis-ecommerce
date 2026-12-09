import React from 'react';
import { StarIcon } from './icons';

const STARS = [0, 1, 2, 3, 4];

/**
 * Five stars filled to the real average. Only render this when a product has
 * actual reviews: there is no placeholder rating.
 */
export default function StarRating({ value = 0, starClassName = 'h-3.5 w-3.5', className = '' }) {
  const rating = Math.max(0, Math.min(5, Number(value) || 0));
  const filledPercent = (rating / 5) * 100;

  return (
    <span
      className={`inline-flex items-center ${className}`}
      role="img"
      aria-label={`${rating.toFixed(1)} out of 5 stars`}
    >
      <span className="relative inline-flex">
        <span className="flex gap-1 text-sand-deep/45" aria-hidden="true">
          {STARS.map((index) => (
            <StarIcon key={index} className={`${starClassName} shrink-0`} />
          ))}
        </span>
        <span
          className="absolute inset-y-0 left-0 flex gap-1 overflow-hidden text-forest/80"
          style={{ width: `${filledPercent}%` }}
          aria-hidden="true"
        >
          {STARS.map((index) => (
            <StarIcon key={index} className={`${starClassName} shrink-0`} />
          ))}
        </span>
      </span>
    </span>
  );
}
