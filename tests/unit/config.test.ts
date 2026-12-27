import fs from 'fs';
import path from 'path';

import { ConfigError, getConfig, readEnv, type AppEnv } from '../../src/lib/config';

const root = path.resolve(__dirname, '..', '..');
const LOCAL: AppEnv = {
  EXPO_PUBLIC_APP_ENV: 'local',
  EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon',
  EXPO_PUBLIC_PORTAL_ORIGIN: 'http://127.0.0.1:8787',
};
const supabaseAt = (url: string) => () => getConfig({ ...LOCAL, EXPO_PUBLIC_SUPABASE_URL: url });

test('local env refuses a remote Supabase URL', () => {
  expect(supabaseAt('https://abc.supabase.co')).toThrow(ConfigError);
});

test('local env refuses a remote portal', () => {
  expect(() => getConfig({ ...LOCAL, EXPO_PUBLIC_PORTAL_ORIGIN: 'https://themagoraportal.org' })).toThrow(ConfigError);
});

test('local is the default', () => {
  const env = { ...LOCAL, EXPO_PUBLIC_APP_ENV: undefined };
  expect(getConfig(env).supabaseUrl).toBe('http://127.0.0.1:54321');
  expect(() => getConfig({ ...env, EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co' })).toThrow(ConfigError);
});

test('local env accepts the local stack', () => {
  expect(getConfig(LOCAL)).toEqual({
    supabaseUrl: 'http://127.0.0.1:54321',
    anonKey: 'anon',
    portalOrigin: 'http://127.0.0.1:8787',
  });
  const lan = { EXPO_PUBLIC_SUPABASE_URL: 'http://192.168.1.20:54321', EXPO_PUBLIC_PORTAL_ORIGIN: 'http://192.168.1.20:8787' };
  expect(getConfig({ ...LOCAL, ...lan })).toEqual({
    supabaseUrl: 'http://192.168.1.20:54321',
    anonKey: 'anon',
    portalOrigin: 'http://192.168.1.20:8787',
  });
});

test.each(['localhost', '10.0.2.2', '10.255.0.1', '172.16.0.1', '172.31.255.254', '192.168.0.1'])('local env accepts %s', (host) => {
  expect(supabaseAt(`http://${host}:54321`)()).toHaveProperty('supabaseUrl', `http://${host}:54321`);
});

test('local env refuses a public IP', () => {
  expect(supabaseAt('http://8.8.8.8:54321')).toThrow(ConfigError);
});

test.each(['172.15.0.1', '172.32.0.1', '192.169.0.1', '11.0.0.1', '127.0.0.2', '10.0.0.1.example.com', '192.168.evil.com', 'localhost.example.com', '127.0.0.1@example.com'])(
  'local env refuses %s',
  (host) => {
    expect(supabaseAt(`http://${host}`)).toThrow(ConfigError);
  },
);

test('staging accepts a remote host', () => {
  const env: AppEnv = {
    EXPO_PUBLIC_APP_ENV: 'staging',
    EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
    EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon',
    EXPO_PUBLIC_PORTAL_ORIGIN: 'https://staging.example.com/',
  };
  // The trailing slash goes, because callers append a path.
  expect(getConfig(env)).toEqual({ supabaseUrl: 'https://abc.supabase.co', anonKey: 'anon', portalOrigin: 'https://staging.example.com' });
});

test('an unknown environment is refused, not treated as staging', () => {
  expect(() => getConfig({ ...LOCAL, EXPO_PUBLIC_APP_ENV: 'production' })).toThrow(ConfigError);
});

test.each(['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_PORTAL_ORIGIN'] as const)('%s is required', (name) => {
  expect(() => getConfig({ ...LOCAL, [name]: undefined })).toThrow(name);
});

test.each(['not a url', 'ftp://127.0.0.1', 'http://127.0.0.1\\@evil.example', 'http://user@127.0.0.1', 'http://127.0.0.1/path', 'http://127.0.0.1?q'])('refuses the URL %s', (url) => {
  expect(supabaseAt(url)).toThrow(ConfigError);
});

test('readEnv names every variable literally', () => {
  const source = fs.readFileSync(path.join(root, 'src/lib/config.ts'), 'utf8');
  for (const name of Object.keys(LOCAL)) expect(source).toContain(`process.env.${name}`);
  expect(source).not.toContain('env = process.env');
  const names = Object.keys(LOCAL) as (keyof AppEnv)[];
  const saved = { ...process.env };
  try {
    for (const name of names) process.env[name] = `value of ${name}`;
    expect(readEnv()).toEqual(Object.fromEntries(names.map((name) => [name, `value of ${name}`])));
  } finally {
    process.env = saved;
  }
});

test('eas profiles set the env the guard reads', () => {
  const { build } = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8'));
  expect(Object.keys(build).sort()).toEqual(['local', 'staging']);
  expect(build.local.env.EXPO_PUBLIC_APP_ENV).toBe('local');
  expect(build.staging.env.EXPO_PUBLIC_APP_ENV).toBe('staging');
  // Separate EAS environments: a local build must not receive staging's variables.
  expect(build.local.environment).toBe('development');
  expect(build.staging.environment).toBe('preview');
  for (const profile of Object.values<{ env: object }>(build)) expect(Object.keys(profile.env)).toEqual(['EXPO_PUBLIC_APP_ENV']);
});

test.each([
  ['local', true],
  ['staging', false],
])('Android may use plain http in a %s build: %s', (appEnv, allowed) => {
  const saved = process.env.EXPO_PUBLIC_APP_ENV;
  process.env.EXPO_PUBLIC_APP_ENV = appEnv;
  try {
    jest.isolateModules(() => {
      const { plugins } = jest.requireActual('../../app.config').default;
      const cleartext = ['expo-build-properties', { android: { usesCleartextTraffic: true } }];
      expect(plugins.some((p: unknown) => JSON.stringify(p) === JSON.stringify(cleartext))).toBe(allowed);
    });
  } finally {
    if (saved === undefined) delete process.env.EXPO_PUBLIC_APP_ENV;
    else process.env.EXPO_PUBLIC_APP_ENV = saved;
  }
});
