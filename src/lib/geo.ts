export type LatLon = { lat: number; lon: number };

/** Degrees. `west` is greater than `east` when the box crosses the antimeridian. */
export type BBox = { south: number; west: number; north: number; east: number };

/** What `react-native-maps` calls a region: a centre, and how far the view spans. */
export type Region = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number };

export const WORLD: BBox = { south: -90, west: -180, north: 90, east: 180 };

const onEarth = ({ lat, lon }: LatLon) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

/**
 * A node's `location`: PostGIS sends hex EWKB, or GeoJSON. Copied from the portal
 * (src/lib/geo.js, parseNodeLocation), but anything that is not a place on Earth is null.
 */
export function parseNodeLocation(location: unknown): LatLon | null {
  let point: LatLon | null = null;
  if (typeof location === 'string') {
    try {
      const bytes = location.match(/../g)!.map((pair) => parseInt(pair, 16));
      const view = new DataView(new Uint8Array(bytes).buffer);
      const littleEndian = bytes[0] === 1;
      const hasSrid = (view.getUint32(1, littleEndian) & 0x20000000) !== 0;
      const at = hasSrid ? 9 : 5;
      point = { lon: view.getFloat64(at, littleEndian), lat: view.getFloat64(at + 8, littleEndian) };
    } catch {
      return null;
    }
  } else if (location && typeof location === 'object' && 'coordinates' in location && Array.isArray(location.coordinates)) {
    point = { lon: location.coordinates[0], lat: location.coordinates[1] };
  }
  // False for NaN and undefined too.
  return point && onEarth(point) ? point : null;
}

const crosses = (box: BBox) => box.west > box.east;

export function inBox({ lat, lon }: LatLon, box: BBox): boolean {
  if (lat < box.south || lat > box.north) return false;
  return crosses(box) ? lon >= box.west || lon <= box.east : lon >= box.west && lon <= box.east;
}

/** Whether all of `inner` is within `outer`. */
export function coversBox(outer: BBox, inner: BBox): boolean {
  if (inner.south < outer.south || inner.north > outer.north) return false;
  if (outer.west === -180 && outer.east === 180) return true;
  if (crosses(inner) && !crosses(outer)) return false;
  if (crosses(outer) && !crosses(inner)) return inner.west >= outer.west || inner.east <= outer.east;
  return inner.west >= outer.west && inner.east <= outer.east;
}

const wrap = (lon: number) => ((((lon + 180) % 360) + 360) % 360) - 180;

/** The box a map shows, or null if the map has not said anything usable. */
export function regionToBox({ latitude, longitude, latitudeDelta, longitudeDelta }: Region): BBox | null {
  if (![latitude, longitude, latitudeDelta, longitudeDelta].every(Number.isFinite) || latitudeDelta <= 0) return null;
  const south = Math.max(-90, latitude - latitudeDelta / 2);
  const north = Math.min(90, latitude + latitudeDelta / 2);
  // On Android the span is east minus west, so it is negative across the antimeridian,
  // and 0 for the whole world, whose two edges are the same line.
  const span = longitudeDelta <= 0 ? longitudeDelta + 360 : longitudeDelta;
  if (span >= 360) return { south, north, west: -180, east: 180 };
  return { south, north, west: wrap(longitude - span / 2), east: wrap(longitude + span / 2) };
}

// Closer than this, one point alone would fill the view with nothing around it.
const MIN_SPAN = 0.2;

/** A region that shows every point with some room around it, as far as a map can, or null for no points. */
export function regionAround(points: LatLon[]): Region | null {
  if (!points.length) return null;
  const lats = points.map(({ lat }) => lat);
  const [south, north] = [Math.min(...lats), Math.max(...lats)];
  // The short way round: from the far side of the widest empty stretch, eastwards.
  const lons = points.map(({ lon }) => lon).sort((a, b) => a - b);
  let west = lons[0];
  let east = lons[lons.length - 1];
  let widest = west + 360 - east;
  for (let i = 1; i < lons.length; i++) {
    if (lons[i] - lons[i - 1] <= widest) continue;
    widest = lons[i] - lons[i - 1];
    [west, east] = [lons[i], lons[i - 1] + 360];
  }
  return {
    latitude: (south + north) / 2,
    longitude: wrap((west + east) / 2),
    // Apple Maps throws on a span over 180 by 360 degrees.
    latitudeDelta: Math.min(170, Math.max(MIN_SPAN, (north - south) * 1.4)),
    longitudeDelta: Math.min(350, Math.max(MIN_SPAN, (east - west) * 1.4)),
  };
}
