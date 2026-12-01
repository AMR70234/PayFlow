interface PayFlowLogoProps {
  size?: number
  className?: string
}

export default function PayFlowLogo({ size = 28, className = '' }: PayFlowLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-label="PayFlow logo"
    >
      <defs>
        <linearGradient id="pf-grad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#38bfff" />
          <stop offset="100%" stopColor="#1a3fd4" />
        </linearGradient>
      </defs>

      {/* Speed lines */}
      <rect x="6" y="36" width="30" height="8" rx="4" fill="url(#pf-grad)" opacity="0.9" />
      <rect x="6" y="50" width="22" height="7" rx="3.5" fill="url(#pf-grad)" opacity="0.7" />
      <rect x="6" y="63" width="15" height="6" rx="3" fill="url(#pf-grad)" opacity="0.5" />

      {/* P shape body */}
      <path
        d="M38 18 H68 C81 18 90 27 90 40 C90 53 81 62 68 62 H54 V82 H38 Z"
        fill="url(#pf-grad)"
      />

      {/* P inner cutout */}
      <path
        d="M54 32 H66 C72 32 76 36 76 42 C76 48 72 52 66 52 H54 Z"
        fill="#07111f"
      />

      {/* Arrow inside P opening */}
      <path
        d="M44 38 H66 L59 31 L63 31 L73 42 L63 53 L59 53 L66 46 H44 Z"
        fill="white"
        opacity="0.95"
      />
    </svg>
  )
}
