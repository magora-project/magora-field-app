/**
 * @jest-environment node
 */
// A missing or empty portal-pin.txt must never let the stack build from
// .portal files whose commit is unknown, and fetch-portal.sh must refuse it by
// name. Each case runs a copy of the script in a temporary root, so the real
// pin and .portal are untouched. Needs bash; no network, no stack.
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const root = path.resolve(__dirname, '..', '..');
const PIN = '02ec7af9738f8341d2c0b3a482fc602c4213cd0a';

function tempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-pin-'));
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  for (const f of ['scripts/lib/stack-body.sh', 'scripts/fetch-portal.sh']) {
    fs.copyFileSync(path.join(root, f), path.join(dir, f));
  }
  return dir;
}

function fetchNeeded(dir: string): number | null {
  const r = spawnSync('bash', [path.join(dir, 'scripts/lib/stack-body.sh'), '--fn', 'portal_fetch_needed'], {
    env: { ...process.env, STACK_STATE_DIR: path.join(dir, '.stack') },
    encoding: 'utf8',
    timeout: 10_000,
  });
  return r.status;
}

// An interrupted refresh: fetch-portal.sh dropped PIN first, files remain.
function partialPortal(dir: string): void {
  fs.mkdirSync(path.join(dir, '.portal', 'supabase', 'migrations'), { recursive: true });
}

test('the API contract names the pinned commit, and no other', () => {
  const pin = fs.readFileSync(path.join(root, 'portal-pin.txt'), 'utf8').trim();
  const contract = fs.readFileSync(path.join(root, 'docs/api-contract.md'), 'utf8');
  expect([...new Set(contract.match(/\b[0-9a-f]{40}\b/g))]).toEqual([pin]);
});

describe('portal pin', () => {
  let dir = '';

  beforeEach(() => {
    dir = tempRoot();
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a missing pin with a partial .portal needs the fetch', () => {
    partialPortal(dir);
    expect(fetchNeeded(dir)).toBe(0);
  });

  test('an empty pin with a partial .portal needs the fetch', () => {
    partialPortal(dir);
    fs.writeFileSync(path.join(dir, 'portal-pin.txt'), '\n');
    expect(fetchNeeded(dir)).toBe(0);
  });

  test('a .portal at the pinned commit needs no fetch', () => {
    fs.writeFileSync(path.join(dir, 'portal-pin.txt'), `${PIN}\n`);
    fs.mkdirSync(path.join(dir, '.portal'));
    fs.writeFileSync(path.join(dir, '.portal', 'PIN'), `${PIN}\n`);
    expect(fetchNeeded(dir)).toBe(1);
  });

  test('fetch-portal refuses a missing pin by name', () => {
    const r = spawnSync('bash', [path.join(dir, 'scripts/fetch-portal.sh'), path.join(dir, '.portal')], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('fetch-portal: cannot read portal-pin.txt');
    expect(fs.existsSync(path.join(dir, '.portal'))).toBe(false);
  });
});
