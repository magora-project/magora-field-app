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

const postInsight = (port: number, body: string, headers: Record<string, string> = {}) =>
  new Promise<{ status?: number; body: unknown }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/insight', method: 'POST', headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(text) });
        } catch {
          reject(new Error(`${res.statusCode}, not JSON: ${text}`));
        }
      });
    });
    req.on('error', reject);
    req.end(body);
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

  test('refuses an insight body with no usable kind and id', async () => {
    const id = '30000000-0000-4000-8000-000000000001';
    const noKind = { status: 400, body: { error: 'kind or mobile required' } };
    const badId = { status: 400, body: { error: 'valid kind and uuid id required' } };
    expect(await postInsight(port, '')).toEqual(noKind);
    expect(await postInsight(port, 'null')).toEqual(noKind);
    expect(await postInsight(port, JSON.stringify({ id }))).toEqual(noKind);
    expect(await postInsight(port, JSON.stringify({ kind: 'toString', id }))).toEqual(badId);
    expect(await postInsight(port, JSON.stringify({ kind: 'mobile_detection', id: 'x' }))).toEqual(badId);
    expect((await postInsight(port, '{')).status).toBe(400);
  });

  test('treats a Listen it cannot read as unposted, and a session it cannot check as 503', async () => {
    // Supabase is unreachable in this suite, so both the read and the session check fail.
    const body = JSON.stringify({ kind: 'mobile_detection', id: '30000000-0000-4000-8000-000000000001' });
    expect((await postInsight(port, body)).status).toBe(401);
    expect(await postInsight(port, body, { Authorization: 'Bearer x' })).toEqual({
      status: 503,
      body: { error: 'Could not check your session, try again' },
    });
  });
});
