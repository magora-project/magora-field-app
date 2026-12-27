/**
 * @jest-environment node
 */
// The config guard (plan Task 8). With EXPO_PUBLIC_APP_ENV unset or `local`,
// no remote host may get through; anything the guard does not recognise is
// refused. Needs no stack. Every key here is a placeholder.
import fs from 'fs';
import path from 'path';

import { ConfigError, getConfig, readEnv, type AppEnv } from '../../src/lib/config';

const root = path.resolve(__dirname, '..', '..');

const LOCAL: AppEnv = {
  EXPO_PUBLIC_APP_ENV: 'local',
  EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'placeholder-key',
  EXPO_PUBLIC_PORTAL_ORIGIN: 'http://127.0.0.1:8787',
};
const STAGING: AppEnv = {
  EXPO_PUBLIC_APP_ENV: 'staging',
  EXPO_PUBLIC_SUPABASE_URL: 'https://staging.example.com',
  EXPO_PUBLIC_SUPABASE_ANON_KEY: 'placeholder-key',
  EXPO_PUBLIC_PORTAL_ORIGIN: 'https://portal.example.com',
};
const URL_VARS = ['EXPO_PUBLIC_SUPABASE_URL', 'EXPO_PUBLIC_PORTAL_ORIGIN'] as const;

describe('getConfig, local', () => {
  test('local env refuses a remote Supabase URL', () => {
    expect(() => getConfig({ ...LOCAL, EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co' })).toThrow(ConfigError);
  });

  test('local env refuses a remote portal', () => {
    expect(() => getConfig({ ...LOCAL, EXPO_PUBLIC_PORTAL_ORIGIN: 'https://themagoraportal.org' })).toThrow(ConfigError);
  });

  test('local env accepts the local stack', () => {
    expect(getConfig(LOCAL)).toEqual({
      supabaseUrl: 'http://127.0.0.1:54321',
      anonKey: 'placeholder-key',
      portalOrigin: 'http://127.0.0.1:8787',
    });
    expect(
      getConfig({
        ...LOCAL,
        EXPO_PUBLIC_SUPABASE_URL: 'http://192.168.1.20:54321',
        EXPO_PUBLIC_PORTAL_ORIGIN: 'http://192.168.1.20:8787',
      }),
    ).toEqual({
      supabaseUrl: 'http://192.168.1.20:54321',
      anonKey: 'placeholder-key',
      portalOrigin: 'http://192.168.1.20:8787',
    });
  });

  test('local env refuses a public IP', () => {
    expect(() => getConfig({ ...LOCAL, EXPO_PUBLIC_SUPABASE_URL: 'http://8.8.8.8:54321' })).toThrow(ConfigError);
  });

  test('an unset EXPO_PUBLIC_APP_ENV is local', () => {
    const unset: AppEnv = { ...LOCAL, EXPO_PUBLIC_APP_ENV: undefined };
    expect(getConfig(unset).supabaseUrl).toBe('http://127.0.0.1:54321');
    expect(() => getConfig({ ...unset, EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co' })).toThrow(ConfigError);
  });

  describe.each(URL_VARS)('%s', (name) => {
    test.each([
      'http://localhost:54321',
      'http://LOCALHOST:54321',
      'http://127.0.0.1',
      'http://10.0.2.2:54321',
      'http://10.0.0.0',
      'http://10.255.255.255',
      'http://172.16.0.0',
      'http://172.20.0.1',
      'http://172.29.0.1',
      'http://172.31.255.255',
      'http://192.168.0.0',
      'http://192.168.255.255',
      'https://192.168.1.20:65535',
      'HTTP://192.168.1.20:54321',
    ])('accepts %s', (url) => {
      expect(() => getConfig({ ...LOCAL, [name]: url })).not.toThrow();
    });

    test.each([
      // Just outside each range.
      'http://9.255.255.255',
      'http://11.0.0.0',
      'http://172.15.255.255',
      'http://172.32.0.0',
      'http://192.167.255.255',
      'http://192.169.0.0',
      'http://127.0.0.2',
      'http://0.0.0.0',
      'http://169.254.169.254',
      'http://100.0.0.1',
      'http://104.16.0.1',
      // Names that only look local.
      'http://127.0.0.1.example.com',
      'http://localhost.example.com',
      'http://localhost.',
      'http://10.evil.com',
      'http://10.0.0.1.evil.com',
      'http://172.16.0.1.evil.com',
      'http://192.168.1.20.evil.com',
      'http://evil-localhost',
      'http://evil.localhost',
      'http://evil.127.0.0.1',
      'http://1.10.0.0.1',
      'http://1.172.16.0.1',
      'http://1.192.168.1.20',
      'http://127-0.0.1',
      'http://127.0-0.1',
      'http://127.0.0-1',
      'http://10-0.0.1',
      'http://172-16.0.1',
      'http://172.16-0.1',
      'http://192-168.1.20',
      'http://192.168-1.20',
      'http://evil.com/127.0.0.1',
      'http://evil.com?127.0.0.1',
      'http://evil.com#127.0.0.1',
      // Credentials, and characters URL parsers disagree on.
      'http://127.0.0.1@evil.com',
      'http://127.0.0.1:54321@evil.com',
      'http://user:pass@127.0.0.1:54321',
      'http://evil.com\\@127.0.0.1',
      'http://127.0.0.1\\@evil.com',
      'http://127.0.0.1%2eevil.com',
      'http://127.0.0.1\n.evil.com',
      'http://127.0.0.1\n',
      ' http://127.0.0.1',
      // Other spellings of an address: 010 is octal 8 to many parsers.
      'http://010.0.0.1',
      'http://10.010.0.1',
      'http://10.01.0.1',
      'http://172.16.010.1',
      'http://192.168.010.1',
      'http://10.0.0.256',
      'http://10.1',
      'http://2130706433',
      'http://0x7f.0.0.1',
      'http://[::1]:54321',
      'http://[::ffff:8.8.8.8]',
      // Not a bare http(s) origin.
      'http://127.0.0.1:65536',
      'http://127.0.0.1:',
      'http://127.0.0.1/path',
      'http://127.0.0.1//',
      '127.0.0.1:54321',
      '//127.0.0.1',
      'ftp://127.0.0.1',
      'http://',
      'not a url',
      '',
      undefined,
    ])('refuses %j', (url) => {
      expect(() => getConfig({ ...LOCAL, [name]: url })).toThrow(ConfigError);
    });
  });
});

describe('getConfig, any environment', () => {
  test('staging accepts remote hosts', () => {
    expect(getConfig(STAGING)).toEqual({
      supabaseUrl: 'https://staging.example.com',
      anonKey: 'placeholder-key',
      portalOrigin: 'https://portal.example.com',
    });
  });

  test('the scheme is matched in any case', () => {
    expect(() => getConfig({ ...STAGING, EXPO_PUBLIC_SUPABASE_URL: 'HTTPS://staging.example.com' })).not.toThrow();
  });

  test.each(['', 'Staging', 'staging ', 'production', 'prod', 'development', 'constructor'])(
    'refuses the unrecognised environment %j',
    (appEnv) => {
      expect(() => getConfig({ ...STAGING, EXPO_PUBLIC_APP_ENV: appEnv })).toThrow(ConfigError);
      expect(() => getConfig({ ...LOCAL, EXPO_PUBLIC_APP_ENV: appEnv })).toThrow(ConfigError);
    },
  );

  test.each(URL_VARS)('staging refuses a missing, malformed or plain-http %s', (name) => {
    for (const url of [undefined, '', 'not a url', 'https://', 'https://u:p@example.com', 'http://example.com']) {
      expect(() => getConfig({ ...STAGING, [name]: url })).toThrow(ConfigError);
    }
  });

  test.each([undefined, '', ' '])('refuses the anon key %j', (key) => {
    expect(() => getConfig({ ...LOCAL, EXPO_PUBLIC_SUPABASE_ANON_KEY: key })).toThrow(ConfigError);
    expect(() => getConfig({ ...STAGING, EXPO_PUBLIC_SUPABASE_ANON_KEY: key })).toThrow(ConfigError);
  });

  test('drops a trailing slash, so callers can append a path', () => {
    const config = getConfig({ ...LOCAL, EXPO_PUBLIC_PORTAL_ORIGIN: 'http://127.0.0.1:8787/' });
    expect(config.portalOrigin).toBe('http://127.0.0.1:8787');
  });

  test('an error names the variable, never its value', () => {
    for (const url of ['https://user:hunter2@evil.com', 'https://hunter2.evil.com']) {
      let message = '';
      try {
        getConfig({ ...LOCAL, EXPO_PUBLIC_SUPABASE_URL: url });
      } catch (error) {
        message = String(error);
      }
      expect(message).toContain('EXPO_PUBLIC_SUPABASE_URL');
      expect(message).not.toMatch(/hunter2|evil\.com/);
    }
  });
});

describe('build-time environment', () => {
  // Changed in place: Expo's Jest transform reads the original process.env object.
  const saved = readEnv();
  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  test('readEnv names every variable literally', () => {
    const source = fs.readFileSync(path.join(root, 'src/lib/config.ts'), 'utf8');
    expect(source).toContain('process.env.EXPO_PUBLIC_APP_ENV');
    expect(source).toContain('process.env.EXPO_PUBLIC_SUPABASE_URL');
    expect(source).toContain('process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY');
    expect(source).toContain('process.env.EXPO_PUBLIC_PORTAL_ORIGIN');
    expect(source).not.toContain('env = process.env');
    // Outside comments, process.env appears only as those four member accesses.
    const code = source.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    expect(code.match(/process\.env\b(?:\.\w+)?/g)?.sort()).toEqual([
      'process.env.EXPO_PUBLIC_APP_ENV',
      'process.env.EXPO_PUBLIC_PORTAL_ORIGIN',
      'process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY',
      'process.env.EXPO_PUBLIC_SUPABASE_URL',
    ]);
  });

  test('readEnv returns each variable under its own name', () => {
    Object.assign(process.env, STAGING);
    const env = readEnv();
    expect(Object.keys(env).sort()).toEqual(Object.keys(STAGING).sort());
    // Names only, so a failure never prints a value from `.env.local`.
    const wrong = (Object.keys(STAGING) as (keyof AppEnv)[]).filter((name) => env[name] !== STAGING[name]);
    expect(wrong).toEqual([]);
  });

  test('getConfig reads the build-time environment by default', () => {
    Object.assign(process.env, STAGING);
    expect(getConfig().supabaseUrl === STAGING.EXPO_PUBLIC_SUPABASE_URL).toBe(true);
  });

  test('eas profiles set the env the guard reads', () => {
    const eas = JSON.parse(fs.readFileSync(path.join(root, 'eas.json'), 'utf8')) as {
      build: Record<string, { env?: Record<string, string> }>;
    };
    expect(eas.build.local.env?.EXPO_PUBLIC_APP_ENV).toBe('local');
    expect(eas.build.staging.env?.EXPO_PUBLIC_APP_ENV).toBe('staging');
    // The whole file: no other profile, and no URL or key anywhere in it. Without
    // `environment`, EAS gives a store build its `production` variables.
    expect(eas).toEqual({
      build: {
        local: { environment: 'development', env: { EXPO_PUBLIC_APP_ENV: 'local' } },
        staging: { environment: 'preview', env: { EXPO_PUBLIC_APP_ENV: 'staging' } },
      },
    });
  });
});
