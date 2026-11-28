import type {
  SetOptions,
  TxClientLike,
  ZRangeOptions,
} from '@devvit/web/server';
import type { CorpusRedis } from './store';

type Command = () => unknown;
type BeforeExec = (watched: readonly string[]) => void | Promise<void>;

export type MemoryRedis = CorpusRedis & {
  advance: (milliseconds: number) => void;
  onBeforeExec: BeforeExec | undefined;
  writtenKeys: string[];
};

const compareMembers = (
  [leftMember, leftScore]: [string, number],
  [rightMember, rightScore]: [string, number]
): number =>
  leftScore - rightScore ||
  (leftMember < rightMember ? -1 : leftMember > rightMember ? 1 : 0);

export const createMemoryRedis = (
  initialNow: number = 1_700_000_000_000
): MemoryRedis => {
  let now = initialNow;
  const values = new Map<string, string>();
  const expirations = new Map<string, number>();
  const zsets = new Map<string, Map<string, number>>();
  const versions = new Map<string, number>();
  const writtenKeys: string[] = [];

  const touch = (key: string): void => {
    versions.set(key, (versions.get(key) ?? 0) + 1);
  };

  const purge = (key: string): void => {
    const expiresAt = expirations.get(key);
    if (expiresAt === undefined || expiresAt > now) return;
    values.delete(key);
    expirations.delete(key);
    touch(key);
  };

  const read = (key: string): string | undefined => {
    purge(key);
    return values.get(key);
  };

  const write = (key: string, value: string, expiresAt?: number): void => {
    values.set(key, value);
    writtenKeys.push(key);
    if (expiresAt === undefined) expirations.delete(key);
    else expirations.set(key, expiresAt);
    touch(key);
  };

  const remove = (...keys: string[]): number => {
    let removed = 0;
    for (const key of keys) {
      if (!values.has(key) && !zsets.has(key)) continue;
      values.delete(key);
      expirations.delete(key);
      zsets.delete(key);
      touch(key);
      removed += 1;
    }
    return removed;
  };

  const zrange = (
    key: string,
    start: number,
    stop: number,
    options?: ZRangeOptions
  ) => {
    if (options !== undefined && options.by !== 'rank') {
      throw new Error('The test mock only supports rank ranges');
    }
    const rows = [...(zsets.get(key) ?? [])]
      .sort(compareMembers)
      .map(([member, score]) => ({ member, score }));
    const from = start < 0 ? rows.length + start : start;
    const to = stop < 0 ? rows.length + stop : stop;
    return rows.slice(Math.max(0, from), Math.max(0, to + 1));
  };

  const transaction = (
    watched: Map<string, number>,
    getBeforeExec: () => BeforeExec | undefined
  ): TxClientLike => {
    let commands: Command[] = [];
    let inTransaction = false;
    const queue = <T, R>(command: () => T, result: R): Promise<R> => {
      if (!inTransaction) throw new Error('Transaction was not started');
      commands.push(command);
      return Promise.resolve(result);
    };
    const tx: TxClientLike = Object.assign(Object.create(null), {
      multi: async (): Promise<void> => {
        commands = [];
        inTransaction = true;
      },
      exec: async (): Promise<unknown[] | null> => {
        if (!inTransaction) throw new Error('Transaction was not started');
        await getBeforeExec()?.([...watched.keys()]);
        const conflicted = [...watched].some(
          ([key, version]) => (versions.get(key) ?? 0) !== version
        );
        const pending = commands;
        commands = [];
        inTransaction = false;
        watched.clear();
        if (conflicted) return null;
        return pending.map((command) => command());
      },
      discard: async (): Promise<void> => {
        commands = [];
        inTransaction = false;
        watched.clear();
      },
      unwatch: async (): Promise<TxClientLike> => {
        watched.clear();
        return tx;
      },
      set: (key: string, value: string): Promise<string> =>
        queue(() => write(key, value), 'OK'),
      del: (...keys: string[]): Promise<number> =>
        queue(() => remove(...keys), 0),
      mSet: (entries: Record<string, string>): Promise<void> =>
        queue(() => {
          for (const [key, value] of Object.entries(entries)) {
            write(key, value);
          }
        }, undefined),
      zAdd: (
        key: string,
        ...members: { member: string; score: number }[]
      ): Promise<number> =>
        queue(() => {
          const set = zsets.get(key) ?? new Map<string, number>();
          zsets.set(key, set);
          let added = 0;
          for (const { member, score } of members) {
            if (!set.has(member)) added += 1;
            set.set(member, score);
          }
          if (members.length > 0) touch(key);
          return added;
        }, 0),
      zRem: (key: string, members: string[]): Promise<number> =>
        queue(() => {
          const set = zsets.get(key);
          let removed = 0;
          for (const member of members) {
            if (set?.delete(member)) removed += 1;
          }
          if (removed > 0) touch(key);
          return removed;
        }, 0),
    });
    return tx;
  };

  const redis: MemoryRedis = Object.assign(Object.create(null), {
    get: async (key: string): Promise<string | undefined> => read(key),
    set: async (
      key: string,
      value: string,
      options?: SetOptions
    ): Promise<'OK' | null> => {
      if (options?.nx && read(key) !== undefined) return null;
      write(key, value, options?.expiration?.getTime());
      return 'OK';
    },
    del: async (...keys: string[]): Promise<number> => remove(...keys),
    mGet: async (keys: string[]): Promise<(string | null)[]> =>
      keys.map((key) => read(key) ?? null),
    mSet: async (entries: Record<string, string>): Promise<void> => {
      for (const [key, value] of Object.entries(entries)) {
        write(key, value);
      }
    },
    watch: async (...keys: string[]): Promise<TxClientLike> =>
      transaction(
        new Map(keys.map((key) => [key, versions.get(key) ?? 0])),
        () => redis.onBeforeExec
      ),
    zAdd: async (
      key: string,
      ...members: { member: string; score: number }[]
    ): Promise<number> => {
      const set = zsets.get(key) ?? new Map<string, number>();
      zsets.set(key, set);
      let added = 0;
      for (const { member, score } of members) {
        if (!set.has(member)) added += 1;
        set.set(member, score);
      }
      if (members.length > 0) touch(key);
      return added;
    },
    zRem: async (key: string, members: string[]): Promise<number> => {
      const set = zsets.get(key);
      let removed = 0;
      for (const member of members) {
        if (set?.delete(member)) removed += 1;
      }
      if (removed > 0) touch(key);
      return removed;
    },
    zRange: async (
      key: string,
      start: number,
      stop: number,
      options?: ZRangeOptions
    ) => zrange(key, start, stop, options),
    zCard: async (key: string): Promise<number> => zsets.get(key)?.size ?? 0,
    advance: (milliseconds: number): void => {
      now += milliseconds;
    },
    onBeforeExec: undefined,
    writtenKeys,
  });
  return redis;
};
