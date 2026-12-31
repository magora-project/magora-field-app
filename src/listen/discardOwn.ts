// Discarding one of a person's own Listens, and what is known of it after: one set of rules, for
// the Journal and the Listen tab. Nothing here logs: they are private.
import { discardPrivate, type MyListen, myListen } from '../data/journal';
import { discardListen, ListenError } from '../data/listen';
import { accountNow } from '../lib/auth';

/** Why nothing was sent, so nothing was changed. */
export type AccountProblem = 'signed-out' | 'wrong-account' | 'session-unread';

/**
 * What is known after a discard that failed.
 * - `not-discarded`: it is still there.
 * - `still-there`: it was when Magora looked, but the delete got no answer, so it can still work.
 * - `unknown`: nothing.
 */
export type DiscardProblem = 'not-discarded' | 'still-there' | 'unknown';

/**
 * - `deleted`: by this.
 * - `gone`: it is not in the account, for example after an earlier discard whose answer was lost.
 * - `posted`: so it was not discarded.
 */
export type Discarded = 'deleted' | 'gone' | 'posted' | AccountProblem | DiscardProblem;

/** Why nothing may be sent for `viewer`, or null if they are still signed in. */
export async function accountProblem(viewer: string): Promise<AccountProblem | null> {
  const account = await accountNow().catch(() => undefined);
  if (account === undefined) return 'session-unread';
  if (account === viewer) return null;
  return account ? 'wrong-account' : 'signed-out';
}

/** What the server has of a Listen of `viewer`: null if it is gone, undefined if that cannot be told. */
async function lookUp(viewer: string, id: string): Promise<MyListen | null | undefined> {
  // Before too: another account can have been there for the delete, and gone again after this.
  if (await accountProblem(viewer)) return undefined;
  const row = await myListen(viewer, id).catch(() => undefined);
  // To anyone else the server also answers with no row.
  return row === null && (await accountProblem(viewer)) ? undefined : row;
}

/**
 * Deletes a Listen of `viewer`, and says what came of it. Never rejects. A posted one stays, unless
 * `evenPosted`: only for a person who was told that it may be public, and takes it back.
 */
export async function discardOwn(viewer: string, id: string, { evenPosted = false } = {}): Promise<Discarded> {
  const problem = await accountProblem(viewer);
  if (problem) return problem;
  try {
    await (evenPosted ? discardListen(id) : discardPrivate(viewer, id));
    return 'deleted';
  } catch (error) {
    const code = error instanceof ListenError ? error.code : null;
    // Before it was sent.
    if (code === 'signed-out') return code;
    const row = await lookUp(viewer, id);
    if (row === undefined) return 'unknown';
    if (row === null) return 'gone';
    if (row.published && !evenPosted) return 'posted';
    return code === 'not-found' ? 'not-discarded' : 'still-there';
  }
}
