# API contract

What the field app calls, one entry per row of spec §3 (`docs/superpowers/specs/2026-11-21-field-app-design.md`). The app adds no backend: every call here is one the portal already makes.

**Portal commit:** every source below was read from magora-portal at `c6faecf378ef677b7b344087fd47fddc1a61f6ed`, the value of `portal-pin.txt`. Moving the pin means re-reading each source and updating this file in the same PR.

`SUPABASE_URL`, the anon key and `PORTAL_ORIGIN` are the app's build-time settings (`EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_PORTAL_ORIGIN`). Locally they point at the local stack and the fake (`scripts/cloud-session-start.sh`).

`MIN_CONFIDENCE` is `0.30` (`src/lib/confidence.js`; `src/lib/supabase.js` re-exports it).

## 1. Sign in

- **Source:** `src/components/AuthModal.jsx` (`sendCode`, `verify`).
- **Call:** `supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: true } })`, then `supabase.auth.verifyOtp({ email, token, type: 'email' })`.
- **Request:** `email` (trimmed); `token` is the 6-digit code from the email.
- **Response:** `{ data: { session, user }, error }`. The session holds the user's JWT (`access_token`). OAuth is out of scope.
- **Local:** codes are mailed to Mailpit (`http://127.0.0.1:54324`); the contract tests read them from its API (declared deviation D1).

## 2. Upload audio

- **Source:** `src/lib/storageUpload.js` (`uploadViaFunction`), `supabase/functions/storage-upload/index.ts`, `src/lib/listenQueue.js` (`syncQueuedListen`), `src/lib/listen.js` (`BUCKET = 'temp-audio'`).
- **Call:** `POST {SUPABASE_URL}/functions/v1/storage-upload`, header `Authorization: Bearer <user access_token>`.
- **Request:** `multipart/form-data` with `file` (the audio), `bucket: 'temp-audio'`, `filename: '<listen id>.<ext>'`. `filename` must match `^[A-Za-z0-9._-]+$`; at most 25 MiB.
- **Response:** `200 { "path": "<uid>/<filename>" }`. Errors: `401 { error }` (missing or bad token), `400 { error }` (bad bucket, filename, size or form), `500 { error }` (storage write).
- The function writes with the service role to `temp-audio/<uid>/<filename>`, `upsert: true`, so a retry of one Listen id overwrites, not duplicates.

## 3. Create the Listen

- **Source:** `src/lib/listenQueue.js` (`syncQueuedListen`); `supabase/migrations/20260628_listen_phase1_mobile_detections.sql`, `20260701_listen_consent_published.sql`.
- **Call:** `supabase.from('mobile_detections').insert({...})`, as the signed-in user, after the upload succeeds.
- **Request:** `id` (client uuid), `user_id` (= auth uid; RLS `insert own detections` checks it), `lat`, `lon` (both `not null`), `status: 'pending'`, `audio_path` (the upload's `path`), `device_info` (jsonb; the portal stores `tz_offset` in it), `detected_at` (`not null default now()`: send the recording's time, or omit it for the insert time; never `null`), `habitat_type`, `canopy_cover`, `water_present`, `disturbance_level`, `observer_notes` (all nullable), `synced_at`, `published: false`.
- **Policy:** RLS `insert own detections` (as `20261206_mobile_detections_owner_writes.sql` redefines it) admits only a fresh draft: `auth.uid() = user_id`, `status = 'pending'`, `species` null, `insight` null and `published = false`. The `guard_insight` trigger (`20261221_insight_write_lockdown.sql`) runs first and sets a client's `insight` to null, so an insert that sends `insight` succeeds with it dropped, not with `42501`; a non-null `species` or `published = true` is still refused. The app never sends `species` or `insight`, and posts only through entry 5.
- **Response:** `{ error }`. A unique violation on `id` means the row already exists; a row the policy rejects gives Postgres `42501`.
- The `mobile_detections_enqueue` trigger sends `{ detection_id, audio_path, user_id }` to the pgmq queue `audio_inference` when a row is inserted with `status = 'pending'` and a non-null `audio_path`.

## 4. Result

- **Source:** the Fly.io worker (outside both repos); `supabase/migrations/20260629_listen_phase2_queue_rpc.sql` (the worker's queue RPCs: `read_audio_jobs`, `delete_audio_job`, `archive_audio_job`, service role only).
- **Call:** the app polls its own row: `supabase.from('mobile_detections').select('id, status, species, ...').eq('id', id)`.
- **Response:** `status` is `pending`, `processing`, `complete` or `failed`. On `complete`, `species` is `[{ common_name, scientific_name, confidence }]`.
- **Local:** `scripts/fakes/server.mjs` drains the queue every 2 s. Audio filename `fail-*` gives `failed`; `hold-*` stays `pending`; any other gives `complete` with one Cactus Wren (confidence 0.82). These prefixes are a local test hook, not part of the contract: the app always names its file `<listen id>.<ext>` and so always gets `complete` from the fake; tests that need `failed` or `pending` name the audio themselves.
- **`audio_path` after inference:** the real worker nulls `audio_path` once it has run inference (the column comment in `20260628_listen_phase1_mobile_detections.sql`: "temp Storage path, nulled by the worker after inference"). The fake does **not** null it. (`resetListens()` in `tests/contract/stack.ts` does not depend on it: it lists the objects in the local `temp-audio` bucket and removes them.) So the app must not rely on `audio_path` being null (or set) after `complete` or `failed`.
- **Range gate:** the `zzz_gate_mobile_detection_range` trigger (`20260720_range_validity_gate.sql`; `is_plausible` as `20260722_range_gate_precision.sql` redefines it; trigger and `gate_mobile_detection_range` as `20261206_mobile_detections_owner_writes.sql` redefines them) runs before every insert and update of the row, including the worker's species update and the owner's post, and sets `range_status` to `plausible`, `unchecked` or `quarantined` and `range_checked_at` to the write time. It matches the primary species by name trimmed and lower-cased. The app never writes `range_status`, and cannot: owners may update only `published` (entry 5).

## 5. Post (consent) and discard

- **Source:** `supabase/migrations/20260701_listen_consent_published.sql`, `20261206_mobile_detections_owner_writes.sql` (the owner's column grant, and the view's current definition, section 4: `20260720_range_validity_gate.sql` section 7 with only `tz_offset` changed).
- **Post:** `supabase.from('mobile_detections').update({ published: true }).eq('id', id)` as the owner (RLS `update own detections`). `authenticated` holds UPDATE on the `published` column only, so an update that names any other column fails with Postgres `42501`. The update re-runs the range gate (entry 4).
- **Public read:** `public_mobile_detections` (anon and authenticated) has `id, detected_at, lat, lon` (rounded to 3 decimals), `species, habitat_type, canopy_cover, water_present, disturbance_level, insight, listener_handle, tz_offset`, only for rows with `status = 'complete'`, `published = true` and `range_status <> 'quarantined'`. `tz_offset` is `device_info ->> 'tz_offset'` as an integer when it is a whole number from -840 to 720, else null.
- **Discard:** `supabase.from('mobile_detections').delete().eq('id', id)` as the owner (RLS `delete own detections`).

## 6. Insight

- **Source:** `api/insight.js` (`handler`, `insightForKind`, `KINDS`, `buildMobileInsightPrompt`), `api/_insight/save.mjs` (`saveInsight`), `api/_insight/vocabulary.mjs` (`sanitizeListenRow`); request built by `src/lib/insightRequests.js` (`mobileInsightBody`), sent by `src/lib/useEcosystemInsight.js`; grants and guard `supabase/migrations/20261221_function_execute_grants.sql`, `20261221_insight_write_lockdown.sql`.
- **Call:** `POST {PORTAL_ORIGIN}/api/insight`, `Content-Type: application/json`. No auth header; the server reads with the anon key and saves with the service-role key.
- **Request:** `{ kind: 'mobile_detection', id, species, lat, lon, detected_at, tz_offset, habitat_type, canopy_cover, water_present, disturbance_level }`, as `mobileInsightBody` builds it: `id` is the Listen's uuid, and `species` is the row's species at or above `MIN_CONFIDENCE`, minus hidden species. Do not send `mobile`: a body with `kind` never reaches the older `mobile` branch.
- **Server behaviour:** it reads `public_mobile_detections` by `id`. A stored insight comes back as is. A readable row with no insight gets a prompt built only from that row (`sanitizeListenRow`), and the server stores the generated text through `set_detection_insight`; the request's other fields are ignored. A row it cannot read (a draft, an unposted or quarantined Listen, or a failed read) gets a prompt built from the request's fields, which also admit `nearby` and `observer_notes`, and the text is never stored. So an insight on a draft is a preview, and the stored insight is generated after the post.
- **Response:** `200 { "insight": "<text>" }`; `400 { "error": "valid kind and uuid id required" }` for a missing or unknown `kind` or a non-uuid `id`; `400 { "error": "species or nearby required" }` when the prompt has neither; `502 { "error": "Claude API error" }` when the model API answers with a non-OK status; `405` for non-POST. A failed save is logged and does not change the response. Other failures are not mapped: at the pin, a model fetch that rejects or a malformed model response throws out of `handler`, so the hosting platform's own error comes back instead. The app treats any non-200 as a failed insight.
- **No client write-back:** the app never writes `insight`. `set_detection_insight` is executable by `service_role` only (`42501` for anon and authenticated), and the `guard_insight` trigger drops an `insight` value written by a client role. The app's insight is the response text; the stored one is read back from `public_mobile_detections`.
- **Local:** the fake answers every `POST /api/insight` with `{ "insight": "The wash is busy this morning." }` and stores nothing.

## 7. Map, Place, Today (read-only)

### Places: nodes

- **Source:** `src/pages/MapPage.jsx` (`nodes` section), `src/pages/NodePage.jsx` (`fetchData`), `src/lib/geo.js` (`parseNodeLocation`).
- **Map:** `supabase.from('nodes').select('*, detections!inner(id)').eq('detections.range_status', 'plausible').limit(1, { foreignTable: 'detections' })`. A node is listed only once it has a plausible detection.
- **Map bounding box (app):** the query has no box filter, because `nodes` has no plain latitude and longitude columns to filter on; it returns every listed node, including the seeded Colorado post. The app keeps only the nodes whose `location` (read with the same parsing as `parseNodeLocation`) falls inside the map's box, so `nearbyNodes(bbox)` (plan Task 14) returns the two Big Bend nodes alone. The API caps each read at its `max_rows` (1000 in `supabase/config.toml`), so the app reads in pages (`.range(from, from + 999)`, ordered by `id`) until a page comes back short, and filters only after the last page.
- **Place:** `supabase.from('nodes').select('*').eq('id', id).single()`.
- **Response:** node rows; `location` is PostGIS `geometry(Point,4326)` (`nodes` in `supabase/migrations/20260625_baseline_prehistory.sql`; hex EWKB or GeoJSON; `parseNodeLocation` reads both), plus `name`, `habitat_type`, `elevation_m`, `elevation_unit`, `hardware_type`, `is_active`, `owner_id`, `created_at`, `last_seen_at`, `banner_path`.

### Places: node detections

- **Source:** `src/pages/NodePage.jsx` (`fetchData`, the all-time species query), `src/pages/MapPage.jsx` (`detections` and `today` sections).
- **Call:** `supabase.from('detections').select('*, species(guild, migratory_status, indicator_status, sensitivity_flag)').eq('node_id', id).gte('confidence', MIN_CONFIDENCE).or('range_status.is.null,range_status.neq.quarantined').order('detected_at', { ascending: false }).limit(30)`.
- **Response:** `id, node_id, species_id, species_name, raw_label, confidence, detected_at, location, is_dawn_chorus, insight, range_status, ...` with the embedded `species` traits.

### Places: follows (`journal_follows`)

- **Source:** `src/lib/journalFollows.js`; `supabase/migrations/20260710_journal_follows.sql` (supersedes `node_follows`); MapPage's Following feed.
- **Follow:** `supabase.from('journal_follows').insert({ node_id })`. `follower_id` defaults to `auth.uid()` and references `listeners(id)`, so a user without a Listener profile gets Postgres `23503`.
- **Unfollow:** `supabase.from('journal_follows').delete().eq('node_id', nodeId)`.
- **Is following:** `supabase.from('journal_follows').select('id').eq('node_id', nodeId).eq('follower_id', uid).maybeSingle()`.
- **Followed places (Today):** `supabase.from('journal_follows').select('node_id')` (RLS returns only the caller's rows).
- **Counts and public followers:** `supabase.rpc('journal_follower_count', { target_node })`; `public_journal_followers` (`listener_id, handle, display_name, avatar_path, created_at` for opted-in Listeners).

### Listener profile (needed to follow a place)

- **Source:** `src/lib/listener.js` (`getListenerByUser`, `createListener`, `validateHandle`, `RESERVED_HANDLES`), `src/components/HandlePrompt.jsx` (`submit`: normalization and the `23505` message), `supabase/migrations/20260703_listener_profiles.sql` (the table, its `handle` check and RLS). Read at `c6faecf378ef677b7b344087fd47fddc1a61f6ed`.
- **`myListener(userId)`** mirrors `getListenerByUser`: `supabase.from('listeners').select('*').eq('id', userId).maybeSingle()`. Returns the row, or `null` when there is none (the portal also returns `null` on an error).
- **`claimHandle(userId, handle)`** mirrors `createListener` as `HandlePrompt` calls it: `supabase.from('listeners').insert({ id: userId, handle, display_name: null }).select().single()` (`.select()` because inserts return no row by default). The portal sends the trimmed display name or `null`; the app's `claimHandle(userId, handle)` takes no name, so it sends `null`. It throws the Postgres error. `23505` (unique violation) means the handle is taken; the portal shows "That handle is already taken. Try another." RLS `insert own listener` requires `id = auth.uid()`.
- **Handle rules** (`validateHandle`, applied to `handle.toLowerCase().trim()` before the insert):
  - empty: "Choose a handle for your field journal.";
  - must match `^[a-z0-9_]{3,24}$`, else "Use 3–24 lowercase letters, numbers, or underscores.";
  - must not be reserved, else "That handle is reserved. Pick another one." Reserved: `admin`, `api`, `journal`, `me`, `support`, `help`, `www`, `mail`, `node`, `species`, `dashboard`, `register`, `about`, `donate`, `listen`.
  - The table's `check` constraint enforces the same format and reserved list, so a bypassed client check fails with `23514`.
- **Response:** a `listeners` row: `id, handle, display_name, bio, home_region, avatar_path, created_at, follows_public`.

### Today: followed places

- **Source:** `src/pages/MapPage.jsx` (the Following tab: `journal_follows` `select('node_id')`, then `detections.filter(d => followedSet.has(d.node_id))`; the `detections` section's filters), `src/lib/journalFollows.js`, `supabase/migrations/20260710_journal_follows.sql`. Read at `c6faecf378ef677b7b344087fd47fddc1a61f6ed`.
- **Call, in order:**
  1. `supabase.from('journal_follows').select('node_id')` (RLS returns only the caller's rows) → `nodeIds`. With no follows, stop: the feed is empty (an empty `.in()` is not sent).
  2. `supabase.from('detections').select('*, species(guild, migratory_status, indicator_status, sensitivity_flag)').in('node_id', nodeIds).gte('confidence', MIN_CONFIDENCE).or('range_status.is.null,range_status.neq.quarantined').gte('detected_at', since).order('detected_at', { ascending: false }).limit(50)`, where `since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()`.
- **Difference from the portal:** MapPage reads the latest 50 detections overall and filters them by followed `node_id` in the browser, with no time window. The app moves the `node_id` filter into the query and adds the 7-day window (plan Task 16). Same table, columns, confidence and range filters, order and limit; no new backend object.
- **Response:** as "Places: node detections" above.

### Journal: my Listens (own rows)

- **Source:** RLS `select own detections` (`supabase/migrations/20260628_listen_phase1_mobile_detections.sql`, `using (auth.uid() = user_id)`); the portal's own-row read in `src/components/ListenModal.jsx` (`supabase.from('mobile_detections').select('*').eq('id', id).single()`). Read at `c6faecf378ef677b7b344087fd47fddc1a61f6ed`.
- **Call:** `supabase.from('mobile_detections').select('id, detected_at, lat, lon, status, species, published, habitat_type, canopy_cover, water_present, disturbance_level, observer_notes, insight, range_status').eq('user_id', userId).order('detected_at', { ascending: false }).limit(100)`, as the signed-in user.
- **Response:** the user's own rows only, drafts (`published = false`) and posts alike, newest first. Another user's rows never come back (RLS).
- **Difference from the portal:** the portal's journal (`src/pages/JournalPage.jsx`) reads `public_mobile_detections` by `listener_handle`, so it shows posted Listens only. The app reads the base table under the owner policy, the same table and policy as the Result poll (entry 4); no new backend object. The limit of 100 is JournalPage's.

### Today and Map: public Listens

- **Source:** `src/pages/MapPage.jsx` (`mobile` section; `mobileFeed`, the filter below), `src/lib/hiddenSpecies.js` (`isHiddenSpecies`). Read at `c6faecf378ef677b7b344087fd47fddc1a61f6ed`.
- **Call:** `supabase.from('public_mobile_detections').select('*').order('detected_at', { ascending: false }).limit(50)`. This is the portal's read, and the signed-out Today feed uses it.
- **Filter (after the read):** keep a Listen only if `(m.species || []).some(s => s.confidence >= MIN_CONFIDENCE && !isHiddenSpecies(s.common_name))`, as MapPage's `mobileFeed` does, so no Listen without a confident, non-hidden species is shown. `isHiddenSpecies` copies the portal's keyword list. The Today feed and the Map apply it to their read's rows, so either can show fewer than 50.
- **Map (app):** `recentPublicListens(bbox, sinceIso)` (plan Task 14) applies the box and the time before the limit: `.gte('lat', south).lte('lat', north).gte('lon', west).lte('lon', east).gte('detected_at', sinceIso)`, then the same order and `.limit(50)`. A box that crosses the antimeridian (`west > east`) replaces the two longitude filters with `.or('lon.gte.<west>,lon.lte.<east>')`. Filtering the portal's 50 newest afterward would drop a matching Listen whenever 50 newer ones lie outside the box. Same view and columns, no new backend object; `lat` and `lon` are the view's 3-decimal values.
- **Response:** the view's columns (entry 5).
