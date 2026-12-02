import { describe, expect, it } from 'vitest';
import type {
  SetOptions,
  TxClientLike,
  ZRangeOptions,
} from '@devvit/web/server';
import {
  H2H_COMPLETED_KEY,
  TOURNAMENT_INBOX_KEY,
  TOURNAMENT_OPEN_KEY,
  ensureTournament,
  getTournamentResponse,
  queueCompletedMatch,
  readTournament,
  recalculateTournament,
  runTournamentMaintenance,
  settleTournamentMatch,
  tournamentBoardKey,
  tournamentGameKey,
  tournamentMetaKey,
  voidTournamentGame,
  type CompletedMatch,
  type TournamentRedis,
} from './store';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const WEEK = '2026-11-30';
const DATE = '2026-11-30';

type Row = { member: string; score: number };

const fingerprint = (
  strings: Map<string, string>,
  hashes: Map<string, Map<string, string>>,
  zsets: Map<string, Map<string, number>>,
  key: string
): string =>
  JSON.stringify([
    strings.get(key),
    hashes.get(key) ? [...hashes.get(key)!] : null,
    zsets.get(key) ? [...zsets.get(key)!] : null,
  ]);

const createStore = () => {
  const strings = new Map<string, string>();
  const hashes = new Map<string, Map<string, string>>();
  const zsets = new Map<string, Map<string, number>>();
  const versions = new Map<string, number>();

  const bump = (key: string): void => {
    versions.set(key, (versions.get(key) ?? 0) + 1);
  };
  const hashOf = (key: string): Map<string, string> => {
    let value = hashes.get(key);
    if (value === undefined) {
      value = new Map();
      hashes.set(key, value);
    }
    return value;
  };
  const zsetOf = (key: string): Map<string, number> => {
    let value = zsets.get(key);
    if (value === undefined) {
      value = new Map();
      zsets.set(key, value);
    }
    return value;
  };
  const sorted = (key: string): Row[] =>
    [...zsetOf(key).entries()]
      .map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score || a.member.localeCompare(b.member));

  const zrange = (
    key: string,
    start: number | string,
    stop: number | string,
    options?: ZRangeOptions
  ): Row[] => {
    let rows = sorted(key);
    if (options?.reverse === true) rows = [...rows].reverse();
    if (options?.by === 'lex') {
      rows = [...rows].sort((a, b) => a.member.localeCompare(b.member));
      const lower =
        typeof start === 'string' && start !== '-'
          ? start.replace(/^[[(]/, '')
          : null;
      const upper =
        typeof stop === 'string' && stop !== '+'
          ? stop.replace(/^[[(]/, '')
          : null;
      if (lower !== null) rows = rows.filter((row) => row.member >= lower);
      if (upper !== null) rows = rows.filter((row) => row.member <= upper);
      if (options.limit !== undefined) {
        rows = rows.slice(
          options.limit.offset,
          options.limit.offset + options.limit.count
        );
      }
      return rows;
    }
    if (options?.by === 'score') {
      const lower = typeof start === 'number' ? start : -Infinity;
      const upper = typeof stop === 'number' ? stop : Infinity;
      rows = rows.filter((row) => row.score >= lower && row.score <= upper);
      if (options.limit !== undefined) {
        rows = rows.slice(
          options.limit.offset,
          options.limit.offset + options.limit.count
        );
      }
      return rows;
    }
    const from = typeof start === 'number' ? start : 0;
    const to = typeof stop === 'number' ? stop : rows.length - 1;
    const end = to < 0 ? rows.length + to : to;
    return rows.slice(Math.max(0, from), Math.max(0, end + 1));
  };

  const txFor = (watched: Map<string, string>): TxClientLike => {
    let commands: (() => unknown)[] = [];
    let active = false;
    let txRef: TxClientLike | null = null;
    const queue = (command: () => unknown): Promise<TxClientLike> => {
      if (!active) throw new Error('Transaction was not started');
      commands.push(command);
      if (txRef === null) throw new Error('Transaction missing');
      return Promise.resolve(txRef);
    };
    const tx: TxClientLike = Object.assign(Object.create(null), {
      multi: async (): Promise<void> => {
        commands = [];
        active = true;
      },
      exec: async (): Promise<unknown[] | null> => {
        if (!active) throw new Error('Transaction was not started');
        const conflicted = [...watched].some(
          ([key, value]) =>
            fingerprint(strings, hashes, zsets, key) !== value
        );
        const pending = commands;
        commands = [];
        active = false;
        watched.clear();
        if (conflicted) return null;
        return pending.map((command) => command());
      },
      discard: async (): Promise<void> => {
        commands = [];
        active = false;
        watched.clear();
      },
      unwatch: async (): Promise<TxClientLike> => {
        watched.clear();
        return tx;
      },
      set: (
        key: string,
        value: string,
        options?: SetOptions
      ): Promise<TxClientLike> =>
        queue(() => {
          if (options?.nx === true && strings.has(key)) return tx;
          strings.set(key, value);
          bump(key);
          return tx;
        }),
      del: (...keys: string[]): Promise<TxClientLike> =>
        queue(() => {
          for (const key of keys) {
            strings.delete(key);
            hashes.delete(key);
            zsets.delete(key);
            bump(key);
          }
          return tx;
        }),
      hSet: (
        key: string,
        values: Record<string, string>
      ): Promise<TxClientLike> =>
        queue(() => {
          const hash = hashOf(key);
          for (const [field, value] of Object.entries(values)) {
            hash.set(field, value);
          }
          bump(key);
          return tx;
        }),
      zAdd: (
        key: string,
        ...members: { member: string; score: number }[]
      ): Promise<TxClientLike> =>
        queue(() => {
          const set = zsetOf(key);
          for (const member of members) {
            set.set(member.member, member.score);
          }
          bump(key);
          return tx;
        }),
      zRem: (key: string, members: string[]): Promise<TxClientLike> =>
        queue(() => {
          const set = zsetOf(key);
          for (const member of members) set.delete(member);
          bump(key);
          return tx;
        }),
      expire: (): Promise<TxClientLike> => queue(() => tx),
    });
    txRef = tx;
    return tx;
  };

  const store: TournamentRedis = {
    get: async (key: string): Promise<string | undefined> => strings.get(key),
    set: async (
      key: string,
      value: string,
      options?: SetOptions
    ): Promise<string> => {
      if (options?.nx === true && strings.has(key)) return '';
      strings.set(key, value);
      bump(key);
      return 'OK';
    },
    del: async (...keys: string[]): Promise<void> => {
      for (const key of keys) {
        strings.delete(key);
        hashes.delete(key);
        zsets.delete(key);
        bump(key);
      }
    },
    watch: async (...keys: string[]): Promise<TxClientLike> =>
      txFor(
        new Map(
          keys.map((key) => [
            key,
            fingerprint(strings, hashes, zsets, key),
          ])
        )
      ),
    hGet: async (
      key: string,
      field: string
    ): Promise<string | undefined> => hashOf(key).get(field),
    hGetAll: async (key: string): Promise<Record<string, string>> =>
      Object.fromEntries(hashOf(key)),
    hSet: async (
      key: string,
      values: Record<string, string>
    ): Promise<number> => {
      const hash = hashOf(key);
      for (const [field, value] of Object.entries(values)) {
        hash.set(field, value);
      }
      bump(key);
      return Object.keys(values).length;
    },
    hDel: async (key: string, fields: string[]): Promise<number> => {
      const hash = hashOf(key);
      let removed = 0;
      for (const field of fields) {
        if (hash.delete(field)) removed += 1;
      }
      bump(key);
      return removed;
    },
    zAdd: async (
      key: string,
      ...members: { member: string; score: number }[]
    ): Promise<number> => {
      const set = zsetOf(key);
      for (const member of members) set.set(member.member, member.score);
      bump(key);
      return members.length;
    },
    zRem: async (key: string, members: string[]): Promise<number> => {
      const set = zsetOf(key);
      let removed = 0;
      for (const member of members) {
        if (set.delete(member)) removed += 1;
      }
      bump(key);
      return removed;
    },
    zRange: async (
      key: string,
      start: number | string,
      stop: number | string,
      options?: ZRangeOptions
    ): Promise<Row[]> => zrange(key, start, stop, options),
    expire: async (): Promise<void> => {},
  };
  return { store };
};

const player = (userId: string, score: number) => ({
  userId,
  username: userId,
  score,
  elapsedMs: 1000,
});

const match = (
  matchId: string,
  players: [ReturnType<typeof player>, ReturnType<typeof player>],
  overrides: Partial<CompletedMatch> = {}
): CompletedMatch => ({
  matchId,
  date: DATE,
  difficulty: 'easy',
  gameSeed: 'seed-easy',
  completedAt: NOW,
  players,
  ...overrides,
});

const queue = async (
  store: TournamentRedis,
  completed: CompletedMatch
): Promise<void> => {
  const tx = await store.watch('test:queue');
  await tx.multi();
  await queueCompletedMatch(tx, completed);
  await tx.exec();
};

const seedGame = async (
  store: TournamentRedis,
  date: string,
  seed: string
): Promise<void> => {
  await store.set(`games:${date}:easy`, JSON.stringify({ seed }));
};

const rowValues = async (
  store: TournamentRedis,
  id: string
): Promise<Record<string, string>> =>
  await store.hGetAll(`tour:entries:${id}`);

describe('tournament store', () => {
  it('creates one deterministic tournament per week', async () => {
    const { store } = createStore();
    const first = await ensureTournament(store, WEEK, 'easy', NOW);
    const second = await ensureTournament(store, WEEK, 'easy', NOW + 1);
    expect(second.id).toBe(first.id);
    expect(first.name).toBe(
      'Weekly Tournament · Nov 30–Dec 6, 2026 · Easy'
    );
    expect(first.startAt).toBe(Date.parse('2026-11-30T00:00:00Z'));
    expect(first.endAt).toBe(Date.parse('2026-12-07T00:00:00Z'));
    const open = await store.zRange(TOURNAMENT_OPEN_KEY, 0, -1, {
      by: 'rank',
    });
    expect(open.map((row) => row.member)).toEqual([first.id]);
  });

  it('settles a completed match once and ranks both players', async () => {
    const { store } = createStore();
    await seedGame(store, DATE, 'seed-easy');
    const completed = match('match-1', [
      player('u-a', 90),
      player('u-b', 80),
    ]);
    await queue(store, completed);
    expect(await settleTournamentMatch(store, completed.matchId, NOW)).toBe(
      'settled'
    );
    const response = await getTournamentResponse({
      store,
      difficulty: 'easy',
      weekStart: WEEK,
      viewerId: 'u-a',
      now: NOW,
    });
    if (response === null) throw new Error('tournament missing');
    expect(response.rows).toHaveLength(2);
    expect(response.rows[0]).toMatchObject({
      rank: 1,
      username: 'u-a',
      totalPoints: 100,
      gamesCompleted: 1,
      isCurrentUser: true,
    });
    expect(response.rows[1]).toMatchObject({
      rank: 2,
      username: 'u-b',
      totalPoints: 80,
      gamesCompleted: 1,
    });
    expect(response.viewer?.rank).toBe(1);

    await settleTournamentMatch(store, completed.matchId, NOW + 1);
    const rows = await rowValues(store, 'wt-2026-11-30-easy');
    expect(Object.keys(rows)).toHaveLength(2);
  });

  it('replaces only a player\'s best result for the day', async () => {
    const { store } = createStore();
    await seedGame(store, DATE, 'seed-easy');
    const first = match('match-1', [
      player('u-a', 80),
      player('u-b', 90),
    ]);
    await queue(store, first);
    await settleTournamentMatch(store, first.matchId, NOW);

    const second = match(
      'match-2',
      [player('u-a', 95), player('u-c', 70)],
      { completedAt: NOW + 60_000 }
    );
    await queue(store, second);
    await settleTournamentMatch(store, second.matchId, NOW + 60_000);

    const response = await getTournamentResponse({
      store,
      difficulty: 'easy',
      weekStart: WEEK,
      viewerId: 'u-a',
      now: NOW + 60_000,
    });
    if (response === null) throw new Error('tournament missing');
    expect(response.rows.map((row) => row.username)).toEqual([
      'u-a',
      'u-b',
      'u-c',
    ]);
    expect(response.rows.map((row) => row.rank)).toEqual([1, 2, 3]);
    expect(response.rows[0]?.totalPoints).toBe(100);
    expect(response.rows[0]?.gamesCompleted).toBe(1);
    expect(response.rows[1]?.totalPoints).toBe(80);
  });

  it('excludes a completion at or after the end boundary', async () => {
    const { store } = createStore();
    await ensureTournament(store, WEEK, 'easy', NOW);
    await seedGame(store, DATE, 'seed-easy');
    const endAt = Date.parse('2026-12-07T00:00:00Z');
    const late = match(
      'late',
      [player('u-a', 100), player('u-b', 90)],
      { completedAt: endAt }
    );
    await queue(store, late);
    expect(await settleTournamentMatch(store, late.matchId, endAt)).toBe(
      'skipped'
    );
    const response = await getTournamentResponse({
      store,
      difficulty: 'easy',
      weekStart: WEEK,
      viewerId: 'u-a',
      now: endAt,
    });
    expect(response?.rows).toEqual([]);
  });

  it('closes an ended week and archives the final board', async () => {
    const { store } = createStore();
    const previous = '2026-11-23';
    const previousEnd = Date.parse('2026-11-30T00:00:00Z');
    await seedGame(store, previous, 'seed-previous');
    await ensureTournament(store, previous, 'easy', NOW);
    const completed = match(
      'previous-match',
      [player('u-a', 88), player('u-b', 70)],
      {
        date: previous,
        gameSeed: 'seed-previous',
        completedAt: previousEnd - 1000,
      }
    );
    await queue(store, completed);
    await settleTournamentMatch(store, completed.matchId, previousEnd - 1000);

    const result = await runTournamentMaintenance(
      store,
      previousEnd + 5 * 60 * 1000 + 1
    );
    expect(result.closed).toBe(1);
    const archived = await readTournament(
      store,
      'wt-2026-11-23-easy'
    );
    expect(archived?.status).toBe('closed');
    const response = await getTournamentResponse({
      store,
      difficulty: 'easy',
      weekStart: previous,
      viewerId: 'u-a',
      now: previousEnd + 5 * 60 * 1000 + 1,
    });
    expect(response?.tournament.phase).toBe('final');
    expect(response?.rows[0]?.username).toBe('u-a');
    expect(response?.history[0]?.winners[0]?.username).toBe('u-a');
  });

  it('recovers a completed match that never reached the inbox', async () => {
    const { store } = createStore();
    await seedGame(store, DATE, 'seed-easy');
    const completed = match('recovered', [
      player('u-a', 90),
      player('u-b', 80),
    ]);
    await queue(store, completed);
    await store.zRem(TOURNAMENT_INBOX_KEY, [completed.matchId]);

    const result = await runTournamentMaintenance(store, NOW);
    expect(result.queued).toBe(1);
    const response = await getTournamentResponse({
      store,
      difficulty: 'easy',
      weekStart: WEEK,
      viewerId: 'u-a',
      now: NOW,
    });
    expect(response?.rows[0]?.username).toBe('u-a');
    const queued = await store.zRange(TOURNAMENT_INBOX_KEY, 0, -1, {
      by: 'rank',
    });
    expect(queued).toEqual([]);
    const completedMatches = await store.zRange(
      H2H_COMPLETED_KEY,
      0,
      -1,
      { by: 'rank' }
    );
    expect(completedMatches.map((row) => row.member)).toEqual([
      completed.matchId,
    ]);
  });

  it('returns the top ten plus a pinned viewer outside them', async () => {
    const { store } = createStore();
    await ensureTournament(store, WEEK, 'easy', NOW);
    await seedGame(store, DATE, 'seed-easy');
    const rows: Record<string, string> = {};
    for (let index = 1; index <= 11; index += 1) {
      rows[`u-${index}`] = JSON.stringify({
        tournamentId: 'wt-2026-11-30-easy',
        gameId: DATE,
        difficulty: 'easy',
        userId: `u-${index}`,
        username: `player-${index}`,
        matchId: `match-${index}`,
        score: 100 - index,
        completedAt: NOW + index,
        gameSeed: 'seed-easy',
        finishingPosition: 0,
        pointsAwarded: 0,
        updatedAt: NOW,
      });
    }
    await store.hSet(
      tournamentGameKey('wt-2026-11-30-easy', DATE),
      rows
    );
    await recalculateTournament(
      store,
      'wt-2026-11-30-easy',
      NOW + 1000
    );
    const response = await getTournamentResponse({
      store,
      difficulty: 'easy',
      weekStart: WEEK,
      viewerId: 'u-11',
      now: NOW + 1000,
    });
    expect(response?.rows).toHaveLength(10);
    expect(response?.viewer).toMatchObject({
      rank: 11,
      username: 'player-11',
      totalPoints: 25,
      gamesCompleted: 1,
    });
  });

  it('drops rows from a replaced puzzle seed on recalculation', async () => {
    const { store } = createStore();
    await seedGame(store, DATE, 'seed-easy');
    const completed = match('replaced', [
      player('u-a', 90),
      player('u-b', 80),
    ]);
    await queue(store, completed);
    await settleTournamentMatch(store, completed.matchId, NOW);

    await seedGame(store, DATE, 'seed-replacement');
    expect(
      await recalculateTournament(
        store,
        'wt-2026-11-30-easy',
        NOW + 1000
      )
    ).toBe(true);
    const rows = await store.hGetAll(
      tournamentGameKey('wt-2026-11-30-easy', DATE)
    );
    expect(Object.keys(rows)).toHaveLength(0);
    const entries = await store.hGetAll(
      tournamentBoardKey('wt-2026-11-30-easy')
    );
    expect(Object.keys(entries)).toHaveLength(0);
    expect(
      await store.get(tournamentMetaKey('wt-2026-11-30-easy'))
    ).not.toBeUndefined();
  });

  it('voids an open day after a puzzle replacement', async () => {
    const { store } = createStore();
    await seedGame(store, DATE, 'seed-easy');
    const completed = match('voided', [
      player('u-a', 90),
      player('u-b', 80),
    ]);
    await queue(store, completed);
    await settleTournamentMatch(store, completed.matchId, NOW);

    await seedGame(store, DATE, 'seed-replacement');
    expect(
      await voidTournamentGame(store, DATE, 'easy', NOW + 1000)
    ).toBe(true);
    const rows = await store.hGetAll(
      tournamentGameKey('wt-2026-11-30-easy', DATE)
    );
    expect(Object.keys(rows)).toHaveLength(0);
  });
});
