import type { ComponentRef, Ref } from 'react';
import { Pressable, StyleSheet, Text, type View } from 'react-native';

import { fontFamily } from '../theme/fonts';
import { useColors } from '../theme/useColors';

type Props = {
  ref?: Ref<ComponentRef<typeof View>>;
  label: string;
  /** Read out in place of `label`, and starting with it, where that alone does not say what it is for. */
  fullLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  /** Looks disabled, but keeps the focus and still calls `onPress`, which must refuse. A browser reads it as busy. */
  waiting?: boolean;
  /** The main one of its screen. */
  primary?: boolean;
};

export function Button({ ref, label, fullLabel, onPress, disabled, waiting, primary }: Props) {
  const colors = useColors();
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={fullLabel}
      aria-disabled={disabled || waiting}
      // react-native-web takes aria-disabled from `disabled` alone, and that would lose the focus.
      aria-busy={waiting}
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.button,
        { borderColor: colors.primary },
        primary && { backgroundColor: colors.primary },
        (disabled || waiting) && styles.off,
      ]}>
      <Text style={[styles.label, { color: primary ? colors.background : colors.text }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 48, borderRadius: 8, borderWidth: 1, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.4 },
  label: { fontFamily: fontFamily.body, fontSize: 16, fontWeight: '700' },
});
