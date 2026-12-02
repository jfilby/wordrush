import { describe, expect, it } from 'vitest';
import {
  encodeTournamentMember,
  rankTournamentEntries,
  tournamentDateRange,
  tournamentEndAt,
  tournamentMemberUserId,
  tournamentName,
  tournamentPointsForPosition,
  tournamentStartAt,
  tournamentWeekEnd,
  type TournamentEntry,
} from './tournament';

const entry = (
  userId: string,
  values: Partial<TournamentEntry> = {}
): TournamentEntry => ({
  tournamentId: 'wt-2026-11-30-easy',
  userId,
  username: userId,
  rank: 0,
  totalPoints: 100,
  gamesCompleted: 1,
  firstPlaceFinishes: 1,
  secondPlaceFinishes: 0,
  updatedAt: 1,
  ...values,
});

describe('tournament rules', () => {
  it('uses a Monday-to-Monday UTC week', () => {
    expect(tournamentStartAt('2026-11-30')).toBe(
      Date.parse('2026-11-30T00:00:00Z')
    );
    expect(tournamentEndAt('2026-11-30')).toBe(
      Date.parse('2026-12-07T00:00:00Z')
    );
    expect(tournamentWeekEnd('2026-11-30')).toBe('2026-12-06');
  });

  it('formats a date range and a month-crossing name', () => {
    expect(tournamentDateRange('2026-11-30', '2026-12-06')).toBe(
      'Nov 30–Dec 6, 2026'
    );
    expect(tournamentName('2026-11-30', '2026-12-06', 'easy')).toBe(
      'Weekly Tournament · Nov 30–Dec 6, 2026 · Easy'
    );
  });

  it('includes both years when the week crosses a year boundary', () => {
    expect(tournamentDateRange('2026-12-28', '2027-01-03')).toBe(
      'Dec 28, 2026–Jan 3, 2027'
    );
  });

  it('maps finishing positions to the tournament table', () => {
    expect(
      [1, 2, 3, 4, 5, 6, 10, 11, 20, 21, 99].map(
        tournamentPointsForPosition
      )
    ).toEqual([100, 80, 70, 60, 50, 40, 40, 25, 25, 10, 10]);
    expect(tournamentPointsForPosition(0)).toBe(0);
  });

  it('breaks ties on firsts, seconds, and games', () => {
    const ranked = rankTournamentEntries([
      entry('a', {
        totalPoints: 200,
        firstPlaceFinishes: 2,
        gamesCompleted: 4,
      }),
      entry('b', {
        totalPoints: 200,
        firstPlaceFinishes: 2,
        secondPlaceFinishes: 1,
        gamesCompleted: 4,
      }),
      entry('c', {
        totalPoints: 200,
        firstPlaceFinishes: 2,
        secondPlaceFinishes: 2,
        gamesCompleted: 5,
      }),
      entry('d', {
        totalPoints: 200,
        firstPlaceFinishes: 2,
        secondPlaceFinishes: 1,
        gamesCompleted: 5,
      }),
    ]);
    expect(ranked.map((item) => item.userId)).toEqual(['c', 'd', 'b', 'a']);
    expect(ranked.map((item) => item.rank)).toEqual([1, 2, 3, 4]);
  });

  it('shares a rank and keeps competition ranking for the next row', () => {
    const ranked = rankTournamentEntries([
      entry('a', { totalPoints: 200 }),
      entry('b', { totalPoints: 200 }),
      entry('c', { totalPoints: 100 }),
    ]);
    expect(ranked.map((item) => item.userId)).toEqual(['a', 'b', 'c']);
    expect(ranked.map((item) => item.rank)).toEqual([1, 1, 3]);
  });

  it('encodes the standings order with the user id last', () => {
    const member = encodeTournamentMember(entry('u1', { totalPoints: 240 }));
    expect(member.endsWith('|u1')).toBe(true);
    expect(tournamentMemberUserId(member)).toBe('u1');
    const higher = encodeTournamentMember(
      entry('u2', { totalPoints: 300 })
    );
    expect(higher < member).toBe(true);
  });
});
