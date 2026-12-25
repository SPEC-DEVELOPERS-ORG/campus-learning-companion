export function NexoraBrand({ size = 'md', showSubtitle = false }) {
  const isSmall = size === 'sm';
  const iconSize = isSmall ? 30 : 38;

  return (
    <span className={`brand-lockup${isSmall ? ' brand-lockup-sm' : ''}`}>
      <span
        className={`brand-mark${isSmall ? ' brand-mark-sm' : ''}`}
        aria-hidden="true"
      >
        <svg
          className="brand-emblem"
          viewBox="0 0 40 40"
          width={iconSize}
          height={iconSize}
          fill="none"
          focusable="false"
        >
          <rect x="0" y="0" width="40" height="40" rx="10" fill="#091d78" />
          <path d="M0 10C0 4.477 4.477 0 10 0H30C35.523 0 40 4.477 40 10V15L0 27V10Z" fill="#1443de" />
          <rect
            x="0.75"
            y="0.75"
            width="38.5"
            height="38.5"
            rx="9.25"
            stroke="rgba(255, 255, 255, 0.16)"
            strokeWidth="1.5"
          />
          {/* Geometric N with connected-campus nodes */}
          <path
            d="M12.5 29V11L27.5 29V11"
            stroke="#FFFFFF"
            strokeWidth="3.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="12.5" cy="29" r="2.2" fill="#9DC0FF" />
          <circle cx="27.5" cy="11" r="2.2" fill="#9DC0FF" />
        </svg>
      </span>
      <span className="brand-wordmark">
        <span className="brand-name">NEXORA</span>
        {showSubtitle ? <span className="brand-sub">Jimma University</span> : null}
      </span>
    </span>
  );
}
