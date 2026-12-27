import { render, screen } from '@testing-library/react-native';
import { useFonts } from 'expo-font';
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

const mockUseFonts = jest.mocked(useFonts);
const hide = jest.mocked(SplashScreen.hideAsync);
beforeEach(() => hide.mockClear());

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
  mockUseFonts.mockReturnValue([false, new Error('font')]);
  await render(<RootLayout />);
  expect(screen.getByText('screens')).toBeTruthy();
  expect(hide).toHaveBeenCalledTimes(1);
});

test('every font family is loaded under the name the styles use', async () => {
  mockUseFonts.mockReturnValue([true, null]);
  await render(<RootLayout />);
  const families = mockUseFonts.mock.lastCall![0] as { fontFamily: string; fontDefinitions: { path: unknown }[] }[];
  expect(families.map((f) => f.fontFamily).sort()).toEqual(Object.values(fontFamily).sort());
  expect(fontFamily).toEqual({ display: 'Prodiga', body: 'Epilogue', mono: 'DMMono' });
  for (const { path } of families.flatMap((f) => f.fontDefinitions)) expect(path).toBeTruthy();
});
