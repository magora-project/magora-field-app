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
} from '../data/map';
import { type BBox, coversBox, inBox, type LatLon, WORLD } from '../lib/geo';
import { isHiddenSpecies, MIN_CONFIDENCE } from '../lib/species';

export const LISTEN_DAYS = 30;
// A map being moved settles many times: only the place it rests at is worth a read.
const SETTLE_MS = 400;

/** A posted Listen as the map shows it. `voices`: the surest first, never empty. */
export type MapListen = LatLon & { id: string; at: string; voices: string[]; handle: string | null };

/**
 * How a read stands. `known`: there is an answer for what is shown, though maybe an old one.
 * With a `problem`, the latest try failed.
 */
export type Reading = { known: boolean; busy: boolean; problem: MapProblem | null };

type Turn = { turn: number };

const problemOf = (error: unknown): MapProblem => (error instanceof MapError ? error.problem : 'refused');

function toMapListen({ id, lat, lon, detected_at, species, listener_handle }: PublicListen): MapListen | null {
  const heard = (species ?? [])
    .filter((one) => one.confidence >= MIN_CONFIDENCE && !isHiddenSpecies(one.common_name))
    .sort((a, b) => b.confidence - a.confidence);
  if (!heard.length) return null;
  return { id, lat, lon, at: detected_at, voices: [...new Set(heard.map((one) => one.common_name))], handle: listener_handle };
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

  const [answer, setAnswer] = useState<(Turn & { box: BBox; rows: PublicListen[] }) | null>(null);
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
      recentPublicListens(area, since, cancel.signal).then(
        (rows) => !cancel.signal.aborted && setAnswer({ turn, box: area, rows }),
        (error) => !cancel.signal.aborted && setFailed({ turn, box: area, problem: problemOf(error) }),
      );
    };
    const timer = setTimeout(ask, area === WORLD ? 0 : SETTLE_MS);
    // An answer for an area or a turn that has passed must never replace a newer one.
    return () => {
      clearTimeout(timer);
      cancel.abort();
    };
  }, [area, turn, fresh]);

  const placesProblem = placesFailed?.turn === turn ? placesFailed.problem : null;
  const listensProblem = !fresh && failed?.turn === turn && failed.box === area ? failed.problem : null;
  const placesReading: Reading = {
    known: places !== null,
    busy: places?.turn !== turn && !placesProblem,
    problem: placesProblem,
  };
  const listensReading: Reading = { known, busy: !fresh && !listensProblem, problem: listensProblem };

  return {
    /** Every place, in view or not. */
    places: places?.rows ?? [],
    placesReading,
    listens: (answer?.rows ?? []).filter((row) => inBox(row, area)).flatMap((row) => toMapListen(row) ?? []),
    listensReading,
    /** There can be more Listens in the area than are shown. It holds until the next answer. */
    mayMissListens: mayMiss,
    area,
    everywhere: area === WORLD,
    setArea,
    reload,
  };
}

export type MapData = ReturnType<typeof useMapData>;
