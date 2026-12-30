import { useIsFocused } from 'expo-router';
import { useEffect } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

/**
 * Says `text` aloud each time it changes, while its screen is in front. Only on iOS: VoiceOver
 * ignores the live regions that announce the same text elsewhere, which it also needs.
 */
export function useAnnounce(text: string): void {
  const inFront = useIsFocused();
  useEffect(() => {
    if (text && Platform.OS === 'ios' && inFront) AccessibilityInfo.announceForAccessibility(text);
  }, [text, inFront]);
}
