import { useEffect, useRef, type ReactNode } from 'react';

type Props = {
  open: boolean;
  onClose: () => void;
};

const HelpIcon = () => (
  <svg
    aria-hidden="true"
    className="size-5"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <circle cx="12" cy="12" r="9" />
    <path d="M9.5 9a2.5 2.5 0 1 1 4 2c-.8.6-1.5 1-1.5 2" />
    <path d="M12 17h.01" />
  </svg>
);

const Term = ({ children }: { children: ReactNode }) => (
  <strong className="text-ink dark:text-neutral-50">{children}</strong>
);

const CloseIcon = () => (
  <svg
    aria-hidden="true"
    className="size-4"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="m6 6 12 12M18 6 6 18" />
  </svg>
);

/** Accessible quick guide opened from the game header. */
export const HelpOverlay = ({ open, onClose }: Props) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const panel = panelRef.current;
      if (panel === null) return;
      const focusable = [...panel.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, select, textarea, ' +
          '[tabindex]:not([tabindex="-1"])'
      )].filter((element) => !element.hasAttribute('aria-hidden'));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (first === undefined || last === undefined) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      restoreRef.current?.focus();
    };
  }, [onClose, open]);

  if (!open) return null;

  return (
    <div
      className={
        'fixed inset-0 z-50 flex items-end justify-center bg-ink/50 ' +
        'backdrop-blur-sm sm:items-center sm:p-4'
      }
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-title"
        className={
          'flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden ' +
          'rounded-t-2xl border border-neutral-200 bg-white shadow-card ' +
          'sm:rounded-card dark:border-neutral-800 dark:bg-neutral-900'
        }
      >
        <div
          className={
            'flex items-center gap-3 border-b border-neutral-200 px-4 ' +
            'py-3 dark:border-neutral-800'
          }
        >
          <span
            aria-hidden="true"
            className={
              'flex size-9 shrink-0 items-center justify-center rounded-full ' +
              'bg-brand-tint text-brand-text dark:bg-brand-tint-dark ' +
              'dark:text-brand-soft'
            }
          >
            <HelpIcon />
          </span>
          <div className="min-w-0 flex-1">
            <p
              className={
                'text-[10px] font-bold uppercase tracking-[0.2em] ' +
                'text-brand-text dark:text-brand-soft'
              }
            >
              Quick guide
            </p>
            <h2
              id="help-title"
              className={
                'text-lg font-black tracking-tight text-ink ' +
                'dark:text-neutral-50'
              }
            >
              How to play
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close help"
            className={
              'inline-flex min-h-9 items-center justify-center rounded-full ' +
              'px-3 text-neutral-500 transition-colors ' +
              'hover:bg-neutral-100 hover:text-neutral-900 ' +
              'dark:text-neutral-400 dark:hover:bg-neutral-800 ' +
              'dark:hover:text-neutral-100'
            }
          >
            <CloseIcon />
          </button>
        </div>
        <div
          className={
            'flex flex-col gap-3 overflow-y-auto px-4 py-4 text-sm ' +
            'leading-relaxed text-neutral-700 dark:text-neutral-300'
          }
        >
          <p>
            Race your opponent by filling the crossword grid. Drag letters
            from your rack into empty squares.
          </p>
          <ul className="flex flex-col gap-2.5">
            <li>
              <Term>Place letters.</Term> Tap a square again to switch
              between across and down.
            </li>
            <li>
              <Term>End your turn.</Term> Your placed letters are judged and
              your rack refills.
            </li>
            <li>
              <Term>Swap.</Term> Select rack letters to exchange with the
              pile. Swapping ends your turn.
            </li>
            <li>
              <Term>Score.</Term> Each correct letter is +1. Each completed
              answer adds its length, and overlaps count for both. Each wrong
              letter sent back is -1.
            </li>
            <li>
              <Term>Win.</Term> Finish the crossword and beat your
              opponent&apos;s score. Your first completed AI game each day is
              the one that counts on the leaderboard.
            </li>
          </ul>
          <p
            className={
              'rounded-card bg-neutral-100 px-3 py-2 text-xs ' +
              'text-neutral-500 dark:bg-neutral-800 ' +
              'dark:text-neutral-400'
            }
          >
            Restarting clears the board and resets your timer. A recorded
            leaderboard result cannot be replaced.
          </p>
        </div>
      </div>
    </div>
  );
};
