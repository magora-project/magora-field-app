// The places a person follows: docs/api-contract.md entry 7, "Places: follows".
import { supabase } from '../lib/supabase';
import type { PlaceNode } from './place';
import { PAGE, read } from './read';

/**
 * Every place `userId` follows, by name. Also one that is offline, or that the map leaves out
 * because no plausible voice was heard there: whoever follows it must be able to stop.
 */
export async function followedPlaces(userId: string, cancel?: AbortSignal): Promise<PlaceNode[]> {
  // By id: a follow added during the read moves later ones on, and the last one of a page into the next.
  const places = new Map<string, PlaceNode>();
  for (let from = 0; ; from += PAGE) {
    const page = await read(cancel, (signal) =>
      supabase
        .from('nodes')
        .select('id, name, habitat_type, elevation_m, elevation_unit, is_active, journal_follows!inner(follower_id)')
        // The server gives only the caller's own. This also gives none if that is another account by now.
        .eq('journal_follows.follower_id', userId)
        .order('name')
        .order('id')
        .range(from, from + PAGE - 1)
        .abortSignal(signal)
        .retry(false),
    );
    for (const { journal_follows: _follow, ...place } of page) places.set(place.id, place);
    if (page.length < PAGE) return [...places.values()];
  }
}
