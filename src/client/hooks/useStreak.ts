import { useEffect, useState } from 'react';
import { isStreakView, type StreakView } from '../../shared/streak';
import { apiFetch } from '../lib/api';

export type StreakResult = {
  streak: StreakView | null;
  loading: boolean;
  error: boolean;
};

/**
 * Loads the player's streak. `refreshKey` changes after a game completes so
 * the stats card reflects the new streak without a reload.
 */
export const useStreak = (refreshKey: string): StreakResult => {
  const [streak, setStreak] = useState<StreakView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async (): Promise<void> => {
      try {
        const response = await apiFetch('/api/streak');
        const body: unknown = await response.json();
        if (cancelled) return;
        if (!response.ok || !isStreakView(body)) {
          setError(true);
          return;
        }
        setStreak(body);
        setError(false);
      } catch (failure) {
        if (cancelled) return;
        console.error('Streak load failed', failure);
        setError(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  return { streak, loading, error };
};
