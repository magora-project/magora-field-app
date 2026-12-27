// The app's build-time configuration, and the guard that keeps a local build
// away from every remote backend (spec §4.4). Anything the guard does not
// recognise is refused.

export type AppEnv = {
  EXPO_PUBLIC_APP_ENV?: string;
  EXPO_PUBLIC_SUPABASE_URL?: string;
  EXPO_PUBLIC_SUPABASE_ANON_KEY?: string;
  EXPO_PUBLIC_PORTAL_ORIGIN?: string;
};

export type AppConfig = { supabaseUrl: string; anonKey: string; portalOrigin: string };

/** A setting is missing or refused. The message names the variable, never its value. */
export class ConfigError extends Error {
  name = 'ConfigError';
}

/**
 * Reads the build-time variables. Each is a literal member access, because Expo
 * inlines only those, never `process.env` passed around as an object.
 */
export function readEnv(): AppEnv {
  return {
    EXPO_PUBLIC_APP_ENV: process.env.EXPO_PUBLIC_APP_ENV,
    EXPO_PUBLIC_SUPABASE_URL: process.env.EXPO_PUBLIC_SUPABASE_URL,
    EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    EXPO_PUBLIC_PORTAL_ORIGIN: process.env.EXPO_PUBLIC_PORTAL_ORIGIN,
  };
}

// A bare origin: scheme, host, optional port, optional trailing slash. Matched
// by hand because URL parsers differ between Hermes, browsers and Node, and
// some rewrite odd hosts (010.0.0.1, 2130706433). Credentials, paths, escapes,
// IPv6 and whitespace never match, so what is checked is what is connected to.
const ORIGIN = /^(https?):\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*)(?::(\d{1,5}))?\/?$/i;

type Origin = { origin: string; scheme: string; host: string };

function parseOrigin(name: string, value: string | undefined): Origin {
  if (!value) throw new ConfigError(`${name} is not set`);
  const match = ORIGIN.exec(value);
  if (!match || Number(match[3] ?? 0) > 65535) {
    throw new ConfigError(`${name} must be a bare http(s) origin, such as http://127.0.0.1:54321`);
  }
  return { origin: value.replace(/\/$/, ''), scheme: match[1].toLowerCase(), host: match[2].toLowerCase() };
}

// One IPv4 octet in plain decimal, with no leading zero (which can mean octal).
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const LOCAL_HOSTS = [
  /^localhost$/,
  /^127\.0\.0\.1$/,
  // 10.0.0.0/8, which includes the Android emulator's host, 10.0.2.2.
  new RegExp(`^10(?:\\.${OCTET}){3}$`),
  // 172.16.0.0/12
  new RegExp(`^172\\.(?:1[6-9]|2\\d|3[01])(?:\\.${OCTET}){2}$`),
  // 192.168.0.0/16
  new RegExp(`^192\\.168(?:\\.${OCTET}){2}$`),
];

/** The origin named by `name`, if `appEnv` may use it. */
function allowedOrigin(appEnv: 'local' | 'staging', name: string, value: string | undefined): string {
  const { origin, scheme, host } = parseOrigin(name, value);
  if (appEnv === 'local' && !LOCAL_HOSTS.some((pattern) => pattern.test(host))) {
    throw new ConfigError(`${name} is a remote host, which a local build may not use`);
  }
  // A staging host is remote, and sign-in tokens travel to it.
  if (appEnv === 'staging' && scheme !== 'https') {
    throw new ConfigError(`${name} must use https in a staging build`);
  }
  return origin;
}

export function getConfig(env: AppEnv = readEnv()): AppConfig {
  const appEnv = env.EXPO_PUBLIC_APP_ENV ?? 'local';
  if (appEnv !== 'local' && appEnv !== 'staging') {
    throw new ConfigError('EXPO_PUBLIC_APP_ENV must be local or staging');
  }
  const anonKey = env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!anonKey?.trim()) throw new ConfigError('EXPO_PUBLIC_SUPABASE_ANON_KEY is not set');
  return {
    supabaseUrl: allowedOrigin(appEnv, 'EXPO_PUBLIC_SUPABASE_URL', env.EXPO_PUBLIC_SUPABASE_URL),
    anonKey,
    portalOrigin: allowedOrigin(appEnv, 'EXPO_PUBLIC_PORTAL_ORIGIN', env.EXPO_PUBLIC_PORTAL_ORIGIN),
  };
}
