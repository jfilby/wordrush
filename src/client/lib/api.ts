/**
 * Adds the browser's IANA timezone to every API request. Streaks use it to
 * decide when the player's calendar day starts.
 */
export const browserTimeZone = (): string | undefined => {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone !== '' ? zone : undefined;
  } catch {
    return undefined;
  }
};

export const apiFetch = (
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> => {
  const headers = new Headers(init?.headers);
  const zone = browserTimeZone();
  if (zone !== undefined) headers.set('x-timezone', zone);
  return fetch(input, { ...init, headers });
};
