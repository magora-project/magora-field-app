import { DMMono_400Regular } from '@expo-google-fonts/dm-mono/400Regular';
import { Epilogue_400Regular } from '@expo-google-fonts/epilogue/400Regular';
import { Epilogue_700Bold } from '@expo-google-fonts/epilogue/700Bold';
import { useFonts, type FontFamilyDefinition } from 'expo-font';
import { useEffect } from 'react';

// `display` is set in capitals and has one weight; `body` also has 700.
export const fontFamily = { display: 'Prodiga', body: 'Epilogue', mono: 'DMMono' };

const FONTS: FontFamilyDefinition[] = [
  {
    fontFamily: fontFamily.display,
    // Source and licence: assets/fonts/SOURCES.md.
    fontDefinitions: [{ path: require('../../assets/fonts/prodiga-regular.ttf'), weight: 400 }],
  },
  {
    fontFamily: fontFamily.body,
    fontDefinitions: [
      { path: Epilogue_400Regular, weight: 400 },
      { path: Epilogue_700Bold, weight: 700 },
    ],
  },
  { fontFamily: fontFamily.mono, fontDefinitions: [{ path: DMMono_400Regular, weight: 400 }] },
];

/** True once the app can render: the fonts loaded, or one failed and text may use a fallback font. */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts(FONTS);
  useEffect(() => {
    if (error) console.warn('Fonts did not load', error);
  }, [error]);
  return loaded || error !== null;
}
