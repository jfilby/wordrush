// Names give each game a character without announcing a theme. Words are
// picked from fixed lists, then claimed so no two posts share a name.

const adjectives = [
  'Amber', 'Bashful', 'Brazen', 'Candid', 'Dapper', 'Diligent',
  'Farsighted', 'Feral', 'Gilded', 'Grim', 'Hasty', 'Iridescent',
  'Jovial', 'Keen', 'Lilac', 'Lucky', 'Merry', 'Nimble',
  'Patient', 'Quiet', 'Restless', 'Sable', 'Spry', 'Velvet',
  'Wistful', 'Wry',
] as const;

const roles = [
  'Archivist', 'Baker', 'Cartographer', 'Cobbler', 'Courier',
  'Duelist', 'Falconer', 'Gardener', 'Hermit', 'Illusionist',
  'Jester', 'Keeper', 'Locksmith', 'Mariner', 'Notary',
  'Orator', 'Pilot', 'Quartermaster', 'Raconteur', 'Scholar',
  'Tinkerer', 'Wanderer', 'Watcher', 'Yogi',
] as const;

const NAMES_KEY = 'reddword:names';
const PLAIN_ATTEMPTS = 10;
const MAX_ATTEMPTS = 16;

export type NameClaims = {
  hSetNX: (key: string, field: string, value: string) => Promise<number>;
};

export type NameDeps = {
  claims: NameClaims;
  random?: () => number;
};

const pick = <T>(words: readonly T[], random: () => number): T => {
  const word = words[Math.floor(random() * words.length)];
  if (word === undefined) throw new Error('Name word list is empty');
  return word;
};

export const candidateName = (random: () => number): string =>
  `The ${pick(adjectives, random)} ${pick(roles, random)}`;

const code = (random: () => number): string =>
  Math.floor(random() * 36 ** 3)
    .toString(36)
    .toUpperCase()
    .padStart(3, '0');

const claim = async (deps: NameDeps, name: string): Promise<boolean> =>
  (await deps.claims.hSetNX(NAMES_KEY, name.toLowerCase(), '1')) === 1;

/** Returns a name this process has claimed, retrying on collisions. */
export const uniqueName = async (deps: NameDeps): Promise<string> => {
  const random = deps.random ?? Math.random;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const base = candidateName(random);
    const name = attempt < PLAIN_ATTEMPTS ? base : `${base} ${code(random)}`;
    if (await claim(deps, name)) return name;
  }

  throw new Error('Could not claim a unique game name');
};

/** Claims a chosen name, adding a code if it is already taken. */
export const claimName = async (
  deps: NameDeps,
  chosen: string
): Promise<string> => {
  const random = deps.random ?? Math.random;
  const base = chosen.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (base === '') throw new Error('Game name cannot be empty');

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const name = attempt === 0 ? base : `${base} ${code(random)}`;
    if (await claim(deps, name)) return name;
  }

  throw new Error('Could not claim a unique game name');
};
