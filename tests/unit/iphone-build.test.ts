/**
 * @jest-environment node
 */
// scripts/iphone-build.mjs, run in a copy of the parts it reads, with stand-ins for the
// Mac's own commands and for the stack. Nothing here builds an app.
import { spawn } from 'child_process';
import fs from 'fs';
import http from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';

const root = path.resolve(__dirname, '..', '..');
const ANON = 'made-up-anon-key';
const SERVICE = 'made-up-service-key';

jest.setTimeout(30_000);

let dir = '';
let servers: http.Server[] = [];

const listen = (answer: http.RequestListener) =>
  new Promise<string>((resolve) => {
    const server = http.createServer(answer);
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`));
  });

const tool = (name: string, body: string) => fs.writeFileSync(path.join(dir, 'bin', name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });

const envLocal = (supabaseUrl: string, portal: string) =>
  fs.writeFileSync(
    path.join(dir, '.env.local'),
    `EXPO_PUBLIC_APP_ENV=local\nEXPO_PUBLIC_SUPABASE_URL=${supabaseUrl}\nEXPO_PUBLIC_SUPABASE_ANON_KEY=${ANON}\n` +
      `EXPO_PUBLIC_PORTAL_ORIGIN=${portal}\nLOCAL_SUPABASE_SERVICE_ROLE_KEY=${SERVICE}\n`,
  );

function run(...args: string[]) {
  return new Promise<{ code: number | null; out: string; calls: string[] }>((resolve) => {
    const child = spawn(process.execPath, [path.join(dir, 'scripts/iphone-build.mjs'), ...args], {
      env: {
        ...process.env,
        PATH: `${path.join(dir, 'bin')}:/usr/bin:/bin`,
        // As a shell that has loaded .env.local, or another project's settings, would have them.
        LOCAL_SUPABASE_SERVICE_ROLE_KEY: SERVICE,
        EXPO_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
        EXPO_PUBLIC_APP_ENV: 'staging',
        SOME_API_TOKEN: 'made-up-token',
      },
    });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    child.on('close', (code) => {
      const calls = fs.existsSync(path.join(dir, 'calls')) ? fs.readFileSync(path.join(dir, 'calls'), 'utf8').trim().split('\n') : [];
      resolve({ code, out, calls });
    });
  });
}

let supabase = '';
let portal = '';
let broken = '';

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iphone-build-'));
  for (const sub of ['bin', 'scripts', 'src/lib']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  fs.copyFileSync(path.join(root, 'scripts/iphone-build.mjs'), path.join(dir, 'scripts/iphone-build.mjs'));
  fs.copyFileSync(path.join(root, 'src/lib/config.ts'), path.join(dir, 'src/lib/config.ts'));
  broken = '';
  const answer: http.RequestListener = (req, res) => {
    res.statusCode = broken && req.url?.startsWith(broken) ? 503 : 200;
    res.end('{}');
  };
  supabase = await listen(answer);
  portal = await listen(answer);
  envLocal(supabase, portal);
  tool('uname', 'echo Darwin');
  tool('networksetup', "printf 'Hardware Port: Ethernet\\nDevice: en0\\n\\nHardware Port: Wi-Fi\\nDevice: en7\\nEthernet Address: 00:00:00:00:00:00\\n'");
  // Loopback stands in for the Wi-Fi address, so that the stand-in stack answers at it.
  tool('ipconfig', '[ "$1 $2" = "getifaddr en7" ] && echo 127.0.0.1');
  tool('xcodebuild', "printf 'Xcode 27.3\\nBuild version 27D1\\n'");
  tool('security', `echo '  1) 0123ABCD "Apple Development: made-up@example.invalid (AA00AABB0A)"
     1 valid identities found'`);
  tool(
    'npx',
    'echo "$* | $EXPO_PUBLIC_APP_ENV $EXPO_PUBLIC_SUPABASE_URL $EXPO_PUBLIC_SUPABASE_ANON_KEY $EXPO_PUBLIC_PORTAL_ORIGIN dotenv=$EXPO_NO_DOTENV service=$LOCAL_SUPABASE_SERVICE_ROLE_KEY token=$SOME_API_TOKEN" >> calls\n' +
      '[ "$2" = prebuild ] && [ -z "$NO_PODS" ] && mkdir -p ios/Magora.xcworkspace\nexit 0',
  );
});

afterEach(async () => {
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
  servers = [];
  fs.rmSync(dir, { recursive: true, force: true });
});

test('builds with the local settings, whatever the shell has, and prints no key', async () => {
  const { code, out, calls } = await run();
  expect(out).not.toContain(ANON);
  expect(out).not.toContain(SERVICE);
  const settings = `local ${supabase} ${ANON} ${portal} dotenv=1 service= token=`;
  expect(calls).toEqual([
    `expo prebuild --platform ios --clean | ${settings}`,
    `expo run:ios --device --configuration Release --no-bundler | ${settings}`,
  ]);
  expect(code).toBe(0);
});

test('--check names the address and builds nothing', async () => {
  // Needs no Xcode, so it can be run while that downloads.
  tool('xcodebuild', 'exit 1');
  const { code, out, calls } = await run('--check');
  expect(code).toBe(0);
  expect(out).toContain('http://127.0.0.1:54324');
  expect(out).not.toContain(ANON);
  // Nor one of Node's own warnings, whose advice would break the repo.
  expect(out).not.toMatch(/warning/i);
  expect(calls).toEqual([]);
});

test.each([
  ['not a Mac', () => tool('uname', 'echo Linux'), 'only on a Mac'],
  ['no stack yet', () => fs.rmSync(path.join(dir, '.env.local')), 'FIELD_STACK=1 bash scripts/cloud-session-start.sh'],
  ['no Wi-Fi', () => tool('ipconfig', 'exit 1'), 'not connected to Wi-Fi'],
  ['a public address', () => tool('ipconfig', 'echo 8.8.8.8'), 'points at 8.8.8.8'],
  ['settings that are not the local stack’s', () => envLocal('https://abc.supabase.co', portal), 'not written by the sample data script'],
  ['the sign-in part is down', () => (broken = '/auth/'), 'not fully running'],
  ['the uploads part is down', () => (broken = '/functions/'), 'not fully running'],
  ['the bird results part is down', () => (broken = '/health'), 'not fully running'],
  ['no Xcode', () => tool('xcodebuild', 'exit 1'), 'Xcode is not ready'],
  ['an old Xcode', () => tool('xcodebuild', 'echo Xcode 26.3'), 'Xcode 26.3 is too old'],
  ['only a certificate for the App Store', () => tool('security', `echo '  1) 01AB "Apple Distribution: Made Up (AA00AABB0A)"'`), 'signing certificate'],
  ['no certificate', () => tool('security', "echo '     0 valid identities found'"), 'signing certificate'],
])('stops before building: %s', async (_name, breakIt, says) => {
  breakIt();
  const { code, out, calls } = await run();
  expect(out).toContain(says);
  expect(out).not.toContain(ANON);
  expect(code).toBe(1);
  expect(calls).toEqual([]);
});

test('an unknown option stops it, rather than starting a build', async () => {
  const { code, calls } = await run('--chek');
  expect(code).toBe(1);
  expect(calls).toEqual([]);
});

test('stops when CocoaPods did not install, which Expo itself does not treat as a failure', async () => {
  tool('npx', 'echo "$*" >> calls');
  const { code, out, calls } = await run();
  expect(code).toBe(1);
  expect(out).toContain('brew install cocoapods');
  expect(calls).toEqual(['expo prebuild --platform ios --clean']);
});
