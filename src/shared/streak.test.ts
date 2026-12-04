import { describe, expect, it } from 'vitest';
import {
  advanceStreak,
  buildStreakView,
  dateInTimeZone,
  effectiveCurrentStreak,
  emptyStreakState,
  isStreakView,
  isValidTimeZone,
  parseStreakState,
  streakStateFields,
  type StreakState,
} from './streak';

const NOW = Date.parse('2026-12-04T12:00:00Z');

const stateWith = (partial: Partial<StreakState>): StreakState => ({
  ...emptyStreakState(),
  ...partial,
});

const completed = (
  state: StreakState,
  date: string,
  timeZone = 'UTC'
): StreakState => advanceStreak(state, date, timeZone).state;

describe('streak dates', () => {
  it('accepts IANA timezones and rejects unknown names', () => {
    expect(isValidTimeZone('America/Los_Angeles')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Pacific/Kiritimati')).toBe(true);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
  });

  it('converts an instant to the player calendar date', () => {
    const instant = Date.parse('2026-12-04T02:00:00Z');

    expect(dateInTimeZone(instant, 'America/Los_Angeles')).toBe('2026-12-03');
    expect(dateInTimeZone(instant, 'Pacific/Kiritimati')).toBe('2026-12-04');
    expect(dateInTimeZone(instant, 'UTC')).toBe('2026-12-04');
  });

  it('falls back to UTC for an unknown timezone', () => {
    expect(dateInTimeZone(NOW, 'Not/AZone')).toBe('2026-12-04');
  });
});

describe('streak state', () => {
  it('parses stored fields defensively', () => {
    const state = parseStreakState({
      currentStreak: '3',
      bestStreak: '7',
      lastPlayedDate: '2026-12-03',
      playedDates: JSON.stringify([
        '2026-12-03',
        '2026-12-03',
        'not-a-date',
        '2026-12-02',
      ]),
      timeZone: 'Europe/London',
    });

    expect(state).toEqual({
      currentStreak: 3,
      bestStreak: 7,
      lastPlayedDate: '2026-12-03',
      playedDates: ['2026-12-02', '2026-12-03'],
      timeZone: 'Europe/London',
      lastCompletedAt: null,
    });
  });

  it('round-trips through Redis hash fields', () => {
    const state = stateWith({
      currentStreak: 2,
      bestStreak: 4,
      lastPlayedDate: '2026-12-03',
      playedDates: ['2026-12-02', '2026-12-03'],
      timeZone: 'Europe/London',
    });

    expect(parseStreakState(streakStateFields(state))).toEqual(state);
  });

  it('starts a streak on the first completed game', () => {
    const next = advanceStreak(emptyStreakState(), '2026-12-04', 'UTC');

    expect(next.changed).toBe(true);
    expect(next.state).toMatchObject({
      currentStreak: 1,
      bestStreak: 1,
      lastPlayedDate: '2026-12-04',
      playedDates: ['2026-12-04'],
    });
  });

  it('counts a day only once', () => {
    const first = completed(emptyStreakState(), '2026-12-04');
    const second = advanceStreak(first, '2026-12-04', 'UTC');

    expect(second.changed).toBe(false);
    expect(second.state.currentStreak).toBe(1);
  });

  it('extends a streak on the next day and keeps the best', () => {
    const first = completed(emptyStreakState(), '2026-12-02');
    const second = completed(first, '2026-12-03');
    const third = completed(second, '2026-12-04');

    expect(third).toMatchObject({
      currentStreak: 3,
      bestStreak: 3,
      lastPlayedDate: '2026-12-04',
      playedDates: ['2026-12-02', '2026-12-03', '2026-12-04'],
    });
  });

  it('resets after a skipped day but remembers the best', () => {
    const first = completed(emptyStreakState(), '2026-12-01');
    const second = completed(first, '2026-12-02');
    const afterGap = completed(second, '2026-12-05');

    expect(afterGap).toMatchObject({
      currentStreak: 1,
      bestStreak: 2,
      lastPlayedDate: '2026-12-05',
      playedDates: ['2026-12-01', '2026-12-02', '2026-12-05'],
    });
  });

  it('never rewinds a streak for an older local date', () => {
    const state = stateWith({
      currentStreak: 4,
      bestStreak: 4,
      lastPlayedDate: '2026-12-04',
      playedDates: ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'],
    });

    const next = advanceStreak(state, '2026-12-03', 'UTC');

    expect(next.state.currentStreak).toBe(4);
    expect(next.state.lastPlayedDate).toBe('2026-12-04');
  });

  it('keeps only the recent activity window', () => {
    let state = emptyStreakState();
    for (let day = 1; day <= 20; day += 1) {
      state = completed(state, `2026-11-${String(day).padStart(2, '0')}`);
    }

    expect(state.currentStreak).toBe(20);
    expect(state.playedDates[0]).toBe('2026-11-07');
    expect(state.playedDates).toHaveLength(14);
  });

  it('switches to the latest timezone', () => {
    const first = completed(
      emptyStreakState(),
      '2026-12-04',
      'America/Los_Angeles'
    );
    const next = advanceStreak(first, '2026-12-05', 'Asia/Tokyo');

    expect(next.state.timeZone).toBe('Asia/Tokyo');
    expect(next.changed).toBe(true);
  });

  it('rejects a replay even in another timezone', () => {
    const first = advanceStreak(
      emptyStreakState(),
      '2026-12-04',
      'UTC',
      1_000
    );
    const sameZone = advanceStreak(
      first.state,
      '2026-12-04',
      'UTC',
      1_000
    );
    const otherZone = advanceStreak(
      first.state,
      '2026-12-05',
      'Pacific/Kiritimati',
      1_000
    );

    expect(first.state.currentStreak).toBe(1);
    expect(sameZone.changed).toBe(false);
    expect(otherZone.state.currentStreak).toBe(1);
    expect(otherZone.state.lastPlayedDate).toBe('2026-12-04');
    expect(otherZone.state.timeZone).toBe('Pacific/Kiritimati');
  });
});

describe('streak view', () => {
  it('reports zero for a player who never played', () => {
    const view = buildStreakView(emptyStreakState(), NOW, 'UTC');

    expect(view).toMatchObject({
      currentStreak: 0,
      bestStreak: 0,
      lastPlayedDate: null,
      today: '2026-12-04',
      playedToday: false,
    });
    expect(view.days.map((day) => day.date)).toEqual([
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
    ]);
    expect(view.days.some((day) => day.played)).toBe(false);
  });

  it('keeps yesterday alive but resets after two missed days', () => {
    const yesterday = stateWith({
      currentStreak: 5,
      bestStreak: 5,
      lastPlayedDate: '2026-12-03',
      playedDates: ['2026-12-01', '2026-12-02', '2026-12-03'],
    });
    const older = stateWith({
      ...yesterday,
      lastPlayedDate: '2026-12-02',
    });

    expect(effectiveCurrentStreak(yesterday, '2026-12-04')).toBe(5);
    expect(effectiveCurrentStreak(older, '2026-12-04')).toBe(0);
    expect(buildStreakView(yesterday, NOW, 'UTC').playedToday).toBe(false);
  });

  it('marks the last seven days in order', () => {
    const state = stateWith({
      currentStreak: 3,
      bestStreak: 6,
      lastPlayedDate: '2026-12-04',
      playedDates: ['2026-11-29', '2026-12-02', '2026-12-03', '2026-12-04'],
    });

    const view = buildStreakView(state, NOW, 'UTC');

    expect(view.currentStreak).toBe(3);
    expect(view.bestStreak).toBe(6);
    expect(view.playedToday).toBe(true);
    expect(view.days.map((day) => day.played)).toEqual([
      false,
      true,
      false,
      false,
      true,
      true,
      true,
    ]);
  });

  it('derives activity when older records lack history', () => {
    const state = stateWith({
      currentStreak: 2,
      bestStreak: 2,
      lastPlayedDate: '2026-12-04',
      playedDates: [],
    });

    const view = buildStreakView(state, NOW, 'UTC');

    expect(view.days.map((day) => day.played).slice(-2)).toEqual([true, true]);
  });

  it('validates client payloads', () => {
    const view = buildStreakView(emptyStreakState(), NOW, 'UTC');

    expect(isStreakView(view)).toBe(true);
    expect(isStreakView({ ...view, days: view.days.slice(0, 6) })).toBe(false);
    expect(isStreakView({ ...view, currentStreak: -1 })).toBe(false);
    expect(isStreakView({ ...view, today: 'nope' })).toBe(false);
  });
});
