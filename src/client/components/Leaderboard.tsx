import { Button, Card, SectionTitle } from './ui';

type Props = {
  onOpen: () => void;
};

const TrophyIcon = () => (
  <svg
    aria-hidden="true"
    className="size-3.5 text-brand-text dark:text-brand-soft"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4Z" />
    <path d="M7 6H4v2a4 4 0 0 0 4 4M17 6h3v2a4 4 0 0 1-4 4" />
  </svg>
);

/** Compact entry point for the full leaderboard overlay. */
export const Leaderboard = ({ onOpen }: Props) => (
  <Card className="p-3 sm:p-4">
    <div className="mb-2 flex items-center gap-2">
      <TrophyIcon />
      <SectionTitle>Daily leaderboard</SectionTitle>
    </div>
    <p
      className={
        'text-xs leading-relaxed text-neutral-500 ' +
        'dark:text-neutral-400'
      }
    >
      Compare your solve with players on every WordRush post. Only a win
      against the AI target reaches the board.
    </p>
    <Button
      variant="secondary"
      className="mt-3 w-full"
      onClick={onOpen}
    >
      View leaderboard
    </Button>
  </Card>
);
