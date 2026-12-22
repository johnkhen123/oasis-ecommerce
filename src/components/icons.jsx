// One stroke weight and one grid for every admin icon, so the sidebar, header
// and toolbars never mix emoji with line art. 24×24 viewBox, 1.6 stroke.
import React from 'react';

const PATHS = {
  layout: (
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.4" />
      <rect x="14" y="3" width="7" height="7" rx="1.4" />
      <rect x="3" y="14" width="7" height="7" rx="1.4" />
      <rect x="14" y="14" width="7" height="7" rx="1.4" />
    </>
  ),
  tag: (
    <>
      <path d="M20.6 12.9 12.9 20.6a1.7 1.7 0 0 1-2.4 0l-6.8-6.8a1.7 1.7 0 0 1-.5-1.2V5.4A2.4 2.4 0 0 1 5.6 3h7.2c.5 0 .9.2 1.2.5l6.6 6.6a1.7 1.7 0 0 1 0 2.8Z" />
      <circle cx="8.1" cy="8.1" r="1.4" />
    </>
  ),
  box: (
    <>
      <path d="M21 8.2 12 3.5 3 8.2v7.6l9 4.7 9-4.7Z" />
      <path d="m3.3 8.3 8.7 4.6 8.7-4.6" />
      <path d="M12 21V12.9" />
    </>
  ),
  truck: (
    <>
      <path d="M2.8 6.6h10.4v9.2H2.8z" />
      <path d="M13.2 10h4l3.4 3.2v2.6h-7.4" />
      <circle cx="6.6" cy="18" r="1.9" />
      <circle cx="17.4" cy="18" r="1.9" />
    </>
  ),
  receipt: (
    <>
      <path d="M5.5 3.5h13v17l-2.2-1.4-2.2 1.4-2.1-1.4-2.2 1.4-2.1-1.4-2.2 1.4Z" />
      <path d="M9 8h6M9 11.5h6M9 15h3.5" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.4 20c.2-3.2 2.6-5.2 5.6-5.2s5.4 2 5.6 5.2" />
      <path d="M16 5.4a3 3 0 0 1 0 5.6" />
      <path d="M17.4 14.6c2 .5 3.2 2.2 3.3 4.4" />
    </>
  ),
  chart: (
    <>
      <path d="M3.5 20.5h17" />
      <path d="M6.5 17V11M11 17V6.5M15.5 17v-4M20 17V9" />
    </>
  ),
  cube: (
    <>
      <path d="m12 3.5 8.5 4.5L12 12.5 3.5 8Z" />
      <path d="m3.5 12 8.5 4.5 8.5-4.5" />
      <path d="m3.5 16 8.5 4.5 8.5-4.5" />
    </>
  ),
  menu: <path d="M3.5 7h17M3.5 12h17M3.5 17h17" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.3" />
      <path d="m16 16 4.3 4.3" />
    </>
  ),
  refresh: (
    <>
      <path d="M20.4 11.2a8.5 8.5 0 1 0-2.2 6.2" />
      <path d="M20.6 4.8v6.4h-6.4" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  alert: (
    <>
      <path d="M12 3.6 21 20H3Z" />
      <path d="M12 9.4v4.4M12 17.1v.1" />
    </>
  ),
  print: (
    <>
      <path d="M7 8V3.6h10V8" />
      <path d="M7 17H4.6V8h14.8v9H17" />
      <path d="M7 14h10v6.4H7z" />
    </>
  ),
  download: (
    <>
      <path d="M12 3.6v11" />
      <path d="m7.6 10.4 4.4 4.4 4.4-4.4" />
      <path d="M4.5 19.4h15" />
    </>
  ),
  bag: (
    <>
      <path d="M5 7.5h14l-1 13H6Z" />
      <path d="M9 7.5V6a3 3 0 0 1 6 0v1.5" />
    </>
  ),
  logout: (
    <>
      <path d="M14.5 4.5h-10v15h10" />
      <path d="M10 12h10.5M17 8.5l3.5 3.5-3.5 3.5" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.2 20 6v6c0 4.4-3.3 7.6-8 8.8-4.7-1.2-8-4.4-8-8.8V6Z" />
      <path d="m8.7 12 2.4 2.4 4.3-4.6" />
    </>
  ),
  store: (
    <>
      <path d="M4 9.5V20h16V9.5" />
      <path d="M3 9.5 5 4h14l2 5.5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z" />
      <path d="M10 20v-5h4v5" />
    </>
  ),
  chevronDown: <path d="m6 9.5 6 6 6-6" />,
  arrowUp: <path d="M12 19V5M6 11l6-6 6 6" />,
  arrowDown: <path d="M12 5v14M6 13l6 6 6-6" />,
  archive: (
    <>
      <path d="M3.5 5.5h17v4h-17z" />
      <path d="M5 9.5V20h14V9.5" />
      <path d="M10 13.5h4" />
    </>
  ),
  inventoryIn: (
    <>
      <path d="M12 3.5v11" />
      <path d="m7.5 10 4.5 4.5L16.5 10" />
      <path d="M4 16.5V20h16v-3.5" />
    </>
  )
};

export default function Icon({ name, className = 'h-5 w-5', strokeWidth = 1.6, ...rest }) {
  const paths = PATHS[name];
  if (!paths) return null;

  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className}
      {...rest}
    >
      {paths}
    </svg>
  );
}
