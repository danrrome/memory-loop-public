# Product database rehearsal

The current application still uses `src/database.mjs` and SQLite. The separate
`src/product/` module prepares PostgreSQL collections for the product API. It does
not switch the working server. Stages4–5 implement token authentication and
owner-scoped `/api/v1` operations, tested with synthetic local accounts.
The live runtime still needs separate credentials, storage and deployment.

Use PostgreSQL 18 and Node 22.13 or later. Install locked dependencies with
`npm ci`. Set `PRODUCT_DATABASE_URL` privately; `.env.example` contains no password.
Remote connections verify TLS certificates. Local rehearsal commands only accept
a database ending in `_test`, on loopback or a private Unix socket. For a socket,
set `PRODUCT_DATABASE_SOCKET_DIR` to its absolute directory. The database must
already exist. Never use the live SQLite file as the input.

```sh
npm run product:check
npm run product:migrate
npm run product:import -- /path/to/snapshot.sqlite /path/to/media OWNER_UUID
npm run product:verify -- /path/to/snapshot.sqlite /path/to/media OWNER_UUID
```

The owner UUID is a local product identity, not an email or GitHub username.
An initial import requires empty collections because legacy numeric IDs are
preserved. Empty accounts may already exist. Do not publish snapshots, media,
database connection strings, dumps or import reports in Git.

## Schema

| Tables | Ownership and preservation |
| --- | --- |
| users, profiles, user_settings | Internal UUID; optional provider issuer/subject; no passwords; study timezone retained |
| decks | Per-owner path and daily limit; initial import keeps the original full name |
| notes | All content remains exact TEXT; source GUID unique per owner |
| note_types, templates | Three trusted legacy type keys; imported templates belong to their owner |
| cards | All FSRS fields and original IDs; no rescheduling during import |
| review_log | Original answers, IDs, timestamps and schedule snapshots |
| statistics_events | Durable owner events; no foreign key to a deletable card/note |
| media_assets, note_media | Owner, original relative path, byte size, SHA-256 and note associations |
| jobs | Owned operation, lease fencing, cancellation and bounded recovery (stage11) |
| schema_migrations, legacy_imports | Applied SQL checksums and verified import receipt |

Composite foreign keys include `user_id` and the referenced ID. A note cannot
reference another owner's deck, nor a card another owner's note or template.
Media links and job targets follow the same rule. Deleting an account cascades
its database rows; physical storage deletion is a later storage operation.
Deleting a note retains statistics events. Historical deck statistics will follow
the current note's deck, as in the existing application.

## Preservation contract

The reader opens a frozen SQLite snapshot read-only, checks integrity and foreign
keys, and rejects unknown tables/columns or a nonempty WAL. All six legacy tables
are imported. Text, HTML, Unicode and JSON text formatting remain exact. Dates
become TIMESTAMPTZ; their original strings also remain in `legacy_payload`.
Comparison uses epoch microseconds, so `Z` and `+00` are equivalent without losing
sub-millisecond precision. FSRS double-precision numbers are unchanged.

Every media file is inventoried, including unreferenced files. Referenced local
images/audio must exist. Symlinks and path traversal are rejected. The rehearsal
registers private storage keys but does not upload or rename physical files.

Import runs in one transaction, checks every row and field before committing, and
advances identity sequences above original IDs, including durable review IDs.
The same source and owner can be retried; existing data are verified and no rows
are replaced. A different source or changed collection is rejected. Source SQLite
is never written. Applied SQL files are immutable: add the next numbered file.

Tests requiring a real database use explicitly disposable local `_test` databases:
`PRODUCT_TEST_DATABASE_URL` for schema tests and a separate
`PRODUCT_IMPORT_TEST_DATABASE_URL` for import tests. Both may use the same private
socket directory. Without these settings `npm test` skips PostgreSQL integration
and still checks configuration, timestamps and snapshot preflight.

## Rollback and restore rehearsal

`product:verify` opens a read-only, repeatable-read transaction and independently
checks the import receipt, all rows/fields, media hashes and references against a
fresh scan of the same frozen snapshot. Its output contains counts and digests,
not card contents or credentials. A changed source or collection fails verification.

Import tests inject both a foreign-key failure after notes were inserted and a
receipt failure after all rows and identity restarts. Both must roll back the
owner/configuration, every imported table and the sequence restart. The next
correct import succeeds. Retrying after a manual edit rejects the snapshot and
keeps the edit.

For a restore exercise, keep the database dump outside Git, in a private directory.
After the successful import, run PostgreSQL18 tools against the test database:

```sh
# PGHOST, PGPORT and PGUSER identify the private local test cluster.
pg_dump --format=custom --file=/private/path/collection.dump memory_loop_product_test
createdb memory_loop_restore_test
pg_restore --exit-on-error --single-transaction --dbname=memory_loop_restore_test /private/path/collection.dump
```

Point `PRODUCT_DATABASE_URL` at `memory_loop_restore_test` and run the same
`product:verify` command. Restore only into a new empty test database. Never
restore this rehearsal over live data or deploy the dump. Preserve the separate
physical media directory: a database dump contains the registry, not file bytes.
Restoration follows [PostgreSQL dump documentation](https://www.postgresql.org/docs/18/backup-dump.html)
(https://www.postgresql.org/docs/18/backup-dump.html).

The transaction rules follow [node-postgres transactions](https://node-postgres.com/features/transactions)
(https://node-postgres.com/features/transactions). Composite references use
[PostgreSQL constraints](https://www.postgresql.org/docs/18/ddl-constraints.html)
(https://www.postgresql.org/docs/18/ddl-constraints.html).

## Restricted API role and row security

`PRODUCT_DATABASE_URL` belongs to the migration/import rehearsal. HTTP operations
use only `PRODUCT_RUNTIME_DATABASE_URL`; no fallback to the owner credential is
allowed. The API role must not own tables or inherit their owner's role. It must
have no SUPERUSER, BYPASSRLS, CREATEROLE, CREATEDB, REPLICATION, schema CREATE,
TRUNCATE, or access to `product.schema_migrations`.

For a disposable local `_test` database, create a dedicated role through the
administrator and set its password interactively when TCP authentication is used:

```sql
CREATE ROLE memory_loop_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE
  NOREPLICATION NOBYPASSRLS;
```

Then apply migrations and grant only the API's explicit table/function allowlist:

```sh
npm run product:migrate
node --env-file-if-exists=.env scripts/product-database.mjs runtime-grants memory_loop_api
```

The grant command refuses a normal production database. Provisioning production
roles and applying production migrations will have a separate release procedure.
API startup/configuration never grants privileges automatically.

Migration011 enables and forces RLS on every personal table. An auth handshake
sets verified issuer/subject/session with transaction-local `set_config(...,true)`;
after resolving the internal account it sets `memory_loop.user_id`. Collection
transactions recheck the active account/session and set the same owner. `USING`
filters visible existing rows and `WITH CHECK` prevents inserting or changing
ownership to another account. COMMIT/ROLLBACK clears the context before a pool
connection is reused. Explicit owner WHERE clauses and composite FKs remain.

Mutation receipts belong to the owner, method/path and UUID key. Review receipts
use an owner-scoped UUID and survive note deletion. An answer checks card/note
versions and current eligibility before writing schedule, review, statistics and
receipt together. Per-account review serialization protects the daily new quota.

Private media use a separately configured absolute `PRODUCT_MEDIA_ROOT` and keys
`private/<owner-uuid>/<asset-uuid>`. No fallback to the legacy media directory is
used. Downloads require a verified bearer/web session and a sixty-second signed ticket.
Current limits are8MiB images,32MiB audio and64MiB ZIP; extension capabilities
may upload images only. Client filesystem paths are never accepted. Production
uses stable server-only `PRODUCT_CURSOR_SECRET` and `PRODUCT_MEDIA_TOKEN_SECRET`
for shared signing across processes; leaving them blank rotates keys on restart.

Owner integration tests require `PRODUCT_ISOLATION_TEST_DATABASE_URL` for the
local administrator and an existing `PRODUCT_API_TEST_ROLE` without elevated
flags. They grant a disposable API role, run operations as that role, and compare
both owners' data after forbidden requests. Full verification also injects late
review/upload failures and tests a single reused pool connection.

RLS behavior and transaction-local settings follow [PostgreSQL RLS](https://www.postgresql.org/docs/18/ddl-rowsecurity.html)
and [PostgreSQL SET](https://www.postgresql.org/docs/18/sql-set.html).

## Initial personal setup

Migration016 adds `profiles.onboarding_completed`. Existing accounts with decks
are marked complete; newly provisioned accounts start incomplete. PATCH /me may
set the flag to true together with validated personal settings and an expected
profile version. Resetting it to false is rejected. The flag is returned by both
session establishment and GET /me, so another device does not repeat setup.

GET /decks/{deckId}?include_children=true returns the owned deck plus counts
from the same server queue rules used for study. False selects only that deck.
The read has no side effects and does not select/reveal a study answer.

## Private files and background workers — stage 11

Run the API and worker with separate unprivileged PostgreSQL logins and the same
absolute `PRODUCT_MEDIA_ROOT` on one host. Never use migration/owner credentials
in either process. Migrations019–022 add provenance, job leases, Anki import
receipts and generation usage. `configureProductWorkerRole` provisions an already
created role in a local `*_test` rehearsal database only; production provisioning
belongs to the deployment stage. The API role does not inherit the worker policy.

```sh
npm run product:worker
npm run product:worker -- --once
npm run product:worker -- --cleanup
```

Provide `PRODUCT_WORKER_DATABASE_URL`, `PRODUCT_MEDIA_ROOT` and, for a local socket,
`PRODUCT_DATABASE_SOCKET_DIR` as environment variables. This CLI does not load a
personal `.env` automatically. `--once` handles at most one ready job; `--cleanup`
performs bounded maintenance without claiming generation jobs. Run cleanup
periodically. SIGTERM stops new claims after the current bounded operation.
Forced termination is recovered after the60-second lease expires. Logs contain
job ID, status and a generic code, never vocabulary, prompts or credentials.

APKG inspection requires Python3.11+ with SQLite and a `zstd` executable on PATH.
The subprocess is read-only, resource-bounded and killed with its own process
group on cancellation/timeout. It supports legacy collections and compressed
modern collections/media maps. See the [Anki format declarations](https://github.com/ankitects/anki/blob/main/proto/anki/import_export.proto).
New imported notes receive fresh cards. Full legacy SQLite migration with old
review history remains the separate migration procedure above. Existing GUIDs
are skipped; unknown note types or missing referenced media fail the whole job.

Uploads:8MiB images,32MiB audio,64MiB ZIP; images at most8192px per side and32M
pixels. APKG limits:512MiB decoded,20k notes,10k media entries. Private storage
is capped at2GiB per owner. Files use exclusive creation and0600 permissions;
rollback removes created files, while an uncertain COMMIT keeps them for later
reconciliation. Linked files, active imports, new files and symlinks are retained
by cleanup. Orphans and marked extraction directories must be at least24h old.
Cleanup currently handles UUID-layout files created by the product API/worker;
legacy named files are retained rather than guessed. Shared object storage and
multi-host worker deployment need the later deployment work.

`PRODUCT_NOTE_AI_ENABLED=true`, `PRODUCT_AUDIO_ENABLED=true` and
`PRODUCT_IMAGE_ENABLED=true` opt in to paid features separately. `OPENAI_API_KEY`
is server-only. Dictionary mode never calls OpenAI. AI text defaults to
`gpt-4.1-mini` (`PRODUCT_DICTIONARY_MODEL` override), speech to `gpt-4o-mini-tts`
and images to `gpt-image-1.5`. Provider SDK retries are disabled; an uncertain
external outcome does not create a second paid request. [Speech API](https://developers.openai.com/api/docs/guides/text-to-speech),
[image API](https://developers.openai.com/api/reference/resources/images/methods/generate).

The rolling24h budget is20 usage units: dictionary/speech1, image5. Reservations
are made under an account lock. A failed/cancelled job before external dispatch
releases its units; a dispatched request retains them. Units are not a monetary
estimate. Provider-reported token counts, input characters and image counts are
recorded independently; a lost result remains unknown. All provider tests use
synthetic adapters and make no paid calls. The legacy `/notes/suggestions` route
returns `BACKGROUND_REQUIRED` and cannot bypass the queue budget.

## Web and extension sessions — stage 12

Start `npm run product:start` separately from the legacy `npm start` process.
The new server does not import/open SQLite. It serves the existing interface
through an owner API adapter and rejects legacy collection/media endpoints.
The default listener is127.0.0.1:8766; publish it behind HTTPS in the deployment
stage. The current production service is not switched by installing this code.

Required environment: `PRODUCT_RUNTIME_DATABASE_URL`, `PRODUCT_MEDIA_ROOT`,
`PRODUCT_PUBLIC_API_URL` (ending in `/api/v1`), `SUPABASE_URL`,
`SUPABASE_PUBLISHABLE_KEY`, `PRODUCT_CLIENT_SESSION_SECRET`. The session secret
is64 hexadecimal characters representing32 random bytes; generate it locally
(e.g. `openssl rand -hex 32`) and keep it in server-only environment storage.
Do not print a real secret into logs, documentation or a chat. A missing secret
fails closed. Changing it invalidates encrypted browser/extension sessions.

Migration023 adds `client_sessions` with forced RLS. Clients receive a random
opaque capability; PostgreSQL stores its SHA-256 hash. Provider access/refresh
tokens are encrypted with AES-256-GCM and bound to the row ID. Passwords are
never persisted. A capability lasts at most7 days; browser storage.session may
end earlier. A row lock serialises one-time refresh-token rotation. Verification,
refresh metadata and profile reads share one database connection, avoiding nested pool
acquisition. Concurrent requests also share their in-flight capability verification;
there is no persistent authorization cache and API transactions recheck revocation. See [Supabase session semantics](https://supabase.com/docs/guides/auth/sessions).

Web cookies are `__Host-memory_loop; Secure; HttpOnly; SameSite=Strict; Path=/`.
Loopback HTTP rehearsal uses `memory_loop_dev` without Secure; external HTTP is
rejected. Unsafe cookie requests require exact Origin and X-CSRF-Token. The web
client also sends X-Memory-Loop-Account so a cookie changed in another tab cannot
silently select another owner. No provider token or session capability is stored
in web localStorage. Logout revokes the internal provider session and erases its
vault immediately. Independent device sessions remain active. A network-failed
logout must be retried; the UI does not claim server revocation succeeded.

Set `PRODUCT_EXTENSION_ORIGINS` to a comma-separated list of exact installed
`chrome-extension://ID` and `moz-extension://UUID` origins. Wildcards, remote web
origins and `null` are rejected. Firefox UUID is per installation, not the manifest
Gecko ID. Extension requests use the version2 marker and credentials:omit;
preflight methods/headers are restricted. Native requests without Origin still
need their normal verified bearer session; missing Origin is never identity.

An extension capability permits GET me/decks and POST media/captures, plus its
own session status/logout. It cannot browse notes, study, grade, change profiles
or query statistics. The capability kind is stored server-side, not accepted from
an API owner field. Capture ownership, deck and asset are checked again in the
same transaction that creates the note and3 cards. The capture receipt and upload
receipt allow the original request to recover a lost response without duplication.

Captures can queue dictionary/AI assistance under the existing generation budget.
An AI capture reads only its owned image, sends it to the provider for subtitle
context, and never stores inline image bytes in job results. Application requires
the original note version and fills empty fields only. A changed note, expired
session, foreign asset or exhausted budget does not overwrite existing learning
history. Existing worker/storage configuration from stage11 is shared.

The new HTML client reuses collection and statistics styling. Product card content
comes from the safe presentation DTO, not arbitrary imported Anki templates.
Private media is fetched through session-bound tickets and rendered with temporary
blob URLs. English templates, Japanese furigana and kana are supported; the legacy
Romaji toggle is hidden for product presentations, whose reading is shown explicitly.
Export/account deletion and production cleanup of expired session rows belong to
the account-lifecycle/deployment stages; this step does not claim those completed.

## Product account deletion and restore safety — stage 14

Account deletion is explicitly enabled with `PRODUCT_ACCOUNT_DELETION_ENABLED=true`.
Provide an absolute `PRODUCT_DELETION_LEDGER_ROOT` on durable storage **outside the
PostgreSQL backup and media trees**. The API writes a synchronized deletion intent
there before acknowledging a request. The worker independently removes account
data and the Supabase Auth user; only the worker needs `SUPABASE_SECRET_KEY` (or
its legacy service-role key). Never put that key in Expo, web or extension config.

Keep the ledger when restoring PostgreSQL. It contains a request ID, internal
owner ID, provider issuer/subject, identity hash and timestamps, without passwords,
tokens or collection content. This minimal record blocks resurrection for35 days.
A missing/unreadable ledger root fails closed when deletion is enabled. The API
checks matching intents on requests and refuses startup if the restored database
has not applied the ledger. Jobs and private file writes are fenced separately.

The restore procedure is:

1. Stop product API and workers before restoring. Keep the independent ledger.
2. Verify the backup manifest with
   `node src/product/privacy/maintenance.mjs verify-backup /absolute/backup/manifest.json`.
   Backups older than30 days are rejected. The manifest identifies format
   `memory-loop-product-backup`, version1, and its actual UTC `created_at`.
3. Restore PostgreSQL and private media into an isolated runtime first. Do not
   restore temporary `.work`, exports or device caches. Preserve the current ledger.
4. Point the restricted worker connection at the restored database and run
   `node src/product/privacy/maintenance.mjs reconcile --apply`. Without `--apply`
   this command only checks readiness and changes nothing.
5. Run the deletion worker until accepted deletions finish; verify
   `node src/product/privacy/maintenance.mjs check` before serving the database.
   Reconciliation recreates the deletion state, revokes restored sessions and
   re-cleans any restored private directories. A provider failure remains pending.
6. Reopen the API only after verification; check surviving accounts separately.

Managed backups use a dedicated `PRODUCT_BACKUP_ROOT`, directories named
`product-backup-YYYYMMDDTHHMMSSZ`, and the matching manifest. Run
`node src/product/privacy/maintenance.mjs prune-backups` to inspect expiry;
add `--apply` to remove only matching, marked snapshots older than30 days.
Symlinks and unmarked folders are left alone. The running product worker performs
this retention pass when configured, before expiring completed ledger records.
Offsite/provider snapshots must use the same retention policy separately; this
code does not delete unmanaged copies or modify the current personal SQLite
backup workflow. Never restore a snapshot outside this procedure.

The local rehearsal uses actual `pg_dump` and `pg_restore` into a separate test
database. A deleted account remains inaccessible, its restored rows are removed,
and the other owner's notes survive. No production backup or account is changed.

## Starter pack ownership — stage 15

Migration028 creates `starter_installations` (owner + pack ID + version + digest + optional deck) and `starter_items` (owner + pack ID + stable item ID + optional note). Both force RLS. Account deletion purges both tables; account ZIP exports now include11 NDJSON tables. Deleted deck/note references become NULL while the owner and receipt survive, preventing accidental resurrection. User deletion cascades when final identity retention expires.

API provisioning grants SELECT/INSERT/UPDATE/DELETE on the two new tables. The worker needs SELECT for export and DELETE for account erasure. Update restricted-role grants together with migration028 before activating this code in a future deployment; application credentials still cannot run migrations. No production migration has been performed in this stage.

The catalog is an explicit bundled allowlist under `content/starter-packs`, independent of PostgreSQL owner collections and personal media. Deploy this bundled content directory with the server source. Each release has format_version1, immutable semantic version and SHA-256. Only the latest release is listed; retained versions can be verified explicitly. Installation holds the same owner deck-tree transaction lock used for deck edits, then creates notes/cards/media and receipts atomically. Private-file rollback uses the existing API effects cleanup. Do not discover arbitrary uploaded APKGs as catalog content.

## Deployment environments — stage 16

`deploy/product/environments.example.json` describes separate staging and production hostnames. Copy it to a private local configuration before supplying actual domains. `environmentLayout` derives distinct databases, restricted roles, ports8876/8877, `/opt/memory-loop-{environment}`, state, deletion ledger and backup roots. It rejects ambiguous environments, URL/path injection and a shared hostname. The existing personal SQLite service is a separate runtime; creating these environments does not switch its clients.

The reviewed Ubuntu24.04 host installer `deploy/product/provision-host.py` defaults to a read-only plan. `--prepare` creates a manifest and backups for the exact system configuration targets, including records of absent files. Download that directory before `--apply --backup-dir ...`. Apply rejects intervening config changes, verifies the official PGDG signing-key fingerprint and installs PostgreSQL18 from the signed repository. It keeps the database on loopback, disables statement/parameter logging and never stops the existing application. Node>=22.13 must already be installed. Package installation is recorded separately from file rollback; the script does not automatically uninstall packages used by other services.

References: [official PostgreSQL Ubuntu repository](https://www.postgresql.org/download/linux/ubuntu/) and [PostgreSQL18 backup tools](https://www.postgresql.org/docs/18/app-pgdump.html). Environment config, database passwords, backups and import reports stay outside Git.

`deploy/product/provision-environment.py` creates a new environment only when its database, roles and exact config targets do not already exist. It requires a prepared, locally mirrored backup manifest, writes random credentials to root-only `/etc/memory-loop-{environment}/{api,worker,maintenance}.env`, creates separate non-superuser SQL logins and verifies its systemd units. API and worker share an OS account for owner-private files, but use different restricted database roles; the migration credential is not part of their environment. Nothing is started or enabled by this operation. A partial failure requires inspection, not an automatic reset of an existing database.

Both units run with read-only system paths, a private temporary directory, no privilege escalation and bounded memory/tasks. `ExecCondition` invokes the configuration preflight and leaves the service inactive if authentication, privacy contact, signing secrets or exact environment paths are missing. Reports contain missing key names, never credential values. Staging and production must use different Supabase projects before activation: account deletion in staging must never delete a production identity. The provider secret belongs only to the worker environment; the provider publishable key belongs to the API/mobile configuration.

### Release, migrations and CI

`deploy/product/build-release.py OUTPUT.tar` requires a clean checkout and includes only tracked server source, public UI assets, approved starter content and the locked dependency files. It excludes personal SQLite/media, secrets, `.local`, backups, node_modules and workstation documents. `RELEASE_MANIFEST.json` records revision, file sizes/hashes, API major1 and schema version29. Installation verifies the entire archive and every file, rejects traversal/symlinks/duplicates, installs locked dependencies into a new version directory and **does not** change the active `current` link. Uploads/installations still go through auto-backup.

`.github/workflows/product.yml` runs with read-only repository permission: Node22, isolated PostgreSQL18, restricted test roles, server/mobile tests, TypeScript, Expo exports and the source archive. No production credentials or deployment action are present. Checkout/setup-node versions follow their [official action documentation](https://github.com/actions/checkout) and [setup-node documentation](https://github.com/actions/setup-node). A successful local run is not reported as a successful hosted Actions run.

The old `product-database.mjs` commands remain restricted to local `_test` databases. The separate maintenance entrypoint is `node --env-file=/etc/memory-loop-ENV/maintenance.env src/product/operations/maintenance.mjs plan|migrate|grants|verify-schema`. It requires the exact environment database, local connection, migration role and database owner. The API and worker credentials cannot use it. An existing schema additionally requires `PRODUCT_MIGRATION_BACKUP_MANIFEST`, a completed matching backup no older than one hour; an empty first database can be bootstrapped without inventing a nonexistent dump. Applied SQL checksums remain immutable. Migration029 publishes only operational compatibility metadata; API and worker get SELECT and check it at startup. The existing `/api/v1` namespace identifies client API major1; incompatible schema/code combinations are refused before service start.

### Consistent database/media backup and restore rehearsal

`backup-cli.mjs create --without-media` creates a consistent database-only snapshot. Version 2 manifests explicitly record `mode` and `media_included`. The inventory retains every referenced media identity, size and hash even when no media bytes are copied. Ordinary `create` still creates a full backup. Unknown or misplaced arguments are rejected.

Verification and isolated restore distinguish full and database-only snapshots. A database-only restore verifies all table digests and reports `requires_media_recovery: true`; it does not fabricate an empty recovered media tree. Full restore also checks and copies media. Version 1 full manifests remain supported. Retention recognizes both formats and uses the original snapshot creation time. Converting an existing snapshot must preserve its database, inventory, other non-media bytes and original creation time; record manifest changes separately before removing only its media directory.

The production daily timer uses database-only snapshots. A separate verified current computer mirror contains the consistent database snapshot and its media. The mirror reuses unchanged files, verifies the new state before replacement and retains one current media tree. Program-version history remains separate. Neither a database-only snapshot nor a same-server full copy alone supplies complete off-host disaster recovery. The independent deletion ledger must remain available and be reconciled before recovery activation.

`provision-backup.py` prepares a root-only backup credential and daily systemd timer after schema initialization. This administrative role has BYPASSRLS, SELECT and CREATEDB for isolated restoration; it is never an API/worker credential. The timer is conditional on an active installed release. Keep its environment file root-only. Backup files are private and retained by the existing30-day policy. Ephemeral export/staging files are not treated as durable collection media; restored sessions/exports must be invalidated and the current independent deletion ledger reconciled before activation.

After completing a new backup, the root-only backup process applies the existing30-day retention policy to its dedicated directory. This is required because the application worker cannot traverse root-private snapshots. Manifests with per-table hashes have a bounded64KiB size allowance; unmarked paths/symlinks remain untouched. A newly configured daily timer stays conditional until `current` points to an activated release. An enabled timer alone does not prove a backup has run: verify its completed manifest and rehearse restoration independently.

### Operational limits and observation

The product entrypoint enables bounded HTTP admission:240 requests/minute per IP,12 auth writes/minute,40 active requests and4 large file transfers. It caps connections/headers and timeouts. Forwarded addresses are accepted only from loopback and are overwritten by the supplied Caddy site.429/503 keep valid CORS headers and include Retry-After. These in-process limits complement the existing owner AI quota; distributed deployment would need a shared limiter.

Application request logs contain a generated request ID, coarse route category, method, status and duration. They omit URLs, queries, words, owner IDs, IPs, bodies, cookies and authorization. `/api/v1/ready` reports only database/schema readiness and API compatibility. Private `operations/status.mjs` requires an administrative read context and reports queue counts, expired leases and24-hour quota units; these units are not currency or an OpenAI billing statement.

`configure-proxy.py` backs up exact Caddy targets, preserves the existing personal site, validates the candidate before reload and restores configuration if validation/reload fails. Its separate sites use HTTPS, loopback upstreams, bounded request bodies and a generic unavailable response. Access logs are discarded; a custom error handler prevents normal upstream failures from being emitted at error level in Caddy2.6. Debug logging must remain disabled. Source: [Caddy request logging](https://caddyserver.com/docs/caddyfile/directives/log) and the [Caddy2.6.2 error-handler implementation](https://github.com/caddyserver/caddy/blob/v2.6.2/modules/caddyhttp/server.go).

A real TCP trial found PostgreSQL's inet-to-text address includes `/32`. Database guards now use `host(inet_server_addr())`, matching loopback addresses without weakening the expected database/owner/role checks. The first deployment attempt stopped before migrations; no data was changed by that refusal.

### Fresh personal SQLite rehearsal

`snapshot-sqlite.py` opens the source read-only for online rehearsal, creates a new private SQLite backup, verifies integrity/foreign keys and copies media with a per-file change check. It records counts, file hashes and the legacy study time zone without printing card content. Online copies are explicitly `frozen:false` and cannot authorize cutover. Final `--freeze` refuses an active legacy service and holds a SQLite BEGIN IMMEDIATE lock until copying finishes; it changes no source rows. This script never stops the service itself.

`operations/legacy-rehearsal.mjs rehearse|verify SNAPSHOT_DIR MEDIA_DESTINATION OWNER_UUID` is still restricted to a private local `_test` database. It verifies the snapshot manifest, preserves the original six tables/IDs/FSRS/date precision, materializes all media into owner-private storage and checks every file. A repeat compares existing bytes and never overwrites a different file. Onboarding is completed for the imported owner and the source study time zone is retained.

The separate deployment import path requires an already linked active owner and the exact migration-role/database guard. For the global empty-target check, only the owning migration role temporarily suspends FORCE RLS on the affected collection tables inside one locked transaction; RLS remains enabled for all other roles. FORCE is restored before commit, or by transaction rollback on any failure. No runtime credential gets BYPASSRLS. Verification uses an explicit owner context without weakening RLS. A populated collection anywhere in the initial target prevents import, so the initial owner must skip starter packs until migration is finished.

The maintenance CLI now awaits its database operations before ending the pool; a real deployment caught the asynchronous-finally race. Both new empty server schemas and restricted roles have been initialized and independently verified. No live owner collection has been imported there yet.

### Cutover window and rollback boundary

`cutover-plan.mjs` records a private state machine: prepared → ready → source_frozen → snapshot_verified → import_verified → activated → verified. Readiness requires real authentication, separate provider projects, a verified owner, HTTPS, production bootstrap mode, verified backup restore/fresh rehearsal, web/Chrome/Firefox checks and review of legacy archive retention. Local mocked-provider tests cannot stand in for these confirmations. Readiness starts false; elapsed time never turns it into approval.

Before final migration the API uses `PRODUCT_WRITE_MODE=bootstrap`: authentication works but collection writes are refused. `normal` permits normal operation; `frozen` blocks all HTTP mutations. A production worker remains paused until its mode is normal. Readiness exposes the mode. Prepare credentials, clients, media space and rollback instructions before stopping the personal service. The final snapshot must be explicitly frozen and recent; the online rehearsal snapshot is never reused as the final source.

Quick rollback after activation requires unchanged collection/media digests, mutation/review receipts and no accepted account deletion. If any new writes exist, keep both copies and reconcile the delta; do not merely switch back to the older SQLite file. Retain the frozen source privately for the reviewed rollback/retention window, and distinguish operator-downloaded copies from managed product backups. Decommissioning the old personal source is a separate recorded action, not a silent deletion during rehearsal.

Restore rehearsal runs with the real BYPASSRLS/SELECT/CREATEDB backup role, not a superuser. pg_restore omits original ownership/ACLs; the result is explicitly unactivated and requires fresh role grants, session/export invalidation and independent-ledger reconciliation before service use. This avoids replaying privileges for a role the backup login cannot impersonate.

### Provider setup and guarded first activation

`deploy/product/configure-auth.py --environment staging|production` receives a bounded JSON object through stdin: `url`, `publishable_key`, `secret_key`, `privacy_contact`, and optional `operator`/`extension_origins`. Default mode validates only. `--apply` requires root, verifies both keys against that exact Supabase project without following redirects, backs up existing protected environments on the server and writes mode0600 files. Do not put credentials in command arguments, Git or chat. A new `sb_secret_` key is sent in `apikey`, not as a user Bearer token; legacy service-role JWT compatibility remains in the deletion client. See [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys).

Use separate Supabase projects for staging and production. Supabase Auth manages registration, verified email, passwords and sessions; collection data/media remain on the application's own PostgreSQL/storage. Configure real mail delivery and test signup, confirmation, login, password reset and deletion before declaring live readiness. Built-in test email delivery is not a production SMTP configuration: [Supabase SMTP](https://supabase.com/docs/guides/auth/auth-smtp). A privacy contact must be an actual operator-controlled public contact.

After installing the immutable release, `node src/product/operations/activation.mjs ENV REVISION` reports readiness without changing services. Applying activation additionally requires root and the recent auto-backup manifest covering `current` and `activation-state.json`; use the project's auto-backup remote-edit workflow with `deploy/product/activate-remote.py`. Staging can start normally after configuration; production starts in bootstrap mode to register/verify the owner without creating collection data. API/worker write modes must match. Readiness verifies the restricted runtime database, not a privileged connection.

The private `/opt/memory-loop-production/cutover-plan.json` contains the verified owner/revision, evidence and frozen snapshot directory. `operations/final-import.mjs --apply` accepts only a ready plan in `snapshot_verified`, a recently frozen source, a stopped legacy service and a live provider-confirmed linked owner. It verifies the target is empty, imports data, copies and checks every private file, assigns service ownership, then records `import_verified` and prepares normal mode. It does not stop the original service or activate the new one itself. If either environment write fails, inspect the protected backup and recorded phase before retrying; do not reset or repeat the import blindly.

Normal production activation rechecks the imported rows/media against the frozen source and ensures the original SQLite has not changed. It records activation before allowing writes, changes the release link atomically and checks loopback readiness. A failure stops new services and preserves both data copies; it never silently returns to the old writable database. Only subsequent verified owner login, clients, recent reviews, statistics and private media can mark the plan `verified`. Until external setup and these checks pass, the stage remains operationally pending even if all nine code commits are saved.

Successful activation enables the checked API service for reboot persistence; the worker is enabled only in normal write mode. Final import and normal activation require the personal service to be inactive and persistently disabled or masked, preventing two writable sources after reboot. Record its old enablement state and disable it in the reviewed final maintenance window before taking the frozen snapshot. These tools never stop/disable it themselves. Keep the legacy HTTPS address in maintenance mode until old clients are updated.
