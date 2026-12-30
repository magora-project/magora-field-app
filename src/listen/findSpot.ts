// Where a take was recorded. Nothing here logs: a location is private.
import { Accuracy, getCurrentPositionAsync, requestForegroundPermissionsAsync } from 'expo-location';
import { AppState, Platform } from 'react-native';

import { settleWithin } from '../lib/settleWithin';

const POSITION_LIMIT_MS = 20_000;
// A browser's prompt can be ignored for good. A phone's cannot, so it has no limit.
const WEB_PROMPT_LIMIT_MS = 60_000;
/** A person can be elsewhere this long after a take, so its position must be confirmed. */
const MOVED_ON_MS = 120_000;
// Phones and GPS can disagree a little on the time.
const OLD_POSITION_MS = 600_000;
// Such as a computer placed by its network address: not a place the take could be put.
const TOO_ROUGH_M = 10_000;

/** `accuracyM`: how far off it can be, in metres, if the phone says. */
export type Spot = { lat: number; lon: number; accuracyM: number | null };

/**
 * - `denied`: refused; asking again can work.
 * - `blocked`: refused, and only the phone's Settings can allow it.
 * - `not-found`: allowed, but there is no position good enough.
 * - `moved-on`: the person may have left since the take, so ask them first.
 */
export type NoSpot = 'denied' | 'blocked' | 'not-found' | 'moved-on';

export const isInFront = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';

/**
 * Asks for permission if needed, then for the position now, for a take that ended at
 * `endedAt` (ms). Never rejects, and never guesses a position.
 */
export async function findSpot(endedAt: number): Promise<Spot | NoSpot> {
  const movedOn = () => Date.now() - endedAt > MOVED_ON_MS;
  if (movedOn()) return 'moved-on';
  try {
    const asked = requestForegroundPermissionsAsync();
    const permission = await (Platform.OS === 'web' ? settleWithin(WEB_PROMPT_LIMIT_MS, asked) : asked);
    if (!permission.granted) {
      // Web says this when it was allowed but found no position.
      if (permission.status === 'granted') return 'not-found';
      return permission.canAskAgain ? 'denied' : 'blocked';
    }
    // `maximumAge` is for web, where expo-location otherwise accepts a cached position
    // of any age, from anywhere.
    const options = { accuracy: Accuracy.Balanced, maximumAge: 0 };
    const { coords, timestamp } = await settleWithin(POSITION_LIMIT_MS, getCurrentPositionAsync(options));
    // The phone can have been put away while it asked.
    if (movedOn()) return 'moved-on';
    const { latitude: lat, longitude: lon, accuracy } = coords;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return 'not-found';
    if ((accuracy ?? 0) > TOO_ROUGH_M || Date.now() - timestamp > OLD_POSITION_MS) return 'not-found';
    return { lat, lon, accuracyM: accuracy };
  } catch {
    return 'not-found';
  }
}
