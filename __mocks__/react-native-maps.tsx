// Jest uses this in place of react-native-maps in every test: the real one is native code.
import { type PropsWithChildren, type Ref, useEffect, useImperativeHandle } from 'react';
import { View } from 'react-native';

export const animateToRegion = jest.fn();
export const getMapBoundaries = jest.fn();

type MapProps = PropsWithChildren<{ ref?: Ref<unknown>; onMapReady?: () => void }>;

export default function MapView({ ref, onMapReady, children, ...props }: MapProps) {
  useImperativeHandle(ref, () => ({ animateToRegion, getMapBoundaries }));
  useEffect(() => onMapReady?.(), [onMapReady]);
  return (
    <View testID="map" {...props}>
      {children}
    </View>
  );
}

export function Marker(props: { title: string }) {
  return <View testID={`pin ${props.title}`} {...props} />;
}
