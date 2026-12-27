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

Cached start: PENDING: second session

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

## Check 4: a push to `main` is rejected by the ruleset

Date: 2026-12-27

PENDING: push attempt

## Check 5: the branch pushes, and a draft PR opens with `checks` and `contract` green

Date: 2026-12-27

PENDING: CI
