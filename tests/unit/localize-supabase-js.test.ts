import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(__dirname, '../..');
const URL_IMPORT = 'https://esm.sh/@supabase/supabase-js@2';
const SOURCE = `import { createClient } from "${URL_IMPORT}"\ncreateClient\n`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'localize-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function localize(source: string) {
  writeFileSync(path.join(dir, 'index.ts'), source);
  return spawnSync('bash', ['scripts/lib/stack-body.sh', '--fn', 'localize_supabase_js', dir], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, STACK_STATE_DIR: dir },
  });
}

test('maps the esm.sh import to a module that exports createClient', () => {
  expect(localize(SOURCE).status).toBe(0);
  const map = JSON.parse(readFileSync(path.join(dir, 'deno.json'), 'utf8'));
  expect(map.imports).toEqual({ [URL_IMPORT]: './supabase-js.mjs' });
  expect(readFileSync(path.join(dir, 'index.ts'), 'utf8')).toBe(SOURCE);
  const url = pathToFileURL(path.join(dir, 'supabase-js.mjs')).href;
  const run = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `import { createClient } from '${url}'; console.log(typeof createClient)`],
    { encoding: 'utf8' },
  );
  expect(run.stdout.trim()).toBe('function');
});

test.each([
  ['another remote import', `${SOURCE}import x from "https://esm.sh/other@1"\n`],
  ['a different supabase-js major', SOURCE.replace('@2"', '@3"')],
])('refuses %s', (_name, source) => {
  expect(localize(source).status).not.toBe(0);
  expect(existsSync(path.join(dir, 'deno.json'))).toBe(false);
  expect(readFileSync(path.join(dir, 'session-start.log'), 'utf8')).toContain('expected only the remote import');
});

test("refuses to overwrite the function's own deno.json", () => {
  writeFileSync(path.join(dir, 'deno.json'), '{}');
  expect(localize(SOURCE).status).not.toBe(0);
  expect(readFileSync(path.join(dir, 'deno.json'), 'utf8')).toBe('{}');
});
