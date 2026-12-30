import type { Session } from '@supabase/supabase-js';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { isUuid } from './ids';
import { settleWithin } from './settleWithin';
import { supabase } from './supabase';

const SESSION_LIMIT_MS = 15_000;

export async function sendCode(email: string): Promise<void> {
  const { error } = await supabase.auth.signInWithOtp({ email });
  if (error) throw error;
}

export async function verifyCode(email: string, token: string): Promise<Session> {
  const { data, error } = await supabase.auth.verifyOtp({ email, token, type: 'email' });
  if (error) throw error;
  if (!data.session) throw new Error('verifyOtp returned no session');
  return data.session;
}

/**
 * The signed-in session. Null when signed out, but also while the stored one is
 * loading, and offline once its access token has expired. So null alone does not
 * mean signed out.
 */
export function useSession(): Session | null {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    // Keep this callback synchronous: a Supabase call inside it can deadlock.
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);
  return session;
}

/** The signed-in account, or null when signed out. Rejects when that cannot be told, for example offline. */
export async function accountNow(): Promise<string | null> {
  const { data, error } = await settleWithin(SESSION_LIMIT_MS, supabase.auth.getSession());
  if (error) throw error;
  return data.session?.user.id ?? null;
}

/**
 * Opens sign-in on top of the current screen, which stays mounted. `next` is the
 * screen to go to after (see SCREENS). The router decodes it twice, so its query
 * cannot carry percent-encoded values.
 */
export function requireSession(next: string): void {
  router.push({ pathname: '/sign-in', params: { next } });
}

// Only a base to parse paths against; nothing is ever sent there.
const BASE = 'http://app.invalid';
// The screens sign-in may go on to. Add a new one here, or it falls back to Today.
const SCREENS = ['/today', '/map', '/listen', '/places', '/journal'];
// A place, by a whole id and nothing else. Its query is dropped: the screen has none.
const PLACE = /^\/place\/([^/]+)$/;

/** `next` can come from a deep link: returns it only if it is one of the app's screens, else Today. */
export function safeNext(next: string | string[] | undefined): string {
  if (typeof next === 'string' && next.startsWith('/')) {
    try {
      const { origin, pathname, search } = new URL(next, BASE);
      if (origin !== BASE) return '/today';
      if (SCREENS.includes(pathname)) return pathname + search;
      if (isUuid(pathname.match(PLACE)?.[1])) return pathname;
    } catch {
      // Not a path: go to Today.
    }
  }
  return '/today';
}
