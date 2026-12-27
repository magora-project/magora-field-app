import { useColorScheme } from 'react-native';

import { colors } from './tokens';

/** The colours for the device's light or dark setting. */
export function useColors() {
  return colors[useColorScheme() === 'dark' ? 'dark' : 'light'];
}
