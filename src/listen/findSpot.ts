// Where a take was recorded. Nothing here logs: a location is private.
import { Accuracy, getCurrentPositionAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { AppState } from 'react-native';

import { settleWithin } from './settleWithin';

const POSITION_LIMIT_MS = 20_000;

export type Spot = { lat: number; lon: number };

/**
 * - `denied`: refused; asking again can work.
 * - `blocked`: refused, and only the phone's Settings can allow it.
 * - `not-found`: allowed, but the phone gave no position.
 */
export type NoSpot = 'denied' | 'blocked' | 'not-found';

/** Resolves when the app is in front. A take can end with the screen locked, where a phone neither asks nor answers. */
function inFront(): Promise<void> {
  if (AppState.currentState !== 'background' && AppState.currentState !== 'inactive') return Promise.resolve();
  return new Promise((resolve) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      subscription.remove();
      resolve();
    });
  });
}

/** Asks for permission if needed, then for the position now. Never rejects, and never guesses a position. */
export async function findSpot(): Promise<Spot | NoSpot> {
  await inFront();
  try {
    const permission = await requestForegroundPermissionsAsync();
    if (!permission.granted) {
      // Web says this when it was allowed but found no position.
      if (permission.status === 'granted') return 'not-found';
      return permission.canAskAgain ? 'denied' : 'blocked';
    }
    // About 100 m, which is all the map shows. `maximumAge` is for web, where
    // expo-location otherwise accepts a cached position of any age, from anywhere.
    const options = { accuracy: Accuracy.Balanced, maximumAge: 0 };
    const position = await settleWithin(POSITION_LIMIT_MS, getCurrentPositionAsync(options));
    const { latitude: lat, longitude: lon } = position.coords;
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : 'not-found';
  } catch {
    return 'not-found';
  }
}
