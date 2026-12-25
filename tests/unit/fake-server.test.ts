/**
 * @jest-environment node
 */
// The local fake (scripts/fakes/server.mjs) must survive bad client input. It
// is started with an unreachable SUPABASE_URL and a long poll, so it never
// drains the queue here. Needs node; no stack.
import { spawn, type ChildProcess } from 'child_process';
import http from 'http';
import net from 'net';
import path from 'path';

const FAKE = path.resolve(__dirname, '..', '..', 'scripts/fakes/server.mjs');

jest.setTimeout(20_000);

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });

const get = (port: number, urlPath: string) =>
  new Promise<number>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method: 'GET' }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end();
  });

describe('fake server', () => {
  let fake: ChildProcess | undefined;
  let port = 0;

  beforeEach(async () => {
    port = await freePort();
    fake = spawn('node', [FAKE], {
      stdio: 'ignore',
      env: {
        ...process.env,
        FAKE_PORT: String(port),
        FAKE_POLL_MS: '600000',
        SUPABASE_URL: 'http://127.0.0.1:1',
        SUPABASE_SERVICE_ROLE_KEY: 'not-a-key',
      },
    });
    const end = Date.now() + 10_000;
    for (;;) {
      try {
        if ((await get(port, '/health')) === 200) break;
      } catch {
        // not listening yet
      }
      if (Date.now() > end) throw new Error('fake server did not start');
      await new Promise((r) => setTimeout(r, 100));
    }
  });

  afterEach(() => {
    fake?.kill('SIGKILL');
  });

  test('answers 400 to a request path that is not a valid URL, and keeps serving', async () => {
    // `new URL('//', base)` throws: an empty host.
    expect(await get(port, '//')).toBe(400);
    expect(fake?.exitCode).toBeNull();
    expect(await get(port, '/health')).toBe(200);
  });
});
