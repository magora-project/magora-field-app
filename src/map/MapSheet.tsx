import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, PanResponder, ScrollView, StyleSheet, View } from 'react-native';

import { useColors } from '../theme/useColors';

export const LEVELS = ['peek', 'half', 'full'] as const;
export type Level = (typeof LEVELS)[number];
export type Heights = Record<Level, number>;

// The least of the list worth opening the sheet for.
const LIST_MIN = 120;
// The least of the map to leave: Google's map fails if it is moved while it has no height.
const MAP_MIN = 80;
// The most of the space the header takes. With large text it scrolls.
const HEADER_MOST = 0.45;
// Its grip and padding (`hold`, `grip` and `header` below), which HEADER_MOST does not limit.
const HEADER_EDGE = 44;
const SETTLE_MS = 200;

/** The three heights in a space `room` high: just the header, half the space, and all of it. */
export function sheetHeights(room: number, header: number): Heights {
  // `header` can be from before the window got smaller.
  const peek = Math.min(header, room, Math.ceil(room * HEADER_MOST) + HEADER_EDGE);
  return { peek, half: Math.max(peek, Math.min(room - MAP_MIN, Math.max(room / 2, peek + LIST_MIN))), full: room };
}

/** The level a drag ends at: the nearest one to where the sheet was heading. */
export function levelAt(height: number, heights: Heights): Level {
  return LEVELS.reduce((best, level) => (Math.abs(heights[level] - height) < Math.abs(heights[best] - height) ? level : best));
}

export const refuse = () => false;

type Props = {
  level: Level;
  heights: Heights;
  onLevel: (level: Level) => void;
  onHeaderHeight: (height: number) => void;
  /** Always in sight. Dragging it moves the sheet, so it must also hold buttons that do. */
  header: ReactNode;
  children: ReactNode;
};

/** A panel over the bottom of the screen, at one of three heights. */
export function MapSheet({ level, heights, onLevel, onHeaderHeight, header, children }: Props) {
  const colors = useColors();
  const rest = heights[level];
  const [height] = useState(() => new Animated.Value(rest));
  const [content, setContent] = useState(0);
  const headerMost = heights.full * HEADER_MOST;
  const scrolls = content > headerMost;
  const [still, setStill] = useState(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setStill, () => {});
  }, []);

  // What a drag needs, kept up to date without a new PanResponder: that would forget how far a
  // drag under way has come, and the sheet would jump. `from`: where that drag began, if one is.
  const now = useRef({ heights, rest, onLevel, still });
  const from = useRef<number | null>(null);
  useEffect(() => {
    now.current = { heights, rest, onLevel, still };
  }, [heights, rest, onLevel, still]);
  const drag = useMemo(() => {
    const settle = (to: number) =>
      Animated.timing(height, { toValue: to, duration: now.current.still ? 0 : SETTLE_MS, useNativeDriver: false }).start();
    return {
      settle,
      // eslint-disable-next-line react-hooks/refs -- read only while a drag runs, never in a render
      pan: PanResponder.create({
        // Not from the first touch, which can be a tap on a button.
        onMoveShouldSetPanResponder: (_event, { dx, dy }) => Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx),
        onPanResponderGrant: () => {
          // It can still be settling from the last move.
          height.stopAnimation((at) => {
            from.current = at;
          });
        },
        onPanResponderMove: (_event, { dy }) => {
          const { full, peek } = now.current.heights;
          height.setValue(Math.min(full, Math.max(peek, (from.current ?? now.current.rest) - dy)));
        },
        onPanResponderRelease: (_event, { dy, vy }) => {
          const next = levelAt((from.current ?? now.current.rest) - dy - vy * SETTLE_MS, now.current.heights);
          from.current = null;
          settle(now.current.heights[next]);
          now.current.onLevel(next);
        },
        onPanResponderTerminate: () => {
          from.current = null;
          settle(now.current.rest);
        },
      }),
    };
  }, [height]);

  useEffect(() => {
    // A drag settles when it ends.
    if (from.current === null) drag.settle(rest);
  }, [drag, rest]);

  return (
    <Animated.View testID="sheet" style={[styles.sheet, { height, backgroundColor: colors.background, borderColor: colors.muted }]}>
      <View
        testID="sheet header"
        // Not when the text scrolls: one drag cannot do both. The grip still moves the sheet.
        // Both keep the other handlers, or a drag under way at a change would never end.
        {...drag.pan.panHandlers}
        {...(scrolls ? { onMoveShouldSetResponder: refuse } : {})}
        onLayout={({ nativeEvent }) => onHeaderHeight(Math.ceil(nativeEvent.layout.height))}
        style={styles.header}>
        <View testID="sheet grip" {...drag.pan.panHandlers} {...(scrolls ? {} : { onMoveShouldSetResponder: refuse })} style={styles.hold}>
          <View style={[styles.grip, { backgroundColor: colors.primary }]} />
        </View>
        <ScrollView
          testID="sheet status"
          scrollEnabled={scrolls}
          onContentSizeChange={(_width, tall) => setContent(tall)}
          style={[styles.status, { maxHeight: headerMost }]}>
          {header}
        </ScrollView>
      </View>
      {/* Kept while the sheet closes over it, but a screen reader must not reach rows no one can see. */}
      <View
        collapsable={false}
        accessibilityElementsHidden={level === 'peek'}
        importantForAccessibility={level === 'peek' ? 'no-hide-descendants' : 'auto'}
        testID="sheet body"
        style={styles.body}>
        {children}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: 1,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    overflow: 'hidden',
  },
  header: { paddingHorizontal: 24, paddingBottom: 12 },
  status: { flexGrow: 0 },
  hold: { paddingTop: 12, paddingBottom: 16 },
  grip: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2 },
  body: { flex: 1 },
});
