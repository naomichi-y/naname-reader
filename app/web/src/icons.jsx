export function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 64 64" aria-hidden="true">
      <g transform="translate(8 0) skewX(-14)">
        <rect x="8" y="8" width="6" height="48" rx="3" />
        <rect x="20" y="10" width="36" height="11" rx="4" />
        <rect x="20" y="26.5" width="28" height="11" rx="4" opacity="0.5" />
        <rect x="20" y="43" width="18" height="11" rx="4" opacity="0.28" />
      </g>
    </svg>
  );
}

function Icon({ children }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export function ChevronIcon({ open }) {
  return (
    <Icon>
      <path d={open ? 'M3.5 6l4.5 4.5L12.5 6' : 'M6 3.5l4.5 4.5L6 12.5'} />
    </Icon>
  );
}

export function BookmarkIcon() {
  return (
    <Icon>
      <path d="M4.5 2.5h7v11L8 10.5l-3.5 3z" />
    </Icon>
  );
}

export function TranslateIcon() {
  return (
    <Icon>
      <path d="M1.5 3.5h8M5 1.5v2M3 9.5l4-4 1.3-2M3.5 5.5l3.5 3.5M14.5 14.5l-3.3-6.7-3.4 6.7M9 12h4.5" />
    </Icon>
  );
}

export function SplitIcon({ split }) {
  return (
    <Icon>
      <path d={`M3.5 2.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z${split ? 'M2.5 8h11' : 'M5 6h6M5 10h6'}`} />
    </Icon>
  );
}

export function SummaryIcon() {
  return (
    <Icon>
      <path d="M2.5 4h11M2.5 8h11M2.5 12h6" />
    </Icon>
  );
}

export function ChatIcon() {
  return (
    <Icon>
      <path d="M2.5 3.5h11v7.5H7l-3 2.5V11H2.5z" />
    </Icon>
  );
}

export function CopyIcon() {
  return (
    <Icon>
      <path d="M6.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1zM3.5 10.5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1" />
    </Icon>
  );
}

export function CheckIcon() {
  return (
    <Icon>
      <path d="m3 8.5 3.5 3.5L13 4.5" />
    </Icon>
  );
}

export function ExpandIcon() {
  return (
    <Icon>
      <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
    </Icon>
  );
}

export function ExternalIcon() {
  return (
    <Icon>
      <path d="M6.5 3.5h-3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3M9.5 2.5h4v4M13.5 2.5 7.5 8.5" />
    </Icon>
  );
}

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />;
}
