/**
 * @jest-environment node
 */
// `.env.local`, written by the start script from the local stack, must win over
// a value inherited from the shell, or the contract tests' cleanup could run
// against another local Supabase. Needs no stack.
import fs from 'fs';
import os from 'os';
import path from 'path';

import { loadLocalEnv } from '../setup-env';

const NAME = 'FIELD_SETUP_ENV_TEST_URL';

describe('loadLocalEnv', () => {
  let dir = '';

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-env-'));
  });

  afterEach(() => {
    delete process.env[NAME];
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("replaces an inherited value with the file's", () => {
    const file = path.join(dir, '.env.local');
    fs.writeFileSync(file, `${NAME}=http://127.0.0.1:54321\n`);
    process.env[NAME] = 'http://127.0.0.1:64321';
    loadLocalEnv(file);
    expect(process.env[NAME]).toBe('http://127.0.0.1:54321');
  });

  it('leaves the environment alone when the file is absent', () => {
    process.env[NAME] = 'http://127.0.0.1:64321';
    loadLocalEnv(path.join(dir, 'missing.env'));
    expect(process.env[NAME]).toBe('http://127.0.0.1:64321');
  });
});
