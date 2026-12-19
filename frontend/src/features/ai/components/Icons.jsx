const BASE_PROPS = {
  viewBox: '0 0 24 24',
  width: 20,
  height: 20,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': 'true',
  focusable: 'false',
};

export function SchoolIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <path d="M3 9.5 12 5l9 4.5-9 4.5-9-4.5Z" />
      <path d="M6.5 11.7V16c0 1.1 2.5 2.2 5.5 2.2s5.5-1.1 5.5-2.2v-4.3" />
      <path d="M21 9.5V15" />
    </svg>
  );
}

export function SparkleIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <path d="M12 3.5 13.7 9l5.3 1.8-5.3 1.8L12 18l-1.7-5.4L5 10.8 10.3 9 12 3.5Z" />
      <path d="m18.5 15.5.7 2.1 2.1.7-2.1.7-.7 2.1-.7-2.1-2.1-.7 2.1-.7.7-2.1Z" />
    </svg>
  );
}

export function PlusIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

export function SendIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <path d="m4 12 15-7-4.5 15-3.2-6.1L4 12Z" />
      <path d="m11.3 13.9 3.4-3.4" />
    </svg>
  );
}

export function CopyIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <rect x="9" y="9" width="10" height="10" rx="2" />
      <path d="M15 9V7a2 2 0 0 0-2-2H7a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

export function CheckIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <path d="m5 12.5 4.2 4.2L19 7" />
    </svg>
  );
}

export function AlertCircleIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.2M12 16.3h.01" />
    </svg>
  );
}

export function BookOpenIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <path d="M12 6.8C10.4 5.4 8.1 5 5 5v12.2c3.1 0 5.4.4 7 1.8 1.6-1.4 3.9-1.8 7-1.8V5c-3.1 0-5.4.4-7 1.8Z" />
      <path d="M12 6.8V19" />
    </svg>
  );
}

export function CodeIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <path d="m9 8-4 4 4 4M15 8l4 4-4 4M13.5 6l-3 12" />
    </svg>
  );
}

export function LightbulbIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <path d="M9.5 18h5M10 21h4" />
      <path d="M8.4 15.2a6 6 0 1 1 7.2 0c-.7.6-1.1 1.3-1.1 2.3H9.5c0-1-.4-1.7-1.1-2.3Z" />
    </svg>
  );
}

export function TargetIcon({ className = '' }) {
  return (
    <svg {...BASE_PROPS} className={className}>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="5" />
      <circle cx="12" cy="12" r="1.4" />
    </svg>
  );
}
