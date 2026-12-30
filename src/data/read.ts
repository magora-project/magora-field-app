// One request to the database's API: how long it may take, and what its failures mean.

/** The API's own limit on one read (`max_rows`). It cuts a longer answer off without saying so. */
export const PAGE = 1_000;
// Expo's native `fetch` never times out.
const LIMIT_MS = 15_000;

/**
 * - `unreachable`: no answer came, for example with no connection. A write may still have worked.
 * - `refused`: the server answered with an error.
 */
export type ReadProblem = 'unreachable' | 'refused';

export class ReadError extends Error {
  name = 'ReadError';
  constructor(
    readonly problem: ReadProblem,
    /** The Postgres or API error code, if the server gave one. */
    readonly code?: string,
  ) {
    super(problem === 'unreachable' ? 'The server could not be reached' : 'The server refused the request');
  }
}

export const problemOf = (error: unknown): ReadProblem => (error instanceof ReadError ? error.problem : 'refused');
export const codeOf = (error: unknown) => (error instanceof ReadError ? error.code : undefined);

type Answer<T> = { data: T | null; error: { code?: string } | null; status: number };

/** Runs one request, and gives up on it when `cancel` aborts or it takes too long. A write can answer null. */
export async function ask<T>(
  cancel: AbortSignal | undefined,
  request: (signal: AbortSignal) => PromiseLike<Answer<T>>,
): Promise<T | null> {
  if (cancel?.aborted) throw new ReadError('unreachable');
  const controller = new AbortController();
  let giveUp = () => {};
  const gaveUp = new Promise<never>((_resolve, reject) => {
    giveUp = () => {
      reject(new ReadError('unreachable'));
      controller.abort();
    };
  });
  const timer = setTimeout(giveUp, LIMIT_MS);
  cancel?.addEventListener('abort', giveUp);
  try {
    const { data, error, status } = await Promise.race([request(controller.signal), gaveUp]);
    // supabase-js gives status 0 when `fetch` itself failed.
    if (error) throw status ? new ReadError('refused', error.code) : new ReadError('unreachable');
    return data;
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener('abort', giveUp);
  }
}

/** `ask`, for rows. */
export async function read<T>(
  cancel: AbortSignal | undefined,
  request: (signal: AbortSignal) => PromiseLike<Answer<T[]>>,
): Promise<T[]> {
  const rows = await ask(cancel, request);
  if (!rows) throw new ReadError('refused');
  return rows;
}
