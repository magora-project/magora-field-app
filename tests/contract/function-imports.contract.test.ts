import { readFileSync } from 'node:fs';
import path from 'node:path';

// CI runners can reach esm.sh and cloud sessions cannot, so an upload test alone
// stays green in CI if the stack start stops mapping this import.
test('the served storage-upload loads supabase-js from the local copy', () => {
  const dir = path.resolve(__dirname, '../../supabase/functions/storage-upload');
  const { imports } = JSON.parse(readFileSync(path.join(dir, 'deno.json'), 'utf8'));
  expect(imports).toEqual({ 'https://esm.sh/@supabase/supabase-js@2': './supabase-js.mjs' });
  expect(readFileSync(path.join(dir, 'supabase-js.mjs'), 'utf8')).toContain('export const createClient');
});
