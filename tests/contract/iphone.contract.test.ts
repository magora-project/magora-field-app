// What an iPhone on the Wi-Fi gets from the stack on a Mac (docs/iphone-build.md, plan
// Task 18): this machine's own private network address stands in for the Mac's.
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { createClient } from '@supabase/supabase-js';

import { getConfig } from '../../src/lib/config';
import { AUDIO_BUCKET, clearMail, portalOrigin, resetListens, serviceClient } from './stack';

const EMAIL = 'iphone@example.invalid';
const env = { EXPO_PUBLIC_APP_ENV: 'local', EXPO_PUBLIC_SUPABASE_ANON_KEY: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY };
const settingsAt = (host: string) =>
  getConfig({ ...env, EXPO_PUBLIC_SUPABASE_URL: `http://${host}:54321`, EXPO_PUBLIC_PORTAL_ORIGIN: `http://${host}:8787` });

// Docker's own bridge, if nothing else, is one the app's guard allows.
const address = Object.values(os.networkInterfaces())
  .flatMap((all) => all ?? [])
  .filter(({ family, internal }) => family === 'IPv4' && !internal)
  .map((found) => found.address)
  .find((found) => {
    try {
      return settingsAt(found);
    } catch {
      return false;
    }
  }) as string;

jest.setTimeout(60_000);

afterAll(async () => {
  await resetListens();
  await clearMail(EMAIL);
});

test('the build script finds the running stack at the Wi-Fi address', () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'iphone-bin-'));
  const tool = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  try {
    tool('uname', 'echo Darwin');
    tool('networksetup', "printf 'Hardware Port: Wi-Fi\\nDevice: en0\\n'");
    tool('ipconfig', `echo ${address}`);
    const { status, stdout } = spawnSync(process.execPath, ['scripts/iphone-build.mjs', '--check'], {
      cwd: path.resolve(__dirname, '..', '..'),
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
      encoding: 'utf8',
    });
    expect(stdout).toContain(`http://${address}:54324`);
    expect(status).toBe(0);
  } finally {
    fs.rmSync(bin, { recursive: true });
  }
});

test('sign-in, an upload and its result work from there, and no reply sends the phone to 127.0.0.1', async () => {
  const replies: string[] = [];
  const recorded: typeof fetch = async (...args) => {
    const res = await fetch(...args);
    replies.push(JSON.stringify([...res.headers]) + (await res.clone().text()));
    return res;
  };
  const { supabaseUrl, anonKey } = settingsAt(address);
  const phone = createClient(supabaseUrl, anonKey, { global: { fetch: recorded }, auth: { persistSession: false, autoRefreshToken: false } });

  await clearMail(EMAIL);
  expect((await phone.auth.signInWithOtp({ email: EMAIL })).error).toBeNull();
  const mail = async (what: string) => (await fetch(`http://${address}:54324/api/v1/${what}`)).json();
  let id: string | undefined;
  for (let i = 0; i < 40 && !id; i++) {
    id = (await mail(`search?query=${encodeURIComponent(`to:"${EMAIL}"`)}`)).messages[0]?.ID;
    if (!id) await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (!id) throw new Error(`no email for ${EMAIL} in the mailbox after 10 s`);
  const token = (await mail(`message/${id}`)).Text.match(/\b\d{6}\b/)[0];
  const { data, error } = await phone.auth.verifyOtp({ email: EMAIL, token, type: 'email' });
  expect(error).toBeNull();
  const { user, access_token } = data.session!;

  const listen = crypto.randomUUID();
  const body = new FormData();
  body.append('file', new Blob(['made-up audio'], { type: 'audio/mp4' }), `${listen}.m4a`);
  body.append('bucket', AUDIO_BUCKET);
  body.append('filename', `${listen}.m4a`);
  const audioPath = `${user.id}/${listen}.m4a`;
  try {
    const sent = await recorded(`${supabaseUrl}/functions/v1/storage-upload`, { method: 'POST', headers: { Authorization: `Bearer ${access_token}` }, body });
    expect(await sent.json()).toEqual({ path: audioPath });
    const row = { id: listen, user_id: user.id, lat: 29.2, lon: -103.2, status: 'pending', published: false, audio_path: audioPath, detected_at: new Date().toISOString() };
    expect((await phone.from('mobile_detections').insert(row)).error).toBeNull();
    let status = 'pending';
    for (let i = 0; i < 60 && status === 'pending'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      status = (await phone.from('mobile_detections').select('status').eq('id', listen).single()).data?.status;
    }
    expect(status).toBe('complete');
  } finally {
    await serviceClient().storage.from(AUDIO_BUCKET).remove([audioPath]);
    await serviceClient().auth.admin.deleteUser(user.id);
  }
  expect(replies.length).toBeGreaterThan(4);
  expect(replies.filter((reply) => /127\.0\.0\.1|localhost/.test(reply)).length).toBe(0);
});

test('the stand-in for the portal is not on the network, so insights fail from there by design', async () => {
  // It is running, so the refusal below is about the address.
  expect((await fetch(`${portalOrigin()}/health`)).status).toBe(200);
  await expect(fetch(`${settingsAt(address).portalOrigin}/health`, { signal: AbortSignal.timeout(5_000) })).rejects.toThrow();
});
