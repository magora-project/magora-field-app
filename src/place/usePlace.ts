import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { NoPlaceError, placeNotice, type PlaceNotice, startOfDay } from '../data/place';
import { problemOf, type ReadProblem } from '../data/read';

export type PlaceProblem = 'not-found' | ReadProblem;

const today = () => startOfDay(new Date()).getTime();

/**
 * A place, read again each time the screen or the app comes to the front, and when the day
 * changes. `isToday`: its `heardToday` is of the day it is now. With a `problem`, the latest try
 * failed, and `notice` is the last good answer, if there was one.
 */
export function usePlace(id: string) {
  const [day, setDay] = useState(today);
  // Goes up when it must be read again. 0: not opened yet.
  const [turn, setTurn] = useState(0);
  const reload = useCallback(() => {
    setDay(today());
    setTurn((last) => last + 1);
  }, []);
  useFocusEffect(reload);
  // Also after a night's sleep, which stops the timer below, or in another time zone.
  useEffect(() => {
    const front = AppState.addEventListener('change', (state) => {
      if (state === 'active') reload();
    });
    return () => front.remove();
  }, [reload]);
  useEffect(() => {
    // Set anew at each turn, so one that fires early is followed by another.
    const timer = setTimeout(reload, Math.max(1_000, startOfDay(new Date(), 1).getTime() - Date.now()));
    return () => clearTimeout(timer);
  }, [reload, turn]);

  const [answer, setAnswer] = useState<{ turn: number; notice: PlaceNotice } | null>(null);
  const [failed, setFailed] = useState<{ turn: number; problem: PlaceProblem } | null>(null);
  useEffect(() => {
    if (!turn) return;
    const cancel = new AbortController();
    placeNotice(id, cancel.signal).then(
      (notice) => {
        if (cancel.signal.aborted) return;
        // Midnight can have passed between `reload` and the read.
        setDay(today());
        setAnswer({ turn, notice });
      },
      (error) => {
        if (cancel.signal.aborted) return;
        const gone = error instanceof NoPlaceError;
        // What has been removed is not kept, also not for the next try.
        if (gone) setAnswer(null);
        setFailed({ turn, problem: gone ? 'not-found' : problemOf(error) });
      },
    );
    return () => cancel.abort();
  }, [id, turn]);

  const problem = failed?.turn === turn ? failed.problem : null;
  return {
    notice: answer?.notice ?? null,
    isToday: answer?.notice.day === day,
    problem,
    reload,
  };
}
