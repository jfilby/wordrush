import type { Difficulty } from '../../shared/difficulty';

/** Small difficulty badges: green, blue and red tiers. */
export const difficultyBadgeStyles: Readonly<Record<Difficulty, string>> = {
  easy:
    'bg-emerald-50 text-emerald-700 ring-emerald-200 ' +
    'dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900',
  medium:
    'bg-blue-50 text-blue-700 ring-blue-200 ' +
    'dark:bg-blue-950 dark:text-blue-300 dark:ring-blue-900',
  hard:
    'bg-red-50 text-red-700 ring-red-200 ' +
    'dark:bg-red-950 dark:text-red-300 dark:ring-red-900',
};

/** Post banners. Deep tones keep white text and the orange CTA legible. */
export const difficultyBannerStyles: Readonly<Record<Difficulty, string>> = {
  easy: 'bg-emerald-900',
  medium: 'bg-blue-900',
  hard: 'bg-red-900',
};
