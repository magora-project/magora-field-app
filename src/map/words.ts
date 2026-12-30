// What the map says about its places, its Listens and how loading them went.
import type { PlaceNode } from '../data/place';
import { inBox } from '../lib/geo';
import { LISTEN_DAYS, type MapData, type MapListen, type Reading } from './useMapData';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** As the portal says it (src/lib/relativeTime.js). It needs no time zone. */
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

export function placeLine({ habitat_type, elevation_m, elevation_unit, is_active }: PlaceNode): string {
  return [
    'Place',
    habitat_type,
    // The column is named for metres, but its unit is `elevation_unit`; the portal takes feet if there is none.
    elevation_m !== null ? `${elevation_m} ${elevation_unit || 'ft'}` : null,
    is_active ? null : 'offline, no longer listening',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function listenTitle({ voices }: Pick<MapListen, 'voices'>): string {
  const others = voices.length - 1;
  return others ? `${voices[0]} and ${count(others, 'other')}` : voices[0];
}

export const listenLine = ({ at, spots, handle }: Pick<MapListen, 'at' | 'spots' | 'handle'>, now?: number) =>
  ['Listen', spots > 1 ? `${spots} spots` : null, ago(at, now), handle ? `@${handle}` : null].filter(Boolean).join(' · ');

/** For a section with no rows. */
export function emptyLine(what: 'places' | 'listens', data: MapData): string | null {
  const reading = what === 'places' ? data.placesReading : data.listensReading;
  if (!reading.known) return reading.busy ? 'Looking…' : 'Not loaded.';
  if (what === 'places') return data.everywhere ? 'There are no places yet.' : 'There are no places here.';
  // The newest ones had no voice to show, so there can still be some that do.
  if (data.mayMissListens) return null;
  return `There are no Listens to show${data.everywhere ? '' : ' here'} from the last ${LISTEN_DAYS} days.`;
}

/** The state of the whole map. `canMove`: there is a map to zoom. */
export function status(data: MapData, canMove: boolean): { summary: string; note: string | null; problem: string | null } {
  const { placesReading, listensReading, listens, area } = data;
  const places = data.places.filter((place) => inBox(place, area));
  const part = (reading: Reading, shown: string, looking: string) =>
    reading.known ? shown : reading.busy ? looking : null;
  const found = [
    part(placesReading, count(places.length, 'place'), 'looking for places…'),
    part(listensReading, count(listens.length, 'Listen'), 'looking for Listens…'),
  ].filter(Boolean);
  const counted = placesReading.known || listensReading.known;
  const line = found.join(', ') + (counted && !data.everywhere ? ' in view' : '');

  const missing = [placesReading.problem && 'places', listensReading.problem && 'Listens'].filter(Boolean).join(' and ');
  // A server that answered at all means the connection works.
  const refused = [placesReading.problem, listensReading.problem].includes('refused');
  const shown = data.places.length + listens.length > 0;
  return {
    summary: line.charAt(0).toUpperCase() + line.slice(1),
    note: data.mayMissListens
      ? `There may be more Listens than are shown. ${canMove ? 'Zoom in to see them.' : ''}`.trim()
      : null,
    problem: missing
      ? `${missing.charAt(0).toUpperCase()}${missing.slice(1)} could not be loaded. ` +
        (refused ? 'Magora had a problem. Try again in a while.' : 'Check your connection, then try again.') +
        (shown ? ' What is shown may be old or incomplete.' : '')
      : null,
  };
}
