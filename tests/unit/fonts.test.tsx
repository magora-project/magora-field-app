import { render, screen } from '@testing-library/react-native';
import { useFonts, type FontFamilyDefinition } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';

import RootLayout from '../../app/_layout';
import { fontFamily } from '../../src/theme/fonts';

jest.mock('expo-font', () => ({ useFonts: jest.fn() }));
jest.mock('expo-splash-screen', () => ({
  preventAutoHideAsync: jest.fn(() => Promise.resolve(true)),
  hideAsync: jest.fn(() => Promise.resolve()),
}));
jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  return { Stack: () => <Text>screens</Text> };
});

// Jest turns every asset into the number 1, so name each file to tell them apart.
jest.mock('../../assets/fonts/prodiga-regular.ttf', () => 'prodiga');
jest.mock('@expo-google-fonts/epilogue/400Regular', () => ({ Epilogue_400Regular: 'epilogue-400' }));
jest.mock('@expo-google-fonts/epilogue/700Bold', () => ({ Epilogue_700Bold: 'epilogue-700' }));
jest.mock('@expo-google-fonts/dm-mono/400Regular', () => ({ DMMono_400Regular: 'dm-mono-400' }));

const mockUseFonts = jest.mocked(useFonts);
const hide = jest.mocked(SplashScreen.hideAsync);
const prevent = jest.mocked(SplashScreen.preventAutoHideAsync);
// Called when app/_layout.tsx is imported, so read before any mock is cleared.
const heldOnImport = prevent.mock.calls.length;
beforeEach(() => hide.mockClear());

test('the splash screen is held as soon as the app loads', () => {
  expect(heldOnImport).toBe(1);
});

test('nothing renders until the fonts load, then the screens do', async () => {
  mockUseFonts.mockReturnValue([false, null]);
  await render(<RootLayout />);
  expect(screen.queryByText('screens')).toBeNull();
  expect(hide).not.toHaveBeenCalled();

  mockUseFonts.mockReturnValue([true, null]);
  await screen.rerender(<RootLayout />);
  expect(screen.getByText('screens')).toBeTruthy();
  expect(hide).toHaveBeenCalledTimes(1);
});

test('a font that fails to load does not block the app', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const error = new Error('font');
  mockUseFonts.mockReturnValue([false, error]);
  await render(<RootLayout />);
  expect(warn).toHaveBeenCalledWith('Fonts did not load', error);
  warn.mockRestore();
  expect(screen.getByText('screens')).toBeTruthy();
  expect(hide).toHaveBeenCalledTimes(1);
});

test('each family loads the right file for each weight', async () => {
  mockUseFonts.mockReturnValue([true, null]);
  await render(<RootLayout />);
  const families = mockUseFonts.mock.lastCall![0] as FontFamilyDefinition[];
  const faces = families.map(({ fontFamily: name, fontDefinitions }) => [
    name,
    fontDefinitions.map(({ path, weight }) => [weight, path]),
  ]);
  expect(faces).toEqual([
    ['Prodiga', [[400, 'prodiga']]],
    ['Epilogue', [[400, 'epilogue-400'], [700, 'epilogue-700']]],
    ['DMMono', [[400, 'dm-mono-400']]],
  ]);
  expect(fontFamily).toEqual({ display: 'Prodiga', body: 'Epilogue', mono: 'DMMono' });
});
