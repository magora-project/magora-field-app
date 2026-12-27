import type { Session } from '@supabase/supabase-js';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';

import { supabase } from './supabase';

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

/** The signed-in session. Null when signed out, and also while the stored one is still loading. */
export function useSession(): Session | null {
  const [session, setSession] = useState<Session | null>(null);
  useEffect(() => {
    // Keep this callback synchronous: a Supabase call inside it can deadlock.
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);
  return session;
}

/** Opens sign-in on top of the current screen, which stays mounted; `next` is where to go after. */
export function requireSession(next: string): void {
  router.push({ pathname: '/sign-in', params: { next } });
}

// Only a base to parse paths against; nothing is ever sent there.
const BASE = 'http://app.invalid';
const UNSAFE = /[\\\u0000-\u001f\u007f-\u009f]/;

// Whether the router could read `pathname` as the sign-in screen: encoded, in a
// route group or with extra slashes. Throws on a bad percent-encoding.
function isSignIn(pathname: string): boolean {
  const segments = decodeURIComponent(pathname)
    .split('/')
    .filter((segment) => segment && !/^\(.*\)$/.test(segment));
  return segments.join('/').toLowerCase() === 'sign-in';
}

/** `next` can come from a deep link: returns it only if it is a path inside the app, else Today. */
export function safeNext(next: string | string[] | undefined): string {
  const fallback = '/today';
  if (typeof next !== 'string' || !next.startsWith('/') || next.startsWith('//') || UNSAFE.test(next)) return fallback;
  try {
    const { origin, pathname, search } = new URL(next, BASE);
    // Dot segments can normalise to `//host`, which reads as another site.
    if (origin !== BASE || pathname.startsWith('//') || isSignIn(pathname)) return fallback;
    return pathname + search;
  } catch {
    return fallback;
  }
}
