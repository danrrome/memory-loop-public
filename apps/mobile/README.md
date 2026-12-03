# Memory Loop mobile client

For the current Personal edition, see the repository README. The stage descriptions below preserve the implementation and acceptance status recorded at each milestone; historical pending items are not claims about the latest deployment.

## Personal OpenAI assistance

In Personal 0.6.2, open Profile and choose OpenAI key. Save or remove your key there. The input is masked and cleared after saving. The key is kept in the device secure store, never in the selected collection folder or its exports. Reenter it after reinstalling.

Open Add word, select a deck, enter an English word or phrase and optionally provide a sentence or image. Choose Suggest with AI. The shared pipeline performs context analysis and an independent review before you can apply the result. Apply reviewed analysis, then save the note. Changed fields require another reviewed result or can be saved through manual entry.

Requests go directly to OpenAI, require internet access and use the owner's provider balance. Credit failures stop further requests; retries are explicit. Manual entry and local study remain available. This release fills text fields and analyzes an optional uploaded image; it does not generate new illustrations or speech.

## Personal folder recovery

Personal 0.6.1 requires Android's local folder picker. Choose an empty folder for a new collection, or the original folder after reinstalling. The app validates the database, journal and media before opening a restored collection. Keep `library.json`, `snapshots`, `commits` and `media` together. Copy the entire folder while Personal is closed when making an independent backup. Cloud-backed document providers are not supported for the working folder.

An upgrade preserves the existing Personal installation and moves its private media into the selected folder. Do not uninstall 0.6.0 before upgrading: its original private collection is removed by uninstalling. Service-to-Personal transfer is an operator-assisted procedure and preserves the account's card identities, scheduling and media references. It is not an archive-import screen. Physical-device transfer remains a separate verification step.

## Acceptance and test build: stage 17

End-to-end scenarios use real local HTTP/PostgreSQL and synthetic accounts. They check five lesson types, the profile and editor, parity between web/mobile/extension clients, persistence of an uncertain answer on disk and independent session revocation. The complete matrix is in [product-acceptance.md](../../docs/product-acceptance.md).

A saved session is not reused after changing the provider or API; moving to the auth-v2 namespace requires one new sign-in. Confirmation survives a repeated effect without exchanging the one-time code twice. The same owner is checked again before a ZIP opens on the device. Long button labels wrap inside the screen.

The stage-17 test package is built locally at `.local/product-stage-17/artifacts/MemoryLoop-Stage17-Dev.apk`, relative to the repository root. Package `io.memoryloop.mobile.dev` installs as the separate **Memory Loop Dev** app. It uses release mode with a test signature for manual installation. Compare its SHA-256 with the adjacent `android-artifact.json`. Transfer the package to the phone, open it in the file manager and follow Android installation prompts.

Until live authentication is configured, a build without API/Auth addresses shows the setup state and does not open a collection. It can test installation and first startup; end-to-end sign-in requires a separately configured staging build. Actual Android/iPhone installation, system keyboards, TalkBack/VoiceOver and live email remain separate acceptance items.

## Application structure

The React Native + Expo client is a separate package. The existing server and earlier Android WebView operate independently. Registration and sign-in screens are ready, with email-confirmation return and internal-profile creation connected. iOS/Android tokens use SecureStore. The renewal controller verifies a fresh token with the server, clears revoked credentials and retains them during temporary network failures. The root shell starts it at launch and waits for SecureStore recovery and profile verification before opening protected tabs. After restart, a valid user returns to decks; a revoked session returns to sign-in. Password recovery and explicit server-session revocation were added in separate stages.

First-release authentication uses Supabase Auth with email confirmation. For local development, configure `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` together in `.env`. Leave both empty while no Supabase project is available; the client does not guess a provider address. The publishable key belongs in the app; `service_role` and other secret keys do not. `/auth/sign-up` sends the password only to Supabase Auth, requests email confirmation and gives the same response for existing and new addresses. Without provider settings, fields are disabled and no requests are sent. The email link returns to `/auth/callback` through PKCE: the app accepts a short-lived one-time `code`, exchanges it through the SDK and sends only the signed access token to `/api/v1/auth/session`. For a real Supabase project, allow `memoryloop-dev://auth/callback`, `memoryloop-preview://auth/callback` and `memoryloop://auth/callback` redirect URLs. Email delivery and live confirmation cannot be tested without the project.

Recovery starts at `/auth/password-reset` and gives the same response for known and unknown addresses. Its link returns to the same PKCE callback with `type=recovery`; the app exchanges the one-time code and displays a new-password form only after `PASSWORD_RECOVERY`. The password is checked for length and confirmation, then sent to `auth.updateUser`. Passwords and link codes are not written to the product database or logs. Allow the appropriate build callback URLs in Supabase and configure email delivery in that project. At this milestone, this flow had only local-test coverage.

The profile action Sign out on this device revokes only the current session through `POST /api/v1/auth/logout`, then calls Supabase `signOut({ scope: 'local' })`. Network failure does not prevent clearing the local SecureStore session; sign-in reports when the server did not confirm revocation. Other devices stay signed in. At this stage cards were not yet cached locally, so account cleanup covered the in-memory profile and token.

Sign-in, registration and recovery forms apply client cooldowns after errors: 1, 2, 4, 8, 16 and up to 30 seconds. This prevents accidental repeated submissions, not an authorization boundary. Supabase Auth enforces real attempt limits and returns HTTP 429. Configure them in Dashboard → Authentication → Rate Limits; live verification was deferred until project creation.

A local end-to-end mock test covers the complete cycle, including an expired refresh token and server revocation. `npm run export:android` and `npm run export:ios` generate Hermes bundles for both platforms. They do not create Android installation packages or signed iOS archives, nor prove sign-in on a physical device. Without Supabase, an email provider and devices, actual sign-in and email remain external acceptance checks.

On iOS/Android, Expo SecureStore holds the Supabase session. A large session JSON is split into small encrypted records and switched with one metadata record, so an interrupted write does not replace the prior session. Web preview keeps the session only in memory and does not write tokens to `localStorage`.

Requires Node.js 22.13+ and npm. From this directory:

```sh
npm ci
npm start
npm run typecheck
```

`npm run web` opens a browser check of the mobile interface. `npm run export:android` and `npm run export:ios` compile client code for those platforms; they do not produce an Android package or signed iOS build.

The selected stable versions are Expo 57.0.27, React Native 0.86.3 and React 19.2.3. This SDK requires Android 7 and iOS 16.4 at minimum. Supporting the earlier personal Android app does not imply identical requirements for the new client.

`APP_VARIANT` selects development, preview or production. Each uses a different applicationId/bundleIdentifier and callback scheme, so a test build does not replace the working app. The new `io.memoryloop.mobile.*` identities do not reuse the earlier personal Android identity. Final store-name availability is checked before registration.

`EXPO_PUBLIC_API_URL` sets the public server address and must end in `/api/v1`. Without an address the app does not connect to an existing personal database. `EXPO_PUBLIC_*` values are embedded in the app: never put secrets or passwords in them. Production accepts HTTPS only; local HTTP is allowed for development. Copy `.env.example` into your own Git-ignored `.env` as needed.

Inter is bundled locally through `@expo-google-fonts/inter`; initial display uses a system-font fallback. The complete SIL Open Font License is stored in `src/legal/inter-license.json` and included in the app license screen.

For connection testing, run `npm run test-server` in a separate terminal, copy `.env.example` to `.env` and start the app. This is a synthetic local health server, not a collection backend or sign-in implementation. `MOBILE_TEST_MODE=unavailable` or `invalid` exercises failure states. Restart Expo after changing `.env`. The Android emulator uses `10.0.2.2`; a physical phone needs a separate test HTTPS server reachable from that device.

## Cloud builds

`eas.json` defines development, preview and production profiles. Development builds an Android installation package and an iOS simulator app; preview on a physical iPhone requires Apple signing. Service production builds stop without a valid HTTPS `/api/v1` address. Pass the registered EAS project identifier locally as `MEMORY_LOOP_EAS_PROJECT_ID`; it is not a token.

After creating an Expo account and signing in to EAS CLI, register the project, inspect the archive contents and run `eas build --profile development --platform all`. EAS follows the existing `.gitignore`: local `.env`, `.local`, databases, backups and keys are excluded. Before the first real upload, inspect the archive with `eas build:inspect --platform android --stage archive`.

This configuration does not create an Expo account, cloud project or signed build. Those external access requirements were still pending at this milestone.

## Android test build

A separate `io.memoryloop.mobile.dev` package was built locally for Android 7+ with `arm64-v8a` and `armeabi-v7a` binaries. It uses release mode with embedded JavaScript but the standard template test signature, not store-release signing. It does not update the earlier personal app or contain a server collection.

Building requires JDK 17, SDK 35/36, Build Tools 35/36, NDK 27.1.12297006 and CMake 3.22.1. On NixOS, `shell.nix` provides the compatible environment:

```sh
npx expo prebuild --platform android --no-install
nix-shell shell.nix
./android/gradlew -p android :app:assembleRelease --no-daemon -PreactNativeArchitectures=arm64-v8a,armeabi-v7a
```

On other systems, use the Android SDK from Android Studio and the same Gradle Wrapper. Output: `android/app/build/outputs/apk/release/app-release.apk`. Both that directory and packaged builds are excluded from Git.

App-data backup is disabled. Template permissions for external storage, overlays and vibration are blocked. Local HTTP is allowed only in development/preview; Service production requires HTTPS. Without a configured address, the client does not request an existing private production collection.

A native build, signature verification and a browser interface check do not replace running on a physical Android device. Confirm that separately.

## iOS preparation and outstanding checks

iOS Hermes export and Xcode-project generation were checked for `ios/MemoryLoopDev.xcodeproj`, bundleIdentifier `io.memoryloop.mobile.dev` and deploymentTarget 16.4. These outputs are neither a signed iOS installation archive nor proof of iPhone execution.

```sh
npm run typecheck
npm test
npm run export:ios
npm run prepare:ios
```

On macOS with a compatible Xcode, `npm run ios` can create a local simulator build. Cloud builds require an Expo account: after sign-in, register the EAS project, set `MEMORY_LOOP_EAS_PROJECT_ID` locally, inspect the archive and run `eas build --platform ios --profile development`. That profile targets the simulator. A physical iPhone requires Apple Developer access, signing setup and the preview profile.

Until those external requirements are available, native iOS building, installation, the system keyboard and safe-area behavior on real devices remain outstanding. The scaffold and Android package are ready for further acceptance; JavaScript export alone does not complete the stage.

## Dependency status

The npm audit recorded on 7 October 2026 reported 28 transitive-dependency findings in the selected stable SDK: 18 high and 10 moderate. They included braces, node-forge and uuid in build tooling. The automatic force fix proposed an incompatible older Expo/RN and was not applied. Dependency review remains a store-release item. Metro runs locally against trusted source; the scaffold does not execute untrusted templates.

- [Stable SDKs and minimum operating systems](https://docs.expo.dev/versions/latest/)
  (https://docs.expo.dev/versions/latest/).
- [iOS simulator builds](https://docs.expo.dev/build-reference/simulators/)
  (https://docs.expo.dev/build-reference/simulators/).
- [braces advisory](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)
  (https://github.com/advisories/GHSA-vfj7-8cjw-p6xm).
- [node-forge advisory](https://github.com/advisories/GHSA-86w9-cpqp-85rv)
  (https://github.com/advisories/GHSA-86w9-cpqp-85rv).

## Personal profile and decks: stage 6

After confirmed sign-in, a new account completes two setup screens: interface/translation languages, then study languages and an IANA study time zone. The product server stores `onboarding_completed` and preferences. The profile can be refreshed and edited; changing the language does not translate existing cards.

The deck tab displays the complete owned tree. Users can create a deck, select a parent, rename or move a branch and explicitly confirm deletion of an empty deck. Notes and child decks prevent deletion. Each deck has a daily new-card limit of 0–10000; a parent limit does not constrain descendants. Zero pauses new introductions, not learning or reviews. Server New/Learn/Due counters measure cards available now after daily quotas and sibling deferral. Parents include descendants, so summing every tree row would count them more than once.

The profile, deck list and details refresh when opened; the profile and tree also refresh when the app returns to the foreground. This is server polling, not a promise of instant change delivery. Editors retain their initial version: another client's change requires an explicit reload of saved data. After lost confirmation, Retry reuses the original payload and Idempotency-Key. Editing stays locked until the retry resolves. This key lives in the open form's memory; this stage does not introduce a persistent offline outbox.

Protected responses are bound to a verified account and session. Signing out or switching accounts hides old lists and rejects late responses. Temporary web preview reads public configuration directly from `EXPO_PUBLIC_*`; set `EXPO_PUBLIC_APP_VARIANT` to match `APP_VARIANT`. Both platforms read public addresses from Expo variables. Native sessions use SecureStore; web-preview sessions stay only in page memory, so reload requires another sign-in.

Two-device behavior was automated with independent clients, RSA signatures, actual local HTTP and PostgreSQL with a restricted runtime role. Live Supabase and physical phones remained separate checks. Hermes export verifies JavaScript and assets; it does not create installation packages or a store release. The earlier stage-2 Android package did not contain these new screens.

- [Expo public environment variables](https://docs.expo.dev/guides/environment-variables/).
- [UUIDs in Expo Crypto](https://docs.expo.dev/versions/v57.0.0/sdk/crypto/).

## Card presentation: stage 7

Preview cards in deck details opens the selected deck or branch. Viewing, switching sides and advancing to another preview never submit grades or change scheduling. The full stage-8 lesson is opened separately with Start study.

`GET /cards/{cardId}/presentation` returns both sides as a controlled content tree. The server recognizes only supported note types; arbitrary imported CSS/JavaScript is not executed. The client renders Text/View and mounts only the selected side. Supported semantic HTML includes paragraphs, emphasis, lists, tapped HTTPS links, expandable explanations and ruby/rt. Familiar types are mapped into app styling; arbitrary SVG art and decorative CSS are not copied literally.

CLOZE hides the marked word/form and repeated answer occurrences; answer-revealing clues are omitted. RECOGNITION asks from the word, REVERSE from the translation. The original stage-7 policy kept CLOZE/REVERSE photographs and pronunciation on the answer side because a subtitle screenshot could reveal the word. Later parity fixes restored existing photos on CLOZE/RECOGNITION questions and retained REVERSE photos on the answer. The back preserves definitions, transcription, context, usage, synonyms and source. Japanese mining preserves reading/furigana, context, translation and private explanations. Kana supports imported 101 and current 200, with reading on the back. A source frequency rank is not user progress.

One Noto Sans JP face is bundled for Japanese under SIL OFL 1.1; its license is available in the app license screen. User fonts and decks are not copied into the package. Normal/Large/Extra large changes text size in the current preview; system scaling and long scrolling remain supported.

Images and recordings resolve only to owned, note-associated asset IDs. External field URLs, traversal, SVG and unrelated files are not fetched. Both ticket and byte requests require Bearer authentication; ticket URLs are checked against API origin, asset ID and request shape. MIME and size are checked before display. Native uses a temporary private cache, web uses Blob URLs; leaving or switching sides releases the resource. PNG/WAV checks use actual HTTP/PostgreSQL and RSA sessions. Only one audio clip plays at a time; changing side, card or screen, or entering the background, stops playback. Native uses Expo Audio; web uses a controlled Audio element with expected AbortError handling. Microphone, recording and background playback are disabled. PNG and WAV were checked; other codecs require device testing. Hermes exports do not prove installation of a new build or live Supabase access.

- [HTML parser](https://github.com/fb55/htmlparser2).
- [Expo Audio](https://docs.expo.dev/versions/v57.0.0/sdk/audio/).
- [Noto Sans JP and license](https://github.com/google/fonts/tree/main/ofl/notosansjp).

## Scheduled study: stage 8

Start study opens the selected deck or branch. The server returns consistent card, note and presentation versions; grading buttons appear only after Show answer. It uses ratings 1/3/4 and server interval previews. The final date is calculated when accepting the answer, after acquiring the lock. Each account has independent scheduler settings and study time zone. New quotas count cards per deck; sibling templates are deferred until the next study day. Minute steps are not rounded to midnight.

Each grade carries an immutable `review_id` and expected versions. Card memory, the review log, statistics event and receipt are committed in one transaction. Replaying the same action returns its receipt; a competing change requires a fresh question. A diagnostic algorithm-version, weight, parameter and time-zone snapshot is stored in the log without adding memory metrics to user statistics. Imported historical answers receive an empty snapshot rather than invented prior settings.

Before POST, minimal action metadata is persisted separately from cards in native SecureStore. Its namespace includes account, API, provider and environment; sign-out clears it. Reopening checks the receipt first. If no receipt exists, Check result / Retry submission retains the original grade and ID. The old question's card/audio are removed after grading. Web preview retains the action only in memory and loses it on page reload. This recovers one answer over a poor connection; it is not offline study.

After confirmation, the client refreshes the queue and counters. Completion distinguishes an exhausted daily quota, a pending learning step, buried siblings, future reviews and an empty scope. The next due time is displayed in the study time zone. Returning to a deck also reloads server counters.

Stage-8 source validation recorded 85 mobile tests with no skips and successful TypeScript checks, plus 231 server tests. Real HTTP with RSA sessions and restricted PostgreSQL checked one saved answer after lost confirmation and a stale second-device version. Chromium at 320/390 pixels checked the question, reveal, three grades, audio stop, screen return and completion. Both Hermes platform exports passed; this did not constitute device installation, a packaged release or live Supabase setup.

## Browser and editor: stage 9

The Cards tab loads owned cards 30 per page. Search covers word, translation, context, transcription, explanations, synonyms, source and imported fields. Deck selection is separate from This deck only / Whole branch scope. FlatList renders visible rows. AbortController cancels an older search, and a request-generation check also rejects late replies. Server cursors are bound to owner and filter.

A row opens the note with all associated directions and a separate preview for each card. Reading details and previewing sides do not create reviews. The server provides HTML-free `display_fields` while retaining original `fields` for partial edits. English, Japanese and kana fields have their own labels. Media uses the same protected preview path.

Manual addition requires an English word and an owned deck, originally created three cards, and does not require a photograph. Current English notes also receive the later fourth typing card. `HintEN` is separate from `meaning_en`. Since stage 11, dictionary and AI suggestions use `POST /jobs`; users first inspect them and explicitly fill empty fields. Dictionary mode makes no AI call. The assistant is optional for manual entry. Status, shared budget and result recovery are described below.

The editor sends only changed text fields and `expected_version`. Untouched markup, audio/photos, hidden imported fields and schedules remain unchanged. A stale version requires an explicit reload that discards local edits. Moving changes the deck of the whole note; its past answers follow it. Deletion requires a separate confirmation screen, removes associated cards and retains aggregate statistics events. Files shared by other notes are not deleted. Orphan cleanup belongs to a separate file lifecycle.

Create/edit/move/delete retry keys and form drafts live in the open screen's memory, not a persistent offline cache. An unknown result locks fields; a retry keeps the original body and key. Native background-termination and physical-keyboard checks remained outstanding.

Stage-9 validation recorded 238 server and 91 mobile tests with no skips, TypeScript/OpenAPI, Chromium at 320/390 pixels with real HTTP/PostgreSQL and two signed sessions, and Hermes Android/iOS exports. Browser smoke covered creation after lost confirmation, search/filters/pages, long-text and HintEN edits, stale second-device versions, moves, and cancel/confirm deletion. These were source checks; live Supabase, new installation packages and physical phones remained separate acceptance work.

## Mobile statistics: stage 10

The tab uses `GET /statistics` for the verified account. Filters select the full collection, one deck or a branch and 7/30/90/365 days or all time. Counters distinguish answers, cards, notes and first card answers. The calendar follows server study dates with day/month selection. Answer history uses stacked bars, collection and retention use rings, ratings use horizontal bars, and scheduled dates and added material have separate bar series. Long histories use at most 24 consecutive buckets without losing totals; exact figures are available by touch and keyboard. Every chart has labels, a legend and text values.

Collection state and the 30-day forecast are current snapshots independent of the historical period. New cards' technical due values are excluded; overdue cards are separate. Retention counts the first eligible delayed card answer per study day, excluding minute-scale attempts, with sample size alongside it. Empty retention is a dash. Unknown prior intervals remain a separate group. Historical Hard appears only when such answers exist and does not add a lesson button.

Study duration, hourly results, individual history and FSRS stability/difficulty/retrievability metrics are absent. Reading statistics never changes schedules. History follows the note's current deck; whole-collection scope retains events for deleted notes. Added notes use current notes' `created_at`, while first answers use all available card history even for a short selected period.

A new scope cancels the previous read, clears old figures and rejects late results. Error and empty states differ. Opening the tab, foregrounding and explicit refresh reload server data; results never carry across accounts. The contract bounds the calendar at 36,600 days and allows up to 16 MB for all-time aggregates. This is not an offline cache.

Rings use `react-native-svg` 15.15.4 selected by Expo 57; the MIT license is included in the app. Compatibility: [Expo SVG documentation](https://docs.expo.dev/versions/v57.0.0/sdk/svg/). Recorded stage validation included 242 server and 97 mobile tests without skips, TypeScript/OpenAPI, Chromium at 320/390, web and Hermes Android/iOS exports. Numbers matched the existing calculator for all five periods. Checks covered 23/25-hour days, two sessions, a foreign account, empty data, retry after 503 and unchanged cards. Physical phones, live Supabase and new installation archives remained external acceptance items.

## Background jobs and import: stage 11

Cards → Background jobs opens the account job history, status, cancellation and Anki import through the system file picker. Supported `.apkg` files are up to 64 MiB; all new notes enter the selected deck. New cards start learning from scratch and Anki review history is not imported. Existing Anki GUIDs are skipped. File selection uses [Expo DocumentPicker](https://docs.expo.dev/versions/v57.0.0/sdk/document-picker/) with `copyToCacheDirectory:true`; the temporary native copy is removed after reading. Keep the screen open during upload. Once the job exists, the app can close: server processing continues and history retains the result.

Status is polled every 3 seconds only while the active screen is visible. Leaving or switching accounts cancels reads and rejects late replies. A terminal job stops polling; network errors provide explicit refresh. Upload/job-creation retry keys stay in the open form; there is not yet an offline outbox.

Stage 11 added AI speech/illustrations from English-note details only for missing media, rejecting stale versions. Image/player captions originally identified generated content; the later 0.5.4 change removed illustration captions while retaining audio provenance. Dictionary suggestions can be reopened from a job and used in note creation, preserving nonempty manual fields.

The documented default budget is 20 units per 24 hours: dictionary/speech costs 1, an illustration 5. These are usage units, not currency. A request already sent to the provider may still incur charges after cancellation; an unknown outcome is not automatically retried. Separate-worker startup and server flags are documented in the [product database guide](../../docs/product-database.md#private-files-and-background-workers--stage-11).

Checks use synthetic accounts and media, real HTTP/PostgreSQL and mock external providers. Actual iOS/Android file selection, paid providers and signed installation builds remain device-acceptance work.

Stage-11 validation recorded 254 server and 98 mobile tests with no skips, TypeScript, OpenAPI, Chromium at 320/390, web and Hermes Android/iOS exports. It checked actual browser file-picker import, retry after a lost response, completion after leaving the screen, separate-worker stopping, lease-expiry recovery, media isolation, cancellation, quotas and file cleanup. The mock provider made no paid calls. Interface screenshots were inspected.

## Shared collection with web and extensions: stage 12

Chrome/Firefox notes arrive through the same owned notes/cards routes read by the mobile client. Extension sign-in has its own restricted session; signing out of it does not sign out the phone. Image captures and manually entered words originally created three cards, with extra fields completed by the worker. Current English notes also include the later fourth typing card. An enrichment job opens the existing note rather than asking to create it again. Tests gave two independent mobile sessions the same note, returned 404 to another account and confirmed that capture replay created no duplicate.

The web app was tested in Chromium at 320/390 pixels. Chrome was actually loaded into a temporary profile for sign-in, a manual word, synthetic-frame region selection, image upload, private-frame display in the web client, account switching and sign-out. Firefox was temporarily installed and checked for sign-in, a manual word and session cleanup. These are not physical iPhone/Android tests or store publication.

Stage-12 results recorded 263 server and 99 mobile tests with no skips, TypeScript, OpenAPI, Chromium at 320/390, actual Chrome/Firefox extensions and Android/iOS Hermes exports. Chrome capture completed region selection and private-image display in the web app. Firefox completed sign-in, manual-note creation and sign-out. A synthetic worker checked background fields without paid provider calls.

## Local display cache and poor connectivity: stage 13

iOS/Android uses [Expo SQLite 57](https://docs.expo.dev/versions/v57.0.0/sdk/sqlite/) in the operating system cache directory. The schema is versioned; environment, API/authentication addresses and owner separate entries. Cached data includes a verified profile, full deck tree, loaded Browser pages, opened notes, card presentations and media. Web preview holds this data and its sign-in session only in tab memory.

Saved copies appear immediately, then refresh against the server. The screen shows the earliest used copy timestamp and connection loss. Foregrounding or Check connection and refresh revalidates the session and refreshes open screens. The editor preserves its draft during reconnection. A confirmed write invalidates and reloads affected cached copies.

Offline viewing covers only previously loaded data. A new search may have no saved page; the full collection is not downloaded in advance. Mutations, generation, import and new grades require a connection. Study queues, statistics, jobs and review receipts always come from the server. An uncertain answer retains its original `review_id`; reconnection first checks the server receipt. Automatic retries apply only to GET, with at most two retries after 250/750 ms within the overall deadline.

Payload limits: JSON 16 MiB/300 entries, media 64 MiB/300 entries; one image up to 8 MiB and audio up to 32 MiB. Least-recently-used entries are evicted first. SQLite/WAL and temporary playback files consume additional space. Cache is not backup and the operating system may delete it. SQLite contains no tokens or passwords. Binding to the previously verified account is separate in SecureStore; the cache database is not claimed to be SQLCipher-encrypted.

Sign-out removes the binding, cache, temporary media and unresolved local answer. A rejected server session is not replaced by offline access. A 404 removes old copies; a 403 triggers account verification. Revocation on another device is detected at the next connection. A disk failure disables cache but retains server operation; unconfirmed cleanup is explicitly reported on sign-out.

Real SQLite checks cover file close/reopen, exhausted disk pages, corrupt JSON, an incompatible new schema, image eviction and owner switching. HTTP/PostgreSQL verifies exactly one saved rating after a lost response. Physical devices, operating-system cache eviction, native SecureStore/SQLite and airplane mode still require separate Android/iPhone smoke tests; Hermes export is not a substitute.

Stage-13 validation recorded 263 server and 118 mobile tests with no skips; TypeScript, Chromium at 320/390 and Android/iOS Hermes exports passed. Browser checks covered an offline note, both card sides, a cached image, blocked writes, editor reconnection and offline sign-out. Screenshots were inspected. Native physical-device checks remained outstanding.

## Data, export and account deletion: stage 14

Open Data and privacy from the profile to grant/revoke external-AI consent, create a ZIP export or request account deletion. AI consent defaults to off; manual cards and study work without it. The server rechecks current consent for the selected action. A screenshot reaches OpenAI only in explicitly selected extension AI mode.

Export is a background job. When it finishes, open Download export and save the ZIP through the phone share sheet. The archive contains `manifest.json`, JSON Lines tables for settings/collection/history and associated original media. It is a portable dataset, not APKG or automatic restore. Download requires owner sign-in and retention is 24 hours. Only one active export is allowed. The JSON portion is limited to 256 MiB and normal private-file quota is 2 GiB. Native download streams to a file and removes the temporary copy after handing it to the system sheet. Leaving the screen or session revocation stops transfer.

Web preview limits Blob downloads to 128 MiB to avoid retaining a large archive in memory. Larger ZIP files can be downloaded in a normal browser from `/account-data`, directly from the server. Copies saved by the user remain under their control.

Deletion requires the current account password, a single-use authorization valid for 5 minutes, and typing `DELETE`. After 202, access is closed and local session/cache are cleared. The server removes collection, history, files, jobs, profile and Supabase Auth user. Provider errors keep deletion pending for retry rather than claiming completion. Rejection on another connected device clears its provider token too; an offline device learns of revocation at its next connection. Backups expire under the 30-day policy; a separate minimal erasure record is retained for 35 days and replayed during restore.

The public `/delete-account` page supports the same process without the app; `/privacy` contains the policy and contact details. A real `PRODUCT_PRIVACY_CONTACT` is required before public launch; without it the document is marked as a test and production startup is blocked. Worker/ledger setup and restoration are described in the [product database guide](../../docs/product-database.md#product-account-deletion-and-restore-safety--stage-14).

Added `expo-sharing` 57.0.23 for the system share sheet. Native saving/sharing on actual iPhone/Android devices, live Supabase Admin and store forms require release acceptance. Local tests use synthetic accounts, actual HTTP/PostgreSQL/ZIP and a mock provider without paid calls.

Stage-14 validation recorded 286 server and 120 mobile tests with no skips, TypeScript, OpenAPI, Chromium at 320/390 and web/Hermes Android/iOS exports. Actual ZIP downloads, APKG handling during deletion, AI revocation, independent accounts and pg_dump/pg_restore were checked on synthetic data. Screenshots were inspected. This was neither physical-phone installation nor deletion of a live Supabase account.

## Starter packs and languages: stage 15

Initial setup runs through languages, study settings and an optional pack. Go to decks also works without installing a pack; the catalog can be opened later from decks. The English pack contains 8 notes/24 cards, 3 original illustrations and 8 synthetic UK audio recordings. Installation and updates require a connection. Replays with the same or a new key create no duplicates. Updates add only new word IDs, preserving personal text, media, moves, deletions and schedules. The catalog contains neither private decks nor unreviewed Anki packages.

`src/locales/ru.json` and `en.json` contain shared Expo interface text for Android, iOS and web preview. `messages.ts` validates keys through TypeScript, interpolates parameters and formats dates/numbers. Add new text to both resources. Learning data, template labels and language names are not translated automatically. The sign-in/registration language selector stores only the device language; account settings take over after sign-in. A new user keeps the pre-sign-in language during initial setup. The earlier personal HTML client remains independent; this localization work applies to Expo.

After a lost installation response, the result becomes uncertain and the initial-setup screen stays open. Restore the connection and retry. Server installation receipts protect replay even after restarting the app. Signed-build, audio, memory, input and live Supabase/SMTP checks are still required on real devices. A local registration simulation does not prove actual email delivery.
