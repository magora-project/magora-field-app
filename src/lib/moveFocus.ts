import type { ComponentRef } from 'react';
import { AccessibilityInfo, Platform, type View } from 'react-native';

/** Moves a screen reader, or a browser's focus, to `target`. On web it needs a `tabIndex`. */
export function moveFocus(target: ComponentRef<typeof View> | null | undefined): void {
  if (!target) return;
  if (Platform.OS === 'web') target.focus();
  else AccessibilityInfo.sendAccessibilityEvent(target, 'focus');
}
