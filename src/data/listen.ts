// The Listen loop's calls to the backend: docs/api-contract.md entries 2 to 6.
// Nothing here logs: a Listen's location, audio path and token are private.
import type { Session } from '@supabase/supabase-js';
import { uuid } from 'expo';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { getConfig } from '../lib/config';
import { type HeardSpecies, isHiddenSpecies, MIN_CONFIDENCE } from '../lib/species';
import { supabase } from '../lib/supabase';

const BUCKET = 'temp-audio';
const MIME = { m4a: 'audio/mp4', webm: 'audio/webm' };
// Expo's native `fetch` never times out, so a dropped connection would hang.
const READ_LIMIT_MS = 10_000;
export const CALL_LIMIT_MS = 30_000;
// Long: a five-minute take over a weak signal.
const UPLOAD_LIMIT_MS = 300_000;

export type AudioExt = keyof typeof MIME;

/** `tz_offset` is `new Date().getTimezoneOffset()` where the take was recorded. */
export type DeviceInfo = { tz_offset: number; [key: string]: unknown };

export type NewListen = {
  id: string;
  /** The account that recorded it. */
  userId: string;
  lat: number;
  lon: number;
  audioPath: string;
  /** ISO timestamp with a time zone, as `toISOString()` gives. */
  detectedAt: string;
  deviceInfo: DeviceInfo;
};

export type Take = Omit<NewListen, 'audioPath'> & { uri: string; ext: AudioExt };

/** `species` is everything the worker heard: filter by MIN_CONFIDENCE and isHiddenSpecies before showing it. */
export type PollResult = { status: 'complete' | 'failed' | 'timeout'; species?: HeardSpecies[] };

/**
 * - `signed-out`: there is no session. Sign in, then call again.
 * - `wrong-account`: another account recorded this take, so this one may not send it.
 * - `no-audio`: the recording is empty or gone, so a retry cannot help.
 * - `no-answer`: the server took too long. The call may have worked; it is safe to repeat.
 * - `not-found`: the signed-in account has no such Listen, so nothing changed. After
 *   a discard whose reply was lost, a second discard gives this too.
 */
export type ListenErrorCode = 'signed-out' | 'wrong-account' | 'no-audio' | 'no-answer' | 'not-found';

export class ListenError extends Error {
  name = 'ListenError';
  constructor(
    readonly code: ListenErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export function newListenId(): string {
  return uuid.v4();
}

/** Runs `request`, and throws `no-answer` if it has not finished after `ms`. */
export async function within<T>(ms: number, request: (signal: AbortSignal) => PromiseLike<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new ListenError('no-answer', 'The server took too long to answer'));
      controller.abort();
    }, ms);
  });
  try {
    return await Promise.race([request(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

export async function requireOwnSession(): Promise<Session> {
  const { data, error } = await supabase.auth.getSession();
  // For example offline with an expired token: the person is still signed in.
  if (error) throw error;
  if (!data.session) throw new ListenError('signed-out', 'Sign in to continue');
  return data.session;
}

async function audioForm(filename: string, uri: string, ext: AudioExt): Promise<FormData> {
  const form = new FormData();
  let size: number;
  if (Platform.OS === 'web') {
    // A `blob:` URL that is no longer there rejects.
    const recorded = await fetch(uri).then(
      (res) => (res.ok ? res.blob() : new Blob()),
      () => new Blob(),
    );
    size = recorded.size;
    form.append('file', new Blob([recorded], { type: MIME[ext] }), filename);
  } else {
    // Not React Native's `{ uri }` part: Expo's `fetch` throws on one.
    const file = new File(uri);
    size = file.exists ? file.size : 0;
    form.append('file', file);
  }
  if (!size) throw new ListenError('no-audio', 'The recording is empty or missing');
  form.append('bucket', BUCKET);
  form.append('filename', filename);
  return form;
}

/**
 * Uploads a recording to the signed-in account's folder and returns its path. A
 * repeat with the same id overwrites it. With `userId`, any other account is
 * refused; the check and the upload use one session, so an account switch cannot
 * fall between them.
 */
export function uploadAudio(id: string, uri: string, ext: AudioExt, userId?: string): Promise<string> {
  return within(UPLOAD_LIMIT_MS, (signal) => upload(signal, id, uri, ext, userId));
}

async function upload(signal: AbortSignal, id: string, uri: string, ext: AudioExt, userId?: string): Promise<string> {
  const session = await requireOwnSession();
  if (userId !== undefined && session.user.id !== userId) {
    throw new ListenError('wrong-account', 'This Listen was recorded with another account');
  }
  const body = await audioForm(`${id}.${ext}`, uri, ext);
  const res = await fetch(`${getConfig().supabaseUrl}/functions/v1/storage-upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.access_token}` },
    body,
    signal,
  });
  const answer = (await res.json().catch(() => null)) as { path?: string; error?: string } | null;
  if (!res.ok || !answer?.path) throw new Error(answer?.error ?? `Upload failed (${res.status})`);
  return answer.path;
}

/** Makes the pending Listen. A repeat with the same id leaves the first row as it is. */
export function createListen(input: NewListen): Promise<void> {
  return within(CALL_LIMIT_MS, (signal) => insertListen(signal, input));
}

async function insertListen(signal: AbortSignal, input: NewListen): Promise<void> {
  const { error, status } = await supabase
    .from('mobile_detections')
    .insert({
      id: input.id,
      user_id: input.userId,
      lat: input.lat,
      lon: input.lon,
      status: 'pending',
      published: false,
      audio_path: input.audioPath,
      detected_at: input.detectedAt,
      device_info: input.deviceInfo,
      synced_at: new Date().toISOString(),
    })
    .abortSignal(signal);
  // supabase-js reports a 404 with an empty body as a success.
  if (!error && status !== 201) throw new Error(`The Listen was not saved (${status})`);
  if (!error) return;
  if (error.code !== '23505') throw error;
  // A unique violation. It is a retry only if this account already has the row:
  // the id could also be someone else's, or the clash be on another column.
  const existing = await supabase
    .from('mobile_detections')
    .select('id')
    .eq('id', input.id)
    .eq('user_id', input.userId)
    .abortSignal(signal)
    .maybeSingle();
  if (existing.error) throw existing.error;
  if (!existing.data) throw error;
}

/**
 * Sends a take: the audio, then its row, so no row exists without audio. Safe to
 * call again with the same take after any failure, or after success.
 */
export async function sendListen(take: Take, deps = { uploadAudio, createListen }): Promise<void> {
  const { uri, ext, ...listen } = take;
  const audioPath = await deps.uploadAudio(take.id, uri, ext, take.userId);
  await deps.createListen({ ...listen, audioPath });
}

/**
 * Waits for the Listen's result. A read that fails is tried again, so only the
 * worker's own `failed` gives `failed`; anything else ends in `timeout`.
 */
export async function pollListen(
  id: string,
  { timeoutMs = 180_000, everyMs = 3_000 }: { timeoutMs?: number; everyMs?: number } = {},
): Promise<PollResult> {
  // Not Date.now(): a clock correction must not stretch the wait.
  const deadline = performance.now() + timeoutMs;
  const left = () => deadline - performance.now();
  while (left() > 0) {
    const read = await within(Math.min(left(), READ_LIMIT_MS), (signal) =>
      supabase.from('mobile_detections').select('status, species').eq('id', id).abortSignal(signal).retry(false).maybeSingle(),
    ).catch(() => undefined);
    const row = read?.data;
    if (row?.status === 'complete') return { status: 'complete', species: row.species ?? [] };
    if (row?.status === 'failed') return { status: 'failed' };
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, Math.min(everyMs, left()))));
  }
  return { status: 'timeout' };
}

// Row level security drops an update or delete of a row that is not the caller's
// without an error, so both ask for the changed row back and check that it came.
export function assertChanged({ data, error }: { data: unknown[] | null; error: Error | null }): void {
  if (error) throw error;
  if (!data?.length) throw new ListenError('not-found', 'This Listen is not on this account');
}

/** Posts the Listen to the public map. Resolves only if it was posted. */
export async function publishListen(id: string): Promise<void> {
  await within(CALL_LIMIT_MS, async (signal) => {
    await requireOwnSession();
    assertChanged(
      await supabase.from('mobile_detections').update({ published: true }).eq('id', id).select('id').abortSignal(signal),
    );
  });
}

/** Deletes the Listen. Resolves only if it was deleted. */
export async function discardListen(id: string): Promise<void> {
  await within(CALL_LIMIT_MS, async (signal) => {
    await requireOwnSession();
    assertChanged(await supabase.from('mobile_detections').delete().eq('id', id).select('id').abortSignal(signal));
  });
}

async function requestInsight(id: string, signal: AbortSignal): Promise<string | null> {
  const { data: auth } = await supabase.auth.getSession();
  if (!auth.session) return null;
  const { data: row } = await supabase
    .from('mobile_detections')
    .select('species, lat, lon, detected_at, device_info, habitat_type, canopy_cover, water_present, disturbance_level')
    .eq('id', id)
    .abortSignal(signal)
    .maybeSingle();
  if (!row) return null;
  const { species, device_info, ...fields } = row;
  const res = await fetch(`${getConfig().portalOrigin}/api/insight`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.session.access_token}` },
    // The token is for the portal alone, so never follow it elsewhere.
    redirect: 'error',
    signal,
    body: JSON.stringify({
      kind: 'mobile_detection',
      id,
      ...fields,
      species: ((species ?? []) as HeardSpecies[]).filter(
        (heard) => heard.confidence >= MIN_CONFIDENCE && !isHiddenSpecies(heard.common_name),
      ),
      tz_offset: device_info?.tz_offset ?? new Date().getTimezoneOffset(),
    }),
  });
  if (res.status !== 200) return null;
  const { insight } = (await res.json()) as { insight?: unknown };
  return typeof insight === 'string' ? insight : null;
}

/**
 * The insight for one of the signed-in user's own Listens, or null if there is
 * none to show. Never throws. A refusal says nothing about the session: the
 * portal answers 401 during an Auth outage too, so do not sign anyone out on it.
 */
export async function fetchInsight(id: string): Promise<string | null> {
  return within(CALL_LIMIT_MS, (signal) => requestInsight(id, signal)).catch(() => null);
}
