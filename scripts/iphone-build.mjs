#!/usr/bin/env node
// Builds the app on a Mac and installs it on a connected iPhone, pointed at the sample
// data on that Mac (docs/iphone-build.md, plan Task 18).
//
//   node scripts/iphone-build.mjs --check   checks the stack and the Wi-Fi only
//   node scripts/iphone-build.mjs           checks, then builds and installs
//
// It takes the local stack's settings from .env.local, puts the Mac's Wi-Fi address in
// place of 127.0.0.1, and passes them to Expo. They go through the app's own guard
// (src/lib/config.ts) first, so only a local address can be built in.
//
// It prints no key itself. When a build fails for no reason that Expo knows, Expo prints
// Xcode's whole log, which can hold the environment. So the build gets only what it needs
// of it, and the one key there is the local stack's public one.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Whole, so that a Node too old to have parseEnv gets as far as saying so.
import * as util from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const START = 'FIELD_STACK=1 bash scripts/cloud-session-start.sh';
const MAILBOX_PORT = 54324;
const MIN_XCODE = [26, 4]; // Expo SDK 58
// What the build may have of the shell's environment: nothing private.
const PASSED_ON =
  /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|TERM|TERM_PROGRAM|COLORTERM|DEVELOPER_DIR|GEM_HOME|GEM_PATH|HOMEBREW_PREFIX|HOMEBREW_CELLAR|HOMEBREW_REPOSITORY|__CF_USER_TEXT_ENCODING)$/;

function stop(message) {
  console.error(`\nSTOPPED: ${message}`);
  process.exit(1);
}

/** The command's output, or null if it failed or is not there. */
function read(command, ...args) {
  const { status, stdout } = spawnSync(command, args, { encoding: 'utf8' });
  return status === 0 ? stdout : null;
}

function wifiAddress() {
  const device = read('networksetup', '-listallhardwareports')?.match(/^Hardware Port: Wi-Fi\nDevice: (\S+)$/m)?.[1];
  const address = device && read('ipconfig', 'getifaddr', device)?.trim();
  return address || stop('this Mac is not connected to Wi-Fi. Turn on its Wi-Fi, also if it has a network cable, and join the same Wi-Fi as the iPhone, then run this again.');
}

/** What the app is built with: the stack's own settings, at the Mac's Wi-Fi address. */
function settingsFor(local, address) {
  const move = (name) => {
    const url = URL.parse(local[name] ?? '');
    if (url?.hostname !== '127.0.0.1') stop(`.env.local was not written by the sample data script (${name}). Run: ${START}`);
    url.hostname = address;
    return url.origin;
  };
  return {
    EXPO_PUBLIC_APP_ENV: 'local',
    EXPO_PUBLIC_SUPABASE_URL: move('EXPO_PUBLIC_SUPABASE_URL'),
    EXPO_PUBLIC_SUPABASE_ANON_KEY: local.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    EXPO_PUBLIC_PORTAL_ORIGIN: move('EXPO_PUBLIC_PORTAL_ORIGIN'),
  };
}

const answers = (url, init) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(5_000) }).then(
    (res) => res.ok,
    () => false,
  );

function checkXcode() {
  const version = read('xcodebuild', '-version')?.match(/^Xcode (\d+)(?:\.(\d+))?/);
  if (!version) stop('Xcode is not ready. Install it from the App Store and open it once. See section 1 of docs/iphone-build.md.');
  const [major, minor] = version.slice(1).map((part) => Number(part ?? 0));
  if (major < MIN_XCODE[0] || (major === MIN_XCODE[0] && minor < MIN_XCODE[1])) {
    stop(`Xcode ${major}.${minor} is too old. This app needs ${MIN_XCODE.join('.')} or later: update it in the App Store.`);
  }
  // What Expo looks for (its Security.js), but before the slow part.
  if (!/^\s*\d+\).+".+Develop(ment|er).+"$/m.test(read('security', 'find-identity', '-p', 'codesigning', '-v') ?? '')) {
    stop('there is no signing certificate on this Mac. See section 3 of docs/iphone-build.md.');
  }
}

function expo(env, ...args) {
  const { status } = spawnSync('npx', ['expo', ...args], { cwd: root, env, stdio: 'inherit' });
  return status === 0;
}

const args = process.argv.slice(2);
const checkOnly = args[0] === '--check';
if (args.length > (checkOnly ? 1 : 0)) stop(`unknown option ${args.at(-1)}. The only one is --check.`);
if (read('uname', '-s')?.trim() !== 'Darwin') stop('an iPhone app can be built only on a Mac.');
// Node must read src/lib/config.ts, which is TypeScript.
if (!process.features.typescript) stop(`Node ${process.versions.node} is too old. Install Node 24.`);

const envFile = path.join(root, '.env.local');
if (!fs.existsSync(envFile)) stop(`the sample data is not set up. Run: ${START}`);
const local = util.parseEnv(fs.readFileSync(envFile, 'utf8'));
const address = wifiAddress();
const settings = settingsFor(local, address);
// Node warns that it guessed the file's type, and its advice would break this repo.
process.removeAllListeners('warning');
const { getConfig } = await import('../src/lib/config.ts');
try {
  getConfig(settings);
} catch (error) {
  const place = error.message.includes(address) ? ' Use a home or another private Wi-Fi network.' : ` Run: ${START}`;
  stop(`${error.message}.${place}`);
}

// After the Mac restarts, Docker brings back most of the stack but not the last two of these.
const up = await Promise.all([
  answers(`${settings.EXPO_PUBLIC_SUPABASE_URL}/auth/v1/health`),
  answers(`${settings.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/storage-upload`, { method: 'OPTIONS' }),
  answers(`${local.EXPO_PUBLIC_PORTAL_ORIGIN}/health`),
]);
if (up.includes(false)) stop(`the sample data is not fully running at ${address}. Run: ${START}`);

console.log(`The sample data is running. This Mac's Wi-Fi address is ${address}.`);
console.log(`On the iPhone, open this in Safari. It should show a mailbox:\n\n    http://${address}:${MAILBOX_PORT}\n`);
if (checkOnly) process.exit(0);

checkXcode();
console.log('Building the app. The first time takes a while.\n');
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => PASSED_ON.test(name))),
  // CocoaPods fails without a UTF-8 locale.
  LANG: 'en_US.UTF-8',
  ...settings,
  // Not .env.local as well: it has the stack's service key, which has no place in a build.
  EXPO_NO_DOTENV: '1',
  EXPO_NO_TELEMETRY: '1',
  // A "no" to its question would leave the old ios/ folder, and go on.
  EXPO_NO_GIT_STATUS: '1',
};

// Fresh every time: an old ios/ folder would keep old settings.
if (!expo(env, 'prebuild', '--platform', 'ios', '--clean')) stop('Expo could not make the Xcode project. The reason is above.');
if (!fs.existsSync(path.join(root, 'ios/Magora.xcworkspace'))) {
  stop('CocoaPods did not finish. The reason is above. If it was not found, run: brew install cocoapods\nThen run this again.');
}
if (!expo(env, 'run:ios', '--device', '--configuration', 'Release', '--no-bundler')) {
  stop('the build or the install did not finish. The reason is above: look for it under "If the build stops" in docs/iphone-build.md.');
}
console.log(`\nDone. The app looks for this Mac at ${address}. If that changes, run this again.`);
