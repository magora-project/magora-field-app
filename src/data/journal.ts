// A person's own Listens: docs/api-contract.md entry 7, "Journal: my Listens".
import type { HeardSpecies } from '../lib/species';
import { supabase } from '../lib/supabase';
import { assertChanged, CALL_LIMIT_MS, requireOwnSession, within } from './listen';
import { read } from './read';

/** As the portal's journal page. A read that gives this many may be cut off. */
export const JOURNAL_LIMIT = 100;

/** Not where it was, nor its notes: the tab does not show them, so it does not read them. */
export type MyListen = {
  id: string;
  detected_at: string;
  status: 'pending' | 'processing' | 'complete' | 'failed';
  /** Everything the worker heard. Null until it is done. */
  species: HeardSpecies[] | null;
  published: boolean;
  /** `quarantined`: its clearest sound is unlikely for the area, so the server keeps it off the map even when posted. */
  range_status: 'unchecked' | 'plausible' | 'quarantined';
  /** The portal outing it belongs to. That is posted as a whole, and then `published` stays false here. */
  session_id: string | null;
};

const COLUMNS = 'id, detected_at, status, species, published, range_status, session_id';

/** The newest Listens of `userId`, posted or not, newest first. Throws ReadError. */
export function myListens(userId: string, cancel?: AbortSignal): Promise<MyListen[]> {
  return read<MyListen>(cancel, (signal) =>
    supabase
      .from('mobile_detections')
      .select(COLUMNS)
      // The server gives only the caller's own. This also gives none if that is another account by now.
      .eq('user_id', userId)
      .order('detected_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(JOURNAL_LIMIT)
      .abortSignal(signal)
      .retry(false)
      .overrideTypes<MyListen[], { merge: false }>(),
  );
}

/**
 * One Listen of `userId`, or null if no row came back. That means that it is not there only if
 * `userId` is still signed in: to anyone else the server also gives none. Throws ReadError.
 */
export async function myListen(userId: string, id: string, cancel?: AbortSignal): Promise<MyListen | null> {
  const rows = await read<MyListen>(cancel, (signal) =>
    supabase
      .from('mobile_detections')
      .select(COLUMNS)
      .eq('id', id)
      .eq('user_id', userId)
      .abortSignal(signal)
      .retry(false)
      .overrideTypes<MyListen[], { merge: false }>(),
  );
  return rows[0] ?? null;
}

/**
 * Deletes a Listen of `userId` that is not posted and is not from a portal outing. The server
 * checks that, so it is safe to call from a list that is out of date. Resolves only if it was
 * deleted. `not-found` does not mean that it is gone: it can be posted, or not this account's.
 */
export async function discardPrivate(userId: string, id: string): Promise<void> {
  await within(CALL_LIMIT_MS, async (signal) => {
    await requireOwnSession();
    assertChanged(
      await supabase
        .from('mobile_detections')
        .delete()
        .eq('id', id)
        .eq('user_id', userId)
        .eq('published', false)
        .is('session_id', null)
        .select('id')
        .abortSignal(signal),
    );
  });
}
