import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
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

test.each(['localhost', '10.0.2.2', '10.255.0.1', '172.16.0.1', '172.20.0.1', '172.31.255.254', '192.168.0.1'])('local env accepts %s', (host) => {
  expect(supabaseAt(`http://${host}:54321`)()).toHaveProperty('supabaseUrl', `http://${host}:54321`);
});

test('local env refuses a public IP', () => {
  expect(supabaseAt('http://8.8.8.8:54321')).toThrow(ConfigError);
});

test.each([
  // Just outside each range.
  '172.15.0.1', '172.32.0.1', '192.167.0.1', '192.169.0.1', '9.0.0.1', '11.0.0.1', '100.0.0.1', '104.16.0.1', '127.0.0.2', '0.0.0.0', '169.254.169.254',
  // Names that only look local.
  '10.0.0.1.example.com', '172.16.0.1.example.com', '192.168.0.1.example.com', '127.0.0.1.example.com', '192.168.evil.com', '10.evil.com', 'localhost.example.com',
  'evil-localhost', 'evil.localhost', '127-0.0.1', '127.0-0.1', '127.0.0-1', '10-0.0.1', '172-16.0.1', '172.16-0.1', '192-168.0.1', '192.168-0.1',
  // Credentials, IPv6, and an octal first octet (010 is 8).
  '127.0.0.1@example.com', '[::1]', '[::ffff:8.8.8.8]', '010.0.0.1',
])(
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

test('staging refuses plain http', () => {
  expect(() => getConfig({ ...LOCAL, EXPO_PUBLIC_APP_ENV: 'staging' })).toThrow(ConfigError);
});

test.each(['production', 'LOCAL', 'Staging', 'staging ', 'development'])('the unknown environment "%s" is refused, not treated as staging', (appEnv) => {
  const remote = { EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co', EXPO_PUBLIC_PORTAL_ORIGIN: 'https://staging.example.com' };
  expect(() => getConfig({ ...LOCAL, ...remote, EXPO_PUBLIC_APP_ENV: appEnv })).toThrow(ConfigError);
});

// Another parser could read the raw string differently, so the checked form is what callers get.
test.each([
  ['http://LOCALHOST:80', 'http://localhost'],
  ['http://127.1:54321', 'http://127.0.0.1:54321'],
])('%s is returned as %s', (url, origin) => {
  expect(supabaseAt(url)().supabaseUrl).toBe(origin);
});

test.each(['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_SUPABASE_ANON_KEY', 'EXPO_PUBLIC_PORTAL_ORIGIN'] as const)('%s is required', (name) => {
  expect(() => getConfig({ ...LOCAL, [name]: undefined })).toThrow(name);
  expect(() => getConfig({ ...LOCAL, [name]: '' })).toThrow(`${name} is not set`);
});

test.each(['not a url', 'ftp://127.0.0.1', 'ws://127.0.0.1', 'http://127.0.0.1\\@evil.example', 'http://user@127.0.0.1', 'http://127.0.0.1/path', 'http://127.0.0.1?q', 'http://127.0.0.1#h'])('refuses the URL %s', (url) => {
  expect(supabaseAt(url)).toThrow(ConfigError);
});

test('readEnv names every variable literally', () => {
  const source = fs.readFileSync(path.join(root, 'src/lib/config.ts'), 'utf8');
  for (const name of Object.keys(LOCAL)) expect(source).toContain(`process.env.${name}`);
  expect(source).not.toContain('env = process.env');
  const names = Object.keys(LOCAL) as (keyof AppEnv)[];
  const saved = readEnv();
  // Changed in place: Expo's Jest transform reads the original process.env object.
  try {
    for (const name of names) process.env[name] = `value of ${name}`;
    // Names only, so a failure never prints a value from .env.local.
    expect(names.filter((name) => readEnv()[name] !== `value of ${name}`)).toEqual([]);
    // With no argument, getConfig reads the same variables.
    expect(() => getConfig()).toThrow('EXPO_PUBLIC_APP_ENV is value of EXPO_PUBLIC_APP_ENV');
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
});

test('eas profiles set the env the guard reads', () => {
  const { build } = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8'));
  expect(Object.keys(build).sort()).toEqual(['local', 'staging']);
  expect(build.local.env.EXPO_PUBLIC_APP_ENV).toBe('local');
  expect(build.staging.env.EXPO_PUBLIC_APP_ENV).toBe('staging');
  // TestFlight and Play internal testing take only store builds (spec §1).
  expect(build.staging.distribution).toBe('store');
  // Separate EAS environments: a local build must not receive staging's variables.
  expect(build.local.environment).toBe('development');
  expect(build.staging.environment).toBe('preview');
  for (const profile of Object.values<{ env: object }>(build)) expect(Object.keys(profile.env)).toEqual(['EXPO_PUBLIC_APP_ENV']);
});

test.each([
  ['local', true],
  ['staging', false],
  // As in getConfig, which then allows only local addresses.
  [undefined, true],
])('Android may use plain http in a %s build: %s', (appEnv, allowed) => {
  const saved = process.env.EXPO_PUBLIC_APP_ENV;
  if (appEnv === undefined) delete process.env.EXPO_PUBLIC_APP_ENV;
  else process.env.EXPO_PUBLIC_APP_ENV = appEnv;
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

test('the Google Maps key goes to the Android build only, and the app learns just whether there is one', () => {
  const load = () => {
    let config: { android?: object; extra?: object } = {};
    jest.isolateModules(() => {
      config = jest.requireActual('../../app.config').default;
    });
    return config;
  };
  const saved = process.env.GOOGLE_MAPS_ANDROID_KEY;
  try {
    process.env.GOOGLE_MAPS_ANDROID_KEY = 'made-up';
    const { android, ...rest } = load();
    expect(android).toEqual({ config: { googleMaps: { apiKey: 'made-up' } } });
    expect(rest.extra).toEqual({ androidMapKey: true });
    expect(JSON.stringify(rest)).not.toContain('made-up');
    delete process.env.GOOGLE_MAPS_ANDROID_KEY;
    expect(load()).toMatchObject({ android: {}, extra: { androidMapKey: false } });
  } finally {
    if (saved === undefined) delete process.env.GOOGLE_MAPS_ANDROID_KEY;
    else process.env.GOOGLE_MAPS_ANDROID_KEY = saved;
  }
});

// Expo itself decides what writes the key: react-native-maps has a plugin of its own, which would
// remove it. An upgrade can change that, and the map would crash in an Android build.
test('the Google Maps key reaches the Android manifest, and not the public settings', () => {
  const run = (type: string) =>
    execFileSync(process.execPath, ['node_modules/expo/bin/cli', 'config', '--type', type, '--json'], {
      cwd: root,
      env: { ...process.env, NODE_ENV: 'development', GOOGLE_MAPS_ANDROID_KEY: 'made-up', CI: '1', EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1' },
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString();
  const config = JSON.parse(run('introspect'));
  const [application] = config._internal.modResults.android.manifest.manifest.application;
  expect(application['meta-data'].map((item: { $: object }) => item.$)).toContainEqual({
    'android:name': 'com.google.android.geo.API_KEY',
    'android:value': 'made-up',
  });
  expect(run('public')).not.toContain('made-up');
}, 60_000);

// What the iPhone app is built with, as Expo writes it (docs/iphone-build.md). In a folder of
// its own: Expo would add to the ios/ folder that an earlier build left in this one.
test.each(['local', undefined, 'staging'])('the iOS settings of a build whose environment is %s', (appEnv) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ios-settings-'));
  try {
    for (const name of ['app.config.ts', 'package.json']) fs.copyFileSync(path.join(root, name), path.join(dir, name));
    for (const name of ['assets', 'node_modules']) fs.symlinkSync(path.join(root, name), path.join(dir, name));
    const env: NodeJS.ProcessEnv = { ...process.env, NODE_ENV: 'development', CI: '1', EXPO_NO_TELEMETRY: '1', EXPO_OFFLINE: '1' };
    delete env.EXPO_PUBLIC_APP_ENV;
    if (appEnv) env.EXPO_PUBLIC_APP_ENV = appEnv;
    const cli = path.join(root, 'node_modules/expo/bin/cli');
    const out = execFileSync(process.execPath, [cli, 'config', '--type', 'introspect', '--json'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'ignore'] });
    const { ios } = JSON.parse(out.toString());
    const staging = appEnv === 'staging';
    // Only staging uses the real one: a free Apple Account must never register it.
    expect(ios.bundleIdentifier).toBe(staging ? 'org.magora.field' : 'org.magora.field.local');
    expect(ios.infoPlist).toMatchObject({
      UIBackgroundModes: ['audio'],
      ITSAppUsesNonExemptEncryption: false,
      NSMicrophoneUsageDescription: expect.stringContaining('listens'),
      NSLocationWhenInUseUsageDescription: expect.stringContaining('location'),
    });
    expect('NSLocalNetworkUsageDescription' in ios.infoPlist).toBe(!staging);
    // Plain http, to an address on the Wi-Fi and nowhere else.
    if (!staging) expect(ios.infoPlist.NSAppTransportSecurity).toEqual({ NSAllowsLocalNetworking: true });
    expect(ios.infoPlist).not.toHaveProperty('NSLocationAlwaysAndWhenInUseUsageDescription');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

// `expo prebuild` rewrites these two when they are `expo start`, which would leave the
// checkout changed after every iPhone build.
test('an iPhone build leaves package.json as it is', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  expect(scripts).toMatchObject({ ios: 'expo run:ios', android: 'expo run:android' });
});
