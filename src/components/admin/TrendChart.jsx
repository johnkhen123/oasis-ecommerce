import React, { useMemo, useState } from 'react';

/**
 * Responsive revenue chart used by the dashboard and reports.
 *
 * - HTML/CSS plot, so it never needs a horizontal scrollbar or a fixed width.
 * - Axis labels live in normal flow, so they stay legible at every breakpoint.
 * - Hover (and keyboard focus) reveals the exact bucket value; the native
 *   <title> stays as the accessible fallback.
 */

function compactCurrency(value) {
  const amount = Number(value) || 0;
  if (amount >= 1_000_000) return `₱${(amount / 1_000_000).toFixed(1)}m`;
  if (amount >= 1_000) return `₱${Math.round(amount / 1_000)}k`;
  return `₱${Math.round(amount)}`;
}

function niceMax(value) {
  const raw = Math.max(Number(value) || 0, 1);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const scaled = raw / magnitude;
  const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return step * magnitude;
}

export default function TrendChart({
  series = [],
  variant = 'area',
  valueFormatter = compactCurrency,
  unitLabel = 'order',
  heightClass = 'h-52 sm:h-60'
}) {
  const [hovered, setHovered] = useState(null);

  const max = useMemo(() => niceMax(Math.max(...series.map((bucket) => bucket.total), 0)), [series]);
  const ticks = useMemo(() => [1, 0.75, 0.5, 0.25, 0].map((ratio) => max * ratio), [max]);
  const labelStep = series.length > 8 ? 2 : 1;

  const points = series.map((bucket, index) => {
    const ratio = max > 0 ? bucket.total / max : 0;
    const x = series.length === 1 ? 50 : (index / (series.length - 1)) * 100;
    return { ...bucket, index, ratio, x };
  });

  const linePoints = points.map((point) => `${point.x},${100 - point.ratio * 100}`).join(' ');
  const areaPoints = `0,100 ${linePoints} 100,100`;

  const active = hovered === null ? null : points[hovered];
  // Flip the tooltip below high points so it never clips against the panel edge.
  const tooltipBelow = active ? active.ratio > 0.55 : false;

  return (
    <div className="w-full">
      <div className="flex gap-3">
        {/* Y axis */}
        <div className={`flex w-11 shrink-0 flex-col justify-between pb-7 text-right text-[10px] leading-none text-muted/80 ${heightClass}`}>
          {ticks.map((tick, index) => (
            <span key={index}>{compactCurrency(tick)}</span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          <div className={`relative ${heightClass}`}>
            {/* Grid */}
            {[0, 1, 2, 3, 4].map((line) => (
              <div
                key={line}
                className="absolute inset-x-0 border-t border-line-soft"
                style={{ top: `${line * 25}%` }}
                aria-hidden="true"
              />
            ))}

            {variant === 'area' ? (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full overflow-visible"
                aria-hidden="true"
              >
                <polygon points={areaPoints} fill="#2d4234" opacity="0.08" />
                <polyline
                  points={linePoints}
                  fill="none"
                  stroke="#2d4234"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
                {points.map((point) => (
                  <circle
                    key={point.key}
                    cx={point.x}
                    cy={100 - point.ratio * 100}
                    r="2.2"
                    fill="#faf7f0"
                    stroke="#2d4234"
                    strokeWidth="1.6"
                    vectorEffect="non-scaling-stroke"
                    opacity={hovered === null || hovered === point.index ? 1 : 0.45}
                  />
                ))}
              </svg>
            ) : (
              <div className="absolute inset-0 flex items-end gap-[3px] sm:gap-1.5">
                {points.map((point) => (
                  <div key={point.key} className="relative flex h-full flex-1 items-end justify-center">
                    <div
                      className={`w-full max-w-[42px] rounded-t-[4px] transition-colors ${
                        point.total > 0
                          ? hovered === point.index
                            ? 'bg-forest-deep'
                            : 'bg-forest/80'
                          : 'bg-cream-deep'
                      }`}
                      style={{ height: `${Math.max(point.total > 0 ? 3 : 1, point.ratio * 100)}%` }}
                      title={`${point.label}: ${valueFormatter(point.total)} (${point.count} ${unitLabel}${
                        point.count === 1 ? '' : 's'
                      })`}
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Hover targets span the full height so quiet days are easy to hit. */}
            <div className="absolute inset-0 flex">
              {points.map((point) => (
                <button
                  key={`hit-${point.key}`}
                  type="button"
                  className="h-full flex-1 cursor-default bg-transparent"
                  aria-label={`${point.label}: ${valueFormatter(point.total)} across ${point.count} ${unitLabel}${
                    point.count === 1 ? '' : 's'
                  }`}
                  onMouseEnter={() => setHovered(point.index)}
                  onMouseLeave={() => setHovered(null)}
                  onFocus={() => setHovered(point.index)}
                  onBlur={() => setHovered(null)}
                />
              ))}
            </div>

            {/* Tooltip */}
            {active && (
              <div
                className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-lg border border-line bg-white px-3 py-2 text-left shadow-card"
                style={{
                  left: `${Math.min(92, Math.max(8, active.x))}%`,
                  top: `${100 - active.ratio * 100}%`,
                  transform: tooltipBelow ? 'translate(-50%, 10px)' : 'translate(-50%, calc(-100% - 10px))'
                }}
                role="status"
              >
                <p className="text-[10px] uppercase tracking-[0.12em] text-muted">{active.label}</p>
                <p className="mt-0.5 font-display text-base leading-none text-ink">
                  {valueFormatter(active.total)}
                </p>
                <p className="mt-0.5 text-[10px] text-muted">
                  {active.count} {unitLabel}
                  {active.count === 1 ? '' : 's'}
                </p>
              </div>
            )}
          </div>

          {/* X axis: percentage-positioned so it lines up with the plot at any width. */}
          <div className="relative mt-2 h-5">
            {points.map((point, index) =>
              index % labelStep === 0 ? (
                <span
                  key={`label-${point.key}`}
                  className="absolute top-0 -translate-x-1/2 whitespace-nowrap text-[10px] text-muted"
                  style={{ left: `${Math.min(96, Math.max(4, point.x))}%` }}
                >
                  {point.label}
                </span>
              ) : null
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
