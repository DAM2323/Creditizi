import type { ReactNode } from "react";

/**
 * The Creditizi mark: a hexagonal "C" folded from two ribbons around a
 * credit card. Drawn inline so the top bar needs no extra request.
 */
export function Mark({ size = 32, label }: { size?: number; label?: string }) {
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" {...a11y} className="mark">
      {label && <title>{label}</title>}
      <defs>
        <linearGradient id="cz-a" x1="8" y1="6" x2="40" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#2FBF93" />
          <stop offset="1" stopColor="#087F60" />
        </linearGradient>
        <linearGradient id="cz-b" x1="8" y1="26" x2="40" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#087F60" />
          <stop offset="1" stopColor="#054D3B" />
        </linearGradient>
      </defs>
      <path
        d="M39 13.5 24 5 8 14v10"
        fill="none"
        stroke="url(#cz-a)"
        strokeWidth="7"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path
        d="M8 24v10l16 9 15-8.5"
        fill="none"
        stroke="url(#cz-b)"
        strokeWidth="7"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      <path d="m19 19.5 22-3.5v3.6l-22 3.4z" fill="#087F60" />
      <rect x="19" y="23.5" width="22" height="12" rx="3" fill="#fff" stroke="#087F60" strokeWidth="1.6" />
      <rect x="23" y="30" width="5" height="2.4" rx="1.2" fill="#9ED9C4" />
      <rect x="29.5" y="30" width="5" height="2.4" rx="1.2" fill="#9ED9C4" />
    </svg>
  );
}

/** Mark plus wordmark ("credit" in ink, "izi" in green). Read as one name. */
export function Logo({ label }: { label: string }) {
  return (
    <span className="logo">
      <Mark size={34} label={label} />
      <span className="wordmark" aria-hidden="true">
        credit<span>izi</span>
      </span>
    </span>
  );
}

export type IconName =
  | "key"
  | "wallet"
  | "user"
  | "check"
  | "alert"
  | "clock"
  | "repeat"
  | "open"
  | "lock"
  | "send"
  | "coins"
  | "receipt";

/** Simple stroke icons, 24 x 24, drawn in the current text colour. */
const PATHS: Record<IconName, ReactNode> = {
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="m11 12 9-9M17 6l3 3M14.5 8.5l2 2" />
    </>
  ),
  wallet: (
    <>
      <rect x="3" y="6" width="18" height="14" rx="3" />
      <path d="M3 10h13M17 14.5h1.5M6 6l9-3 1.5 3" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1-4 4.5-6 8-6s7 2 8 6" />
    </>
  ),
  check: <path d="m5 12.5 4.5 4.5L19 7" />,
  alert: (
    <>
      <path d="M12 3 2.5 20h19z" />
      <path d="M12 10v4.5M12 17.5v.01" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3.5 2" />
    </>
  ),
  repeat: (
    <>
      <path d="M4 11a8 8 0 0 1 14-5l2 2M20 13a8 8 0 0 1-14 5l-2-2" />
      <path d="M20 3v5h-5M4 21v-5h5" />
    </>
  ),
  open: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M12 11v6M9 14h6" />
    </>
  ),
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5" />
      <path d="M8 10.5V7a4 4 0 0 1 8 0v3.5M12 14.5v2.5" />
    </>
  ),
  send: (
    <>
      <path d="M4 12h14M13 6l6 6-6 6" />
    </>
  ),
  coins: (
    <>
      <ellipse cx="9" cy="7" rx="6" ry="3" />
      <path d="M3 7v5c0 1.7 2.7 3 6 3s6-1.3 6-3V7" />
      <path d="M9 18c0 1.7 2.7 3 6 3s6-1.3 6-3v-5c0-1.4-1.8-2.5-4.3-2.9" />
    </>
  ),
  receipt: (
    <>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="m9 11 2 2 4-4" />
    </>
  ),
};

/**
 * An icon. With a label it is announced (role="img"); without one it is
 * decorative and hidden from assistive technology, because the text next to
 * it already says the same.
 */
export function Icon({ name, label, size = 18 }: { name: IconName; label?: string; size?: number }) {
  const a11y = label ? { role: "img", "aria-label": label } : { "aria-hidden": true };
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...a11y}
    >
      {label && <title>{label}</title>}
      {PATHS[name]}
    </svg>
  );
}
