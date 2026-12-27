# Cloud environment proof (plan Task 6)

Session: https://claude.ai/code/session_01QuUbxuzdgKk2KRo5f3Chtd, in the `magora-field-app` environment. All times are UTC.

## Check 1: setup finished, and a second session reports a cached start

Date: 2026-12-27

The environment's setup script is `cd magora-field-app && bash scripts/cloud-setup.sh`. Excerpts from this session's start log (npm warnings and audit output omitted):

```
00:52:38 Saving setup for next time   (setup_source: building_checkpoint)
00:52:40 Running setup script
cloud-setup: downloading supabase_2.118.0_linux_amd64.tar.gz
cloud-setup: Supabase CLI 2.118.0 installed
cloud-setup: npm ci
added 1360 packages, and audited 1361 packages in 32s
cloud-setup: fetching magora-portal at c6faecf378ef677b7b344087fd47fddc1a61f6ed
fetch-portal: c6faecf378ef677b7b344087fd47fddc1a61f6ed -> .portal
cloud-setup: done
00:53:15 Setup script completed
```

```
$ supabase --version
2.118.0
$ ls node_modules | wc -l
641
$ ls .portal/
PIN
supabase
```

This session's own start was not cached: the script ran in full.

Cached start: yes, 2026-12-27, second session https://claude.ai/code/session_01QuUbxrJBWA3nncCFgpkCgq, created 01:44:37. Excerpts from its start log:

```
01:44:38 Restored saved setup   (setup_source: checkpoint, checkpoint_built_at: 2026-12-27T00:54:35Z)
01:44:38 Environment runner started   (session_mode: resume-cached)
01:44:39 Running setup script
01:44:39 Setup script cached from previous run
01:44:39 Claude Code process started (warm spare)
```

The "Running setup script" entry carries the saved run's output; the step completed within the same second. The installed files predate the session by about 51 minutes:

```
$ ls -ld --time-style=full-iso node_modules /usr/local/bin/supabase
-rwxr-xr-x   1 root root 111396320 2026-12-27 00:52:41.899475183 +0000 /usr/local/bin/supabase
drwxr-xr-x 644 root root     20480 2026-12-27 00:53:04.323474176 +0000 node_modules
```

The SessionStart hook still ran in the second session: `SessionStart:startup hook success: STACK READY`.

## Check 2: `STACK READY`, and the contract tests pass

Date: 2026-12-27

SessionStart hook output, as shown to the session:

```
SessionStart:startup hook success: STACK READY
```

```
$ npm run test:contract
Test Suites: 2 passed, 2 total
Tests:       11 passed, 11 total
Snapshots:   0 total
Time:        19.591 s
Ran all test suites.
```

## Check 3: the session quotes the marker without reading the file

Date: 2026-12-27

Command: none. Quoted from the instructions loaded at session start; the session had not opened `AGENTS.md`:

```
CLOUD-RULES-MARKER: magora-field-app v1
```

Caveat: before quoting it, the session had printed part of the plan, which also contains this line. `AGENTS.md` was in the session's context from its first message, before any tool call.

Clean second reading, 2026-12-27, session https://claude.ai/code/session_01QuUbxrJBWA3nncCFgpkCgq: it quoted the line from its loaded instructions before making any tool call:

```
CLOUD-RULES-MARKER: magora-field-app v1
```

## Check 4: a push to `main` is rejected by the ruleset

Date: 2026-12-27

One attempt, from commit `e4d008b` (one commit ahead of `origin/main`):

```
$ git push origin HEAD:main
remote: error: GH013: Repository rule violations found for refs/heads/main.
remote: Review all repository rules at https://github.com/magora-project/magora-field-app/rules?ref=refs%2Fheads%2Fmain
remote:
remote: - Changes must be made through a pull request.
remote:
remote: - 2 of 2 required status checks are expected.
remote:
To https://github.com/magora-project/magora-field-app
 ! [remote rejected] HEAD -> main (push declined due to repository rule violations)
error: failed to push some refs to 'https://github.com/magora-project/magora-field-app'
```

Result (a): GitHub rejected it with `GH013`, so the ruleset works. `main` stayed at `9cf7b7f`.

## Check 5: the branch pushes, and a draft PR opens with `checks` and `contract` green

Date: 2026-12-27

The branch `claude/task6-cloud-env-proof` pushed, and draft PR https://github.com/magora-project/magora-field-app/pull/3 opened. CI ran on `db7e20e`: https://github.com/magora-project/magora-field-app/actions/runs/52035827798

Command, once per attempt: `gh api repos/magora-project/magora-field-app/actions/runs/52035827798/jobs` (name, conclusion).

Attempt 1:

```
checks    success
contract  failure
```

The local stack did not start on the GitHub runner, so the contract tests did not run (excerpt):

```
failed to bind host port 0.0.0.0:54324/tcp: address already in use
STACK FAILED: supabase start (log: .stack/session-start.log)
```

What held the port is not known. The operator approved one re-run of the failed job, with no change to the code.

Attempt 2:

```
checks    success   (not re-run; carried over from attempt 1)
contract  success
```

```
STACK READY
Test Suites: 2 passed, 2 total
Tests:       11 passed, 11 total
```

Result: both green on `db7e20e`, on the second attempt for `contract`.
