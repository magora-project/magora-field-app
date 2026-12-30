import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import {
  LISTEN_LIMIT,
  listedNodes,
  MapError,
  type MapProblem,
  type Node,
  type PublicListen,
  recentPublicListens,
  recentPublicSessions,
} from '../data/map';
import { type BBox, coversBox, inBox, type LatLon, WORLD } from '../lib/geo';
import { isHiddenSpecies, MIN_CONFIDENCE } from '../lib/species';

export const LISTEN_DAYS = 30;
// A map being moved settles many times: only the place it rests at is worth a read.
const SETTLE_MS = 400;

/**
 * A posted Listen as the map shows it, from the app or the portal. `voices`: the surest
 * first, never empty. `spots`: how many recordings it has; the position is their average.
 */
export type MapListen = LatLon & { id: string; at: string; spots: number; voices: string[]; handle: string | null };

/**
 * How a read stands. `known`: there is an answer for what is shown, though maybe an old one.
 * With a `problem`, the latest try failed.
 */
export type Reading = { known: boolean; busy: boolean; problem: MapProblem | null };

type Turn = { turn: number };

const problemOf = (error: unknown): MapProblem => (error instanceof MapError ? error.problem : 'refused');

type Row = Omit<MapListen, 'voices' | 'handle'> & Pick<PublicListen, 'species' | 'listener_handle'>;

function toMapListen({ id, lat, lon, at, spots, species, listener_handle }: Row): MapListen | null {
  const heard = (species ?? [])
    .filter((one) => one.confidence >= MIN_CONFIDENCE && !isHiddenSpecies(one.common_name))
    .sort((a, b) => b.confidence - a.confidence);
  if (!heard.length) return null;
  return { id, lat, lon, at, spots, voices: [...new Set(heard.map((one) => one.common_name))], handle: listener_handle };
}

type ReadNewest<T> = (box: BBox, sinceIso: string, cancel: AbortSignal) => Promise<T[]>;

/** Keeps the newest rows of `area` from one public view. `mayMiss`: its last answer was cut off. */
function useNewest<T extends LatLon>(read: ReadNewest<T>, area: BBox, turn: number) {
  const [answer, setAnswer] = useState<(Turn & { box: BBox; rows: T[] }) | null>(null);
  const [failed, setFailed] = useState<(Turn & { box: BBox; problem: MapProblem }) | null>(null);
  const mayMiss = (answer?.rows.length ?? 0) >= LISTEN_LIMIT;
  // A complete answer for a wider area holds everything in a smaller one.
  const known = answer !== null && (answer.box === area || (!mayMiss && coversBox(answer.box, area)));
  const fresh = known && answer.turn === turn;
  useEffect(() => {
    if (!turn || fresh) return;
    const cancel = new AbortController();
    const ask = () => {
      const since = new Date(Date.now() - LISTEN_DAYS * 86_400_000).toISOString();
      read(area, since, cancel.signal).then(
        (rows) => !cancel.signal.aborted && setAnswer({ turn, box: area, rows }),
        (error) => !cancel.signal.aborted && setFailed({ turn, box: area, problem: problemOf(error) }),
      );
    };
    const timer = setTimeout(ask, area === WORLD ? 0 : SETTLE_MS);
    // An answer for an area or a turn that has passed must never replace a newer one.
    return () => {
      clearTimeout(timer);
      cancel.abort();
      // Or it would count again when the same area, such as the whole world, is asked for again.
      setFailed(null);
    };
  }, [read, area, turn, fresh]);

  const problem = !fresh && failed?.turn === turn && failed.box === area ? failed.problem : null;
  const reading: Reading = { known, busy: !fresh && !problem, problem };
  return { rows: (answer?.rows ?? []).filter((row) => inBox(row, area)), reading, mayMiss };
}

/**
 * The places and Listens of an area, which starts as the whole world. Everything is read
 * again each time the screen comes to the front, so a Listen just posted shows up.
 */
export function useMapData() {
  const [area, setBox] = useState<BBox>(WORLD);
  // The same box again is not a new area to read.
  const setArea = useCallback(
    (next: BBox) => setBox((last) => (next !== WORLD && coversBox(last, next) && coversBox(next, last) ? last : next)),
    [],
  );
  // Goes up when everything must be read again. 0: not opened yet.
  const [turn, setTurn] = useState(0);
  const reload = useCallback(() => setTurn((last) => last + 1), []);
  useFocusEffect(reload);

  const [places, setPlaces] = useState<(Turn & { rows: Node[] }) | null>(null);
  const [placesFailed, setPlacesFailed] = useState<(Turn & { problem: MapProblem }) | null>(null);
  useEffect(() => {
    if (!turn) return;
    const cancel = new AbortController();
    listedNodes(cancel.signal).then(
      (rows) => !cancel.signal.aborted && setPlaces({ turn, rows }),
      (error) => !cancel.signal.aborted && setPlacesFailed({ turn, problem: problemOf(error) }),
    );
    return () => cancel.abort();
  }, [turn]);

  const single = useNewest(recentPublicListens, area, turn);
  const sessions = useNewest(recentPublicSessions, area, turn);

  const placesProblem = placesFailed?.turn === turn ? placesFailed.problem : null;
  const placesReading: Reading = {
    known: places !== null,
    busy: places?.turn !== turn && !placesProblem,
    problem: placesProblem,
  };
  // Both kinds are "Listens" to a person, so one alone is never passed off as all of them.
  const listensReading: Reading = {
    known: single.reading.known && sessions.reading.known,
    busy: single.reading.busy || sessions.reading.busy,
    // A server that answered at all means the connection works.
    problem: [single.reading.problem, sessions.reading.problem].includes('refused')
      ? 'refused'
      : (single.reading.problem ?? sessions.reading.problem),
  };

  return {
    /** Every place, in view or not. */
    places: places?.rows ?? [],
    placesReading,
    listens: [
      ...single.rows.map((row) => ({ ...row, at: row.detected_at, spots: 1 })),
      ...sessions.rows.map((row) => ({ ...row, id: `session ${row.id}`, at: row.started_at, spots: row.capture_count })),
    ]
      .flatMap((row) => toMapListen(row) ?? [])
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    listensReading,
    /** There can be more Listens in the area than are shown. It holds until the next answer. */
    mayMissListens: single.mayMiss || sessions.mayMiss,
    area,
    everywhere: area === WORLD,
    setArea,
    reload,
  };
}

export type MapData = ReturnType<typeof useMapData>;
