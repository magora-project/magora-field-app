// A person's Listener profile, which following a place needs: docs/api-contract.md entry 7.
// Nothing here logs: a handle and its account are private until the person claims it.
import { supabase } from '../lib/supabase';
import { ask, read, ReadError } from './read';

export type Listener = { id: string; handle: string };

const COLUMNS = 'id, handle';

/**
 * The account's profile, or null when it has none. Unlike the portal's getListenerByUser, a
 * failed read throws, or someone who has a handle would be asked to claim one.
 */
export async function myListener(userId: string): Promise<Listener | null> {
  const [mine = null] = await read<Listener>(undefined, (signal) =>
    supabase.from('listeners').select(COLUMNS).eq('id', userId).abortSignal(signal).retry(false),
  );
  return mine;
}

/**
 * Creates the account's profile, which makes `handle` public. `handle` must pass validateHandle.
 * Throws ReadError with code 23505 if someone has the handle or the account has a profile, 23514
 * if the server does not allow it, and 42501 if `userId` is not the one signed in.
 */
export async function claimHandle(userId: string, handle: string): Promise<Listener> {
  const mine = await ask<Listener>(undefined, (signal) =>
    supabase.from('listeners').insert({ id: userId, handle, display_name: null }).select(COLUMNS).abortSignal(signal).single(),
  );
  if (!mine) throw new ReadError('refused');
  return mine;
}

// These are the portal's rules and words (src/lib/listener.js). The table checks the same ones.
const RESERVED_HANDLES = new Set([
  'admin', 'api', 'journal', 'me', 'support', 'help', 'www', 'mail',
  'node', 'species', 'dashboard', 'register', 'about', 'donate', 'listen',
]);

/** What is wrong with a handle, or null. Lower-case and trim what was typed first, as the portal does. */
export function validateHandle(handle: string): string | null {
  if (!handle) return 'Choose a handle for your field journal.';
  if (!/^[a-z0-9_]{3,24}$/.test(handle)) return 'Use 3–24 lowercase letters, numbers, or underscores.';
  if (RESERVED_HANDLES.has(handle)) return 'That handle is reserved. Pick another one.';
  return null;
}
