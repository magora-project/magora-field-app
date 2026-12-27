import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');

let dir: string;
let file: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'reserve-'));
  file = path.join(dir, 'ip_local_reserved_ports');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function reserve(env: Record<string, string>) {
  return spawnSync('bash', ['scripts/lib/stack-body.sh', '--fn', 'reserve_ports'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      CI: '',
      CLAUDE_CODE_REMOTE: '',
      STACK_STATE_DIR: dir,
      STACK_RESERVED_PORTS_FILE: file,
      ...env,
    },
  });
}

test.each<Record<string, string>>([{ CI: 'true' }, { CLAUDE_CODE_REMOTE: 'true' }])('reserves the stack ports with %p', (env) => {
  writeFileSync(file, '\n');
  expect(reserve(env).status).toBe(0);
  expect(readFileSync(file, 'utf8').trim()).toBe('54320-54324');
});

test('keeps the ports that were already reserved', () => {
  writeFileSync(file, '48270-48279\n');
  expect(reserve({ CI: 'true' }).status).toBe(0);
  expect(readFileSync(file, 'utf8').trim()).toBe('48270-48279,54320-54324');
});

test("leaves a developer's own machine alone", () => {
  writeFileSync(file, '48270-48279\n');
  expect(reserve({ FIELD_STACK: '1' }).status).toBe(0);
  expect(readFileSync(file, 'utf8')).toBe('48270-48279\n');
});

test('does nothing on a system without the setting', () => {
  expect(reserve({ CI: 'true' }).status).toBe(0);
  expect(existsSync(file)).toBe(false);
});

test('reports a setting it cannot write', () => {
  mkdirSync(file);
  expect(reserve({ CI: 'true' }).status).not.toBe(0);
});

test('CI reserves the ports before it downloads anything', () => {
  const ci = readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
  const contract = ci.slice(ci.indexOf('\n  contract:'));
  const call = contract.indexOf('run: bash scripts/lib/stack-body.sh --fn reserve_ports\n');
  expect(call).toBeGreaterThan(-1);
  expect(call).toBeLessThan(contract.indexOf('actions/setup-node@'));
  expect(call).toBeLessThan(contract.indexOf('run: bash scripts/cloud-setup.sh'));
});

test('the reserved range covers every port in supabase/config.toml', () => {
  writeFileSync(file, '\n');
  reserve({ CI: 'true' });
  const [low, high] = readFileSync(file, 'utf8').trim().split('-').map(Number);
  const config = readFileSync(path.join(ROOT, 'supabase/config.toml'), 'utf8');
  const ports = [...config.matchAll(/^\w*port = (\d+)$/gm)].map((m) => Number(m[1]));
  expect(ports).toEqual([54321, 54322, 54320, 54324]);
  for (const port of ports) {
    expect(port).toBeGreaterThanOrEqual(low);
    expect(port).toBeLessThanOrEqual(high);
  }
});

test('the full start reserves the ports before it starts Docker or Supabase', () => {
  const script = readFileSync(path.join(ROOT, 'scripts/lib/stack-body.sh'), 'utf8');
  const call = script.search(/^bounded \d+ bash "\$\{SELF\}" --fn reserve_ports .*\|\| note /m);
  expect(call).toBeGreaterThan(-1);
  expect(call).toBeLessThan(script.search(/^start_docker$/m));
  expect(call).toBeLessThan(script.search(/^run_step "supabase start"/m));
});
