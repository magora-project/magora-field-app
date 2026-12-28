// Local fake for the services outside this repo (spec §4.2, plan Task 4):
//   * the Fly.io BirdNET worker: drains the `audio_inference` queue through the
//     portal's queue RPCs and writes a canned result to each Listen;
//   * the portal's `POST /api/insight`: answers with a canned insight, or with
//     the portal's own refusals (docs/api-contract.md entry 6). It handles only
//     what the app sends (`kind: 'mobile_detection'`), and stores nothing.
//
// Started in the background by scripts/cloud-session-start.sh. It talks only to
// the local stack: SUPABASE_URL must be a loopback URL, and the key is the local
// stack's throwaway service-role key, passed in the environment, never stored.
//
// Rules, keyed on the audio filename (the last segment of audio_path):
//   fail-*  -> status 'failed', message deleted
//   hold-*  -> left 'pending', message NOT deleted (it reappears after the
//              visibility timeout, like a worker that never finishes)
//   other   -> status 'complete' with one Cactus Wren, message deleted
// A message whose Listen row no longer exists is deleted.
import http from 'node:http';

const PORT = Number(process.env.FAKE_PORT ?? 8787);
const POLL_MS = Number(process.env.FAKE_POLL_MS ?? 2000);
const SUPABASE_URL = process.env.SUPABASE_URL ?? '';
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

const CANNED_SPECIES = [
  { common_name: 'Cactus Wren', scientific_name: 'Campylorhynchus brunneicapillus', confidence: 0.82 },
];
const CANNED_INSIGHT = 'The wash is busy this morning.';

function log(...args) {
  console.log(new Date().toISOString(), ...args);
}

function assertLocal() {
  let host = '';
  try {
    host = new URL(SUPABASE_URL).hostname;
  } catch {
    // fall through
  }
  if (!['127.0.0.1', 'localhost'].includes(host)) {
    console.error('fake: SUPABASE_URL must be the local stack (127.0.0.1 or localhost)');
    process.exit(1);
  }
  if (!SERVICE_KEY) {
    console.error('fake: SUPABASE_SERVICE_ROLE_KEY is unset');
    process.exit(1);
  }
}

// Each request, body read included, is aborted after this long, so a stalled
// Supabase response cannot hold `draining` for undici's 300 s defaults.
const REQUEST_TIMEOUT_MS = 15_000;

async function rest(path, init = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

const rpc = (name, args) => rest(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });

function outcomeFor(audioPath) {
  const filename = String(audioPath ?? '').split('/').pop() ?? '';
  if (filename.startsWith('hold-')) return 'hold';
  if (filename.startsWith('fail-')) return 'failed';
  return 'complete';
}

async function handleJob(job) {
  const { detection_id: id, audio_path: audioPath } = job.message ?? {};
  const rows = await rest(`mobile_detections?id=eq.${encodeURIComponent(id)}&select=id`);
  if (!rows.length) {
    await rpc('delete_audio_job', { p_msg_id: job.msg_id });
    log(`job ${job.msg_id}: no row ${id}, message deleted`);
    return;
  }
  const outcome = outcomeFor(audioPath);
  if (outcome === 'hold') {
    log(`job ${job.msg_id}: ${id} held pending`);
    return;
  }
  const patch = outcome === 'failed' ? { status: 'failed' } : { status: 'complete', species: CANNED_SPECIES };
  await rest(`mobile_detections?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify(patch),
  });
  await rpc('delete_audio_job', { p_msg_id: job.msg_id });
  log(`job ${job.msg_id}: ${id} -> ${patch.status}`);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-](\d{2}):?(\d{2}))$/;

// Copied from the portal (api/_insight/vocabulary.mjs), so a timestamp it would
// refuse, such as one with no time zone, fails here too.
function isRealTimestamp(t) {
  const m = typeof t === 'string' ? ISO.exec(t) : null;
  if (!m) return false;
  const [y, mo, d, h, mi, se] = m.slice(1, 7).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return false;
  if (h > 23 || mi > 59 || se > 59) return false;
  if (m[9] !== undefined && (Number(m[9]) > 23 || Number(m[10]) > 59)) return false;
  return !Number.isNaN(Date.parse(t));
}

const refuse = (status, error) => ({ status, body: { error } });

// The caller's session, checked with Auth as the portal's verifyCaller does.
// Returns a refusal, or null for a signed-in user.
async function refuseCaller(req) {
  const jwt = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!jwt) return refuse(401, 'Sign in to generate an insight for this Listen');
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${jwt}` },
    });
    if (!res.ok || !(await res.json())?.id) return refuse(401, 'Invalid or expired session');
    return null;
  } catch (err) {
    log(`insight: session check failed: ${err.name}`);
    return refuse(503, 'Could not check your session, try again');
  }
}

// The portal's `insightForKind`, then `insightFromCaller` for a Listen its public
// view does not have: signed-in users only, from the request's own fields.
async function insightFor(body, req) {
  if (body === null || typeof body !== 'object' || !('kind' in body)) return refuse(400, 'kind or mobile required');
  const { kind, id } = body;
  if (kind !== 'mobile_detection' || typeof id !== 'string' || !UUID.test(id)) {
    return refuse(400, 'valid kind and uuid id required');
  }
  // A failed read counts as an unreadable row, as on the portal.
  const rows = await rest(`public_mobile_detections?id=eq.${id}&select=insight`).catch(() => []);
  if (rows.length) return { status: 200, body: { insight: rows[0].insight?.trim() ? rows[0].insight : CANNED_INSIGHT } };

  const refused = await refuseCaller(req);
  if (refused) return refused;
  if (!isRealTimestamp(body.detected_at)) {
    return refuse(400, 'detected_at is not an ISO-8601 timestamp');
  }
  // The portal looks up nearby species itself when it has coordinates.
  if (!body.species?.length && (body.lat == null || body.lon == null)) return refuse(400, 'species or nearby required');
  return { status: 200, body: { insight: CANNED_INSIGHT } };
}

let draining = false;
async function drain() {
  if (draining) return;
  draining = true;
  try {
    // A 30 s visibility timeout: a held message comes back, like a stuck worker's.
    const jobs = await rpc('read_audio_jobs', { p_qty: 10, p_vt: 30 });
    for (const job of jobs ?? []) {
      try {
        await handleJob(job);
      } catch (err) {
        log(`job ${job.msg_id}: ${err.message}`);
      }
    }
  } catch (err) {
    log(`drain: ${err.message}`);
  } finally {
    draining = false;
  }
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

function send(res, status, body) {
  res.writeHead(status, { ...CORS, 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

const server = http.createServer((req, res) => {
  let url;
  try {
    // Throws on a path such as `//`, which would otherwise crash the fake.
    url = new URL(req.url ?? '/', 'http://127.0.0.1');
  } catch {
    send(res, 400, { error: 'bad request path' });
    return;
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS);
    res.end();
    return;
  }
  if (req.method === 'GET' && url.pathname === '/health') {
    send(res, 200, { ok: true });
    return;
  }
  if (url.pathname === '/api/insight') {
    if (req.method !== 'POST') {
      send(res, 405, { error: 'POST only' });
      return;
    }
    // Logs a client that drops mid-body. Node emits 'error' on an aborted
    // request only when a listener is attached (checked on Node 22 and 24), so
    // other routes, with none, do not crash on an abort either.
    req.on('error', (err) => log(`fake: /api/insight request error: ${err.message}`));
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (text += chunk));
    req.on('end', async () => {
      try {
        const out = await insightFor(JSON.parse(text || 'null'), req);
        send(res, out.status, out.body);
      } catch (err) {
        // The name only: a JSON error's message quotes the body.
        log(`fake: /api/insight: ${err.name}`);
        send(res, err instanceof SyntaxError ? 400 : 500, { error: 'bad request body' });
      }
    });
    return;
  }
  send(res, 404, { error: 'not found' });
});

assertLocal();
server.listen(PORT, '127.0.0.1', () => {
  log(`fake: listening on http://127.0.0.1:${PORT}, draining audio_inference every ${POLL_MS} ms`);
});
const timer = setInterval(drain, POLL_MS);

function stop() {
  clearInterval(timer);
  server.close(() => process.exit(0));
}
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
