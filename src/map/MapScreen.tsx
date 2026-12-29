import Constants from 'expo-constants';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';
import MapView, { Marker } from 'react-native-maps';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { type LatLon, type Region, regionAround, regionToBox, WORLD } from '../lib/geo';
import { fontFamily } from '../theme/fonts';
import { colors as themes } from '../theme/tokens';
import { useColors } from '../theme/useColors';
import { MapList, type Pin, pinKey } from './MapList';
import { type Level, LEVELS, MapSheet, sheetHeights } from './MapSheet';
import { Button, MapStatus } from './MapStatus';
import { useMapData } from './useMapData';
import { listenLine, listenTitle, placeLine } from './words';

// Where the portal's map starts. The app's moves to its pins once they load.
const START: Region = { latitude: 39.5, longitude: -105.5, latitudeDelta: 25, longitudeDelta: 25 };
// The map keeps its light look in dark mode: the brand has no dark map yet (design/DESIGN.md, caliche).
const pins = themes.light;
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
  const [level, setLevel] = useState<Level>('half');
  const [room, setRoom] = useState(0);
  const [header, setHeader] = useState(0);
  const heights = useMemo(() => sheetHeights(room, header), [room, header]);
  const step = (by: 1 | -1) => {
    const next = LEVELS[LEVELS.indexOf(level) + by];
    setLevel(next);
    AccessibilityInfo.announceForAccessibility(SAID[next]);
  };

  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  // The map is still to be moved to show every pin. Until then its own area is not the list's.
  const toFit = useRef(true);
  const [fits, setFits] = useState(0);
  const settled = area === WORLD && !placesReading.busy && !listensReading.busy;
  useEffect(() => {
    if (!ready || !settled || !toFit.current) return;
    const region = regionAround([...places, ...listens]);
    if (!region) return;
    toFit.current = false;
    map.current?.animateToRegion(region);
    // `places` and `listens` do not change once settled.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, settled, fits]);
  const showAll = () => {
    toFit.current = true;
    setChosen(null);
    setArea(WORLD);
    setFits((last) => last + 1);
  };

  const moved = useCallback(
    (region: Region) => {
      const box = toFit.current ? null : regionToBox(region);
      if (box) setArea(box);
    },
    [setArea],
  );

  const choose = (pin: Pin) => {
    setChosen(pin);
    if (level === 'peek') setLevel('half');
  };
  const show = (pin: Pin) => {
    setChosen(pin);
    if (level === 'full') setLevel('half');
    toFit.current = false;
    map.current?.animateToRegion({ ...coordinate(pin.at), latitudeDelta: 0.2, longitudeDelta: 0.2 });
  };

  return (
    <View style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <View style={styles.space} onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.height)}>
        {/* Above the sheet, not under it, so that a pin in view is never behind the list. */}
        <View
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
              onRegionChangeComplete={moved}>
              {places.map((at) => (
                <Marker
                  key={`place ${at.id}`}
                  coordinate={coordinate(at)}
                  title={at.name}
                  description={placeLine(at)}
                  pinColor={pins.brand}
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
          onHeaderHeight={setHeader}
          header={
            <MapStatus data={data} canMove={drawn}>
              <Button label="Raise list" disabled={level === 'full'} onPress={() => step(1)} />
              <Button label="Lower list" disabled={level === 'peek'} onPress={() => step(-1)} />
              {drawn ? <Button label="Show all" onPress={showAll} /> : null}
            </MapStatus>
          }>
          <MapList key={chosen ? pinKey(chosen) : 'none'} data={data} chosen={chosen} onShow={drawn ? show : undefined} />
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
