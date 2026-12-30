// A place and following it: docs/api-contract.md entry 7. Reading one needs no account.
import type { LatLon } from '../lib/geo';
import { isUuid } from '../lib/ids';
import { isHiddenSpecies, MIN_CONFIDENCE } from '../lib/species';
import { supabase } from '../lib/supabase';
import type { Node } from './map';
import { ask, codeOf, PAGE, read } from './read';

const RECENT_LIMIT = 30;

/** Not where it is: the page does not say, so it does not read it. */
export type PlaceNode = Omit<Node, keyof LatLon>;
/** One voice named at a place. */
export type Detection = { id: string; species: string; detected_at: string };
export type SpeciesCount = { species: string; count: number };

export type PlaceNotice = {
  node: PlaceNode;
  /** Every voice named since `day` began, the most heard first. */
  heardToday: SpeciesCount[];
  /** From the newest 30, whatever their day, newest first. Fewer once the hidden ones are taken out. */
  recentDetections: Detection[];
  /** When the device's day that `heardToday` counts began, in ms. */
  day: number;
};

/** There is no such place, or the id cannot be one. */
export class NoPlaceError extends Error {
  name = 'NoPlaceError';
  constructor() {
    super('There is no such place');
  }
}

/** The first moment of the device's local day that `now` is in, or of the one `days` later. */
export function startOfDay(now: Date, days = 0): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
}

export type Heard = { id: string; species_name: string | null; raw_label: string | null };
/** As NodePage names a detection. */
export const nameOf = ({ species_name, raw_label }: Heard) => species_name || raw_label;

/**
 * The detections that the portal shows, of every place: sure enough, and not refused by the range
 * gate. A row it never checked passes. Take out those `isHiddenSpecies` names after the read.
 */
export const shown = (columns: string) =>
  supabase
    .from('detections')
    .select(columns)
    .gte('confidence', MIN_CONFIDENCE)
    .or('range_status.is.null,range_status.neq.quarantined');

async function readNode(nodeId: string, cancel?: AbortSignal): Promise<PlaceNode> {
  const rows = await read<PlaceNode>(cancel, (signal) =>
    supabase
      .from('nodes')
      .select('id, name, habitat_type, elevation_m, elevation_unit, is_active')
      .eq('id', nodeId)
      .abortSignal(signal)
      .retry(false),
  );
  if (!rows.length) throw new NoPlaceError();
  return rows[0];
}

async function countSince(nodeId: string, since: Date, cancel?: AbortSignal): Promise<SpeciesCount[]> {
  // By id: a voice added during the read moves later rows on, and the last one of a page into the next.
  const heard = new Map<string, string>();
  for (let from = 0; ; from += PAGE) {
    const page = await read<Heard>(cancel, (signal) =>
      shown('id, species_name, raw_label')
        .eq('node_id', nodeId)
        .gte('detected_at', since.toISOString())
        .order('detected_at')
        .order('id')
        .range(from, from + PAGE - 1)
        .abortSignal(signal)
        .retry(false)
        .overrideTypes<Heard[], { merge: false }>(),
    );
    for (const row of page) {
      const name = nameOf(row);
      if (name && !isHiddenSpecies(name)) heard.set(row.id, name);
    }
    if (page.length < PAGE) break;
  }
  const counts = new Map<string, number>();
  for (const name of heard.values()) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts]
    .map(([species, count]) => ({ species, count }))
    .sort((a, b) => b.count - a.count || a.species.localeCompare(b.species));
}

async function newest(nodeId: string, cancel?: AbortSignal): Promise<Detection[]> {
  type Row = Heard & { detected_at: string | null };
  const rows = await read<Row>(cancel, (signal) =>
    shown('id, species_name, raw_label, detected_at')
      .eq('node_id', nodeId)
      .order('detected_at', { ascending: false })
      .limit(RECENT_LIMIT)
      .abortSignal(signal)
      .retry(false)
      .overrideTypes<Row[], { merge: false }>(),
  );
  return rows.flatMap((row) => {
    const species = nameOf(row);
    const { id, detected_at } = row;
    return species && detected_at && !isHiddenSpecies(species) ? [{ id, species, detected_at }] : [];
  });
}

/** What a place is and who was heard there. Throws NoPlaceError if there is none, else ReadError. */
export async function placeNotice(nodeId: string, cancel?: AbortSignal): Promise<PlaceNotice> {
  if (!isUuid(nodeId)) throw new NoPlaceError();
  const since = startOfDay(new Date());
  const [node, heardToday, recentDetections] = await Promise.all([
    readNode(nodeId, cancel),
    countSince(nodeId, since, cancel),
    newest(nodeId, cancel),
  ]);
  return { node, heardToday, recentDetections, day: since.getTime() };
}

export async function isFollowing(nodeId: string, userId: string, cancel?: AbortSignal): Promise<boolean> {
  const rows = await read<{ id: string }>(cancel, (signal) =>
    supabase.from('journal_follows').select('id').eq('node_id', nodeId).eq('follower_id', userId).abortSignal(signal).retry(false),
  );
  return rows.length > 0;
}

/**
 * Follows a place as `userId`, who needs a Listener profile (`claimHandle`): without one this
 * throws code 23503. Already following it is fine. Naming the account, where the portal lets the
 * database fill it in, makes the server refuse (42501) if another one has signed in meanwhile.
 */
export async function followPlace(nodeId: string, userId: string): Promise<void> {
  try {
    await ask(undefined, (signal) =>
      supabase.from('journal_follows').insert({ node_id: nodeId, follower_id: userId }).abortSignal(signal),
    );
  } catch (error) {
    if (codeOf(error) !== '23505') throw error;
  }
}

/** Not following it is fine. It never touches another account's follow. */
export async function unfollowPlace(nodeId: string, userId: string): Promise<void> {
  await ask(undefined, (signal) =>
    supabase.from('journal_follows').delete().eq('node_id', nodeId).eq('follower_id', userId).abortSignal(signal),
  );
}
