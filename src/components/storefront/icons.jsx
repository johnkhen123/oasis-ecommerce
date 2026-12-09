// Minimal line icons for the storefront. Inline SVGs keep the shop free of an
// icon dependency and consistent at a 1.5px stroke.

function Svg({ children, className = 'h-5 w-5', filled = false, ...rest }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      {...rest}
    >
      {children}
    </svg>
  );
}

export function HeartIcon({ filled = false, className }) {
  return (
    <Svg className={className} filled={filled}>
      <path d="M12 20.5s-7.5-4.6-7.5-9.6A4.4 4.4 0 0 1 12 7.9a4.4 4.4 0 0 1 7.5 3c0 5-7.5 9.6-7.5 9.6Z" />
    </Svg>
  );
}

export function BagIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M5.5 8.5h13l-1 11.5h-11l-1-11.5Z" />
      <path d="M9 8.5V6.8a3 3 0 0 1 6 0v1.7" />
    </Svg>
  );
}

export function UserIcon({ className }) {
  return (
    <Svg className={className}>
      <circle cx="12" cy="8.5" r="3.5" />
      <path d="M5.5 20c.6-3.6 3.3-5.5 6.5-5.5s5.9 1.9 6.5 5.5" />
    </Svg>
  );
}

export function SearchIcon({ className }) {
  return (
    <Svg className={className}>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </Svg>
  );
}

export function MenuIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </Svg>
  );
}

export function CloseIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="m6 6 12 12M18 6 6 18" />
    </Svg>
  );
}

export function ArrowRightIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M4 12h15M13 6l6 6-6 6" />
    </Svg>
  );
}

export function CheckIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="m5 12.5 4.5 4.5L19 7" />
    </Svg>
  );
}

export function PlusIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

export function MinusIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M5 12h14" />
    </Svg>
  );
}

export function TruckIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M3 7.5h10v9H3zM13 11h4l3 3v2.5h-7" />
      <circle cx="7" cy="18" r="1.6" />
      <circle cx="17" cy="18" r="1.6" />
    </Svg>
  );
}

export function LeafIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M5 19c0-7 5-12 14-13 1 9-4 14-11 14H5Z" />
      <path d="M9 15c1.5-3 4-5 7-6" />
    </Svg>
  );
}

export function RefreshIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M20 12a8 8 0 1 1-2.6-5.9" />
      <path d="M20 4v4h-4" />
    </Svg>
  );
}

export function RulerIcon({ className }) {
  return (
    <Svg className={className}>
      <path d="M3 9.5 9.5 3 21 14.5 14.5 21z" />
      <path d="M8 8.5l2 2M11 5.5l2 2M5 11.5l2 2" />
    </Svg>
  );
}

export function StarIcon({ className, filled = true }) {
  return (
    <Svg className={className} filled={filled}>
      <path d="m12 4 2.4 5 5.6.7-4 3.9 1 5.4-5-2.7-5 2.7 1-5.4-4-3.9 5.6-.7z" />
    </Svg>
  );
}
