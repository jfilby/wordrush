type Tone = 'win' | 'lose' | 'tie';

type Props = {
  text: string;
  tone: Tone;
};

const resultClasses: Record<Tone, string> = {
  win:
    'border-amber-300 bg-amber-50 text-amber-700 ' +
    'dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
  lose:
    'border-blue-300 bg-blue-50 text-blue-700 ' +
    'dark:border-blue-800 dark:bg-blue-950 dark:text-blue-300',
  tie:
    'border-neutral-200 bg-white text-ink ' +
    'dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-100',
};

/** Gold trophy with a highlight that sweeps across the cup. */
const GoldAward = () => (
  <svg
    aria-hidden="true"
    viewBox="0 0 40 40"
    className="size-11 shrink-0 drop-shadow-sm"
  >
    <defs>
      <linearGradient id="award-gold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fde68a" />
        <stop offset="0.5" stopColor="#fbbf24" />
        <stop offset="1" stopColor="#b45309" />
      </linearGradient>
      <clipPath id="award-gleam-clip">
        <path d="M13 6h14v10a7 7 0 0 1-14 0V6Z" />
      </clipPath>
    </defs>
    <g
      fill="url(#award-gold)"
      stroke="#a16207"
      strokeWidth="1.25"
      strokeLinejoin="round"
    >
      <path d="M13 6h14v10a7 7 0 0 1-14 0V6Z" />
      <path d="M13 9H8v3a7 7 0 0 0 7 7" fill="none" />
      <path d="M27 9h5v3a7 7 0 0 1-7 7" fill="none" />
      <path d="M18 23h4v7h-4z" />
      <path d="M12 31h16l2 4H10l2-4Z" />
    </g>
    <g clipPath="url(#award-gleam-clip)">
      <rect
        className="animate-award-gleam"
        x="-6"
        y="-4"
        width="7"
        height="48"
        fill="white"
        opacity="0"
      />
    </g>
  </svg>
);

export const GameResult = ({ text, tone }: Props) => (
  <div
    role="status"
    aria-label="Game result"
    aria-live="polite"
    className={
      'flex min-h-20 animate-rise items-center justify-center gap-3 ' +
      'rounded-card border px-4 py-5 text-center text-3xl font-black ' +
      `tracking-tight shadow-card sm:text-4xl ${resultClasses[tone]}`
    }
  >
    {tone === 'win' && <GoldAward />}
    <span>{text}</span>
  </div>
);
