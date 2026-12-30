// The Today feed: docs/api-contract.md entry 7. Signed out, it needs no account.
import { WORLD } from '../lib/geo';
import { isHiddenSpecies, voicesOf } from '../lib/species';
import { supabase } from '../lib/supabase';
import { LISTEN_LIMIT, recentPublicListens, recentPublicSessions } from './map';
import { type Heard, nameOf, shown } from './place';
import { problemOf, read, ReadError, type ReadProblem } from './read';

const DAYS = 7;
const LIMIT = 50;
// How many places one address names: with all of someone's, it could be too long to send.
const PLACES_AT_ONCE = 100;

/** `key` is unique in a feed, and `at` is when it was heard. */
export type FeedItem = { key: string; at: string } & (
  | { kind: 'heard'; species: string; placeId: string; placeName: string }
  /** A posted Listen, from the app or the portal. `voices`: the surest first, never empty. */
  | { kind: 'listen'; spots: number; voices: string[]; handle: string | null }
);

export type Feed = {
  /** Newest first. */
  items: FeedItem[];
  /** There is never a next page. */
  end: true;
  /** The list was cut off at a limit, so there may be older ones than these. */
  mayMiss: boolean;
  /** Why one of the two public sources could not be read. The items are then of the other alone. */
  missing: ReadProblem | null;
};

const byNewest = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);

type Voice = Heard & { node_id: string; detected_at: string; nodes: { name: string } };

async function followedFeed(userId: string, cancel?: AbortSignal): Promise<Feed> {
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  // By id: a follow added during the read moves later ones on, and the last one of a part into the next.
  const voices = new Map<string, Voice>();
  let mayMiss = false;
  for (let from = 0; ; from += PLACES_AT_ONCE) {
    const follows = await read<{ node_id: string }>(cancel, (signal) =>
      supabase
        .from('journal_follows')
        .select('node_id')
        // The server gives only the caller's own. This also gives none if that is another account by now.
        .eq('follower_id', userId)
        .order('node_id')
        .range(from, from + PLACES_AT_ONCE - 1)
        .abortSignal(signal)
        .retry(false),
    );
    if (follows.length) {
      const heard = await read<Voice>(cancel, (signal) =>
        shown('id, node_id, species_name, raw_label, detected_at, nodes!inner(name)')
          .in('node_id', follows.map(({ node_id }) => node_id))
          .gte('detected_at', since)
          .order('detected_at', { ascending: false })
          .limit(LIMIT)
          .abortSignal(signal)
          .retry(false)
          .overrideTypes<Voice[], { merge: false }>(),
      );
      if (heard.length >= LIMIT) mayMiss = true;
      for (const one of heard) voices.set(one.id, one);
    }
    if (follows.length < PLACES_AT_ONCE) break;
  }
  // The parts can be complete and still be too many together.
  if (voices.size > LIMIT) mayMiss = true;
  const newest = [...voices.values()].map((voice) => ({ ...voice, at: voice.detected_at })).sort(byNewest);
  const items = newest.slice(0, LIMIT).flatMap((voice): FeedItem[] => {
    const species = nameOf(voice);
    if (!species || isHiddenSpecies(species)) return [];
    return [{ kind: 'heard', key: `heard ${voice.id}`, at: voice.at, species, placeId: voice.node_id, placeName: voice.nodes.name }];
  });
  return { items, end: true, mayMiss, missing: null };
}

async function publicFeed(cancel?: AbortSignal): Promise<Feed> {
  const ever = new Date(0).toISOString();
  const [listens, outings] = await Promise.allSettled([
    recentPublicListens(WORLD, ever, cancel).then((rows) =>
      rows.map((row) => ({ ...row, key: `listen ${row.id}`, at: row.detected_at, spots: 1 })),
    ),
    recentPublicSessions(WORLD, ever, cancel).then((rows) =>
      rows.map((row) => ({ ...row, key: `session ${row.id}`, at: row.started_at, spots: row.capture_count })),
    ),
  ]);
  const problems = [listens, outings].flatMap((one) => (one.status === 'rejected' ? [problemOf(one.reason)] : []));
  // A server that answered at all means the connection works.
  if (problems.length === 2) throw new ReadError(problems.includes('refused') ? 'refused' : 'unreachable');

  const sources = [listens, outings].flatMap((one) => (one.status === 'fulfilled' ? [one.value] : []));
  // Past the point where one was cut off, the other's would seem to have nothing between them.
  const cuts = sources.filter((rows) => rows.length >= LISTEN_LIMIT).map((rows) => Date.parse(rows[rows.length - 1].at));
  const items = sources
    .flat()
    .filter(({ at }) => cuts.every((cut) => Date.parse(at) >= cut))
    .sort(byNewest)
    .flatMap(({ key, at, spots, species, listener_handle }): FeedItem[] => {
      const voices = voicesOf(species);
      return voices.length ? [{ kind: 'listen', key, at, spots, voices, handle: listener_handle }] : [];
    });
  return { items, end: true, mayMiss: cuts.length > 0, missing: problems[0] ?? null };
}

/**
 * Who was heard in the last 7 days at the places `userId` follows, or, for null, the newest
 * Listens that anyone has posted. Throws ReadError when nothing could be read.
 */
export const todayFeed = (userId: string | null, cancel?: AbortSignal): Promise<Feed> =>
  userId ? followedFeed(userId, cancel) : publicFeed(cancel);
