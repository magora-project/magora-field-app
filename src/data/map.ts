// What the map shows: docs/api-contract.md entry 7, and the public view in entry 5.
// It needs no account, and never reads `mobile_detections`, which holds exact positions.
import { type BBox, inBox, type LatLon, parseNodeLocation } from '../lib/geo';
import type { HeardSpecies } from '../lib/species';
import { supabase } from '../lib/supabase';

/** The API's own limit on one read (`max_rows`). It cuts a longer answer off without saying so. */
const PAGE = 1_000;
/** The most Listens one read returns. As many as this means there may be more. */
export const LISTEN_LIMIT = 50;
// Expo's native `fetch` never times out.
const READ_LIMIT_MS = 15_000;

/** A place with a listening post, and where it is. */
export type Node = LatLon & {
  id: string;
  name: string;
  habitat_type: string | null;
  elevation_m: number | null;
  elevation_unit: string | null;
  /** False once the post has stopped listening. The place stays on the map. */
  is_active: boolean | null;
};

/** A posted Listen. Its position is rounded to 3 decimals by the server. */
export type PublicListen = LatLon & {
  id: string;
  detected_at: string;
  /** Everything the worker heard: filter by MIN_CONFIDENCE and isHiddenSpecies before showing it. */
  species: HeardSpecies[] | null;
  listener_handle: string | null;
};

/**
 * - `unreachable`: no answer came, for example with no connection.
 * - `refused`: the server answered with an error.
 */
export type MapProblem = 'unreachable' | 'refused';

export class MapError extends Error {
  name = 'MapError';
  constructor(readonly problem: MapProblem) {
    super(problem === 'unreachable' ? 'The server could not be reached' : 'The server refused the read');
  }
}

type Answer<T> = { data: T[] | null; error: unknown; status: number };

/** Runs one read, and gives up on it when `cancel` aborts or it takes too long. */
async function read<T>(cancel: AbortSignal | undefined, request: (signal: AbortSignal) => PromiseLike<Answer<T>>): Promise<T[]> {
  if (cancel?.aborted) throw new MapError('unreachable');
  const controller = new AbortController();
  let giveUp = () => {};
  const gaveUp = new Promise<never>((_resolve, reject) => {
    giveUp = () => {
      reject(new MapError('unreachable'));
      controller.abort();
    };
  });
  const timer = setTimeout(giveUp, READ_LIMIT_MS);
  cancel?.addEventListener('abort', giveUp);
  try {
    const { data, error, status } = await Promise.race([request(controller.signal), gaveUp]);
    // supabase-js gives status 0 when `fetch` itself failed.
    if (error || !data) throw new MapError(status ? 'refused' : 'unreachable');
    return data;
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener('abort', giveUp);
  }
}

/**
 * Every place the portal's map shows: each node with at least one plausible detection,
 * whether or not it is still listening. A node without a location is left out.
 */
export async function listedNodes(cancel?: AbortSignal): Promise<Node[]> {
  const nodes: Node[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = await read(cancel, (signal) =>
      supabase
        .from('nodes')
        // Not `*`, as the portal reads: that includes the owner's account id.
        .select('id, name, habitat_type, elevation_m, elevation_unit, is_active, location, detections!inner(id)')
        .eq('detections.range_status', 'plausible')
        .limit(1, { foreignTable: 'detections' })
        .order('id')
        .range(from, from + PAGE - 1)
        .abortSignal(signal)
        .retry(false),
    );
    for (const { location, detections: _heard, ...node } of page) {
      const point = parseNodeLocation(location);
      if (point) nodes.push({ ...node, ...point });
    }
    if (page.length < PAGE) return nodes;
  }
}

/** The places in `bbox`. It reads them all: the server cannot filter nodes by position. */
export async function nearbyNodes(bbox: BBox): Promise<Node[]> {
  return (await listedNodes()).filter((node) => inBox(node, bbox));
}

/**
 * The newest posted Listens in `bbox` since `sinceIso`, newest first, at most LISTEN_LIMIT.
 * They are unfiltered, so that a caller can tell from the count that some may be missing.
 */
export function recentPublicListens(bbox: BBox, sinceIso: string, cancel?: AbortSignal): Promise<PublicListen[]> {
  const { south, west, north, east } = bbox;
  return read<PublicListen>(cancel, (signal) => {
    const inTime = supabase
      .from('public_mobile_detections')
      .select('id, detected_at, lat, lon, species, listener_handle')
      .gte('detected_at', sinceIso)
      .gte('lat', south)
      .lte('lat', north);
    const inArea = west > east ? inTime.or(`lon.gte.${west},lon.lte.${east}`) : inTime.gte('lon', west).lte('lon', east);
    return inArea.order('detected_at', { ascending: false }).limit(LISTEN_LIMIT).abortSignal(signal).retry(false);
  });
}
