import { Link } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Pressable, SectionList, StyleSheet, Text, View } from 'react-native';

import type { Node } from '../data/map';
import type { PlaceNode } from '../data/place';
import { inBox } from '../lib/geo';
import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';
import { LISTEN_DAYS, type MapData, type MapListen } from './useMapData';
import { emptyLine, listenLine, listenTitle, placeLine } from './words';

/** One thing on the map. */
export type Pin = { kind: 'place'; at: Node } | { kind: 'listen'; at: MapListen };

export const pinKey = ({ kind, at }: Pin) => `${kind} ${at.id}`;

const place = (at: Node): Pin => ({ kind: 'place', at });
const listen = (at: MapListen): Pin => ({ kind: 'listen', at });

const placeHref = (id: string) => ({ pathname: '/place/[id]' as const, params: { id } });

function PlaceWords({ place, opens }: { place: PlaceNode; opens: boolean }) {
  const colors = useColors();
  return (
    <>
      <Text style={[styles.name, { color: opens ? colors.link : colors.text }]}>{place.name}</Text>
      <Text style={[styles.line, { color: colors.text }]}>{placeLine(place)}</Text>
    </>
  );
}

/** A place in a list, as a row that opens its page. */
export function PlaceLink({ place }: { place: PlaceNode }) {
  const colors = useColors();
  return (
    <Link asChild href={placeHref(place.id)}>
      <Pressable
        accessibilityRole="link"
        style={StyleSheet.flatten([styles.row, styles.body, { backgroundColor: colors.surface, borderColor: colors.muted }])}>
        <PlaceWords place={place} opens />
      </Pressable>
    </Link>
  );
}

function Row({ pin, chosen, onShow }: { pin: Pin; chosen: boolean; onShow?: (pin: Pin) => void }) {
  const colors = useColors();
  // With no map to show it on, a place's row itself opens the place. A Listen has no page.
  if (!onShow && pin.kind === 'place') return <PlaceLink place={pin.at} />;
  const body =
    pin.kind === 'place' ? (
      <PlaceWords place={pin.at} opens={false} />
    ) : (
      <>
        <Text style={[styles.name, { color: colors.text }]}>{listenTitle(pin.at)}</Text>
        <Text style={[styles.line, { color: colors.text }]}>{listenLine(pin.at)}</Text>
      </>
    );
  const look = [styles.row, { backgroundColor: colors.surface, borderColor: chosen ? colors.live : colors.muted }];
  if (!onShow) return <View style={[look, styles.body]}>{body}</View>;
  return (
    <View style={look}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint="Shows it on the map"
        accessibilityState={{ selected: chosen }}
        onPress={() => onShow(pin)}
        style={[styles.body, styles.show]}>
        {body}
      </Pressable>
      {pin.kind === 'place' ? (
        <Link asChild href={placeHref(pin.at.id)}>
          <Pressable accessibilityRole="link" accessibilityLabel={`Open ${pin.at.name}`} style={styles.open}>
            <Text style={[styles.name, { color: colors.link }]}>Open</Text>
          </Pressable>
        </Link>
      ) : null}
    </View>
  );
}

type Props = { data: MapData; chosen?: Pin | null; taps?: number; onShow?: (pin: Pin) => void };

/**
 * Everything on the map as a list: what is in view, then the places that are not, so that
 * every pin can be reached without touching the map. `chosen` is marked, and
 * comes first if it was tapped on the map, on the latest of `taps`. A row chosen here is not moved up: a screen reader is on it.
 */
export function MapList({ data, chosen, taps = 0, onShow }: Props) {
  const colors = useColors();
  const { places, listens, area, everywhere } = data;
  const list = useRef<SectionList<Pin>>(null);
  useEffect(() => {
    if (taps) list.current?.getScrollResponder()?.scrollTo({ y: 0, animated: false });
  }, [taps]);
  const inView = places.filter((node) => inBox(node, area));
  const elsewhere = places.filter((node) => !inBox(node, area));
  const sections: { title: string; key: string; data: Pin[]; empty?: string | null }[] = [
    { key: 'places', title: everywhere ? 'Places' : 'Places in view', data: inView.map(place), empty: emptyLine('places', data) },
    {
      key: 'listens',
      title: `Listens${everywhere ? '' : ' in view'}, last ${LISTEN_DAYS} days`,
      data: listens.map(listen),
      empty: emptyLine('listens', data),
    },
  ];
  if (chosen && taps) sections.unshift({ key: 'chosen', title: 'Chosen on the map', data: [chosen] });
  if (elsewhere.length) sections.push({ key: 'others', title: 'Other places', data: elsewhere.map(place) });

  return (
    <SectionList
      ref={list}
      style={styles.list}
      contentContainerStyle={styles.content}
      sections={sections}
      stickySectionHeadersEnabled={false}
      keyExtractor={pinKey}
      renderItem={({ item }) => <Row pin={item} chosen={!!chosen && pinKey(chosen) === pinKey(item)} onShow={onShow} />}
      renderSectionHeader={({ section }) => (
        <Text accessibilityRole="header" aria-level={2} style={[styles.heading, { color: colors.text }]}>
          {section.title}
        </Text>
      )}
      renderSectionFooter={({ section }) =>
        !section.data.length && section.empty ? (
          <Text style={[styles.line, { color: colors.text }]}>{section.empty}</Text>
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: { paddingHorizontal: 24, paddingBottom: 32, gap: 8 },
  heading: { fontFamily: fontFamily.body, fontSize: 16, fontWeight: '700', paddingTop: 16 },
  row: { borderRadius: 8, borderWidth: 1, flexDirection: 'row' },
  body: { minHeight: 48, flexDirection: 'column', paddingHorizontal: 16, paddingVertical: 12, gap: 4 },
  show: { flex: 1 },
  open: { minWidth: 48, minHeight: 48, paddingHorizontal: 16, justifyContent: 'center' },
  name: { fontFamily: fontFamily.body, fontSize: 16, fontWeight: '700' },
  line: { fontFamily: fontFamily.body, fontSize: 16, lineHeight: 22 },
});
