// The v4 colours from design/DESIGN.md, as a literal copy: the app does not
// parse that file. tests/unit/tokens.test.ts fails if the two differ.
const light = {
  primary: '#494E3A',
  secondary: '#2E3226',
  background: '#F3EFE4',
  surface: '#FFFDF7',
  text: '#111111',
  accent: '#E0502A',
  muted: '#D1D1A7',
  brand: '#3F7350',
  link: '#24503A',
  live: '#3F7350',
  door_button: '#000000',
  caliche: '#D9CFB6',
  error: '#C0392B',
  poster_sand: '#D1D1A7',
  poster_olive: '#494E3A',
  poster_black: '#000000',
  poster_sage: '#838F63',
  poster_wine: '#4E1623',
};

export type ColorRole = keyof typeof light;

export const colors: Record<'light' | 'dark', Record<ColorRole, string>> = {
  light,
  dark: {
    primary: '#9CC4A6',
    secondary: '#2E3226',
    background: '#14160F',
    surface: '#1D2017',
    text: '#E9E6D6',
    accent: '#F07A52',
    muted: '#262A1F',
    brand: '#9CC4A6',
    link: '#9CC4A6',
    live: '#9CC4A6',
    door_button: '#000000',
    caliche: '#D9CFB6',
    error: '#FB7A6A',
    poster_sand: '#D1D1A7',
    poster_olive: '#494E3A',
    poster_black: '#000000',
    poster_sage: '#838F63',
    poster_wine: '#4E1623',
  },
};

// Tab labels on the dark chrome. DESIGN.md gives this colour in prose, not as a token.
export const chromeLabel = '#C9CBA6';
