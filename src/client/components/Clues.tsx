import type { EntryView } from '../../shared/crossword';

type BarProps = {
  entry: EntryView | null;
  onPrevious: () => void;
  onNext: () => void;
};

export const ClueBar = ({ entry, onPrevious, onNext }: BarProps) => (
  <div className="flex min-h-[3rem] items-center gap-2 rounded-xl bg-orange-50 px-3 py-2 dark:bg-orange-950/40">
    <button
      type="button"
      aria-label="Previous clue"
      onClick={onPrevious}
      className="rounded px-1 text-lg text-orange-700 hover:text-orange-900 dark:text-orange-300 dark:hover:text-orange-100"
    >
      ‹
    </button>
    <p className="flex-1 text-sm">
      {entry ? (
        <>
          <span className="mr-1.5 font-bold text-[#d93900]">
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
      className="rounded px-1 text-lg text-orange-700 hover:text-orange-900 dark:text-orange-300 dark:hover:text-orange-100"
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
    <h2 className="mb-1 text-xs font-bold uppercase tracking-widest text-neutral-500 dark:text-neutral-400">
      {title}
    </h2>
    <ol className="flex flex-col">
      {entries.map((entry) => {
        const active = entry.key === activeKey;
        return (
          <li key={entry.key}>
            <button
              type="button"
              onClick={() => onSelect(entry)}
              className={`flex w-full gap-2 rounded px-2 py-1 text-left text-sm leading-snug ${
                active
                  ? 'bg-orange-100 text-neutral-900 dark:bg-orange-950 dark:text-neutral-50'
                  : 'text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800'
              }`}
            >
              <span className="w-6 shrink-0 text-right font-semibold text-neutral-500 dark:text-neutral-400">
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
  );
};
