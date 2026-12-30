// The Today feed: docs/api-contract.md entry 7. Signed out, it needs no account.
import { WORLD } from '../lib/geo';
import { isHiddenSpecies, voicesOf } from '../lib/species';
import { supabase } from '../lib/supabase';
import { LISTEN_LIMIT, recentPublicListens, recentPublicSessions } from './map';
import { type Heard, nameOf, shown } from './place';
import { PAGE, problemOf, read, ReadError, type ReadProblem } from './read';

const DAYS = 7;
const LIMIT = 50;
// Of PAGE voices each, for one part of the places: a week at a busy one can be thousands.
const MOST_PAGES = 5;
// How many places one address names: with all of someone's, it could be too long to send.
const PLACES_AT_ONCE = 100;

/** `key` is unique in a feed, and `at` is when it was heard, or last heard. */
export type FeedItem = { key: string; at: string } & (
  /**
   * A species at one place. `count`: how many times in the last 7 days, or, with `atLeast`, how
   * many of them were read.
   */
  | { kind: 'heard'; species: string; placeId: string; placeName: string; count: number; atLeast: boolean }
  /** A posted Listen, from the app or the portal. `voices`: the surest first, never empty. */
  | { kind: 'listen'; spots: number; voices: string[]; handle: string | null }
);

export type Feed = {
  /** Of the places that the person follows, or of everyone's public Listens. */
  of: 'followed' | 'everyone';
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

/** Without what is past the point where any read was cut off: it would seem to have nothing between. */
const upTo = <T extends { at: string }>(cuts: number[], rows: T[]) =>
  rows.filter(({ at }) => cuts.every((cut) => Date.parse(at) >= cut));

type Voice = Heard & { node_id: string; detected_at: string };
type Place = { node_id: string; nodes: { name: string } };

/** The next places that `userId` follows, after the place `after`. */
const nextPlaces = (userId: string, after: string | undefined, cancel?: AbortSignal) =>
  read<Place>(cancel, (signal) => {
    const follows = supabase
      .from('journal_follows')
      .select('node_id, nodes!inner(name)')
      // The server gives only the caller's own. This also gives none if that is another account by now.
      .eq('follower_id', userId);
    // From where the last part ended, not by a count: an unfollow meanwhile would make that skip one.
    return (after ? follows.gt('node_id', after) : follows)
      .order('node_id')
      .limit(PLACES_AT_ONCE)
      .abortSignal(signal)
      .retry(false)
      .overrideTypes<Place[], { merge: false }>();
  });

/** Everything heard at `places` since then, newest first. `cutOff`: there was too much, so the oldest is not in it. */
async function heardAt(places: Place[], sinceIso: string, cancel?: AbortSignal) {
  // By id: a voice added during the read moves later rows on, and the last one of a page into the next.
  const voices = new Map<string, Voice>();
  for (let page = 0; page < MOST_PAGES; page++) {
    const rows = await read<Voice>(cancel, (signal) =>
      shown('id, node_id, species_name, raw_label, detected_at')
        .in('node_id', places.map(({ node_id }) => node_id))
        .gte('detected_at', sinceIso)
        .order('detected_at', { ascending: false })
        .order('id', { ascending: false })
        .range(page * PAGE, page * PAGE + PAGE - 1)
        .abortSignal(signal)
        .retry(false)
        .overrideTypes<Voice[], { merge: false }>(),
    );
    for (const row of rows) voices.set(row.id, row);
    if (rows.length < PAGE) return { voices: [...voices.values()], cutOff: false };
  }
  return { voices: [...voices.values()], cutOff: true };
}

/** Null when `userId` follows nothing. */
async function followedFeed(userId: string, cancel?: AbortSignal): Promise<Feed | null> {
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const rows = new Map<string, FeedItem & { kind: 'heard' }>();
  const cuts: number[] = [];
  let after: string | undefined;
  for (;;) {
    const places = await nextPlaces(userId, after, cancel);
    if (places.length) {
      const names = new Map(places.map(({ node_id, nodes }) => [node_id, nodes.name]));
      const { voices, cutOff } = await heardAt(places, since, cancel);
      if (cutOff) cuts.push(Math.min(...voices.map(({ detected_at }) => Date.parse(detected_at))));
      for (const voice of voices) {
        const species = nameOf(voice);
        if (!species || isHiddenSpecies(species)) continue;
        const placeId = voice.node_id;
        const key = `heard ${placeId} ${species}`;
        const row = rows.get(key);
        // The first one is the newest.
        if (row) row.count += 1;
        else {
          const placeName = names.get(placeId) ?? '';
          rows.set(key, { kind: 'heard', key, at: voice.detected_at, species, placeId, placeName, count: 1, atLeast: cutOff });
        }
      }
    } else if (!after) return null;
    if (places.length < PLACES_AT_ONCE) break;
    after = places[places.length - 1].node_id;
  }
  const items = upTo(cuts, [...rows.values()]).sort(byNewest);
  return { of: 'followed', items: items.slice(0, LIMIT), end: true, mayMiss: cuts.length > 0 || items.length > LIMIT, missing: null };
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
  const cuts = sources.filter((rows) => rows.length >= LISTEN_LIMIT).map((rows) => Date.parse(rows[rows.length - 1].at));
  const items = upTo(cuts, sources.flat())
    .sort(byNewest)
    .flatMap(({ key, at, spots, species, listener_handle }): FeedItem[] => {
      const voices = voicesOf(species);
      return voices.length ? [{ kind: 'listen', key, at, spots, voices, handle: listener_handle }] : [];
    });
  return { of: 'everyone', items, end: true, mayMiss: cuts.length > 0, missing: problems[0] ?? null };
}

/**
 * Who was heard in the last 7 days at the places `userId` follows. For null, and for someone who
 * follows nothing, the newest Listens that anyone has posted. Throws ReadError when nothing could be read.
 */
export async function todayFeed(userId: string | null, cancel?: AbortSignal): Promise<Feed> {
  return (userId && (await followedFeed(userId, cancel))) || publicFeed(cancel);
}
