# Product acceptance — stage 17

This stage has eleven commit groups and thirteen original tasks. Automated
verification prepares a candidate; completion also requires installation and
observations on a physical Android phone and iPhone with live authentication.
Hermes exports, browser viewports, synthetic identities and emulators are recorded
as those kinds of evidence. They do not count as a physical-device pass.

Use two dedicated test accounts A and B on staging. Never use a personal collection
or real customer data. Start A with no starter pack, complete onboarding, create
and edit a collection, study, capture from the extension, recover an interrupted
answer, export and finally delete A. B must remain unchanged. A second session
must observe A's accepted changes but cannot reuse stale versions.

| Commit group | Required observations |
| --- | --- |
| 01 | Clean A/B accounts and independent sessions |
| 02 | Clean install and first launch on each physical platform |
| 03 | Email confirmation, password recovery, cold/warm callback links |
| 04 | English CLOZE/RECOGNITION/REVERSE, Japanese and kana lessons |
| 05 | Profile, create/edit/search/move and matching versions |
| 06 | Mobile, web and extension see the same accepted collection |
| 07 | Dropped confirmation, double taps, restart and safe retry |
| 08 | Parallel sessions, stale mutations and foreign IDs/media |
| 09 | A large synthetic collection and a lower-end physical Android |
| 10 | Large text, screen reader, audio, export, deletion and secret inspection |
| 11 | Fixes retested; current candidate and remaining blockers recorded |

Each physical check records the app and API revisions, exact installed artifact
SHA-256, platform/model/OS, time, scenario, observed result and a private evidence
reference. Do not record passwords, tokens, personal email or hardware serials.
Keep real reports and screenshots outside Git. `test/helpers/acceptance-cases.mjs`
checks report consistency and completeness; it cannot authenticate a manually
entered claim. Its synthetic schema fixtures are not device-test evidence.

Run automated server tests with the isolated test database variables from
[product-database.md](product-database.md), and mobile tests/typecheck from
[the mobile guide](../apps/mobile/README.md). `journeyFixture` uses actual local
HTTP, RSA token verification and restricted PostgreSQL roles, but a synthetic
authentication provider. Never substitute those identities into deployment data.

Live provider setup and the guarded stage-16 migration remain prerequisites for
live-account acceptance. An unresolved prerequisite or missing iPhone result
keeps this stage operationally pending, regardless of the number of commits.

## Install and first-launch observations

Use the variant's separate package ID. Do not uninstall the personal WebView app.
Record the installed APK/IPA hash and revision, open it from the launcher, check
safe areas/keyboard, select the interface language, sign in and complete onboarding.
Repeat after a normal process restart and after signing out. On Android test with
system font scale200% and TalkBack; on iPhone test Dynamic Type and VoiceOver.
Only record actual observations, not instructions as passed results.

Auth and PKCE storage are scoped by variant, provider origin and API address.
Changing a preview server cannot send the previous project's saved refresh token
to a new provider. Existing pre-v2 sessions require a fresh login once. Uninstall
is not proof that every platform erased credentials: iOS Keychain entries can
survive reinstall; test explicit sign-out/deletion separately. See
[Expo SecureStore persistence](https://docs.expo.dev/versions/v57.0.0/sdk/securestore/).

## Callback recovery

Exercise links while the app is closed and while it is already open. Reject a
missing/ambiguous code, provider errors and URL access/refresh tokens. Confirm
that a code is exchanged once, including an Effect cleanup/reattachment while
the request is pending. The screen must observe the same operation after
reattachment instead of staying on its loading message. Repeat with recovery and
verify the protected new-password screen. An automated fake-email cycle does
not prove delivery or a live provider exchange. React documents this lifecycle
check in [Strict Mode](https://react.dev/reference/react/StrictMode).

## Load, accessibility and privacy checks

The synthetic6000-note/18000-card regression checks bounded page sizes, cursor
continuity, literal search and owner-private media. A100-note page previously
issued101 SQL queries; the batched lookup uses2. Report measured latency as local
server evidence only. Check scrolling, memory and responsiveness separately on
the physical Android model; a fast workstation query does not measure that phone.

At200% text size inspect narrow screens, multiline button labels and wrapped
choices. Buttons retain a48-point minimum target while their labels can shrink
and wrap. Check keyboard focus, TalkBack/VoiceOver and actual audio interruption
on devices. Browser layout checks cannot certify native screen-reader behaviour.

Export checks include account changes after the last received byte but before a
browser download or native sharing sheet opens. The final boundary requires the
same owner and a current signed-in session. Verify account deletion, surviving
ownerB and the independent deletion ledger using the existing PostgreSQL tests.
Scan the actual artifact for forbidden private configuration/canary values;
publishable client keys and the certificate used to verify an APK signature are
not server secrets. Record the exact build inputs and artifact hash privately.

## Automated verification record

The stage17 source run passed314 server tests and135 mobile tests without skips,
plus TypeScript and web/Android/iOS Hermes exports. The browser run covered two
owners, onboarding, recovery of a lost starter-install response, personal editing,
study and the privacy confirmation form at320/390px. A200% text layout check found
no horizontal or button-label overflow; this is browser evidence only.

Regression findings: shared auth storage across provider/API changes; callback
Effect reattachment losing its result;101 per-page SQL queries; export delivery
after an owner switch. Each has a focused regression check and a verified fix.
The initially assumed full-note permission for an extension was a test error:
capture credentials correctly receive403 for that route, and their scope was not
broadened. All physical/live-provider rows remain open until separately observed.
