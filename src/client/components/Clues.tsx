import type { EntryView } from '../../shared/crossword';
import { Card, SectionTitle } from './ui';

type BarProps = {
  entry: EntryView | null;
  onPrevious: () => void;
  onNext: () => void;
};

const arrowClass =
  'flex size-7 shrink-0 items-center justify-center rounded-full ' +
  'text-lg leading-none text-brand-text transition-colors ' +
  'hover:bg-brand/10 dark:text-brand-soft dark:hover:bg-brand/20';

export const ClueBar = ({ entry, onPrevious, onNext }: BarProps) => (
  <div className="flex min-h-[3.25rem] items-center gap-2 rounded-card border border-brand/20 bg-brand-tint px-2.5 py-2 shadow-card dark:border-brand/25 dark:bg-brand-tint-dark">
    <button
      type="button"
      aria-label="Previous clue"
      onClick={onPrevious}
      className={arrowClass}
    >
      ‹
    </button>
    <p className="flex-1 text-sm font-medium leading-snug">
      {entry ? (
        <>
          <span className="mr-1.5 inline-flex items-center rounded-md bg-brand px-1.5 py-0.5 text-[11px] font-bold text-ink">
            {entry.number}
            {entry.direction === 'across' ? 'A' : 'D'}
          </span>
          {entry.clue}
        </>
      ) : (
        <span className="text-neutral-500 dark:text-neutral-400">
          Tap a square to start.
        </span>
      )}
    </p>
    <button
      type="button"
      aria-label="Next clue"
      onClick={onNext}
      className={arrowClass}
    >
      ›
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
    </div>
    <ol className="flex flex-col gap-0.5">
      {entries.map((entry) => {
        const active = entry.key === activeKey;
        return (
          <li key={entry.key}>
            <button
              type="button"
              onClick={() => onSelect(entry)}
              className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-sm leading-snug transition-colors ${
                active
                  ? 'bg-brand-tint font-medium text-neutral-900 shadow-sm dark:bg-brand-tint-dark dark:text-neutral-50'
                  : 'text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
              }`}
            >
              <span
                className={`w-6 shrink-0 text-right font-semibold ${
                  active
                    ? 'text-brand-text'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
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
      <div className="grid grid-cols-2 gap-4 md:grid-cols-1">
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
