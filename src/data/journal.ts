// A person's own Listens: docs/api-contract.md entry 7, "Journal: my Listens".
import type { HeardSpecies } from '../lib/species';
import { supabase } from '../lib/supabase';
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

/** The newest Listens of `userId`, posted or not, newest first. Throws ReadError. */
export function myListens(userId: string, cancel?: AbortSignal): Promise<MyListen[]> {
  return read<MyListen>(cancel, (signal) =>
    supabase
      .from('mobile_detections')
      .select('id, detected_at, status, species, published, range_status, session_id')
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
