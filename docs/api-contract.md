# API contract

What the field app calls, one entry per row of spec §3 (`docs/superpowers/specs/2026-11-21-field-app-design.md`). The app adds no backend: every call here is one the portal already makes.

**Portal commit:** every source below was read from magora-portal at `e835962046587ac7300a9cca733292b4468a2da5`, the value of `portal-pin.txt`. Moving the pin means re-reading each source and updating this file in the same PR.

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
- **Discard:** `supabase.from('mobile_detections').delete().eq('id', id)` as the owner (RLS `delete own detections`). It deletes a posted Listen too. The app uses it only in the Listen tab, and only once that screen says that the Listen may be on the map (a post that got no answer), also when news of that post overtakes the discard.
- **Discard a private Listen (app, narrower):** the Journal, and the Listen tab in every other case, send the same delete with `.eq('user_id', userId).eq('published', false).is('session_id', null).select('id')`. The server applies the filters, so a list that is out of date cannot delete a Listen that was posted meanwhile, nor a recording of a portal outing. No row back means only that nothing was deleted: the Listen can be gone, posted, or another account's. So after any failure both tabs read that one Listen (entry 7) before they say what came of it (`src/listen/discardOwn.ts`).
- **The audio stays:** neither delete removes the file in `temp-audio`, and the app cannot.

## 6. Insight

- **Source:** `api/insight.js` (`handler`, `insightForKind`, `insightFromCaller`, `KINDS`, `buildMobileInsightPrompt`, `NOTES_MAX`), `api/_lib/caller.js` (`verifyCaller`), `api/_insight/save.mjs` (`saveInsight`), `api/_insight/vocabulary.mjs` (`sanitizeListenRow`); request built by `src/lib/insightRequests.js` (`mobileInsightBody`), sent by `src/lib/insightClient.js` (`postInsight`) with `src/lib/accessToken.js` (`accessToken`); grants and guard `supabase/migrations/20261221_function_execute_grants.sql`, `20261221_insight_write_lockdown.sql`.
- **Call:** `POST {PORTAL_ORIGIN}/api/insight`, `Content-Type: application/json`.
- **Sign-in:** an insight on a Listen that is not public needs `Authorization: Bearer <user access_token>`; a posted one does not. The app sends the token whenever there is a session, as `postInsight` does, and no header otherwise. The token goes only to `PORTAL_ORIGIN`.
- **Request:** `{ kind: 'mobile_detection', id, species, lat, lon, detected_at, tz_offset, habitat_type, canopy_cover, water_present, disturbance_level }`, as `mobileInsightBody` builds it: `id` is the Listen's uuid, and `species` is the row's species at or above `MIN_CONFIDENCE`, minus hidden species. `observer_notes` may be added for a Listen that is not public (below). `detected_at` is required there. Do not send `nearby`: the server ignores it.
- **Server behaviour, public row:** it reads `public_mobile_detections` by `id`. A stored insight comes back as is. A row with no insight gets a prompt built only from that row (`sanitizeListenRow`), and the server stores the generated text through `set_detection_insight`; the request's other fields are ignored.
- **Server behaviour, any other Listen** (a draft, an unposted or quarantined Listen, a failed read, or a row that fails the vocabulary check): the session is checked first. The prompt is then built from the request's fields, reduced by the same `sanitizeListenRow`, plus `observer_notes` cut to 1,000 characters. The server looks up nearby species from `lat` and `lon` itself. The text is never stored. So an insight on a draft is a preview, and the stored insight is generated after the post. The server does not check that the caller owns the Listen `id`: it uses only what the caller sent.
- **Response:** `200 { "insight": "<text>" }`. Refusals are `{ "error": "<message>" }`:
  - `400` `valid kind and uuid id required` (unknown `kind`, or a non-uuid `id`); `kind or mobile required` (neither in the body); `detected_at is not an ISO-8601 timestamp`; `species or nearby required` (nothing heard, and no nearby species found);
  - `401` `Sign in to generate an insight for this Listen` (no token); `Invalid or expired session` (any error answer from Auth, so an Auth outage can cause it too: never sign the user out on it);
  - `503` `Could not check your session, try again` (Auth did not answer, or its answer could not be read);
  - `502` `Claude API error` (the model API answered with a non-OK status);
  - `405` `POST only`;
  - `404` `detection not found` is for `kind: 'node_detection'` only, which the app does not send.
- **Failures:** a failed save is logged and does not change the response. Other failures are not mapped: at the pin, a model fetch that rejects or a malformed model response throws out of `handler`, so the hosting platform's own error comes back instead. The app treats any non-200 as a failed insight.
- **No client write-back:** the app never writes `insight`. `set_detection_insight` is executable by `service_role` only (`42501` for anon and authenticated), and the `guard_insight` trigger drops an `insight` value written by a client role. The app's insight is the response text; the stored one is read back from `public_mobile_detections`.
- **Local:** the fake answers with `{ "insight": "The wash is busy this morning." }`, or a public row's stored insight, and stores nothing. It applies the sign-in rule and the refusals above, except `502`. It accepts only `kind: 'mobile_detection'`, does not filter species by the portal's label list, hidden list or `MIN_CONFIDENCE`, and takes any request with coordinates as having nearby species.

## 7. Map, Place, Today (read-only)

### Places: nodes

- **Source:** `src/lib/mapSections.js` (`todayQueries`: `nodes`), `src/pages/NodePage.jsx` (`fetchData`), `src/lib/geo.js` (`parseNodeLocation`).
- **Map:** `supabase.from('nodes').select('*, detections!inner(id)').eq('detections.range_status', 'plausible').limit(1, { foreignTable: 'detections' })`. A node is listed only once it has a plausible detection.
- **Map bounding box (app):** the query has no box filter, because `nodes` has no plain latitude and longitude columns to filter on; it returns every listed node, including the seeded Colorado post. The app keeps only the nodes whose `location` (read with the same parsing as `parseNodeLocation`) falls inside the map's box, so `nearbyNodes(bbox)` (plan Task 14) returns the two Big Bend nodes alone. The API caps each read at its `max_rows` (1000 in `supabase/config.toml`), so the app reads in pages (`.range(from, from + 999)`, ordered by `id`) until a page comes back short, and filters only after the last page. It names the columns it shows (`id, name, habitat_type, elevation_m, elevation_unit, is_active, location`) instead of `*`, which includes `owner_id`.
- **Which nodes, and where (map):** there is no other status or visibility filter. A node with `is_active = false` stays on the map, marked offline, and one that was never plausibly heard is not on it (comment in `todayQueries`). The portal's map draws a node at its exact `location`, and so does the app; neither shows it as text.
- **Place:** `supabase.from('nodes').select('*').eq('id', id).single()`.
- **Place (app):** `placeNotice(nodeId)` (plan Task 15) reads `id, name, habitat_type, elevation_m, elevation_unit, is_active`: neither `owner_id`, which NodePage uses only to offer the owner a photo button, nor `location`, which NodePage shows as text and the app does not. It reads rows, not `.single()`, so that no row (no such place) is not an error. An id that is not a uuid is never sent. NodePage works out "Listening now" from `aci_logs`; the app says only what its map does, from `is_active`.
- **Response:** node rows; `location` is PostGIS `geometry(Point,4326)` (`nodes` in `supabase/migrations/20260625_baseline_prehistory.sql`; hex EWKB or GeoJSON; `parseNodeLocation` reads both), plus `name`, `habitat_type`, `elevation_m`, `elevation_unit`, `hardware_type`, `is_active`, `owner_id`, `created_at`, `last_seen_at`, `banner_path`.

### Places: node detections

- **Source:** `src/pages/NodePage.jsx` (`fetchData`, the all-time species query), `src/lib/mapSections.js` (`todayQueries`: `detections`; `readTodaySpecies`).
- **Call:** `supabase.from('detections').select('*, species(guild, migratory_status, indicator_status, sensitivity_flag)').eq('node_id', id).gte('confidence', MIN_CONFIDENCE).or('range_status.is.null,range_status.neq.quarantined').order('detected_at', { ascending: false }).limit(30)`.
- **Response:** `id, node_id, species_id, species_name, raw_label, confidence, detected_at, location, is_dawn_chorus, insight, range_status, ...` with the embedded `species` traits.
- **App, `recentDetections`** (plan Task 15): the same call, reading only `id, species_name, raw_label, detected_at`. A voice is named `species_name`, or else `raw_label`, and those `isHiddenSpecies` names are dropped after the read, as NodePage does. So fewer than 30 can come back.
- **App, `heardToday`:** a second read with the same filters and `.gte('detected_at', <start of the device's local day>)`, with no limit of 30. It reads pages of 1000 (the API's `max_rows`), ordered by `detected_at, id`, until one comes back short, and counts each `id` once. NodePage has no such count: its "×N today" counts the newest 30 of any day.
- **`sensitivity_flag`:** the portal shows a "sensitive" badge for it and hides nothing: not the voice, its count or the place's position. The app does not read it, and shows the voice without a badge.

### Places: follows (`journal_follows`)

- **Source:** `src/lib/journalFollows.js`; `supabase/migrations/20260710_journal_follows.sql` (supersedes `node_follows`); `src/lib/followState.js` (`loadFollowedNodeIds`).
- **Follow:** `supabase.from('journal_follows').insert({ node_id })`. `follower_id` defaults to `auth.uid()` and references `listeners(id)`, so a user without a Listener profile gets Postgres `23503`.
- **Unfollow:** `supabase.from('journal_follows').delete().eq('node_id', nodeId)`.
- **App:** `followPlace(nodeId, userId)` also sends `follower_id: userId`, and `unfollowPlace(nodeId, userId)` also filters on it. RLS then refuses the write with `42501`, or it matches no row, if another account has signed in meanwhile. `23505` on a follow means already following, which is not an error.
- **Is following:** `supabase.from('journal_follows').select('id').eq('node_id', nodeId).eq('follower_id', uid).maybeSingle()`.
- **Followed places (Today):** `supabase.from('journal_follows').select('node_id')` (RLS returns only the caller's rows).
- **Followed places (Places, app only):** `followedPlaces(userId)` (plan Task 19) is one read: `supabase.from('nodes').select('id, name, habitat_type, elevation_m, elevation_unit, is_active, journal_follows!inner(follower_id)').eq('journal_follows.follower_id', userId).order('name').order('id')`, in pages of 1000 as on the Map. `!inner` leaves out the nodes with no matching follow, and `follower_id` in the parentheses is the column returned, not the join key: the embed uses the foreign key `journal_follows.node_id`. RLS already returns only the caller's follows; the filter also makes the answer empty if another account has signed in meanwhile. The follow itself is dropped from the answer. A node that is offline or has no plausible detection is included, unlike on the Map. The portal has no such list: it reads the ids alone (above). No new backend object.
- **Counts and public followers:** `supabase.rpc('journal_follower_count', { target_node })`; `public_journal_followers` (`listener_id, handle, display_name, avatar_path, created_at` for opted-in Listeners).
- **What a follow makes public:** the count goes up by one, for anyone. Who follows is public only with `listeners.follows_public`, which is `false` by default and turned on only in the portal's profile editor. For someone who has turned it on there, a follow made in the app is public too.

### Listener profile (needed to follow a place)

- **Source:** `src/lib/listener.js` (`getListenerByUser`, `createListener`, `validateHandle`, `RESERVED_HANDLES`), `src/components/HandlePrompt.jsx` (`submit`: normalization and the `23505` message), `supabase/migrations/20260703_listener_profiles.sql` (the table, its `handle` check and RLS). Read at `e835962046587ac7300a9cca733292b4468a2da5`.
- **`myListener(userId)`** mirrors `getListenerByUser`: `supabase.from('listeners').select('*').eq('id', userId).maybeSingle()`. Returns the row, or `null` when there is none. The portal also returns `null` on an error; the app's throws, so that a failed read never asks someone who has a handle to claim another. The app reads `id, handle` only.
- **`claimHandle(userId, handle)`** mirrors `createListener` as `HandlePrompt` calls it: `supabase.from('listeners').insert({ id: userId, handle, display_name: null }).select().single()` (`.select()` because inserts return no row by default). The portal sends the trimmed display name or `null`; the app's `claimHandle(userId, handle)` takes no name, so it sends `null`. It throws the Postgres error. `23505` (unique violation) means the handle is taken; the portal shows "That handle is already taken. Try another." RLS `insert own listener` requires `id = auth.uid()`. `23505` also comes when the account already has a profile, so the app then reads it before it says "taken".
- **What a handle makes public:** `listeners` is readable by anyone. `public_mobile_detections` and `public_listen_sessions` join the current handle, so it appears on Listens posted before the claim too. The portal's `/journal/<handle>` page (`src/pages/JournalPage.jsx`) lists those Listens and the nodes whose `owner_id` is this account. The claim sheet says all of this before the person confirms. Neither the app nor the portal has a way to change or remove a handle.
- **Handle rules** (`validateHandle`, applied to `handle.toLowerCase().trim()` before the insert):
  - empty: "Choose a handle for your field journal.";
  - must match `^[a-z0-9_]{3,24}$`, else "Use 3–24 lowercase letters, numbers, or underscores.";
  - must not be reserved, else "That handle is reserved. Pick another one." Reserved: `admin`, `api`, `journal`, `me`, `support`, `help`, `www`, `mail`, `node`, `species`, `dashboard`, `register`, `about`, `donate`, `listen`.
  - The table's `check` constraint enforces the same format and reserved list, so a bypassed client check fails with `23514`.
- **Response:** a `listeners` row: `id, handle, display_name, bio, home_region, avatar_path, created_at, follows_public`.

### Today: followed places

- **Source:** `src/lib/followState.js` (`loadFollowedNodeIds`: `journal_follows` `select('node_id')`), `src/lib/feedItems.js` (`buildFeedItems`, the `following` tab: `detections.filter(d => followedSet.has(d.node_id))`), `src/lib/mapSections.js` (`todayQueries`: the `detections` filters), `src/lib/journalFollows.js`, `supabase/migrations/20260710_journal_follows.sql`. Read at `e835962046587ac7300a9cca733292b4468a2da5`.
- **Call, in order:**
  1. `supabase.from('journal_follows').select('node_id')` (RLS returns only the caller's rows) → `nodeIds`. With no follows, stop: an empty `.in()` is not sent, and the app shows the public feed instead (below).
  2. `supabase.from('detections').select('*, species(guild, migratory_status, indicator_status, sensitivity_flag)').in('node_id', nodeIds).gte('confidence', MIN_CONFIDENCE).or('range_status.is.null,range_status.neq.quarantined').gte('detected_at', since).order('detected_at', { ascending: false }).limit(50)`, where `since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()`.
- **Difference from the portal:** the portal reads the latest 50 detections overall and filters them by followed `node_id` in the browser, with no time window. The app moves the `node_id` filter into the query and adds the 7-day window (plan Task 16). Same table, confidence and range filters; no new backend object.
- **App, the follows:** `todayFeed(userId)` (plan Task 16) reads `node_id, nodes!inner(name)`: the place's name, but not its position. It filters with `.eq('follower_id', userId)` too, so that one account's feed is never read as another's, and reads parts of 100 ordered by `node_id`, each from the last `node_id` of the one before (`.gt`). So no address is too long, and an unfollow meanwhile skips no other place.
- **App, the voices:** for each part, step 2 without its limit of 50: pages of 1000 (`max_rows`), ordered by `detected_at, id`, newest first, until one comes back short, and at most 5 pages. It reads `id, node_id, species_name, raw_label, detected_at` instead of `*` and the traits. Names and hidden species are as in `recentDetections`.
- **App, one row per species and place:** with how many times it was heard in the 7 days, counting each `id` once, and when it was last heard; the 50 last heard are kept. If the 5 pages were not enough, the count is said as "at least", and the list stops where that read was cut off, for every place. The feed says so then, and when there were more than 50 rows. A deviation from the plan as reviewed, approved by David on 2026-12-30.
- **On the portal, one card per species:** `buildFeedItems` (`dedupedDetections`) keeps the newest detection of each species over all followed places, and drops the rest, with no count for the place. In the app a species heard at two followed places is two rows.
- **No follows (app):** when the first part of the follows was read and is empty, the feed is the public one below, and says that it is from everyone. A failed read is a failure, and a followed place where no one was heard is an empty feed. Also approved by David on 2026-12-30.
- **Response of the portal's call in step 2:** as "Places: node detections" above. The app gets only the columns it names.

### Journal: my Listens (own rows)

- **Source:** RLS `select own detections` (`supabase/migrations/20260628_listen_phase1_mobile_detections.sql`, `using (auth.uid() = user_id)`); the portal's own-row read in `src/components/ListenModal.jsx` (`supabase.from('mobile_detections').select('*').eq('id', id).single()`). Read at `e835962046587ac7300a9cca733292b4468a2da5`.
- **Call:** `supabase.from('mobile_detections').select('id, detected_at, status, species, published, range_status, session_id').eq('user_id', userId).order('detected_at', { ascending: false }).order('id', { ascending: false }).limit(100)`, as the signed-in user. Only what the tab shows: not the position, the habitat columns, `observer_notes` or `insight`.
- **Response:** the user's own rows only, drafts (`published = false`) and posts alike, newest first. Another user's rows never come back (RLS).
- **Recordings made in the portal:** a row with a `session_id` belongs to a portal outing. It stays `published = false` even when the outing is posted, so do not call it a draft, and never offer to post it: it would be public twice ("Listens posted from the portal", below).
- **`session_id` can become null:** deleting an outing on the portal keeps its recordings and clears their `session_id` (`on delete set null`, `20260707_listen_sessions.sql`). They are then ordinary private Listens. Nothing sets it later: an owner may update only `published` (entry 5).
- **Posting from here (app):** entry 5's update, for the person's own row that is `complete`, not `published`, has no `session_id` and has a voice to show. Then entry 6, as in the Listen tab. A post that got no answer may have worked, so the app reads the list again before it says which.
- **One Listen (app):** `myListen(userId, id)` is the same select with `.eq('id', id).eq('user_id', userId)` in place of the order and the limit. The list cannot tell that a Listen is gone: it may only be older than the newest 100. No row means gone only while `userId` is still the signed-in account, because the server gives no row to anyone else either.
- **Discarding from here (app):** entry 5's narrower delete, for a row that is not `published` and has no `session_id`, whatever its `status`. After any failure the app reads that one Listen before it says what came of it, and it says "Discarded" only when the row came back from the delete, or is gone for the same account.
- **A posted row that is not public:** with `range_status = 'quarantined'`, or a `status` other than `complete` (an owner can set `published` at any time), `public_mobile_detections` leaves it out. The app says so.
- **How exact the position was** is not in the row: the app does not send it. So the Journal's consent says that it is not known. The habitat columns are public with the row, so its consent names them too; only the portal fills them in.
- **Difference from the portal:** the portal's journal (`src/pages/JournalPage.jsx`) reads `public_mobile_detections` by `listener_handle`, so it shows posted Listens only. The app reads the base table under the owner policy, the same table and policy as the Result poll (entry 4); no new backend object. The limit of 100 is JournalPage's.

### Today and Map: public Listens

- **Source:** `src/lib/mapSections.js` (`todayQueries`: `mobile`), `src/lib/feedItems.js` (`mobileFeed`, the filter below), `src/lib/hiddenSpecies.js` (`isHiddenSpecies`). Read at `e835962046587ac7300a9cca733292b4468a2da5`.
- **Call:** `supabase.from('public_mobile_detections').select('*').order('detected_at', { ascending: false }).limit(50)`. This is the portal's read. The app's Map and signed-out Today feed (plan Tasks 14 and 16) use the narrower call below, Today with the whole world as its box.
- **Filter (after the read):** keep a Listen only if `(m.species || []).some(s => s.confidence >= MIN_CONFIDENCE && !isHiddenSpecies(s.common_name))`, as the portal's `mobileFeed` does, so no Listen without a confident, non-hidden species is shown. `isHiddenSpecies` copies the portal's keyword list. The Today feed and the Map apply it to their read's rows, so either can show fewer than 50.
- **Map (app):** `recentPublicListens(bbox, sinceIso)` (plan Task 14) applies the box and the time before the limit: `.gte('lat', south).lte('lat', north).gte('lon', west).lte('lon', east).gte('detected_at', sinceIso)`, then the same order and `.limit(50)`. A box that crosses the antimeridian (`west > east`) replaces the two longitude filters with `.or('lon.gte.<west>,lon.lte.<east>')`. Filtering the portal's 50 newest afterward would drop a matching Listen whenever 50 newer ones lie outside the box. Same view, no new backend object; `lat` and `lon` are the view's 3-decimal values. The app reads `id, detected_at, lat, lon, species, listener_handle` instead of `*`, and only the last 30 days, where the portal has no time limit. A read that returns 50 rows, counted before the species filter, may be cut off, and the map says so.
- **Today, signed out or following nothing (app):** `todayFeed` (plan Task 16) calls `recentPublicListens` and `recentPublicSessions` with `WORLD` and `new Date(0).toISOString()`, and merges them by time. If a read returned 50 rows, the list stops at its oldest one, for both sources: past it, the other source's items would seem to have nothing between them. If one source fails, the other is shown, and the feed says that some are missing. The portal does neither, and only says that some sources did not load. The feed drops the positions.
- **Response:** the view's columns (entry 5).

### Today and Map: Listens posted from the portal (sessions)

- **Source:** `src/lib/mapSections.js` (`todayQueries`: `sessions`), `src/lib/feedItems.js` (`sessionFeed`), `src/lib/listenSession.js` (`publishSession`), `src/components/ListenModal.jsx`, `supabase/migrations/20260707_listen_sessions.sql` (the only definition of the view at the pin). Read at `e835962046587ac7300a9cca733292b4468a2da5`.
- **What it is:** posting from the portal publishes a session, one outing with one or more recordings. The app never makes one. The app reads them as a deviation from the plan as reviewed, approved by David on 2026-12-29.
- **Call (portal):** `supabase.from('public_listen_sessions').select('*').order('started_at', { ascending: false }).limit(50)`.
- **Map (app):** `recentPublicSessions(bbox, sinceIso)` reads `id, started_at, lat, lon, species, listener_handle, capture_count`, with the same box, time, order and limit as `recentPublicListens`, on `started_at`. The species filter after the read is the same. Each of the two reads can be cut off or fail by itself, and the map says so if either does.
- **Response:** published sessions with at least one `complete` recording. `lat` and `lon` are the average of its recordings, rounded to 3 decimals; a session without a position never matches a box. `species` has each common name once, at its highest confidence, over all `complete` recordings. The view also has `ended_at`, the habitat columns and `insight`.
- **No range gate:** the view does not check `range_status`, so a session can show a species that would keep a single Listen off the map. The portal shows the same.
- **Not twice:** `publishSession` leaves the recordings `published = false`, so they are not in `public_mobile_detections`. An owner could still publish one by itself (entry 5's update). Then it is in both views, on the portal too, and the app cannot tell, because neither view has `session_id`. So the app must not offer to post a recording that has a `session_id`.

