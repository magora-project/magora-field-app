export type AppEnv = {
  EXPO_PUBLIC_APP_ENV?: string;
  EXPO_PUBLIC_SUPABASE_URL?: string;
  EXPO_PUBLIC_SUPABASE_ANON_KEY?: string;
  EXPO_PUBLIC_PORTAL_ORIGIN?: string;
};

export type AppConfig = { supabaseUrl: string; anonKey: string; portalOrigin: string };

export class ConfigError extends Error {
  name = 'ConfigError';
}

/** Each variable is named in full: Expo inlines only literal `process.env.EXPO_PUBLIC_*` reads. */
export function readEnv(): AppEnv {
  return {
    EXPO_PUBLIC_APP_ENV: process.env.EXPO_PUBLIC_APP_ENV,
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    EXPO_PUBLIC_PORTAL_ORIGIN: process.env.EXPO_PUBLIC_PORTAL_ORIGIN,
  };
}

// This machine, or a private network address: 10.0.0.0/8 (which includes the
// Android emulator's 10.0.2.2), 172.16.0.0/12 and 192.168.0.0/16. Matches a
// whole dotted address, so a name such as 10.0.0.1.example.com does not pass.
const LOCAL_HOST =
  /^(localhost|127\.0\.0\.1|10(\.\d{1,3}){3}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|192\.168(\.\d{1,3}){2})$/;

function required(env: AppEnv, name: keyof AppEnv): string {
  const value = env[name];
  if (!value) throw new ConfigError(`${name} is not set`);
  return value;
}

function readUrl(env: AppEnv, name: keyof AppEnv, localOnly: boolean): string {
  const value = required(env, name);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`${name} is not a URL`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ConfigError(`${name} is not an http(s) URL`);
  if (localOnly && !LOCAL_HOST.test(url.hostname)) {
    throw new ConfigError(`${name} points at ${url.hostname}, but a local build may only use a local address`);
  }
  // A staging host is remote, and sign-in tokens travel to it.
  if (!localOnly && url.protocol !== 'https:') throw new ConfigError(`${name} must use https in a staging build`);
  // Callers append a path, so nothing may follow the host. Return the parsed
  // form, never `value`: another parser could read a different host in it.
  if (url.href !== `${url.origin}/`) throw new ConfigError(`${name} must be only a scheme, host and port`);
  return url.origin;
}

/** The app's settings. Unless the build is a staging one, both URLs must be local (spec §4.4). */
export function getConfig(env: AppEnv = readEnv()): AppConfig {
  const appEnv = env.EXPO_PUBLIC_APP_ENV || 'local';
  if (appEnv !== 'local' && appEnv !== 'staging') throw new ConfigError(`EXPO_PUBLIC_APP_ENV is ${appEnv}; expected local or staging`);
  const localOnly = appEnv === 'local';
  return {
    supabaseUrl: readUrl(env, 'EXPO_PUBLIC_SUPABASE_URL', localOnly),
    anonKey: required(env, 'EXPO_PUBLIC_SUPABASE_ANON_KEY'),
    portalOrigin: readUrl(env, 'EXPO_PUBLIC_PORTAL_ORIGIN', localOnly),
  };
}
