# Memory Loop: product version 1 contract

This document preserves the original product contract and the implementation results recorded below. Its early status described code through stage 14, with SQLite, the web interface and Android WebView still active, while PostgreSQL and the mobile client had local-test coverage. Live authentication, physical-device installation and production cutover were separate release conditions at those milestones. Later delivery, including Personal, is described in the current repository README.

## 1. First-release scope

The first product release is a free iOS and Android app with personal accounts, owned decks, notes, preferences and progress. Core Service study requires an internet connection; local copies improve opening speed and allow viewing material already loaded.

### User journey

1. Install the app and register with an email address.
2. Confirm email and select interface, study and translation languages and a study time zone.
3. Start with an empty collection, create a deck or install an approved starter pack with fresh personal progress.
4. Add, find, edit and move owned notes.
5. Study on a personal schedule and view personal statistics.
6. Sign in on another device and access the same collection.
7. Export personal data, sign out or delete the account.

An account is not a public social profile. A new registration never receives the existing server owner's collection or history.

### Features and acceptance criteria

| Area | Included in the first release | Verifiable result |
| --- | --- | --- |
| Authentication | Email, confirmation, recovery, session persistence and revocation | Sign-in survives restart; a revoked session has no access |
| Profile | Name, languages and study time zone | Two devices for one account show the same preferences |
| Decks | Hierarchy, creation, renaming, deletion and personal limits | Same-named decks in different accounts remain independent |
| Notes | Manual addition without a photo, search, editing, moving and deletion | Content edits do not reset scheduling |
| Cards | English CLOZE, RECOGNITION and REVERSE | Questions do not reveal the answer; each direction has independent state |
| Scheduling | Free Spaced Repetition Scheduler (FSRS) and the existing three grades | An answer is saved once; preview and grading use the same rules |
| Limits | Per-deck daily new-card quota and existing sibling-template rules | Quota counts cards by the user's study day |
| Statistics | Existing calendar, collection state, answer history, retention, ratings, forecast and added material | Figures belong only to the signed-in user |
| Import | Supported personal Anki packages and trusted note types | Re-import within an account creates no duplicates; another account's import is independent |
| Japanese types | Existing Japanese and kana presentation for personal imports | Format support does not imply redistribution of someone else's deck |
| Media | Audio, images, personal-note sources and background jobs | Private files stay protected; generation has status and server quotas |
| Other clients | Web, Chrome and Firefox with their own user sign-in | Created notes appear on the same account's phone |
| Account data | Export and deletion including history and private files | Deletion closes access and covers associated data |
| Stores | Signed builds, testing, documents and app listings | The app installs from both stores and supports the complete journey |

Manual creation does not require a photo. The extension retains its existing capture workflow. Optional artificial intelligence operations use the server; ordinary study of completed cards does not depend on generation availability.

### Content and statistics rules

- A starter pack and a personal collection are separate entities. Installation creates owned notes/cards with fresh progress.
- Only content with verified rights is distributed. Supporting personal import does not authorize placing its material in a shared catalog.
- Preserve transcriptions, preposition/particle explanations, sources and the `AI made` label for the relevant generated content.
- Exclude study duration/speed, hourly results, individual card history and stability/difficulty/retrievability metrics from statistics. These values may remain in FSRS state without becoming a statistics screen.
- Deck history follows a note's current location. Whole-account statistics retain events for deleted notes; deleting the account also covers those independent events.

### Later releases

Full offline study with a review outbox and conflict resolution, subscriptions, purchases, social profiles, public user-deck publishing and an arbitrary template editor are outside this first Service release. They require separate decisions and stages; the contract does not prohibit adding them after a verified first product.

### Product completion condition

A completed build, test installation, review submission and publication are distinct states. The release is complete when both store listings are available and a new user can install the app, create an account, receive an owned collection, save progress and later access it from another device.

Transferring the existing owner must preserve note content, identifiers, card dates/state, answers and media associations. Verification runs on a copy and on a fresh final snapshot before cutover.

## 2. Project structure and component boundaries

### Existing source and planned directories

```text
Memory-Loop/
├── server.mjs                earlier server entry point
├── src/                      earlier server logic and SQLite
│   └── product/              planned account and PostgreSQL modules
├── public/                   existing web client
├── android/                  earlier online WebView shell
├── extension-chrome/         Chrome client
├── extension-firefox/        Firefox client
├── apps/
│   └── mobile/               planned React Native + Expo/TypeScript client
│       ├── app/              screens and navigation
│       └── src/
│           ├── ui/           colors, typography and shared components
│           ├── features/     authentication, decks, study, notes, statistics
│           ├── api/          HTTP requests and session
│           └── storage/      protected session and personal display cache
├── packages/
│   └── contracts/            planned platform-independent exchange types
├── docs/                     portable technical contracts
└── test/                     existing server implementation tests
```

Directories labelled planned represent agreed code locations, not already added packages. This contract stage did not create empty applications, dependencies or new startup commands. Mobile building began at stage 2, which introduced package management while preserving root startup and tests.

### Flow and responsibilities

```mermaid
flowchart TD
    Mobile["Mobile app"] --> API["Server /api/v1"]
    Web["Web and extensions after cutover"] --> API
    API --> Auth["Session verification"]
    API --> Domain["Deck, note, FSRS and statistics rules"]
    Domain --> DB["PostgreSQL with record ownership"]
    Domain --> Jobs["Private background jobs"]
    API --> Media["File access checks"]
    Jobs --> Worker["Import and generation worker"]
    Worker --> DB
    Worker --> Media
```

The application programming interface (API) verifies authentication, request data and ownership. Domain logic determines the allowed operation; the database layer executes it transactionally. HTTP is the client/server request protocol. A screen calls the mobile API layer and never opens the server database directly.

| Component | Owns | Must not receive |
| --- | --- | --- |
| Mobile interface | Screens, forms, navigation and result presentation | Database passwords, generation keys or administrator rights |
| Mobile API client | Validated request format, session renewal and errors | The ability to select a different owner |
| Local storage | Protected session and account-specific cache | Authority as the Service schedule's primary source |
| Server modules | Ownership, limits, FSRS, versions and atomic changes | A shared mutable current-user variable |
| PostgreSQL | Data, relational constraints and transaction integrity | Instructions to trust arbitrary request-body user_id |
| Job worker | Owned import, dictionaries and generation with quotas | Unlimited spending or arbitrary-account impersonation |
| Media storage | Private files and separately approved shared resources | Treating a random filename as sufficient authorization |

The planned authentication provider was Supabase Auth for confirmed email and recovery. It supplies identity; the learning collection remains in the application's PostgreSQL database on Vultr. The server maps a verified external identifier to an internal account. The mobile app never uses a provider administrator key. That contract stage did not provision a live authentication instance.

### Reuse

- Preserve note formats and the meaning of existing templates.
- FSRS and calendar rules remain server-side in Service. Full on-device scheduling must not be silently introduced as a display cache.
- Logic independent of Node.js and browser pages may move into a shared package after environment validation.
- Server SQLite code, network keys, filesystem access and server environment variables do not enter the mobile package.
- Shared exchange types follow the contract version. Mobile HTML rendering accepts only trusted formats and checked content.

### Compatibility and release

Existing `/api/*` and `/media/*` serve earlier clients. New account-scoped routes use `/api/v1`; this contract alone did not enable them on the earlier server. Web/extension cutover follows working authentication and complete data isolation.

Before cutover, the PostgreSQL interface is developed in an isolated test environment. The app must not write simultaneously to old SQLite and the new database. Rehearse on a copy, then use a fresh snapshot during a short write pause. Keep the current server password protection until the new sign-in path is ready and verified.

Separate test and production build settings are required. Stage 2 checks the new product identity/signature, old-Android compatibility and whether the prior personal installation can be updated. An empty scaffold or successful build does not replace device acceptance.

## 3. Ownership and mandatory constraints

### Identity and ownership

The server verifies the sign-in token and maps its confirmed subject to an internal user. Clients do not select ownership through `user_id`, `owner_id` or `account_id` in create/edit bodies. Foreign and nonexistent private resources return the same 404 response.

JSON Web Tokens are checked for allowed algorithm, signature, issuer, audience and expiry. Reading a token without signature verification does not establish authentication. Issuer and keys come from server configuration, not an unverified client-provided address. Deleted or blocked internal accounts are rejected even with a still-valid token signature. The server also checks session-specific revocation; mobile sign-out does more than delete a local file.

Set server `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` only in local/server configuration. The mobile package receives only `EXPO_PUBLIC_SUPABASE_URL` and a publishable key beginning with `sb_publishable_`. Client use of `service_role`, `sb_secret_` or a JWT signing key is forbidden. For asymmetric keys, the server reads public JWKS from a fixed issuer and permits only known algorithms. It checks issuer, `aud=authenticated`, `sub`, `session_id` and lifetime before account mapping. For legacy HS256, the server does not store the shared JWT secret: it asks Supabase Auth to verify the bearer token through HTTPS `/auth/v1/user`. Missing/invalid settings close product authentication without changing the earlier SQLite login.

| Data | Owner and constraints | Deletion |
| --- | --- | --- |
| users / profiles / user_settings | One profile/settings record per internal account; external issuer+subject maps uniquely | Covered by account deletion |
| decks | user_id; unique user_id+full path; parent has the same user_id | Verify ownership and explicitly resolve note handling first |
| notes | user_id and owned deck_id; source unique within user_id; multiple notes without source_guid allowed | Removes associated cards, but not aggregate account statistics events |
| cards | Same-owner user_id and note_id; unique note_id+template direction | Not independently deletable from a note in the first release |
| review_log | user_id and owned card identifier; created by server with grading | May follow card deletion under the existing model |
| statistics_events | Independent user_id plus card/answer snapshots | Retained after note deletion, removed with account |
| media_assets | user_id for private files; separate public_catalog kind for approved shared assets | Private files covered by account erasure; one user cannot delete shared catalog media |
| jobs / exports | Always user_id, state and unique operation; owned deck/file references | Cancelled and cleaned during account deletion |
| sessions / caches | Account/device scope; server-side revocation | Sign-out clears local data; deletion revokes all devices |
| catalog / trusted_templates | Approved shared material and trusted templates separate from private notes | Not mutable through user note-edit routes |

### Database relationships and uniqueness

Repeated `user_id` columns in related tables must agree. Composite database foreign keys supplement application checks: note `(user_id, deck_id)` references deck `(user_id, id)`, while card `(user_id, note_id)` references note `(user_id, id)`. A relationship using only id does not prevent accidental cross-owner associations.

Every account may independently have an IELTS deck and import the same Anki `source_guid`. New-card quotas, study days, sibling deferral and the state of each template direction are not shared between accounts.

PostgreSQL uses row-level security. The runtime role must be neither a superuser, protected-table owner nor BYPASSRLS role. Set owner context transaction-locally on one connection so a pool cannot leak it into a later request. Migrations and backups use separate privileges. RLS supplements rather than replaces composite foreign keys, HTTP-route checks and file authorization.

Stage 5 implemented this boundary in `/api/v1` for profile/settings, decks, notes, cards, study queue/preview/reviews, statistics, private media, import enqueueing and job viewing/cancellation. Runtime uses a separate restricted role checked before transactions. Acceptance at that milestone used synthetic accounts with actual PostgreSQL RLS and RSA JWT; live Supabase was not yet configured. Older personal `/api` routes continued serving the SQLite client.

A media link is bound to the current session, lasts 60 seconds and still requires bearer authentication to download. Files live under a separate `PRODUCT_MEDIA_ROOT`. Uploads are limited to 10 MiB and MIME is signature-checked. `POST /imports` returns a queued job; unpacking/import and generation workers arrived at stage 11. Cancelling a running job leaves it running with `cancel_requested=true` until its worker stops. At stage 5, export and account-deletion routes returned 404 after authentication.

Mobile collection presentation was not connected at that milestone. New-API question HTML was minimal and escaped; full Anki-style semantic rendering belonged to stage 7.

### Mandatory isolation checks

| Account A action involving resource B | Expected result |
| --- | --- |
| List, search, counters and whole-collection statistics | Only A's data is returned |
| Open, change or delete B by known id | 404 without revealing B's content |
| Create in B's deck or move A's note there | 404; no data change |
| Supply B's user_id in a request body | 400; unknown field rejected |
| Grade B's card | 404; B's schedule and journals unchanged |
| Download B's private file or export | Access denied; a filename never bypasses authentication |
| Read, cancel or reuse B's job | 404; no external call on B's behalf |
| Reuse an owned operation key with a different body | 409; no second operation |
| Reuse another account's operation key | Never reveals the first result; key scope includes owner |
| Delete an owned note | A's overall calendar retains events; current-deck scope uses current membership |
| Delete A's account | Access closes and independent events, files, jobs and exports are erased |

Whole collection always means the verified user's collection. Queue/history indexes begin with owner, for example `(user_id, due)` and `(user_id, occurred_at)`. Statistics query by owner and period instead of sending all accounts' records to the phone for filtering.

### Catalog, migration and backups

A starter pack installs as owned notes and fresh card states. Personal edits do not change the catalog or another user's copies. Approved common audio may share physical storage; private uploads remain protected. The server authorizes file access. A signed link has a bounded lifetime and requires an ownership check before issuance.

Transfer an existing collection into exactly one owner account. Never assign it to new registrations or reset FSRS for migration. Rehearsal compares protected fields, events and media; final transfer uses a fresh server snapshot with writes stopped. Account erasure also covers importers and future jobs: once deletion starts, a worker must not recreate notes. Define backup retention and an erasure ledger replayed during restoration.

### Technical constraint references

- [Supabase JWT verification](https://supabase.com/docs/guides/auth/jwts)
  (https://supabase.com/docs/guides/auth/jwts).
- [PostgreSQL row-level security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)
  (https://www.postgresql.org/docs/current/ddl-rowsecurity.html).

## 4. Server exchange, errors and retries

The machine-readable API core is [product-api.openapi.json](product-api.openapi.json), using OpenAPI 3.1.2 for paths, requests and responses. Its initial version was a contract for future implementation rather than enabled routes on the earlier server. The first file covered 13 paths, 20 operations and 25 shared schemas. Upload/import startup, complete statistics, the catalog and the web-session adapter were expanded during their implementation stages.

### Common rules

- Prefix: `/api/v1`. The specification uses an example domain, not a private server.
- Mobile sends `Authorization: Bearer <session-token>`; the token verifies a session, not an arbitrary request-body owner.
- The authentication provider SDK handles account creation, email confirmation and recovery. The product server receives verified identity; a deck-create request never contains the user's password.
- The OpenAPI core describes bearer authentication. A later cookie-session adapter must verify Origin and cross-site request forgery protection in addition to sign-in.
- Private resource IDs are opaque strings. Existing numeric IDs serialize as strings; clients infer neither identity nor order from them.
- Answer and due timestamps are UTC ISO 8601. Study date/time zone are returned separately; the daily boundary is 00:00 in that zone.
- Mutable resources have increasing `version`; edits supply `expected_version`, and deletion uses the same query parameter.
- Lists use cursors and `limit` from 1 to 100, default 50. A cursor is bound to owner and search parameters; ordering is stable.
- Unknown request fields are rejected. Ownership and FSRS fields are not note-edit inputs.
- Each note text field is limited to 16,384 characters and a note to 64 fields. JSON request bodies have a 1 MiB (1,048,576-byte) server limit. File uploads receive separate routes and limits at stage 11.

### Core routes

| Route without prefix | Purpose | Checks |
| --- | --- | --- |
| GET /health | Availability without private data or secrets | Only public core operation |
| GET/PATCH /me | Owned profile and preferences | Verified identity; edit version |
| GET/POST /decks | List/create owned decks | Path uniqueness within account |
| PATCH/DELETE /decks/{deckId} | Change/delete a deck | Owner and version; nonempty deck returns 409 |
| GET/POST /notes | Search/create notes | Owned deck, trusted type and allowed fields |
| GET/PATCH/DELETE /notes/{noteId} | Content, edits, moves and deletion | Owner/version; text changes do not modify FSRS |
| GET /study/next | Next owned question | Quota, study day, owned deck and branch |
| POST /reviews | Accept an answer | Unique operation, card/note versions and grading eligibility |
| GET /reviews/{reviewId} | Resolve a submitted answer | Owned receipt, not a card-history screen |
| GET/DELETE /jobs/{jobId} | Job state/cancellation request | Owner; cancellation cannot undo a completed external action |
| GET /media/{mediaId}/download | Issue a temporary download link | Owned file or approved catalog asset |
| POST /account/exports | Prepare export | Owner-scoped job and bounded download |
| POST /account/deletion | Start erasure | Reverified identity, revoked access and related-data coverage |

Deck/note creation returns 201; an accepted answer returns 200. Export/deletion startup returns 202 with job state. Note and empty-deck deletion returns 204 with no body. An empty study queue returns 200 with `card: null` and `finished`, `no_due` or `daily_limit`. Reading the next card neither counts as an answer nor changes FSRS. A note PATCH applies only supplied text `fields`, preserving others and keeping the note type unchanged.

The next card has separate `front_html` and `back_html`, card/note identifiers, both versions and grade options. The browser contract separates retrieval from display: the interface reveals Back only after user action. The server validates HTML/media, and the mobile renderer does not execute arbitrary imported code. This does not claim to stop a user inspecting their own answer through developer tools.

### Errors

```json
{
  "error": {
    "code": "STALE_VERSION",
    "message": "The card changed. Refresh the question.",
    "request_id": "request-example"
  }
}
```

| HTTP status | Machine code | Client behavior |
| --- | --- | --- |
| 400 | INVALID_REQUEST | Correct input; do not retry unchanged |
| 401 | UNAUTHENTICATED | Renew session or sign in; a local cache does not authorize access |
| 403 | FORBIDDEN / REAUTH_REQUIRED | Show rejection or request identity reconfirmation |
| 404 | NOT_FOUND | Resource unavailable; do not disclose foreign ownership |
| 409 | STALE_VERSION | Load current state and offer a fresh action |
| 409 | IDEMPOTENCY_CONFLICT | Key already used for another body; stop automatic retry |
| 429 | RATE_LIMITED | Observe Retry-After without an immediate request loop |
| 503 | SERVICE_UNAVAILABLE | Retain input; retry a safe operation later |

Responses and error logs exclude tokens, signed links, card text, other users' addresses and configuration secrets. A failed save must not be presented as successful.

### Exactly-once answer acceptance

```json
{
  "review_id": "0f108bc0-bb9a-4ea2-b2d1-37b06eebc541",
  "card_id": "card-example",
  "expected_version": 4,
  "expected_note_version": 1,
  "rating": 3
}
```

`review_id` is a device-generated UUID identifying the operation. A network retry of the same answer reuses the identifier and body rather than creating a new grade. The current grades are 1/Again, 3/Good and 4/Easy. Historical logs may contain Hard=2, without adding a fourth button.

Server acceptance sequence:

1. Verify active account, sign-in and request syntax.
2. Look up an accepted operation with the same review_id within owner scope. Return its original result with `replayed: true` when the canonical body matches, before checking the card's current version. A different body returns 409.
3. For a new operation, check ownership, both versions, grading eligibility, study day, quota and sibling deferral.
4. In one transaction calculate FSRS using server time at first acceptance, update the card/version, and save the review, statistics_event and receipt with unique user_id+review_id. That same uniqueness handles concurrent identical IDs instead of creating a second answer.
5. Return the new card version, original acceptance time and due date; replay does not change them.

Accepted review identifiers and body fingerprints remain available for retry protection throughout the account's lifetime, independently of response caches and deletion of the source card. Account erasure covers receipts. Imported history and answer dates are not recalculated. Independent `review_receipts` records require an owner, unique review_id, body fingerprint and minimal original result. The owner relation is mandatory; cascading card deletion must not destroy the receipt.

After a disconnect, the client retains the ID and requests `GET /reviews/{reviewId}`. A 404 permits retrying the original POST with that same ID, because receipt lookup may have raced the first commit. An uncertain result never creates a new operation ID. The displayed rating remains pending until the server confirms it.

Other mutations use a UUID in `Idempotency-Key`. Its scope includes account, method and path. Canonical parameters/body are compared. The server retains result and fingerprint for at least seven days; after expiry, clients inspect resource state rather than automatically replaying an old action. This expiry never shortens permanent review_id protection.

### Versioning and extensions

An incompatible format change needs a new API prefix or explicit client migration; response fields may expand compatibly. Closed request schemas prevent extra control fields. A cached client must not replace a newer version with an older review receipt. Examples are synthetic and example.org is not production.

Complete statistics preserve the units and rules of the [existing contract](statistics.md), calculated within owner scope. Its concrete schema, job creation, uploads, catalog and web sessions are added to OpenAPI with their implementations. Incomplete coverage of these extensions does not mean the earlier server already implements the described core.

The format follows [OpenAPI 3.1.2](https://spec.openapis.org/oas/v3.1.2.html) (https://spec.openapis.org/oas/v3.1.2.html). Structure/examples are validated with Redocly CLI 2.58.2 using [product-api.redocly.yaml](product-api.redocly.yaml):

```sh
npm exec --yes --package=@redocly/cli@2.58.2 -- redocly lint docs/product-api.openapi.json --config docs/product-api.redocly.yaml
```

Run the command from the project root. The validator is not a runtime application dependency. Contract-shape validation does not prove server ownership or transaction enforcement.

## 5. Daily work, validation and release

### Each stage is a separate verifiable series

Start a stage branch from current main, named `product/day-NN-topic`, where NN identifies the stage rather than an invented commit date. Save each completed change as a separate commit describing its result. Related changes and required checks belong together. Update private documentation during implementation while keeping it excluded from the repository.

Example first stage:

1. First-release scope and acceptance criteria.
2. Mobile/server/shared-format structure.
3. Owners, relationships and isolation rules.
4. Requests, errors, versions, review receipts and OpenAPI.
5. Stage execution, validation and publication procedure.

The plan recorded on 12 October 2026 assigned 5–12 randomly selected commits to each remaining stage 8–20, fixed in the table below. Each commit groups related work and its checks. Counts may change with the actual scope; descriptions capture meaningful changes. A working block ends with stage verification and one push. External access and store waiting are tracked separately. This process does not schedule automatic agent runs.

### Checks before each commit

1. Inspect `git status` and the exact changed-file list.
2. Run `git diff --check` and checks appropriate to the change.
3. Stage only selected files and inspect `git diff --cached`.
4. Commit one completed piece of work.

Run new operations on test environments and synthetic data. Documentation changes do not require scanning the entire working collection. Schema changes, isolation and review persistence require invariant checks on temporary databases, including two independent users. Interface changes are checked on both platforms at target screen sizes.

### Stage readiness and push

Before completing a stage, finish:

- Its acceptance criterion and all stated items.
- Relevant code/format checks without unresolved critical failures.
- Current portable documentation, private journal/tutorial, project state and next stage.
- Full diff review, excluding secrets, real user records, backups and local builds.
- Verification of new commit count against meaningful work items.
- Verification that remote main did not receive competing changes during the work.

Advance main to the completed branch with `git merge --ff-only`. Fast-forward moves the reference without an extra merge commit and preserves individual changes. One `git push origin main` sends the series. Confirm local main matches remote refs/heads/main. The stage branch may remain for history.

If remote main changed, fetch and inspect those changes before resolving compatibility. Do not force-push history to retain an originally planned commit count. Unfinished work stays unfinished; having the expected number of commits does not complete a stage.

### Push, deployment and stores are separate actions

Push stores source code. It does not move SQLite, change a working server or publish an application automatically. Until ready, the new product is tested separately. Server code/data cutover requires a verified backup, recovery procedure, write window and final verification.

Record building, testing-channel upload, review submission and public release as distinct states. Technical readiness requires actual installation and a user scenario. Store findings require real corrections and fresh validation, not a prewritten report claiming approval.

### External requirements to prepare early

| Requirement | Needed by | Verification |
| --- | --- | --- |
| Expo, Apple and Google developer access | Before cloud/store builds | Access, identity checks, permissions and signing; secrets outside Git |
| Physical Android and iPhone | Scaffold and later acceptance | OS version, installation, reading, keyboard and complete lesson |
| Minimum supported system | Stage 2, before compatibility promises | Selected Expo/React Native requirements and the target older Android |
| Test address and authentication setup | Stages 2–5 | Isolated test/production settings and allowed callback URLs |
| Production domain and server | Before final cutover | HTTPS, secrets, backups and restoration |
| Starter-content rights | Before distributing to testers | Basis for distributing text, fonts, audio and images |
| Closed-test participants | Recruit early, start with a ready candidate | Applicable account rules and actual results |
| Store review | After readiness and access requirements | Actual decision; uploading is not publication |

The original contract recorded the Google Play requirement for a new personal developer account created after 13 November 2023: a closed test with at least 12 continuously opted-in participants for 14 calendar days, followed by a production-access application. This is an external calendar requirement, not 14 extra days of commits. Expo Application Services builds iOS on macOS workers while development can remain on Linux; an actual iPhone is still needed for acceptance. External TestFlight testing may require Apple review.

- [Expo builds](https://docs.expo.dev/build/introduction/)
  (https://docs.expo.dev/build/introduction/).
- [Google Play closed testing](https://support.google.com/googleplay/android-developer/answer/14151465)
  (https://support.google.com/googleplay/android-developer/answer/14151465).
- [TestFlight](https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/)
  (https://developer.apple.com/help/app-store-connect/test-a-beta-version/testflight-overview/).

### Next stage after the original contracts

Create the working React Native + Expo scaffold in `apps/mobile`, connect styling, navigation, safe areas, request client and separate configurations, then check both platform builds and supported devices. Select and verify concrete library versions and resulting minimum operating systems at the start of stage 2. Placeholder application directories do not complete it.

### Implemented profile and deck screens: stage 6

Initial setup stores languages and study time zone on the server. Mobile profiles/decks use the owner-scoped API with nesting, branch scope, creation, moves/renaming, confirmed deletion of empty decks, daily quotas and available-card counters. Another session of the same account receives preferences on read; late responses from an old session are discarded. Mutations use expected versions and stable retry keys. Checks use synthetic HTTP/PostgreSQL accounts and do not change active SQLite. At this milestone stage 7 was next: full imported-template presentation had not yet been connected.

### Card presentation format

`GET /cards/{cardId}/presentation` returns format_version, card/note versions, type and two sides made of semantic blocks and an allowed content tree. It contains no due dates, FSRS memory or grading buttons; scheduling remains in the study API. Original templates/CSS/JavaScript are not passed to an execution engine. The client mounts only the selected side. Account and card ownership checks protect all private data.

### Verified presentation: stage 7

Mobile preview added three English directions, Japanese mining and kana, including preserved ordinal 101. The back is not hidden with CSS inside the question: it mounts after a side switch. The original stage-7 policy omitted potentially revealing subtitle photos and answer pronunciation from CLOZE/REVERSE questions; later parity corrections restored existing CLOZE/RECOGNITION question photos while keeping REVERSE photos on the answer. Associated media requires a verified account and a ticket from that session. Native components support long text, ruby, three sizes and a bundled Japanese font. Supported types are adapted semantically; arbitrary templates/SVG/CSS never execute. Private Japanese imports do not become a shared catalog. Stage 8 then connected presentation, queue, reveal and atomic grading.

### Remaining-stage commit counts: 12 October 2026 revision

| Stage | Work | Commits |
| --- | --- | ---: |
| 8 | Scheduled lesson | 10 |
| 9 | Browser, search and editor | 5 |
| 10 | Statistics | 7 |
| 11 | Files, jobs and import | 8 |
| 12 | Web and extensions | 6 |
| 13 | Cache and poor connectivity | 6 |
| 14 | Data and privacy | 11 |
| 15 | Starter packs and languages | 5 |
| 16 | Infrastructure and transfer | 9 |
| 17 | Two-platform acceptance | 11 |
| 18 | Store builds and listings | 6 |
| 19 | Closed testing | 6 |
| 20 | Submission and release | 9 |

The 12 October revision assigned **99 commits** to 13 remaining stages. Completed stages 1–7 retained 97 commits, for a total plan of 196. The original 182 technical tasks in the remaining stages were preserved within groups. Final Android and iOS release builds were separate commits. A nested task does not imply another commit; checks belong to their group. Each verified series is pushed to main together. External testing calendars and store decisions do not depend on commit counts.

### Connected scheduled lesson: stage 8

The mobile lesson uses a server queue with both versions and safe presentation, answer reveal and three ratings. The server applies per-account FSRS settings and study time zone to queues, daily quotas and scheduling. Minute steps keep their exact time; interday reviews follow the study calendar. Preview intervals refer to question time; final intervals refer to acceptance time.

`review_id` binds the atomic card update, review log, statistics event and permanent receipt. Repeating an immutable action creates no duplicate. Another device or note edit makes an old version stale. Native persists minimal pending-action metadata in SecureStore before sending and checks its receipt on return without an automatic POST. Web preview keeps it in page memory. This Service stage did not introduce full offline study.

Completion explains the empty queue and next due time. Counters refresh after confirmation and return to the deck. New answers store an internal snapshot of FSRS version, allowed parameters/weights, time zone and settings date. Imported answers retain an empty snapshot; statistics do not receive excluded memory metrics. Stage checks used local synthetic accounts. Live Supabase, new installation packages and physical phones remained external acceptance requirements, not replaced by Hermes export.

Stage-8 source validation recorded 231 server and 85 mobile tests with no skips, TypeScript/OpenAPI, Chromium at 320/390 and Android/iOS Hermes exports. Checks covered study-day changes in Kyiv/Tokyo, spring/autumn daylight saving, post-lock timing, complete rollback, concurrent answers, lost confirmation and a foreign account. After its ten commits, stages 9–20 remained: 12 stages and 89 commits under the agreed breakdown.

### Owned Browser and editor: stage 9

Connected card lists, content search within a deck/branch, pagination and cancellation of stale requests. Note details show all associated directions; individual cards open in safe preview. Reads do not change scheduling.

Manual creation without a photo originally inserted three English cards atomically; current English templates include the later fourth typing card. Server dictionary/AI suggestions are shown before application and fill empty fields only. AI requires a separate server flag; the 20-attempt/24-hour limit belongs to the owner. Replaying a saved action returns its receipt. Stage checks did not call a live provider.

The editor supports words, meanings, context, HintEN and explanations for known English/Japanese types. Partial changes preserve untouched markup, media, unknown imported fields and schedules. `expected_version` protects against an old second-device screen. Moving affects the entire note and its historical deck scope. Confirmed deletion removes associated cards while retaining aggregate statistics events.

Stage-9 results recorded 238 server and 91 mobile tests, TypeScript/OpenAPI, Chromium at 320/390 and Android/iOS Hermes exports. Five commits completed the stage. Stage 10 planned seven statistics commits. The plan then had 11 stages/84 commits remaining and 112 of 196 product commits completed. Live provider, physical devices and store builds remained separate acceptance; active SQLite was not switched.

### Mobile statistics: stage 10

Connected owner/branch scope and periods to PostgreSQL. Raw answers are read only for the required local days, while all-time summaries preserve correct first answers. All aggregates matched the existing calculator for 7/30/90/365/all. History follows notes' current location; deleted-note events remain in whole-collection statistics. Reading never changes schedules.

The screen includes today's counters, a monthly calendar, stacked bars, collection/retention rings, ratings, a 30-day forecast and separate added/started series. Empty retention remains unknown with sample size visible. Historical rating 2 appears only in statistics. The four excluded sections were not added. Filters cancel old requests, and errors do not become zero activity.

Stage-10 results recorded 242 server and 97 mobile tests, TypeScript/OpenAPI, Chromium at 320/390 and web/Hermes Android/iOS exports. Its seven commits brought the total to 119 of 196, leaving 10 stages/77 commits. Stage 11 planned eight private-file, job and import commits. Native installation, live authentication and store builds remained separate acceptance.

### Private files, background jobs and Anki: stage 11

Added a paginated job list with state, progress and cancellation. The mobile system picker accepts `.apkg` files up to 64 MiB. Upload requires the app to remain open; after job creation the server continues. Upload/enqueue receipts recover a lost response while the form stays open. After closing it, inspect job history; repeating the archive does not duplicate the import.

Supported formats include Context Card, Kiku/Kaishi and kana, legacy and zstd APKG with modern protobuf manifests. All new notes enter the selected owned deck. New cards start learning from scratch: Anki review history/scheduling is not imported. Migration of an existing server SQLite collection with FSRS preservation is the separate stage-3 process. Existing note GUIDs are skipped entirely, preserving manual edits, deck and schedule. An unknown note type or unavailable referenced media aborts the import. Arbitrary Anki templates, CSS and JavaScript never execute; presentation uses app components.

Limits: images 8 MiB/32 million pixels, audio 32 MiB, source ZIP 64 MiB, extracted material 512 MiB and 20,000 notes. Checks cover signatures, ZIP paths, symlinks, duplicates, compression ratio, SQLite limits and actual zstd output. Private files require account authorization and a 60-second session-bound ticket. Provenance and rights are metadata. The public registry contains only the approved interface asset; user imports/generations are excluded. No shared third-party deck catalog was created.

A separate worker role reads the queue and checks each job's owner. Claiming uses an expiry and random identifier so a stale worker cannot save. Safe import permits up to three attempts. Generation is not automatically retried; an uncertain paid outcome becomes OUTCOME_UNKNOWN. Applying the result and completing the job is one transaction. Lost COMMIT confirmation never deletes an already saved file.

Dictionary suggestions return for inspection and filling empty fields, including after reopening a job. AI speech/illustrations apply only to an unchanged note missing that media. The stage originally displayed an AI caption beside results; later illustration-caption removal did not remove audio provenance. The shared 20-unit rolling 24-hour budget is reserved atomically: dictionary/audio 1, image 5. Units are a technical quota, not a price. Provider-reported tokens/characters/images are tracked separately, and unknown usage is not reported as zero. Private file storage is limited to 2 GiB.

Cleanup preserves associated files and active-job source archives. Unused UUID files and marked staging expire no earlier than 24 hours. Worker and cleanup are separate commands; the stage did not deploy production. Export/account deletion and multiprocess production operation belonged to later stages.

Stage 11 used eight commits, bringing the total to 127 with nine stages/69 commits remaining. Stage 12 planned six commits. Local tests do not substitute for live Supabase, external providers or physical phones.

Stage-11 validation recorded 254 server and 98 mobile tests with no skips, TypeScript, OpenAPI, Chromium at 320/390 and web/Hermes Android/iOS exports. It covered actual browser file-picker import, retry after lost confirmation, completion after leaving the screen, separate-worker stop, lease recovery, media isolation, cancellation, quotas and cleanup. The mock provider made no paid calls. Interface screenshots were inspected.

### Account-based web and extensions: stage 12

The new `product:start` serves the earlier web interface through owned API routes. Decks, Browser, study and existing charts belong to the signed-in account. Retry keys protect grades and saves; expected_version protects edits from another device. Search is paginated and late replies cannot replace newer results. Cookies are inaccessible to JavaScript, writes check Origin/CSRF and an extra account header detects owner changes. Sign-out clears forms, screenshots and charts.

Chrome/Firefox 0.5.0 receive a separate restricted, revocable session without saving the password. Captures/manual words originally created owned notes with three cards, with the fourth English typing card added later. Completion mode is selected before submission and generation runs through the worker. One unresolved capture retains its original keys in storage.session across background suspension. Sign-out/account switching clears it. A screenshot stays tied to the original active tab and top frame; foreign decks/files are rejected.

Six commit groups covered 11 original tasks. Stage 12 brought the total to 133 of 196 product commits, leaving eight stages/63 commits. Stage 13 planned six cache/poor-connectivity commits. This stage did not switch production, private HDrezka extensions or active SQLite. Live Supabase, actual iOS/Android devices and signed builds remained separate checks.

Stage-12 results recorded 263 server and 99 mobile tests with no skips, TypeScript, OpenAPI, Chromium at 320/390, actual Chrome/Firefox extensions and Android/iOS Hermes exports. Chrome capture completed region selection and private-image display in the web app; Firefox completed sign-in/manual-note/sign-out. A synthetic worker checked background completion without paid provider calls.

### Local cache and reconnection: stage 13

The mobile client displays a previously verified profile, deck tree, opened notes/cards and bounded media from separate SQLite storage in the operating-system cache. It shows copy timestamps and refreshes when connected. Server/owner namespaces separate cache; sign-out and confirmed revocation clear it. Schema versioning, data-transfer-object validation and size bounds reject unsuitable copies. A full disk does not turn a successful server save into failure.

First-release Service offline mode is viewing previously loaded material. New ratings, edits and background jobs require a connection. An already sent answer with lost confirmation is checked with its original ID; POST is not automatically repeated. GET permits at most two retries within the overall deadline. Web preview uses memory; native implements persistent display caching.

Stage 13 contained six commit groups covering 15 original tasks. It brought the total to 139 of 196 product commits, leaving seven stages/57 commits. Stage 14 then planned 11 deletion/export/privacy commits and had not yet started. That milestone did not switch production or personal SQLite.

Stage-13 validation recorded 263 server and 118 mobile tests with no skips; TypeScript, Chromium at 320/390 and Android/iOS Hermes exports passed. Browser checks covered an offline note, both card sides and cached image, blocked saving, editor reconnection and offline sign-out. Screenshots were inspected. Native physical-device acceptance remained outstanding.

### Data and external-component map: stage 14

| Data | Used by | Transfer and controls |
| --- | --- | --- |
| Email/password | Supabase Auth; web/extension login proxy and reauthentication | Memory Loop does not save the password; only the worker has the administrator secret |
| Sessions | Native SecureStore, HttpOnly web cookie, temporary extension storage and encrypted server vault for web/extension | Deletion revokes all sessions; offline devices detect it on reconnection |
| Profile, decks, notes, cards, FSRS, answers, statistics events | Owned PostgreSQL collection and bounded native cache | Export to owner; full account erasure includes independent statistics |
| Images, audio, APKG | Private files and background jobs | Owner-only access; temporary/unused files expire after a safe interval |
| Dictionary word | Local Open English WordNet and English Wiktionary when needed | Non-AI mode sends neither context nor screenshot to OpenAI |
| Word, relevant context, selected screenshot | OpenAI for explicitly requested completion/speech/illustration | Separate consent, off by default; server checks it before job creation and execution |
| ZIP export | Owned collection and associated media | Protected stream, 24-hour lifetime; phone temporary file removed after system save sheet |
| Minimal erasure record | Independent durable ledger and PostgreSQL tombstone | Internal ID, issuer/subject, hash, request ID and dates; 35 days protects restoration of 30-day backups |
| Technical logs | Safe application codes/states; infrastructure may record IP/time | No password, token or card-content logging; infrastructure retention is defined at deployment |

AI-consent version `2026-10-19` is stored independently of the job. Revocation cancels waiting AI jobs and prevents late result application, but cannot retract a request already sent to a provider. Extensions cannot change consent; without it the card is saved with an explanation that AI was not run.

Prepared public `/privacy` and `/delete-account` pages usable without the installed app. Configure the working contact with `PRODUCT_PRIVACY_CONTACT` and operator name with `PRODUCT_PRIVACY_OPERATOR`. Without a contact, the policy is explicitly a test and `NODE_ENV=production` refuses startup. These were prepared sources; a working public URL, operator contact and store declarations require release setup.

In-app deletion follows the documented path in [Apple requirements](https://developer.apple.com/support/offering-account-deletion-in-your-app/), while the separate web page was prepared against [Google Play requirements](https://support.google.com/googleplay/android-developer/answer/13327111?hl=en). Provider erasure uses [Supabase Admin deleteUser](https://supabase.com/docs/reference/javascript/auth-admin-deleteuser) with `should_soft_delete:false`; completion is confirmed separately from local access revocation. These references do not mean the app has passed store review.

### Stage-14 completion boundary

Prepared 11 commit groups covering 15 original tasks: data controls, export ownership/expiry, deletion confirmation, web requests, access revocation, collection/history/job/file/provider cleanup, backup-restore protection and separate external-AI consent. Completed erasure differs from request acceptance; provider failure is not reported as successful deletion.

Stage 14 brought the total to 150 of 196 product commits, leaving six stages/46 commits. Stage 15 then planned five starter-pack/language/content-quality commits and had not started. Production remained unchanged at that milestone. Live Supabase, operator contact, signed apps and physical devices required their own release setup and validation.

Stage-14 validation recorded 286 server and 120 mobile tests with no skips, TypeScript, OpenAPI, Chromium at 320/390 and web/Hermes Android/iOS exports. Actual ZIP download, APKG during deletion, AI revocation, independent accounts and pg_dump/pg_restore were checked on synthetic data. Screenshots were inspected. This did not install on a physical phone or delete a live Supabase account.

## Starter packs (stage 15)

`GET /api/v1/starter-packs` returns a versioned, explicitly approved bundled catalog to an authenticated account. Personal imports are never discovered or published. A release has a stable pack ID, semantic version, format version, stable item IDs and SHA-256 digest. Changing content requires a new release version. The first-run sequence is languages → study preferences → optional packs; finishing without a pack is supported.

Installation uses the existing owner transaction and idempotency key. Per-owner receipts also prevent duplicates with a new key or concurrent devices. Each note has three fresh cards. Existing item IDs are never overwritten, including personal edits, deck moves and deleted-note tombstones. A new version adds only new item IDs. Deleting a deck does not erase its installation receipt; there is no implicit reset/reinstall. New versions require a new digest. Receipt/item provenance is included in account exports and account erasure. Pack catalog access is not granted to extension capabilities.

The initial English pack contains 8 original items (24 cards): puddle, umbrella, drawer, borrow, depend on, capable of, look for, in spite of. It uses UK IPA; phrase transcriptions are broad editorial transcriptions rather than a promise of one connected-speech accent. Each item records dictionary/grammar verification links and a review date in the bundled manifest. Definitions, examples and hints were written for this project; no dictionary audio, examples or images are copied. This is a small introductory pack, not a complete IELTS course or a human-certified curriculum.

Content checks render all three Context Card types: cloze and reverse fronts hide the target; recognition deliberately shows the English word while hiding its definition. Usage notes distinguish required complements from optional context, e.g. capable of doing / able to do, depend on/upon, and in spite of / despite without of. References: [Cambridge capable of](https://dictionary.cambridge.org/dictionary/english/capable-of), [depend on/upon](https://dictionary.cambridge.org/dictionary/english/depend-on-upon), [in spite of and despite](https://dictionary.cambridge.org/us/grammar/british-grammar/in-spite-of-and-despite). Remaining per-item sources are in the pack JSON.

The latest release (1.1.0) bundles 3 original SVG-derived PNG illustrations and 8 offline synthetic UK WAV pronunciations. Media is verified against its manifest SHA-256, copied into owner-private storage and served through existing authenticated media tickets. It is never served by broad static-directory access. Per-file provenance is available in media metadata and exports. Text-only 1.0.0 remains immutable; installing a later release preserves existing cards, including their media. [Pack sources, rights assessment and reproducible recipe](../content/starter-packs/english-everyday/README.md) document the exact assets and tools. Kaishi and any unreviewed third-party content remain personal imports, outside the approved catalog.

Russian/English UI strings for the shared Expo client live in `apps/mobile/src/locales/{ru,en}.json`, with typed message keys and explicit interpolation. Locale selection is available before sign-in and in account settings. Dates/numbers follow the interface locale; study dates continue to use the account’s study time zone. Language changes never rewrite user note fields. Legacy personal HTML is a separate client, not automatically translated by these resources. Onboarding keeps its current screen while offline so an uncertain installation can be recovered through reconnection and receipts.
