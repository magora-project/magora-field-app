/**
 * @jest-environment node
 */
// Process supervision in the stack scripts (plan Task 4). Each test starts only
// its own `sleep <marker>` processes, with a random marker, and kills whatever
// is left of them by PID afterwards. Needs bash, node, ps and pgrep; no stack.
import { execFileSync, spawn, spawnSync } from 'child_process';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';

const root = path.resolve(__dirname, '..', '..');
const BOUNDED = path.join(root, 'scripts/lib/bounded.mjs');
const SPAWN_DAEMON = path.join(root, 'scripts/lib/spawn-daemon.mjs');
const STACK_BODY = path.join(root, 'scripts/lib/stack-body.sh');

jest.setTimeout(40_000);

const newMarker = () => String(700000 + Math.floor(Math.random() * 200000));

/** The `bash` on PATH, as [major, minor]. */
const [BASH_MAJOR, BASH_MINOR] = execFileSync('bash', ['-c', 'echo "${BASH_VERSINFO[0]} ${BASH_VERSINFO[1]}"'], {
  encoding: 'utf8',
})
  .trim()
  .split(' ')
  .map(Number);
/** Only Bash 4.4 and later import a function exported as BASH_FUNC_name%%. */
const BASH_IMPORTS_FUNCTIONS = BASH_MAJOR > 4 || (BASH_MAJOR === 4 && BASH_MINOR >= 4);
/** For a test that needs exported functions: on an older bash it is reported
 * as skipped, never as passed. In CI it always runs, so it fails there rather
 * than skips. */
const testNeedingExportedFunctions = BASH_IMPORTS_FUNCTIONS || process.env.CI ? test : test.skip;

/** PIDs of running `sleep <marker>` processes. Throws if pgrep itself fails, so
 * a broken probe never reads as "no process left". */
function sleepers(marker: string): number[] {
  const r = spawnSync('pgrep', ['-f', `^sleep ${marker}$`], { encoding: 'utf8' });
  if (r.status === 0) return r.stdout.trim().split('\n').map(Number);
  if (r.status === 1) return [];
  throw new Error(`pgrep failed (status ${r.status}): ${r.stderr || r.error}`);
}

/** True when `ps` reads the process's state as Z (exited, not yet reaped). */
const isZombie = (pid: number) =>
  spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim().startsWith('Z');

/** True only for a process that exists and is not a zombie: under a PID 1 that
 * does not reap orphans, an exited fixture leader stays a zombie. */
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  return !isZombie(pid);
};

/** Polls briefly, since an orphan killed just now may not be reaped yet. */
function sleepersAfter(marker: string, ms = 1500): number[] {
  const end = Date.now() + ms;
  let found = sleepers(marker);
  while (found.length && Date.now() < end) {
    execFileSync('sleep', ['0.1']);
    found = sleepers(marker);
  }
  return found;
}

function killSleepers(marker: string) {
  for (const pid of sleepers(marker)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

/** A directory holding a `ps` wrapper, to put first on PATH. With
 * PS_FAIL=<text>, a `ps` call whose arguments contain <text> prints nothing and
 * exits 1; with PS_SLOW=<text>, it first sleeps 0.5 s (under spawn-daemon's
 * 800 ms `ps` timeout), and with PS_TERM_PARENT=1 as well, sends SIGTERM to the
 * process that ran it before that sleep; with PS_SHIFT=<text>, its
 * output has each line's trailing year replaced by 1999 (a different start
 * time). Other calls run the real ps. */
function psShim(dir: string): string {
  const realPs = execFileSync('sh', ['-c', 'command -v ps'], { encoding: 'utf8' }).trim();
  const bin = path.join(dir, 'shim-bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'ps'),
    [
      '#!/bin/sh',
      'case "$*" in',
      `  *"\${PS_FAIL:-@none@}"*) exit 1 ;;`,
      `  *"\${PS_TRUNC:-@none@}"*) '${realPs}' "$@" | head -n 1; exit 1 ;;`,
      `  *"\${PS_SLOW:-@none@}"*)`,
      '    if [ -n "${PS_TERM_PARENT:-}" ]; then kill -TERM "$PPID"; fi',
      '    sleep 0.5 ;;',
      `  *"\${PS_SHIFT:-@none@}"*) '${realPs}' "$@" | sed 's/[0-9][0-9][0-9][0-9]\\( *\\)$/1999\\1/'; exit 0 ;;`,
      'esac',
      `exec '${realPs}' "$@"`,
      '',
    ].join('\n'),
    { mode: 0o755 },
  );
  return bin;
}

// A leader that exits on SIGTERM, with a child that ignores SIGTERM. The
// `sleep <marker>` process exists only after the trap is set, since it is
// exec'd from the trapped subshell.
const treeScript = (marker: string, leaderTail: string) =>
  `(trap '' TERM; exec sleep ${marker}) & ${leaderTail}`;

describe('bounded.mjs', () => {
  test('kills a TERM-ignoring descendant after its leader exits on TERM', () => {
    const marker = newMarker();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'supervision-'));
    const armed = path.join(dir, 'armed');
    try {
      // The leader writes `armed` only once the child is `sleep <marker>`, so
      // TERM-ignoring, and only then waits. Without `armed`, the deadline's
      // TERM may have come first and the test would prove nothing.
      const leaderTail =
        `while ! pgrep -f '^sleep ${marker}$' > /dev/null; do sleep 0.05; done; ` +
        `: > '${armed}'; sleep 1000`;
      const t0 = Date.now();
      const r = spawnSync('node', [BOUNDED, '2', '--', 'bash', '-c', treeScript(marker, leaderTail)], {
        // No pipes: a surviving descendant would hold them open and hang
        // spawnSync. The timeout makes a regression fail instead of hang.
        stdio: 'ignore',
        timeout: 20_000,
        env: { ...process.env, BOUNDED_DEPTH: '' },
      });
      const secs = (Date.now() - t0) / 1000;
      expect(fs.existsSync(armed)).toBe(true);
      expect(r.status).toBe(124);
      // 2 s limit + 5 s grace + reap wait, with slack; never unbounded.
      expect(secs).toBeLessThan(13);
      expect(sleepersAfter(marker)).toEqual([]);
    } finally {
      killSleepers(marker);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('stop_recorded (stack-body.sh)', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'supervision-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function startRecorded(marker: string) {
    execFileSync('node', [
      SPAWN_DAEMON,
      path.join(dir, 'svc.pid'),
      path.join(dir, 'svc.log'),
      '--',
      'bash',
      '-c',
      treeScript(marker, 'wait'),
    ]);
    const end = Date.now() + 3000;
    while (!sleepers(marker).length && Date.now() < end) execFileSync('sleep', ['0.1']);
    expect(sleepers(marker)).toHaveLength(1);
  }

  const stopRecorded = (marker: string) =>
    spawnSync('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
      stdio: 'ignore',
      timeout: 30_000,
      env: { ...process.env, STACK_STATE_DIR: dir },
    });

  test('kills a TERM-ignoring group member after the leader exits on TERM', () => {
    const marker = newMarker();
    try {
      startRecorded(marker);
      const r = stopRecorded(marker);
      expect(r.status).toBe(0);
      expect(sleepersAfter(marker)).toEqual([]);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(false);
    } finally {
      killSleepers(marker);
    }
  });

  test('never signals a recorded PID whose start time differs', () => {
    const marker = newMarker();
    let leader = 0;
    try {
      startRecorded(marker);
      const pidfile = path.join(dir, 'svc.pid');
      leader = Number(fs.readFileSync(pidfile, 'utf8').split('\n')[0]);
      fs.writeFileSync(pidfile, `${leader}\nThu Jan  1 00:00:00 1970\n`);
      stopRecorded(marker);
      expect(sleepers(marker)).toHaveLength(1);
      expect(() => process.kill(leader, 0)).not.toThrow();
    } finally {
      // The daemon this test started leads its own group: kill that group.
      if (leader) {
        try {
          process.kill(-leader, 'SIGKILL');
        } catch {
          // already gone
        }
      }
      killSleepers(marker);
    }
  });

  test('reports, and never signals, the group of a leader that is already gone', () => {
    const marker = newMarker();
    try {
      // The leader exits after 1 s; its TERM-ignoring child stays in the group.
      execFileSync('node', [
        SPAWN_DAEMON,
        path.join(dir, 'svc.pid'),
        path.join(dir, 'svc.log'),
        '--',
        'bash',
        '-c',
        treeScript(marker, 'sleep 1'),
      ]);
      const leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      const end = Date.now() + 5000;
      const alive = () => isAlive(leader);
      while (alive() && Date.now() < end) execFileSync('sleep', ['0.1']);
      expect(alive()).toBe(false);
      const [child] = sleepers(marker);
      expect(child).toBeGreaterThan(0);

      const r = stopRecorded(marker);
      expect(r.status).toBe(0);
      expect(sleepers(marker)).toEqual([child]);
      const log = fs.readFileSync(path.join(dir, 'session-start.log'), 'utf8');
      expect(log).toContain(`process group ${leader} still has PIDs ${child}; not signalled`);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(false);
    } finally {
      killSleepers(marker);
    }
  });

  test('a stop interrupted during its grace is finished by the next run', async () => {
    const marker = newMarker();
    try {
      startRecorded(marker);
      const [child] = sleepers(marker);
      const log = path.join(dir, 'session-start.log');
      // Interrupt the stop inside its 10 s grace, after the SIGTERM.
      const first = spawn('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
        stdio: 'ignore',
        env: { ...process.env, STACK_STATE_DIR: dir },
      });
      const exited = new Promise((resolve) => first.on('exit', resolve));
      const leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      const end = Date.now() + 5000;
      while (!(fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('stopping svc')) && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 100));
      }
      // The leader exits on SIGTERM: once it is gone, TERM has been sent and the
      // stop is inside its grace.
      while (isAlive(leader) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
      expect(isAlive(leader)).toBe(false);
      first.kill('SIGKILL');
      await exited;

      // The record survives the interruption, and the child is still running.
      expect(sleepers(marker)).toEqual([child]);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(true);
      expect(fs.readFileSync(path.join(dir, 'svc.members'), 'utf8')).toContain(`${child} `);

      const r = stopRecorded(marker);
      expect(r.status).toBe(0);
      expect(sleepersAfter(marker)).toEqual([]);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'svc.members'))).toBe(false);
    } finally {
      killSleepers(marker);
    }
  });

  test('keeps an interrupted stop\'s records, and fails, when a member cannot be identified', async () => {
    const marker = newMarker();
    try {
      startRecorded(marker);
      const [child] = sleepers(marker);
      const log = path.join(dir, 'session-start.log');
      // As above: interrupt the stop after TERM, leaving the TERM-ignoring child.
      const first = spawn('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
        stdio: 'ignore',
        env: { ...process.env, STACK_STATE_DIR: dir },
      });
      const exited = new Promise((resolve) => first.on('exit', resolve));
      const leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      const end = Date.now() + 5000;
      while (!(fs.existsSync(log) && fs.readFileSync(log, 'utf8').includes('stopping svc')) && Date.now() < end) {
        await new Promise((r) => setTimeout(r, 100));
      }
      while (isAlive(leader) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
      expect(isAlive(leader)).toBe(false);
      first.kill('SIGKILL');
      await exited;
      expect(sleepers(marker)).toEqual([child]);

      // The next run cannot read start times: the child is alive but unidentified.
      const bin = psShim(dir);
      const r = spawnSync('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
        stdio: 'ignore',
        timeout: 30_000,
        env: { ...process.env, STACK_STATE_DIR: dir, PATH: `${bin}:${process.env.PATH}`, PS_FAIL: 'lstart=' },
      });
      expect(r.status).toBe(1);
      expect(sleepers(marker)).toEqual([child]);
      expect(fs.existsSync(path.join(dir, 'svc.members'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(true);
    } finally {
      killSleepers(marker);
    }
  });

  test('signals nothing, and keeps the record, when a live recorded PID has no start time', () => {
    const marker = newMarker();
    let leader = 0;
    try {
      startRecorded(marker);
      const pidfile = path.join(dir, 'svc.pid');
      leader = Number(fs.readFileSync(pidfile, 'utf8').split('\n')[0]);
      fs.writeFileSync(pidfile, `${leader}\n`);
      const r = stopRecorded(marker);
      expect(r.status).toBe(1);
      expect(isAlive(leader)).toBe(true);
      expect(sleepers(marker)).toHaveLength(1);
      expect(fs.readFileSync(pidfile, 'utf8')).toBe(`${leader}\n`);
    } finally {
      if (leader) {
        try {
          process.kill(-leader, 'SIGKILL');
        } catch {
          // already gone
        }
      }
      killSleepers(marker);
    }
  });

  test('signals nothing, and keeps the records, when an interrupted stop\'s member list cannot be read', () => {
    const marker = newMarker();
    let leader = 0;
    try {
      startRecorded(marker);
      leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      // A directory where the member list goes: reading it fails for any user,
      // root included.
      fs.mkdirSync(path.join(dir, 'svc.members'));
      const r = stopRecorded(marker);
      expect(r.status).toBe(1);
      expect(isAlive(leader)).toBe(true);
      expect(sleepers(marker)).toHaveLength(1);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(true);
      expect(fs.statSync(path.join(dir, 'svc.members')).isDirectory()).toBe(true);
    } finally {
      if (leader) {
        try {
          process.kill(-leader, 'SIGKILL');
        } catch {
          // already gone
        }
      }
      killSleepers(marker);
    }
  });

  test('signals nothing, and keeps the record, when the member list cannot be saved', () => {
    const marker = newMarker();
    let leader = 0;
    try {
      startRecorded(marker);
      leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      // A directory where the temporary list goes: the write fails for any
      // user, root included (permission bits would not stop root).
      fs.mkdirSync(path.join(dir, 'svc.members.tmp'));
      const r = stopRecorded(marker);
      expect(r.status).toBe(1);
      expect(isAlive(leader)).toBe(true);
      expect(sleepers(marker)).toHaveLength(1);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'svc.members'))).toBe(false);
    } finally {
      if (leader) {
        try {
          process.kill(-leader, 'SIGKILL');
        } catch {
          // already gone
        }
      }
      killSleepers(marker);
    }
  });

  test.each([
    ['cannot be read', () => fs.mkdirSync(path.join(dir, 'svc.pid'))],
    ['holds no PID', () => fs.writeFileSync(path.join(dir, 'svc.pid'), '')],
  ])('keeps the record, and fails, when the PID file %s', (_what, make) => {
    // A directory stands in for an unreadable file: reading it fails for any
    // user, root included.
    make();
    const before = fs.statSync(path.join(dir, 'svc.pid'));
    const r = stopRecorded(newMarker());
    expect(r.status).toBe(1);
    const after = fs.statSync(path.join(dir, 'svc.pid'));
    expect(after.isDirectory()).toBe(before.isDirectory());
    expect(after.size).toBe(before.size);
  });

  test('never reports a stop done while a member runs, when the process table read fails partway', () => {
    const marker = newMarker();
    let leader = 0;
    try {
      // The leader exits on TERM; its child ignores TERM and stays in the group.
      startRecorded(marker);
      leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      const bin = psShim(dir);
      // The group scan prints one row, then fails: it must not read as "stopped".
      const r = spawnSync('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
        stdio: 'ignore',
        timeout: 30_000,
        env: { ...process.env, STACK_STATE_DIR: dir, PATH: `${bin}:${process.env.PATH}`, PS_TRUNC: '-A -o pgid=,stat=' },
      });
      // Either outcome is sound: the stop ends with the record kept, or it
      // finishes the group (SIGKILL) before reporting it stopped. Removing the
      // record while the TERM-ignoring child still runs is the defect.
      if (r.status === 0) {
        expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(false);
        expect(sleepersAfter(marker)).toEqual([]);
      } else {
        expect(r.status).toBe(1);
        expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(true);
      }
      expect(fs.readFileSync(path.join(dir, 'session-start.log'), 'utf8')).not.toContain(`(PID ${leader}) stopped`);
    } finally {
      if (leader) {
        try {
          process.kill(-leader, 'SIGKILL');
        } catch {
          // already gone
        }
      }
      killSleepers(marker);
    }
  });

  test('keeps the record, and fails, when the group of a gone leader cannot be scanned', () => {
    const marker = newMarker();
    try {
      execFileSync('node', [
        SPAWN_DAEMON,
        path.join(dir, 'svc.pid'),
        path.join(dir, 'svc.log'),
        '--',
        'bash',
        '-c',
        treeScript(marker, 'sleep 1'),
      ]);
      const leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      const end = Date.now() + 5000;
      while (isAlive(leader) && Date.now() < end) execFileSync('sleep', ['0.1']);
      expect(isAlive(leader)).toBe(false);
      const bin = psShim(dir);
      const r = spawnSync('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
        stdio: 'ignore',
        timeout: 30_000,
        env: { ...process.env, STACK_STATE_DIR: dir, PATH: `${bin}:${process.env.PATH}`, PS_FAIL: '-A -o pid=,pgid=,stat=' },
      });
      expect(r.status).toBe(1);
      expect(sleepers(marker)).toHaveLength(1);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(true);
    } finally {
      killSleepers(marker);
    }
  });

  test('an interrupted stop signals no member while another member cannot be identified', () => {
    const marker = newMarker();
    const a = spawn('sleep', [marker], { stdio: 'ignore' });
    const b = spawn('sleep', [marker], { stdio: 'ignore' });
    try {
      const end = Date.now() + 3000;
      while (sleepers(marker).length < 2 && Date.now() < end) execFileSync('sleep', ['0.1']);
      const startOf = (pid: number) =>
        execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } })
          .replace(/\s+/g, ' ')
          .trim();
      fs.writeFileSync(path.join(dir, 'svc.members'), `${a.pid} ${startOf(a.pid!)}\n${b.pid} ${startOf(b.pid!)}\n`);
      fs.writeFileSync(path.join(dir, 'svc.pid'), `${a.pid}\n${startOf(a.pid!)}\n`);
      const bin = psShim(dir);
      // Only b's start time is unreadable; a's identity checks out.
      const r = spawnSync('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
        stdio: 'ignore',
        timeout: 30_000,
        env: { ...process.env, STACK_STATE_DIR: dir, PATH: `${bin}:${process.env.PATH}`, PS_FAIL: `lstart= -p ${b.pid}` },
      });
      expect(r.status).toBe(1);
      expect(isAlive(a.pid!)).toBe(true);
      expect(isAlive(b.pid!)).toBe(true);
      expect(fs.existsSync(path.join(dir, 'svc.members'))).toBe(true);
    } finally {
      a.kill('SIGKILL');
      b.kill('SIGKILL');
    }
  });

  /** `sleep <marker>` in its own process group, under a parent that never reaps
   * it: once it dies it stays a zombie, as an orphan does under a PID 1 that
   * does not reap (a container). Returns its PID and its parent. */
  async function startUnreaped(marker: string) {
    const parent = spawn('bash', ['-c', `set -m; sleep ${marker} & echo $!; exec sleep 30`], {
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const pid = await new Promise<number>((resolve, reject) => {
      let out = '';
      parent.stdout!.on('data', (d) => {
        out += d;
        if (out.includes('\n')) resolve(Number(out.trim()));
      });
      parent.on('exit', () => reject(new Error('the unreaping parent exited early')));
    });
    return { pid, parent };
  }
  const startTime = (pid: number) =>
    execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } })
      .replace(/\s+/g, ' ')
      .trim();
  async function untilZombie(pid: number) {
    const end = Date.now() + 3000;
    while (!isZombie(pid) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
    expect(isZombie(pid)).toBe(true);
  }

  test('a stopped group whose members are all zombies counts as stopped', async () => {
    const marker = newMarker();
    const { pid, parent } = await startUnreaped(marker);
    try {
      fs.writeFileSync(path.join(dir, 'svc.pid'), `${pid}\n${startTime(pid)}\n`);
      const r = stopRecorded(marker);
      // The parent never reaped it: the case under test held.
      expect(isZombie(pid)).toBe(true);
      expect(r.status).toBe(0);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'svc.members'))).toBe(false);
    } finally {
      parent.kill('SIGKILL');
      killSleepers(marker);
    }
  });

  test('an interrupted stop whose listed members are all zombies is finished', async () => {
    const marker = newMarker();
    const { pid, parent } = await startUnreaped(marker);
    try {
      const started = startTime(pid);
      fs.writeFileSync(path.join(dir, 'svc.pid'), `${pid}\n${started}\n`);
      fs.writeFileSync(path.join(dir, 'svc.members'), `${pid} ${started}\n`);
      process.kill(pid, 'SIGKILL');
      await untilZombie(pid);
      const r = stopRecorded(marker);
      expect(r.status).toBe(0);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'svc.members'))).toBe(false);
    } finally {
      parent.kill('SIGKILL');
      killSleepers(marker);
    }
  });

  const killGroup = (leader: number) => {
    if (!leader) return;
    try {
      process.kill(-leader, 'SIGKILL');
    } catch {
      // already gone
    }
  };

  test.each([
    ['start time', 'lstart='],
    ['command', 'command='],
    ['process group', '-o pgid='],
  ])('signals nothing, and keeps the record, when a live process\'s %s cannot be read', (_what, psArg) => {
    const marker = newMarker();
    let leader = 0;
    try {
      startRecorded(marker);
      leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      const bin = psShim(dir);
      const r = spawnSync('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
        stdio: 'ignore',
        timeout: 30_000,
        env: { ...process.env, STACK_STATE_DIR: dir, PATH: `${bin}:${process.env.PATH}`, PS_FAIL: psArg },
      });
      expect(r.status).toBe(1);
      expect(isAlive(leader)).toBe(true);
      expect(sleepers(marker)).toHaveLength(1);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(true);
    } finally {
      killGroup(leader);
      killSleepers(marker);
    }
  });

  test('signals nothing when the member snapshot does not show the recorded leader', () => {
    const marker = newMarker();
    let leader = 0;
    try {
      startRecorded(marker);
      leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      // Only the group read (`-A ... lstart=`) is altered: the identity check
      // before it passes, as when the group empties and its ID is reused
      // between that check and the read.
      const bin = psShim(dir);
      const r = spawnSync('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
        stdio: 'ignore',
        timeout: 30_000,
        env: {
          ...process.env,
          STACK_STATE_DIR: dir,
          PATH: `${bin}:${process.env.PATH}`,
          PS_SHIFT: 'pid=,pgid=,lstart=',
        },
      });
      expect(r.status).toBe(1);
      expect(isAlive(leader)).toBe(true);
      expect(sleepers(marker)).toHaveLength(1);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'svc.members'))).toBe(false);
    } finally {
      killGroup(leader);
      killSleepers(marker);
    }
  });

  testNeedingExportedFunctions('keeps the record, and fails, when the group survives SIGKILL', () => {
    const marker = newMarker();
    let leader = 0;
    try {
      // A leader that ignores TERM, and a `kill` that cannot SIGKILL (a bash
      // function overrides the builtin), so the group outlives the stop.
      execFileSync('node', [
        SPAWN_DAEMON,
        path.join(dir, 'svc.pid'),
        path.join(dir, 'svc.log'),
        '--',
        'bash',
        '-c',
        `trap '' TERM; (exec sleep ${marker}) & wait`,
      ]);
      const end = Date.now() + 3000;
      while (!sleepers(marker).length && Date.now() < end) execFileSync('sleep', ['0.1']);
      leader = Number(fs.readFileSync(path.join(dir, 'svc.pid'), 'utf8').split('\n')[0]);
      // The kill override below is exported as BASH_FUNC_kill%%, which only
      // Bash 4.4 and later import; an older bash on PATH would ignore it.
      if (!BASH_IMPORTS_FUNCTIONS) {
        throw new Error(`this test needs Bash 4.4 or later on PATH; found ${BASH_MAJOR}.${BASH_MINOR}`);
      }
      const r = spawnSync('bash', [STACK_BODY, '--fn', 'stop_recorded', 'svc', `sleep ${marker}`], {
        stdio: 'ignore',
        timeout: 30_000,
        env: {
          ...process.env,
          STACK_STATE_DIR: dir,
          'BASH_FUNC_kill%%': '() { [ "$1" = -KILL ] && return 0; builtin kill "$@"; }',
        },
      });
      expect(r.status).toBe(1);
      expect(isAlive(leader)).toBe(true);
      expect(fs.existsSync(path.join(dir, 'svc.pid'))).toBe(true);
      expect(fs.readFileSync(path.join(dir, 'session-start.log'), 'utf8')).toContain('still present after SIGKILL');
    } finally {
      killGroup(leader);
      killSleepers(marker);
    }
  });

  test('ends startup, before starting anything, when a previous service cannot be stopped', () => {
    const marker = newMarker();
    let leader = 0;
    try {
      // A recorded `functions serve`: its command line carries the fragment.
      execFileSync('node', [
        SPAWN_DAEMON,
        path.join(dir, 'functions.pid'),
        path.join(dir, 'functions.log'),
        '--',
        'bash',
        '-c',
        treeScript(marker, 'wait'),
        'functions',
        'serve',
      ]);
      const end = Date.now() + 3000;
      while (!sleepers(marker).length && Date.now() < end) execFileSync('sleep', ['0.1']);
      expect(sleepers(marker)).toHaveLength(1);
      leader = Number(fs.readFileSync(path.join(dir, 'functions.pid'), 'utf8').split('\n')[0]);
      const record = fs.readFileSync(path.join(dir, 'functions.pid'), 'utf8');

      // A directory where the temporary list goes, so saving it fails for any user.
      fs.mkdirSync(path.join(dir, 'functions.members.tmp'));
      const r = spawnSync('bash', [STACK_BODY, '--fn', 'stop_previous'], {
        encoding: 'utf8',
        timeout: 30_000,
        env: { ...process.env, STACK_STATE_DIR: dir },
      });

      // fail() reports and exits: nothing after step 1 runs.
      expect(r.stdout).toContain('STACK FAILED: stop the previous functions serve');
      expect(isAlive(leader)).toBe(true);
      expect(sleepers(marker)).toHaveLength(1);
      expect(fs.readFileSync(path.join(dir, 'functions.pid'), 'utf8')).toBe(record);
    } finally {
      if (leader) {
        try {
          process.kill(-leader, 'SIGKILL');
        } catch {
          // already gone
        }
      }
      killSleepers(marker);
    }
  });
});

describe('spawn-daemon.mjs', () => {
  test('a TERM while starting is held until the service is recorded', async () => {
    const marker = newMarker();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'supervision-'));
    const pidfile = path.join(dir, 'svc.pid');
    let leader = 0;
    try {
      // The start-time read itself sends spawn-daemon a TERM, so the TERM
      // always lands between the spawn and the record, however this test is
      // scheduled.
      const bin = psShim(dir);
      const daemon = spawn('node', [SPAWN_DAEMON, pidfile, path.join(dir, 'svc.log'), '--', 'sleep', marker], {
        stdio: 'ignore',
        env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PS_SLOW: 'lstart=', PS_TERM_PARENT: '1' },
      });
      const exited = new Promise<number | null>((resolve) => daemon.on('exit', (code) => resolve(code)));
      // 143 comes only from the held-signal path, after the record is written.
      expect(await exited).toBe(143);

      const [pid] = fs.readFileSync(pidfile, 'utf8').split('\n');
      leader = Number(pid);
      expect(sleepers(marker)).toEqual([leader]);
    } finally {
      if (leader) {
        try {
          process.kill(-leader, 'SIGKILL');
        } catch {
          // already gone
        }
      }
      killSleepers(marker);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('stops the service when its PID file cannot be written', () => {
    const marker = newMarker();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'supervision-'));
    try {
      // The PID file's directory does not exist, so the write fails after the
      // service has started.
      const r = spawnSync(
        'node',
        [SPAWN_DAEMON, path.join(dir, 'missing', 'svc.pid'), path.join(dir, 'svc.log'), '--', 'sleep', marker],
        { stdio: 'ignore', timeout: 20_000 },
      );
      expect(r.status).toBe(1);
      expect(sleepersAfter(marker)).toEqual([]);
      expect(fs.existsSync(path.join(dir, 'missing'))).toBe(false);
    } finally {
      killSleepers(marker);
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('port_free (stack-body.sh)', () => {
  // Async spawn, so this process's own listeners can answer while it runs.
  const portFree = (port: number) =>
    new Promise<number | null>((resolve) => {
      const p = spawn('bash', [STACK_BODY, '--fn', 'port_free', `http://127.0.0.1:${port}/health`], {
        stdio: 'ignore',
      });
      p.on('exit', (code) => resolve(code));
    });
  const sockets = new Set<net.Socket>();
  const listen = (onConnection: (s: net.Socket) => void) =>
    new Promise<net.Server>((resolve) => {
      const server = net.createServer((s) => {
        sockets.add(s);
        s.on('error', () => {}); // curl may reset the connection
        onConnection(s);
      });
      server.listen(0, '127.0.0.1', () => resolve(server));
    });
  const portOf = (server: net.Server) => (server.address() as net.AddressInfo).port;
  // Destroys any connection still open, since close() waits for them all.
  const close = (server: net.Server) =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      for (const s of sockets) s.destroy();
      sockets.clear();
    });

  test('a port nothing listens on is free', async () => {
    const server = await listen(() => {});
    const port = portOf(server);
    await close(server);
    expect(await portFree(port)).toBe(0);
  });

  test('a port held by a listener that does not speak HTTP is not free', async () => {
    const server = await listen((s) => s.end('not http\n'));
    try {
      expect(await portFree(portOf(server))).toBe(1);
    } finally {
      await close(server);
    }
  });

  test('a port held by a listener that drops the connection is not free', async () => {
    const server = await listen((s) => s.destroy());
    try {
      expect(await portFree(portOf(server))).toBe(1);
    } finally {
      await close(server);
    }
  });
});
