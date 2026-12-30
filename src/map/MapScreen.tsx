import Constants from 'expo-constants';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '../components/Button';
import { inBox, type LatLon, type Region, regionAround, regionToBox, WORLD } from '../lib/geo';
import { fontFamily } from '../theme/fonts';
import { colors as themes } from '../theme/tokens';
import { useColors } from '../theme/useColors';
import { MapList, type Pin } from './MapList';
import { type Level, LEVELS, MapSheet, sheetHeights } from './MapSheet';
import { MapStatus } from './MapStatus';
import { useMapData } from './useMapData';
import { listenLine, listenTitle, placeLine } from './words';

// Where the portal's map starts. The app's moves to its pins once they load.
const START: Region = { latitude: 39.5, longitude: -105.5, latitudeDelta: 25, longitudeDelta: 25 };
// The map keeps its light look in dark mode: the brand has no dark map yet (design/DESIGN.md, caliche).
const pins = themes.light;
const RESIZE_MS = 100;
// A pan can start a moment after the touch, and a double tap zooms after it ends.
const TOUCH_MS = 500;
const SAID: Record<Level, string> = { peek: 'List closed', half: 'List half open', full: 'List fully open' };

/** Google's map crashes on Android without a key (docs/android-map-key.md). Apple's needs none. */
const canDraw = () => Platform.OS !== 'android' || Constants.expoConfig?.extra?.androidMapKey === true;

const coordinate = ({ lat, lon }: LatLon) => ({ latitude: lat, longitude: lon });

export function MapScreen() {
  const data = useMapData();
  const { places, listens, area, placesReading, listensReading, setArea } = data;
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const drawn = canDraw();

  const [chosen, setChosen] = useState<Pin | null>(null);
  // Counts the taps on pins; 0 while the chosen one was chosen by its row.
  const [taps, setTaps] = useState(0);
  const [level, setLevel] = useState<Level>('half');
  const [room, setRoom] = useState(0);
  const [header, setHeader] = useState(0);
  const heights = useMemo(() => sheetHeights(room, header), [room, header]);
  // Only ever taller: the header's text changes with each read, and a map that changed size
  // with it would report a new area, which is a new read, and so on for good.
  const headerHeight = useCallback((height: number) => setHeader((last) => Math.max(last, height)), []);
  const step = (by: 1 | -1) => {
    const next = LEVELS[LEVELS.indexOf(level) + by];
    setLevel(next);
    AccessibilityInfo.announceForAccessibility(SAID[next]);
  };

  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  // The map is still to be moved to show every pin.
  const toFit = useRef(true);
  // Someone chose what the map shows. Until then the list has everything, also what does not
  // fit on the map, whatever area the map reports.
  const steered = useRef(false);
  const touch = useRef({ down: false, at: -Infinity });
  const [fits, setFits] = useState(0);
  const settled = area === WORLD && !placesReading.busy && !listensReading.busy;
  useEffect(() => {
    if (!ready || !settled || !toFit.current) return;
    const region = regionAround([...places, ...listens]);
    if (!region) return;
    // With a part missing, it is done again once that loads.
    toFit.current = Boolean(placesReading.problem || listensReading.problem);
    steered.current = false;
    // A tap that has ended did not ask for this move.
    touch.current.at = -Infinity;
    map.current?.animateToRegion(region);
    // What it reads does not change once settled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, settled, fits]);
  const showAll = () => {
    toFit.current = true;
    steered.current = false;
    setChosen(null);
    setArea(WORLD);
    setFits((last) => last + 1);
  };

  const moved = useCallback(
    (region: Region) => {
      const box = steered.current ? regionToBox(region) : null;
      if (box) setArea(box);
    },
    [setArea],
  );
  const steer = () => {
    steered.current = true;
    toFit.current = false;
  };
  // The map also moves by itself, and when the sheet resizes it. Only a touch makes it someone's
  // choice, and only once the map moves: a tap alone is not one. Google's map, which also centres a
  // tapped pin, says itself which moves are gestures. Apple's never does, so there touches count.
  const touched = (down: boolean) => {
    touch.current = { down, at: performance.now() };
  };
  const moving = (_region: Region, { isGesture }: { isGesture?: boolean } = {}) => {
    const byTouch = touch.current.down || performance.now() - touch.current.at < TOUCH_MS;
    if (Platform.OS === 'android' ? isGesture : byTouch) steer();
  };
  // Google's map does not report the new area when only its size changes.
  const resized = () => {
    // Asked before it is ready, Google's map crashes the app.
    if (Platform.OS !== 'android' || !ready || !steered.current) return;
    setTimeout(async () => {
      const edges = await map.current?.getMapBoundaries().catch(() => null);
      if (!edges || !steered.current) return;
      const { northEast, southWest } = edges;
      moved({
        latitude: (northEast.latitude + southWest.latitude) / 2,
        longitude: southWest.longitude + ((northEast.longitude - southWest.longitude + 360) % 360) / 2,
        latitudeDelta: northEast.latitude - southWest.latitude,
        longitudeDelta: northEast.longitude - southWest.longitude,
      });
    }, RESIZE_MS);
  };

  const choose = (pin: Pin) => {
    setChosen(pin);
    setTaps((last) => last + 1);
    if (level === 'peek') setLevel('half');
  };
  const show = (pin: Pin) => {
    setChosen(pin);
    setTaps(0);
    if (level === 'full') setLevel('half');
    steer();
    AccessibilityInfo.announceForAccessibility(`${pin.kind === 'place' ? pin.at.name : listenTitle(pin.at)}, shown on the map`);
    map.current?.animateToRegion({ ...coordinate(pin.at), latitudeDelta: 0.2, longitudeDelta: 0.2 });
  };

  // A Listen can be taken back after it was chosen, or newer ones can take its place in a full
  // answer. Either way its pin is gone.
  const listenNow = chosen?.kind === 'listen' ? listens.find(({ id }) => id === chosen.at.id) : undefined;
  const gone = chosen?.kind === 'listen' && listensReading.known && inBox(chosen.at, area) && !listenNow;
  // Its listener can add a name or remove a recording after posting. Kept, for when it is out of
  // view and so not in `listens`, whose objects are new each time: only their content tells.
  if (listenNow && JSON.stringify(listenNow) !== JSON.stringify(chosen?.at)) setChosen({ kind: 'listen', at: listenNow });
  // As the last answer has it: a place can have gone offline since, or be off the map.
  const placeNow = chosen?.kind === 'place' ? places.find(({ id }) => id === chosen.at.id) : undefined;
  if (gone || (chosen?.kind === 'place' && !placeNow)) setChosen(null);
  const chosenNow: Pin | null = placeNow ? { kind: 'place', at: placeNow } : chosen;

  return (
    <View style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View testID="room" style={styles.space} onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.height)}>
        {/* Above the sheet, not under it, so that a pin in view is never behind the list. */}
        <View
          // Android would move the map to another parent, and so restart it, as this comes and goes.
          collapsable={false}
          testID="map space"
          onTouchStart={() => touched(true)}
          onTouchEnd={() => touched(false)}
          onTouchCancel={() => touched(false)}
          onLayout={resized}
          accessibilityElementsHidden={level === 'full'}
          importantForAccessibility={level === 'full' ? 'no-hide-descendants' : 'auto'}
          style={[styles.map, { bottom: Math.min(heights[level], heights.half) }]}>
          {drawn ? (
            <MapView
              ref={map}
              style={styles.space}
              initialRegion={START}
              userInterfaceStyle="light"
              toolbarEnabled={false}
              onMapReady={() => setReady(true)}
              onRegionChangeStart={moving}
              onRegionChangeComplete={moved}>
              {places.map((at) => (
                <Marker
                  key={`place ${at.id}`}
                  coordinate={coordinate(at)}
                  title={at.name}
                  description={placeLine(at)}
                  // Android keeps only a colour's hue, and Apple's pins ignore the opacity.
                  pinColor={at.is_active ? pins.brand : pins.poster_sage}
                  opacity={at.is_active ? 1 : 0.5}
                  onPress={() => choose({ kind: 'place', at })}
                />
              ))}
              {listens.map((at) => (
                <Marker
                  key={`listen ${at.id}`}
                  coordinate={coordinate(at)}
                  title={listenTitle(at)}
                  description={listenLine(at)}
                  pinColor={pins.poster_wine}
                  onPress={() => choose({ kind: 'listen', at })}
                />
              ))}
            </MapView>
          ) : (
            <Text accessibilityRole="alert" style={[styles.missing, { color: colors.error }]}>
              This build of Magora has no map key, so the map cannot be drawn. Everything on it is in the list below.
            </Text>
          )}
        </View>
        <MapSheet
          level={level}
          heights={heights}
          onLevel={setLevel}
          onHeaderHeight={headerHeight}
          header={
            <MapStatus data={data} canMove={drawn}>
              <Button label="Raise list" disabled={level === 'full'} onPress={() => step(1)} />
              <Button label="Lower list" disabled={level === 'peek'} onPress={() => step(-1)} />
              {drawn ? <Button label="Show all" onPress={showAll} /> : null}
            </MapStatus>
          }>
          <MapList data={data} chosen={chosenNow} taps={taps} onShow={ready ? show : undefined} />
        </MapSheet>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  space: { flex: 1 },
  map: { position: 'absolute', top: 0, left: 0, right: 0 },
  missing: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 22, padding: 24 },
});
