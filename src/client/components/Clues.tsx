import type { EntryView } from '../../shared/crossword';
import { Card, SectionTitle } from './ui';

type BarProps = {
  entry: EntryView | null;
  onPrevious: () => void;
  onNext: () => void;
};

const arrowClass =
  'flex size-8 shrink-0 items-center justify-center rounded-full border ' +
  'border-transparent text-xl leading-none text-brand-text transition-colors ' +
  'hover:border-brand/15 hover:bg-brand/10 dark:text-brand-soft ' +
  'dark:hover:border-brand/20 dark:hover:bg-brand/20';

export const ClueBar = ({ entry, onPrevious, onNext }: BarProps) => (
  <div
    aria-live="polite"
    className={
      'flex min-h-[4.75rem] items-center gap-1.5 rounded-card border ' +
      'border-brand/20 bg-brand-tint px-2 py-2.5 shadow-card ' +
      'dark:border-brand/25 dark:bg-brand-tint-dark'
    }
  >
    <button
      type="button"
      aria-label="Previous clue"
      onClick={onPrevious}
      className={arrowClass}
    >
      <span aria-hidden="true">‹</span>
    </button>
    <div className="min-w-0 flex-1 px-1">
      {entry ? (
        <>
          <div
            className={
              'mb-1 flex items-center gap-1.5 text-[9px] font-bold ' +
              'uppercase tracking-[0.16em] text-brand-text ' +
              'dark:text-brand-soft'
            }
          >
            <span>{entry.direction}</span>
            <span
              aria-hidden="true"
              className="size-0.5 rounded-full bg-current opacity-50"
            />
            <span>{entry.cells.length} letters</span>
          </div>
          <p
            className={
              'text-sm font-semibold leading-snug text-ink ' +
              'dark:text-neutral-50'
            }
          >
            <span
              className={
                'mr-1.5 inline-flex items-center rounded-md bg-brand ' +
                'px-1.5 py-0.5 font-mono text-[11px] font-bold text-ink'
              }
            >
              {entry.number}
            </span>
            {entry.clue}
          </p>
        </>
      ) : (
        <p
          className={
            'text-sm font-medium text-neutral-500 dark:text-neutral-400'
          }
        >
          Choose a clue or tap a square to start.
        </p>
      )}
    </div>
    <button
      type="button"
      aria-label="Next clue"
      onClick={onNext}
      className={arrowClass}
    >
      <span aria-hidden="true">›</span>
    </button>
  </div>
);

type ListProps = {
  entries: readonly EntryView[];
  activeKey: string | null;
  onSelect: (entry: EntryView) => void;
};

const ClueGroup = ({
  title,
  entries,
  activeKey,
  onSelect,
}: ListProps & { title: string }) => (
  <section>
    <div className="mb-2 flex items-center gap-2">
      <span className="size-1.5 rounded-full bg-brand" aria-hidden="true" />
      <SectionTitle>{title}</SectionTitle>
      <span
        className={
          'ml-auto text-[10px] font-semibold tabular-nums ' +
          'text-neutral-500 dark:text-neutral-400'
        }
      >
        {entries.length}
      </span>
    </div>
    <ol className="flex flex-col gap-1">
      {entries.map((entry) => {
        const active = entry.key === activeKey;
        return (
          <li key={entry.key}>
            <button
              type="button"
              onClick={() => onSelect(entry)}
              aria-current={active ? 'true' : undefined}
              aria-label={`${entry.number} ${entry.direction}: ${entry.clue}`}
              className={
                'flex w-full items-start gap-2 rounded-lg border-l-2 ' +
                'px-2.5 py-2 text-left text-sm leading-snug ' +
                'transition-colors ' +
                (active
                  ? 'border-brand bg-brand-tint font-semibold text-ink ' +
                    'dark:bg-brand-tint-dark dark:text-neutral-50'
                  : 'border-transparent text-neutral-600 ' +
                    'hover:bg-neutral-100 hover:text-neutral-900 ' +
                    'dark:text-neutral-300 dark:hover:bg-neutral-800 ' +
                    'dark:hover:text-neutral-50')
              }
            >
              <span
                className={
                  'w-6 shrink-0 text-right font-mono font-semibold ' +
                  `tabular-nums ${
                    active
                      ? 'text-brand-text dark:text-brand-soft'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`
                }
              >
                {entry.number}
              </span>
              <span>{entry.clue}</span>
            </button>
          </li>
        );
      })}
    </ol>
  </section>
);

export const ClueLists = ({ entries, activeKey, onSelect }: ListProps) => {
  const byNumber = (a: EntryView, b: EntryView) => a.number - b.number;
  const across = entries.filter((e) => e.direction === 'across').sort(byNumber);
  const down = entries.filter((e) => e.direction === 'down').sort(byNumber);
  return (
    <Card className="p-3 sm:p-4">
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-1">
        <ClueGroup
          title="Across"
          entries={across}
          activeKey={activeKey}
          onSelect={onSelect}
        />
        <ClueGroup
          title="Down"
          entries={down}
          activeKey={activeKey}
          onSelect={onSelect}
        />
      </div>
    </Card>
  );
};
