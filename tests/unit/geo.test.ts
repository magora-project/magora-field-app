import { type BBox, coversBox, inBox, parseNodeLocation, regionAround, regionToBox, WORLD } from '../../src/lib/geo';

const box = (south: number, west: number, north: number, east: number): BBox => ({ south, west, north, east });
const FIJI = box(-20, 178, -15, -178);

/** A point as PostGIS sends it: hex EWKB, with or without an SRID. */
function ewkb(lon: number, lat: number, { srid = true, little = true } = {}): string {
  const view = new DataView(new ArrayBuffer(srid ? 25 : 21));
  view.setUint8(0, little ? 1 : 0);
  view.setUint32(1, srid ? 0x20000001 : 1, little);
  if (srid) view.setUint32(5, 4326, little);
  view.setFloat64(srid ? 9 : 5, lon, little);
  view.setFloat64(srid ? 17 : 13, lat, little);
  return Buffer.from(view.buffer).toString('hex').toUpperCase();
}

describe('parseNodeLocation', () => {
  test.each([
    ['EWKB', ewkb(-103.251, 29.248)],
    ['big-endian EWKB', ewkb(-103.251, 29.248, { little: false })],
    ['WKB without an SRID', ewkb(-103.251, 29.248, { srid: false })],
    ['GeoJSON', { type: 'Point', coordinates: [-103.251, 29.248] }],
  ])('reads %s', (_name, location) => {
    expect(parseNodeLocation(location)).toEqual({ lat: 29.248, lon: -103.251 });
  });

  test.each([
    ['nothing', null],
    ['an empty string', ''],
    ['a cut-off string', '0101'],
    ['other text', 'somewhere'],
    ['an empty point', ewkb(NaN, NaN)],
    ['a place off the Earth', ewkb(29.248, -103.251)],
    ['GeoJSON without numbers', { type: 'Point', coordinates: [] }],
  ])('gives null for %s', (_name, location) => {
    expect(parseNodeLocation(location)).toBeNull();
  });
});

test.each([
  ['a plain box', box(28, -104, 30, -102), { lat: 29, lon: -103 }, true],
  ['north of it', box(28, -104, 30, -102), { lat: 31, lon: -103 }, false],
  ['east of it', box(28, -104, 30, -102), { lat: 29, lon: -101 }, false],
  ['west side of the antimeridian', FIJI, { lat: -17, lon: 179 }, true],
  ['east side of the antimeridian', FIJI, { lat: -17, lon: -179 }, true],
  ['the far side of the world', FIJI, { lat: -17, lon: 0 }, false],
])('inBox: %s', (_name, area, point, inside) => {
  expect(inBox(point, area)).toBe(inside);
});

test.each([
  ['the world covers anything', WORLD, FIJI, true],
  ['nothing covers the world', FIJI, WORLD, false],
  ['a smaller box', box(20, -110, 40, -100), box(28, -104, 30, -102), true],
  ['an overlapping box', box(20, -110, 40, -103), box(28, -104, 30, -102), false],
  ['a taller box', box(29, -110, 30, -100), box(28, -104, 30, -102), false],
  ['a crossing box in a wider one', box(-30, 170, 0, -170), FIJI, true],
  ['a crossing box in a narrower one', FIJI, box(-20, 170, -15, -170), false],
  ['one side of a crossing box', box(-30, 170, 0, -170), box(-20, 172, -15, 175), true],
  ['a box between the two sides', box(-30, 170, 0, -170), box(-20, 0, -15, 10), false],
  ['a crossing box in a plain one', box(-30, 100, 0, 180), FIJI, false],
])('coversBox: %s', (_name, outer, inner, covered) => {
  expect(coversBox(outer, inner)).toBe(covered);
});

describe('regionToBox', () => {
  const region = (latitude: number, longitude: number, latitudeDelta: number, longitudeDelta: number) =>
    regionToBox({ latitude, longitude, latitudeDelta, longitudeDelta });

  test('a plain region', () => expect(region(29, -103, 2, 4)).toEqual(box(28, -105, 30, -101)));
  test('across the antimeridian on iOS, in either direction', () => {
    expect(region(-17, 179, 4, 6)).toEqual(box(-19, 176, -15, -178));
    expect(region(-17, -179, 4, 6)).toEqual(box(-19, 178, -15, -176));
  });
  // Google's bounds: east (-178) minus west (176).
  test('across the antimeridian on Android', () => expect(region(-17, 179, 4, -354)).toEqual(box(-19, 176, -15, -178)));
  test('all the way out', () => expect(region(0, 20, 200, 400)).toEqual(WORLD));
  // Google's two edges of the whole world are the same line.
  test('all the way out on Android', () => expect(region(0, 0, 170, 0)).toMatchObject({ west: -180, east: 180 }));
  test('nothing usable', () => {
    expect(region(NaN, 0, 1, 1)).toBeNull();
    expect(region(0, 0, 0, 0)).toBeNull();
  });
});

describe('regionAround', () => {
  test('no points', () => expect(regionAround([])).toBeNull());
  test('one point has room around it', () => {
    expect(regionAround([{ lat: 29, lon: -103 }])).toEqual({ latitude: 29, longitude: -103, latitudeDelta: 0.2, longitudeDelta: 0.2 });
  });
  test('every point is inside', () => {
    const points = [{ lat: 29, lon: -103 }, { lat: 39, lon: -105 }];
    const area = regionToBox(regionAround(points)!)!;
    expect(points.every((point) => inBox(point, area))).toBe(true);
  });
  test('points on both sides of the antimeridian are framed the short way round', () => {
    const points = [{ lat: -17, lon: 179 }, { lat: -17, lon: -179 }, { lat: -18, lon: 177 }];
    const region = regionAround(points)!;
    expect(region.longitudeDelta).toBeLessThan(10);
    expect(points.every((point) => inBox(point, regionToBox(region)!))).toBe(true);
  });
  test('points all over the world do not ask for more than there is', () => {
    const region = regionAround([{ lat: -80, lon: -179 }, { lat: 80, lon: 179 }])!;
    expect(region.latitudeDelta).toBeLessThanOrEqual(180);
    expect(region.longitudeDelta).toBeLessThanOrEqual(360);
  });
});
