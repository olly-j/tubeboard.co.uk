# TubeBoard Website And Notification Service

This repository includes the Node.js service that serves the public website
and the notification backends required by the iOS app. Product work is tracked
centrally through a `TB-NNN` Issue in `olly-j/My-Train-Times`; this repository
is authoritative for implementation, tests, and Fly deployment history.

## Run Locally

```sh
npm start
```

For local endpoint testing without the one-minute worker:

```sh
npm run dev
```

The service listens on `http://localhost:4173` locally by default. On Fly.io, `fly.toml` sets `PORT=8080`.

## Endpoints

- `POST /api/live-activities/tokens`
- `POST /api/live-activities/end`
- `POST /api/disruption-alerts/registrations`
- `DELETE /api/disruption-alerts/registrations`
- `GET /healthz`
- `GET`/`HEAD /api/timetable-publications/v1/{publicationSHA256}`
- `GET`/`HEAD /api/timetable-source-bodies/v1/{publicationSHA256}/{proofBodySHA256}/{lineID}/{stationID}/{direction}/{apiBodySHA256}`
- `GET /status`
- `GET /api/status/v1`
- `GET /api/status/v2`
- `GET /train/v1#<public-selection>` on tubeboard.co.uk
- `GET /train/share#<grouped-selection>` on www.tubeboard.co.uk
- `GET` and `HEAD` at `/.well-known/apple-app-site-association` on both hosts

Both sharing links have a static browser fallback. The fragment stays in the
browser. The page validates the public selection locally, makes no API calls,
stores no journey history and rejects malformed, unsupported or expired input.
For `5B8YD7QXWZ.OllyJ.My-Train-Times`, the bare host advertises only `/train/v1`
and www advertises only `/train/share`. Keep the www association response
ahead of the general redirect. Verify both origins and Apple's CDN before
testing installed cold and warm opens with a build signed for both hosts.
1.3 and older builds with only the bare domain still use the web fallback
for www links.

The token endpoint stores records in `data/live-activities.json` locally and
`/data/live-activities.json` on Fly.io. Push tokens are never returned by the
API, and the data directory is ignored by git. The versioned request contract
and fixture are under `contracts/`.

Both registration stores serialize complete changes and publish them only after
atomically replacing their existing JSON file. A storage failure leaves the
last committed state intact and reports an error; later requests can retry
after the filesystem recovers. Alert opt-out removes the registration and its
pending queue entries in the same persisted change. Temporary replacements use
restricted permissions and are cleaned up on failure where the filesystem
allows it. The existing single-process, single-volume ownership still applies.

Registration abuse controls combine the random install identifier and request
IP only inside a keyed, per-process HMAC. The in-memory buckets are evicted
after the 60-second rate-limit window by one shared, unreferenced expiry timer,
and neither the raw association nor the HMAC key is persisted or logged.

The Live Activity v1 registration contract remains backward compatible with clients that
predate explicit `selectionMode`: an omitted mode is treated as the original
all-platform station selection. Service logs never include the client-supplied
Live Activity identifier. Its line allowlist includes the 11 Underground and
six named London Overground lines. The pre-existing Elizabeth registration gap
is unchanged and remains owned by the app's separate contract-correction work.

The public `/train/v1` uninstalled-recipient fallback validates the existing
version 1 and version 2 shared-train fragments entirely in the browser; it
rejects unknown versions and fields and never sends the fragment to the
service. Its App Store handoff is shown for iPhone, conventional iPad user
agents, and iPadOS Safari's desktop user agent only when touch capability
confirms an iPad. Non-touch desktop browsers retain the browser-only message.
When JavaScript is unavailable, the static page cannot validate the fragment
but provides a clearly scoped iPhone/iPad App Store next step. No cookie,
analytics, account, recipient-tracking or server-side journey state is added.

For TB-085, the typed board keeps a qualified timed departure ahead of
optional clockless platform destinations when the compact row limit or APNs
budget would otherwise remove every departure clock. If repacking is needed,
the complete timed context and its availability proofs must still fit before
any planned row can be sent. The existing overflow fallback remains in force
when that condition fails.

A regular refresh of an active all-platform board eligible for the current
typed timetable contract can report `station-board-departures-missing` to
the service logger when a freshly qualified timed departure is absent from
the offered board. Confirmation needs an independent provider clock after
the next ordinary refresh. Cached boundaries, scoped closures and active
provider cooldowns supply no confirmation. The worker logs
`station-board-departures-recovered` when a later fresh board offers a usable
departure from the source that survived packing. An APNs failure or a
superseded registration supplies no incident transition. The in-process
history uses station, line and APNs environment.
The messages contain no rider or registration identifier. This measures the
server's offered content and adds no requests, timers or notification
destination. Restarting the service resets the observation history.

When an app-selected duration elapses, the worker completes the existing
pause-then-end transition before generic maximum-lifetime expiry, including
when the ten-minute pause grace crosses the eight-hour ceiling. Existing APNs
backoff, permanent-error cleanup and inactive-record retention remain the
bounded failure and cleanup policy.

TB-115 in service `1.4.4` gives each notification worker one active cycle and
at most one pending rerun. Startup, interval and Live Activity rollover triggers
share that owner, so slow I/O cannot start a second delivery cycle for the same
worker. The existing 90-second Live Activity and 60-second disruption-alert
cadences remain unchanged. Each TfL/APNs request has an absolute 15-second
deadline covering connection, headers and the complete response body; body
progress does not extend it. APNs streams and their dedicated sessions are
disposed on completion, failure or cancellation. Requests remain sequential
within a cycle, so total cycle time still depends on the number of due records.

TB-150 in service `1.4.9` admits the first remote observation after a durable,
accepted active station-board-v2 registration. If the already armed regular
cycle is within the existing 30-second source-attempt floor, that cycle handles
it; otherwise registration wakes the same serialized worker for a full source
acquisition. Duplicate pre-first-push wakes coalesce, and registration after a
successful push does not add a wake. Full-source eligibility stays aligned with
the existing periodic phase. Source timestamps, validity, request/APNs backoff,
registration contracts and the 90-second cadence are unchanged. This is source
behavior until the exact revision is deployed and read back; it does not claim
physical-device delivery or remove stale handling for late provider data.

For typed Live Activities, the worker preserves the last observed selected-board
time during an outage. A cache-only scan with no new observation does not
generate another unavailable replacement. The first replacement, expiry of
already sent train evidence, availability or closure transition, and material
changes within three minutes use APNs priority 10. Routine typed renewals use
priority 5. Material near-term changes include a different boarding context
or a clock movement of one minute or more. The worker persists an opaque
context digest, clock and closure state, and the sent evidence deadline for
this priority choice. If a send crosses a clock or evidence boundary, the
worker immediately recomputes the affected board from retained source data.

Typed snapshots containing rows carry an APNs expiration bounded by their
original evidence deadline. A deadline in the dispatch second makes the
snapshot immediate-only. Empty waiting states can still reach a reconnecting
phone. APNs applies these limits on a best-effort basis. Lifecycle, legacy
delivery, and widget pushes retain their existing policies. Capable countdown
clients do not need pushes for the passage of a scheduled minute.

The station-board-v2 contract optionally accepts true-only
`supportsRegularTimetable` and an `initialRegularDisplayUntil` UTC deadline
for an already visible, eligible all-platform regular departure. Older
registrations omit both. The previously deployed 1.4.9 normalizer accepts
the same requests and ignores those optional fields. Support for their
behavior requires the corresponding worker revision. The wire acknowledgement
retains its existing shape. See [ordinary timetable fallback](regular-timetable-activity.md).

`SIGTERM` and `SIGINT` cancel notification requests and owned timers immediately,
stop the status monitor, and allow HTTP handlers and persistence to drain for
up to five seconds. A graceful drain exits successfully; an exceeded deadline
closes remaining HTTP connections and exits with failure. An unfinished push
is not acknowledged or charged a retry merely because shutdown cancelled it.
During drain, each finished response closes currently idle HTTP connections
with the standard server API. `server.close()` alone only retires connections
already idle when shutdown begins; a previously active request can otherwise
finish and leave an idle keep-alive socket consuming the remaining budget.
Active bodies and persistence retain the full existing five seconds. Normal
keep-alive behavior outside shutdown is unchanged. Local Node22/26 probes cover
late body completion, concurrent registrations and opt-outs, while a stalled
body still reaches the original deadline. This addresses TB-115/#436 and
TB-114/#435 in source; deployed/owned acceptance remains separate.

Transport deadlines retain the existing retry/backoff and permanent-error
rules. TB-114's recoverable durable writes are included; registration formats,
encryption, retention and APNs environment selection are unchanged. This is
source behavior until an authorized deployment reports the exact reviewed
revision in `/healthz`. Rollback uses the previous recorded healthy source and
the same persistent volume, without a data migration or volume replacement.

## Bounded Private Operator Observation

TB-114/TB-115 operational acceptance can use a short, read-only local observation
of the existing workers and HTTP drain. This source addition is disabled unless
`TUBEBOARD_OPERATOR_OBSERVATION_CONFIG` names a private configuration file. It
adds no public endpoint, health field, registration field or business command.
Default operation retains the existing worker schedules, transport deadlines,
retry rules, persistence and shutdown deadline.

The configuration contains only `ownedInstallID` and `expiresAt`. Supply the
verified QA installation's actual UUID privately; never post it, a token or a
StoreKit transaction on GitHub. Expiry must be an absolute UTC time no more than
90 seconds ahead. The canonical configuration file must belong to the running
OS user with mode `0600`, inside an exclusively controlled `0700` directory
outside both the project and the actual served site roots. Aliases, symlinks,
public locations, excessive input and an existing socket path are rejected.
Invalid configuration leaves normal service operation unaffected.

This channel trusts processes running as the same OS user; it is not a sandbox
against that operator. Keep its dedicated directory exclusive throughout the
lease. Node removes a pathname socket when its server closes, so do not replace
the socket path while the observation is active. Existing path collisions do
not authorize deleting or replacing the existing file. See [Node IPC lifecycle
documentation](https://nodejs.org/api/net.html#identifying-paths-for-ipc-connections).

The socket accepts read-only consumers, with bounded connections, frames,
buffered writes and total output. Incoming commands close the consumer. The
absolute lease ends after at most 90 seconds; errors or backpressure cannot own
delivery, persistence or the five-second HTTP drain. Observer cleanup is never
awaited by business shutdown. Frames contain only allowlisted worker activity,
pending/timer/cancellation counters, aggregate HTTP/drain state and selected
registration/queue presence booleans. They contain no raw or hashed installation
identity, token, transaction, station, customer payload or private path.

Observation never loads, purges or mutates registration stores. A store becomes
known only after its existing successful business operation; initial, failed or
unobserved state remains unknown. Positive observations are tracked separately
for each store. A Live Activity observation cannot establish that an alert
registration existed, and an empty or idle result cannot establish operational
acceptance.

Local synthetic tests qualify this diagnostic source, not production behavior.
Actual acceptance still requires trusted owned Premium work, positive original
registration evidence, exact deployed source/image/volume and rollback binding,
durable opt-out/restart readback and real active-cycle cancellation/HTTP-drain
observations. Deployment, private production configuration, shared restart and
owned registration actions require their separately approved concrete operation.
No production action follows from the source merge.

The 11 October 2026 source checkpoint passed 34 focused tests and all 291
repository tests with zero failures or skips on Node 26.10.0, syntax/repository
checks and Fly configuration validation. Independent source review found no
findings; original failures are retained. Node 22 hosted compatibility, source
integration and actual owned production observations remain separate gates.

The Premium disruption-alert endpoint accepts both versioned registration
contracts. Contract v1 remains Underground-only for installed v1.1 clients;
contract v2 adds Liberty, Lioness, Mildmay, Suffragette, Weaver and Windrush
without changing the endpoint, stored preference shape or Premium rules. It
validates the StoreKit 2 transaction
JWS with Apple's pinned App Store Server Library and bundled official Apple G2
and G3 root certificates. The signed transaction is discarded after
verification. The service stores a SHA-256 digest of the random install ID,
the APNs token encrypted with AES-256-GCM, selected lines, severity, quiet
hours/time zone, resumed-service preference, app/build/APNs environment, and
minimal product/expiry verification metadata. It does not receive location,
favourites, account details, payment details, or notification-open analytics.

The alert worker polls one combined Tube and Overground TfL line-status
endpoint once per minute. A
change must appear in two consecutive responses before it is eligible for a
push. Severe-only, quiet-hour, line-selection and recovery preferences are
applied before enqueueing; APNs collapse identifiers limit obsolete alerts.
Permanent invalid-token responses delete the registration immediately.
Opt-out deletes immediately, expired Premium access deletes at its recorded
expiry, and other inactive records expire after 90 days. The separate
`/data/disruption-alerts.json` file uses the existing persistent volume.
Static serving is allow-listed to the public pages, assets and versioned
contract schemas, including disruption-alert v1 and v2; server source,
dependencies, fixtures and certificates are not public routes.

`GET /healthz` returns only non-sensitive release evidence:

- service version;
- Live Activity contract version;
- disruption-alert contract version and worker-enabled state;
- deployed source revision.

`GET /status` is a server-rendered, no-sign-in support page. Its versioned JSON
sources preserve v1's 11-line/23-request projection at `GET /api/status/v1`
and add the 17-line/35-request response at `GET /api/status/v2`; each follows
its matching `contracts/tubeboard-status-vN.schema.json` and separates official
TfL disruption from TubeBoard representative arrival-data health. The monitor runs only when
`TUBEBOARD_STATUS_MONITOR_ENABLED=true`; Fly uses a five-minute cycle, at most
35 sequential TfL requests per cycle (one combined status request plus two
representative arrival probes for each of 17 lines), three unhealthy windows
to degrade and two healthy windows to recover. That is 10,080 requests per day
at the configured cadence, up from 6,624, with no new runtime or dependency.
Results older than 15 minutes become unknown.
Any TfL `429` response aborts the remaining station sweep immediately and
honours the bounded retry delay so the shared app key is not amplified.
When TfL returns more than one valid official status for a line, a disruption
takes precedence over Good Service. Once a snapshot is stale, both official
and TubeBoard per-line truth become unknown, and each response retains exactly
its published versioned schema shape.
No raw TfL payload, status-page query, station, device or user data is stored.
Set `TUBEBOARD_STATUS_NOTICE` to a bounded public incident message or disable
the monitor to return checker state to unknown without affecting Live
Activities. Manual full sweeps remain outside production under TB-037.

## Required Production Configuration

Copy `.env.example` into the production environment and set:

- `APNS_TEAM_ID`
- `APNS_KEY_ID`
- `APNS_AUTH_KEY_PATH` or `APNS_AUTH_KEY`
- `APNS_BUNDLE_ID=OllyJ.My-Train-Times`
- `TFL_APP_KEY` if using a TfL app key
- `DISRUPTION_ALERT_ENCRYPTION_KEY` containing exactly 32 private bytes as 64
  hex characters or base64;
- `APP_STORE_APP_ID=6779771046`.

The service selects the APNs production or sandbox host from the app payload.
TestFlight uses production APNs with Sandbox StoreKit transactions; those two
environments are intentionally separate fields.

The official Apple G2/G3 roots are versioned under `certificates/`. Review the
[Apple PKI](https://www.apple.com/certificateauthority/) before each release
that changes purchase verification and at least annually. Replace or add roots
only from Apple, record their SHA-256 fingerprints, and run the complete local
test suite before deployment.

The App Store Server Library is Apple's MIT-licensed Node package pinned at
`3.1.0`; the lockfile pins its transitive graph. It adds no third-party service
or recurring cost. `npm audit --omit=dev` and the production container's
`npm ci --omit=dev --ignore-scripts` are release evidence. Reassess license,
maintenance, privacy, supported Node compatibility, vulnerabilities and
removal options before changing the version. Removal requires replacing its
certificate-chain, signature, app, environment, product, expiry and revocation
checks with evidence at least as strong; client-supplied Premium booleans are
never an acceptable substitute.

## Deployment

GitHub Pages cannot run API endpoints or scheduled workers. Deploy this service on a Node-capable host such as Fly.io, then point `https://tubeboard.co.uk` at that runtime or route `/api/live-activities/*` to it through a reverse proxy.

The volume already exists. Do not recreate, delete, replace, or copy it during
normal work. A merge is not a deployment. After explicit owner authorization,
deploy only from clean `main` using:

```sh
scripts/deploy-production.sh --confirm-production
```

The script confirms `main == origin/main`, runs all checks, validates
`fly.toml`, passes the source SHA into the image, deploys, then refuses success
unless production `/healthz` reports that exact revision. Record the Fly
release and health result in the central Issue. Roll back by redeploying the
last recorded healthy source revision; preserve the mounted volume.
The script discovers Homebrew's keg-only `flyctl`; `FLYCTL_BIN` can point to an
alternative executable when needed.

Run one machine only for launch. Multiple machines would duplicate workers and
could send duplicate APNs updates. Deploy backward-compatible server support
before distributing a client that depends on it. If a future change requires
an incompatible data migration, add a versioned endpoint and tested rollback
rather than modifying the live contract in place.

## iOS Endpoint

Set the app bundle `Config.plist` value to:

```xml
<key>LiveActivityTokenEndpointURL</key>
<string>https://tubeboard.co.uk/api/live-activities/tokens</string>
```

Set `DisruptionAlertRegistrationEndpointURL` to:

```text
https://tubeboard.co.uk/api/disruption-alerts/registrations
```

## Website-only scheduled price publication (TB-016, 22 September 2026)

The owner authorized immediate publication of the Lifetime price schedule,
not deployment of the separately held service 1.4.4 changes. The guarded
`scripts/deploy-website-only.py` route therefore overlays **only** `index.html`
and `support.html` on the exact existing production image. It derives those
pages from the verified deployed source and applies only the reviewed price
replacement, preserving any other newer website/assets work on main.

Before mutation it requires clean, reviewed current-main source, matching live
HTML and backend revision, the exact image digest and single machine, the
existing encrypted volume, passing repository tests, and an unchanged machine
configuration after image construction. The build is build-only first. Actual
publication requires `--confirm-production`; only the image changes. Full
configuration, live page hashes and backend health must match after update.
It never reads user records, changes secrets, publishes service 1.4.4, or
changes worker/retention configuration. The private receipt retains the old
immutable image for rollback and the distinct website source revision.

The owner subsequently requested concise public copy: **£31.99 one-off** on
Home and **lifetime is £31.99** on Support, without old prices or dates.
The existing Apple price schedule remains unchanged. The guarded deployment
also accepts the exact earlier scheduled-price overlay, and refuses any
unrelated live-content change. Website copy is distinct from StoreKit pricing.
The original full-service deployment procedure and its separate approval
remain unchanged.

The first publication exposed a flyctl image-parser defect: a digest-pinned
image was expanded into a double-digest identifier and rejected before any
machine update. The already-built image was safely applied through Fly's
Machines API with the exact current instance version and full unchanged
configuration except image. The permanent adapter follows that successful
path; it never rebuilds or silently retries an ambiguous update. Production
readback on 22 September confirmed both pricing HTML hashes, unchanged backend
1.4.2 and identical environment, services, machine sizing and encrypted volume.

### Optional station-board-v2 contract (source prepared, deployment pending)

New clients opt in using `contentStateContract: "station-board-v2"` on the existing token endpoint. The separate v2 registration schema requires this value and an exact station/line membership from the public app catalogue. It supports the 11 Underground lines, Elizabeth, the six named Overground lines and DLR. The existing district-circle combined app board remains outside system-surface registration. The v1 schema, 17-line allowlist, content state and worker behavior remain unchanged for installed clients without negotiation. The health response advertises contentStateContracts, plannedPresentationVersion:2 and the optional timetablePublicationAuthorityVersion:1. Authority1 registration requires presentation2; malformed or unsupported capability values fail validation. New publication-aware consumers require the advertised literal capabilities and an acknowledgement with ok:true and the accepted typed contract/capabilities. The acknowledgement describes retained accepted state, including an ignored older request; it does not echo unaccepted request capabilities. New consumers register the optional literal capability 2 only after this advertisement and require ok:true, the typed contract and capability 2 in the acknowledgement. The acknowledgement reflects the accepted stored registration, not an ignored request. Older v2 absence remains supported. Clients must confirm capability before registering with an older deployment that might ignore unknown fields; the unchanged v1 acknowledgement remains {ok:true}. Unknown contracts fail validation. An older registration cannot change a negotiated activity. At equal token observations capability absence wins; selected-tuple conflicts are not adopted. A strictly newer registration may change the compatible presentation capability. An equal original token/selection tuple may gain authority1 from absence, but cannot downgrade it; an older observation cannot change it. Async source retention, push dispatch and acknowledgement recheck the original registration tuple without logging it. Typed delivery-failure callbacks also compare the publication generation inside their queued storage mutation, so a newer publication cannot be backed off or deactivated by an obsolete failure.

V2 pushes retain the established content-state fields and Apple reference-epoch Date numbers. Each row additionally carries `timeEvidence` (`reportedIncomingArrival`, `throughArrivalPrediction`, `estimatedDeparture`, `scheduledDeparture`, or `destinationOnly`), optional `via`, `reportedPlatform`, original `expiresAt` and `isCached:false`. Capability2 original outgoing scheduled rows carry optional `plannedSourceID` (`timetable`, `journey-planner` or `rail-departures`). Older v2 receives only already-eligible single-context compact rows, without the rail tag or new availability overlay; incompatible masked raw rows never cross that boundary. Legacy absence remains compatible. Destination-only rows have no clock. A planned clock always stays scheduled, uses whole minutes and becomes Due at the existing minute boundary; strict elapsed departure/estimated incoming arrival and source expiry remove the row. Incoming rail requires its own estimatedTimeOfArrival; scheduledTimeOfArrival stays metadata and is never promoted to a prediction. Neither zero, legacy DepartTime, downstream arrivals nor record disappearance establishes a departure.

Selected-station Unified arrivals are classified individually using validated endpoint IDs and names. Explicit ordered repeated-stop evidence can retain a through service. Contradictory endpoints are withheld; source-local platform alternatives are collapsed without inventing a boarding platform or clock. Elizabeth and all six Overground lines retain the qualified ArrivalDepartures adapter, preferring its explicit estimated departure clock and allowing an explicitly scheduled on-time row. Delayed rows without an estimate, ambiguous alternatives and unsupported statuses are withheld. All19 lines use at most one bounded Journey request per admitted selected board, alongside the independently qualified feed on the seven rail lines, validating its own first transport leg, exact origin/line, explicit scheduled clock, route and current leg disruption fields. The queried endpoint does not supply the service destination. Line-wide at-station facts independently support destination/via/reported platform only when both provider clocks and HTTP freshness qualify.

Source caches hold only typed facts for the already registered board and scoped rejection markers; no network-wide vehicle tracking or additional personal/location data is stored. HTTP Date/Age use the larger apparent age and never renew clocks from an old response. Source contexts merge by their original observations; transient failures retain only original unexpired content. Publication/calendar/profile rejection applies only to publication plans. Original scoped availability masks scheduled context without installing a permanent closure rejection or deleting raw source rows. All outgoing scheduled clocks, including scheduled rail rows, are withheld under applicable fresh closure evidence. Qualified predicted rail and arrival observations retain their own separate capabilities. Original availability checks retain exact disjoint windows, source scope and HTTP expiry. A fresh strictly newer same-scope ordinary observation supersedes protected history; a newer clock-only restriction never establishes an open board or clears an independent full closure/barrier; an expired open or closed response cannot erase independently retained active or pending evidence. Announced windows beginning before original authority expiry plus 600 seconds retain bounded planned eligibility through that original cutoff. After authority expires this is an eligibility barrier, never a fresh physical closure claim. Scheduled own clocks intersecting an announced interval are also masked before activation, while useful preclosure clocks remain visible. Independent nonredundant proofs are bounded to eight per selected board; unrepresentable overflow withholds planned context using an original scoped observation/expiry rather than truncating windows or inventing continuous closure. Platform/direction eligibility precedes source choice. Eligible publication plans take priority over bounded Journey alternatives. That chosen context competes with scheduled rail by its first useful original clock, with a stable context tie; this is source choice, never train matching or a completeness claim. Qualified selected rail replaces overlapping through-arrival interpretation only within the actual eligible board scope. Distinct rows within the chosen source remain distinct. Compact surfaces order eligible outgoing clocks before incoming arrivals, then apply the three-row limit. A capability2 Activity carries at most nine original rows: up to three per original planned context and three independently qualified nonplanned rows. If more than nine candidates exist, active compact plans and useful nonplanned rows take priority, then deterministic original alternatives fill remaining slots, with optional plannedAvailability. Within each context currently eligible rows take priority over masked backups. Both original planned contexts remain separately tagged even without availability, so expiry or a known gap can recover useful original alternatives without a new source read. The shared renderer must apply original expiry and exact availability before choosing one tagged planned source (publication over Journey within that family, then first useful clock against scheduled rail) and before its three-row display limit. It must never concatenate overlapping planned contexts; live and legacy capabilities remain independent. Bounded transport is not coverage of omitted alternatives. Content state is bounded to 3500 bytes, with a 4096-byte APNs envelope guard. On overflow the worker removes optional status detail, then keeps the selected outgoing contexts and any original availability proofs together. Remaining space can carry incoming reports. If the outgoing contexts and proofs exceed the budget, the update carries independent non-scheduled evidence. This keeps a suppressed alternative from appearing simply because an overlapping live or scheduled source was dropped during encoding. The worker recomputes the update and stale dates from the retained evidence and keeps the next original source boundary. Original availability starts, ends, authority expiry and eligibility cutoffs drive cache-only boundary pushes, including dormant future activation, without admitting extra HTTP reads.

For a typed board with qualified selected rows, the existing content-state `updatedAt` is the latest original observation among the selected compact rows. The APNs `timestamp` remains the send and ordering clock. Cache-only generation cannot advance the displayed source time, and an observation from an unselected platform or a masked planned alternative cannot stamp the board. The populated board retains the existing semantic digest rules and does not send an extra push for the footer alone. Legacy and unavailable states keep their previous lifecycle clock behavior.

The existing SerialWorker owns both 90-second source admissions and cache-only boundary timers. Minute/Due, strict elapsed and original source-expiry boundaries recompute the saved board without TfL reads; restart restores the same persisted contexts. A cache-only trigger cannot admit v1 or v2 feed requests. Cache/markers commit atomically before sending, and the delivered transition is acknowledged only after APNs succeeds. The APNs stale-date follows original row expiry, rather than gaining five minutes at each push. Duration, backoff, permanent-token failure, environment and 24-hour retention behavior are retained. The existing absolute 15-second transport deadlines cover all new requests. A missing HTTP Age may trigger one bounded same-URL readback within an admitted refresh; it never qualifies missing freshness evidence.

The optional bounded plannedContextSeed carries original client-qualified publication or Journey plans, separately preserving per-row originating serviceDay/profile/fingerprint/weekdays/serviceMinute, ordered calls and exact departure dates. Publication source identity is distinct from an itinerary response digest. Calendar ambiguities, unknown destinations/routes/via, physical platform/live-clock fields and an arbitrary publication URL are rejected. An explicit via must name one selected-line station. Full publication plans require it in the complete calls (Northern Bank/Charing Cross must exactly match the path, other current publication adapters report no via). A bounded Journey leg may alight before its reported destination/via; its original ordered prefix stays unchanged and no stop is appended. Unsupported or contradictory via seed data is withheld rather than reinterpreted. At most two sources/32 rows each and 24KiB are admitted within the unchanged 32KiB endpoint limit. Original expiry is capped by 600/120 seconds and London midnight. The service attempts independent publication HEAD validation at the exact official URL before unrelated endpoints within an admitted refresh. A verified matching SHA corroborates publication identity; a verified changed SHA immediately rejects older timetable context, even when other endpoints are offline. If HEAD is unavailable or the current read admission has not elapsed, original client-qualified context may remain only until its original TTL. This HEAD-only path never renews original observations, clocks or expiry, and a matching HEAD does not qualify rows/profiles. Authority1 can renew a context only through the separate complete raw timetable qualification described below. Optional original closureEvidence carries up to eight shared lineStatus/stationDisruptions proofs, explicit optional closureWindows or legacy single periods plannedUnavailable and strict optional scheduledClockOnly. Fresh/expired original eligibility is validated without renewal; a client seed cannot clear newer independent scoped evidence. Raw admitted scheduled rows remain separate from their temporary availability mask. Known named nonclosure statuses (Good Service, Minor Delays, Severe Delays, Reduced Service) qualify planning applicability only; Part Closure, Bus Service, unknown labels and directional/affected-route restrictions do not become whole-board open or closed proof. A seed remains original client qualification: its claimed proof reference cannot create server authority. Authority1 seeds bind the exact publication ZIP, reviewed proof revision/body and independent original HEAD observation; declared publication directions and each row's originating service-day/profile must match that reviewed local body. Well-shaped obsolete publication plans are omitted at their source while independent Journey/live/arrival context and normal registration acknowledgement remain available; malformed wire fails validation. Clients without authority1 retain legacy seed behavior and cannot submit adopted-reference or scoped-direction seeds. Bounded Journey own-leg disruption guards are unchanged. Its Journey context is explicitly bounded and may omit other branches, later departures or a line whose own leg fields do not qualify. Missing sources remain coverage gaps. Source-capture replays and deterministic worker tests are separate from current operational, physical-station and real-device APNs acceptance. Deployment, app negotiation, physical expiry/render evidence and rollout approval remain integration-owner gates.

ServiceClosed20 is distinct from physical station closure. An originally fresh exact parent-line/mode response with literal validity and fully validated outgoing-origin entire sections restricts scheduled own clocks inside those periods. Unsupported relevant scope remains conservative clock-only unavailable; malformed/unverifiable authority cannot qualify a new planned read or become open evidence. Predicted live clocks and untimed facts remain independent. Line/status and selected station controls finish before the one Journey query. Only this read's fresh complete exact terminal clock-only authority, with every still-relevant period represented, may move that query past the connected restriction containing actual dispatch. Overlap/adjacency are respected; disjoint later gaps are not skipped. The query clock/searchCriteria differ from actual HTTP dispatch/completion clocks, which alone govern original expiry and London midnight. Expired, partial or persisted-only authority cannot authorize a shift. No second query, new target, reopening or first-operating-train claim follows an empty result.

### Original-clock timetable renewal and negative authority

During an admitted 90-second refresh, an authority1/presentation2 board may read
its exact selected-station timetable only when the current official ZIP identity
has a reviewed local proof entry for that station and actual line. Origin entries
use one GET; an entry declaring inbound/outbound definitions uses at most two
scoped GETs, both required before one complete combined context is admitted.
No existing seed is required. Qualification checks the needed yesterday/today
originating service days, holiday/date-range coverage, profile multiplicities,
whole ordered calling paths, destination identity and exact scoped direction.
Unknown or incomplete evidence cannot qualify an empty timetable. Raw response
bodies are bounded to 2,000,000 bytes. Final line/station controls must still
qualify before admission; this does not relax Journey disruption guards or
availability masks.

A non-directional origin may declare fewer than seven weekdays only when its
proof binds a valid Unified response SHA-256, an explicit `originatingDateGaps`
array, and nonempty valid service-date ranges on every profile. The board still
requires exactly one matching profile for both the previous and current London
service dates, within the operating and holiday-coverage bounds; a date listed
in `originatingDateGaps` rejects that projection. Directional definitions and
legacy or synthetic calendars without this complete date-bound origin proof
retain the full seven-weekday requirement. Comparison archives cannot fill a
missing profile, service date, or current live response.

The shared timetable clock is the minimum original Date/Age-derived observation
from official HEAD, every required timetable response and the line/station
controls. Expiry remains that observation plus 600 seconds, capped at London
midnight. Neither completion order nor a resource/metadata/304 read restamps it.
Only a newly complete qualifying source read creates a new context. Transient
failure retains useful prior context until its original expiry; an authoritative
publication/profile rejection removes only the affected timetable source.
Cache-only row/source boundary pushes do not admit feed or timetable reads.

Independent original HEAD identity and proof revision/body conflicts are stored
transactionally with the registrations. A same-ZIP corrected body can invalidate
old plans without waiting for their row clock, expiry or an app update. Stale
observations and queued callbacks cannot undo newer negative authority. The
legacy per-record rejection marker still uses that record's original context in
either worker order; global authority filtering cannot transfer another board's
proof or erase its rejection evidence. These are source behavior, not a claim
that current publication assets or deployed renewal are available.

### Timetable publication proof resource (source prepared, deployment pending)

TB-085 adds the fixed `GET`/`HEAD` route `/api/timetable-publications/v1/{publicationSHA256}`. The lowercase SHA identifies the independently observed official publication. Its bounded, canonical wrapper carries an ordered proof revision, exact proof-body SHA and base64 body; the app validates the body and applicable service calendars before adopting it. Exact ETags support conditional reads. Invalid or missing assets return `no-store` errors. Metadata, HEAD or 304 alone never renew a departure clock or the original timetable context TTL.

The local authority reader and HTTP route now use the same module-relative `server/timetable-publications/v1/` directory. The existing Docker `COPY server` includes that location without a new Dockerfile rule, and default reads remain independent of process working directory. The old `public/timetable-publications/v1/.gitkeep` is historical and is not the authoritative asset location. At the preceding directory-adapter checkpoint no publication asset or running maintainer was installed. The 7 October source package below adds the reviewed f97 resource; production hosting and an operational maintainer remain unverified. The reviewed app-side packager uses atomic publication and increasing revisions. The TubeBoard engineering integration owner must review the generator proof, publish the exact wrapper atomically and maintain current assets and same-ZIP corrections. This is not an automatic producer or an arbitrary remote timetable proxy. Source includes the bounded backend requalification path and the f97 resource below; source/local-read tests do not establish deployed or ordinary-provider operation. Publishing/maintaining assets, current source acceptance, installed-client adoption, authorized deployment and normal closed-app APNs expiry remain separate gates. Proof wrappers are capped at 2,000,000 bytes and decoded proof bodies at 128KiB; excess evidence is unavailable, never truncated.

### Archived timetable-body comparison readback

`GET`/`HEAD /api/timetable-source-bodies/v1/{publicationSHA256}/{proofBodySHA256}/{lineID}/{stationID}/{direction}/{apiBodySHA256}` returns the exact archived TfL Unified JSON response bytes for one scope. The route reads only local content-addressed assets; it performs no upstream request. It requires the current installed proof to match both publication and proof-body hashes, the requested station/line to have a valid qualified calendar, and the local manifest to match every qualified proof scope and its `apiBodySHA256` (including direction-specific source evidence). `default` maps only to a producer manifest's null `direction` on a non-directional proof entry; the source body's nullable `direction` is preserved separately. Unknown, stale, unqualified, incomplete or mismatched sources fail closed; no generic URL, query, or station-provided endpoint is accepted.

These bytes are **archived comparison evidence only**, never current timetable or departure authority. Responses use `Cache-Control: no-store`, carry an ETag derived from the three content hashes, and preserve upstream Date/Age and capture interval only in `X-TubeBoard-Source-*` headers; they do not forward an upstream `Age` header or refresh an observation clock. The manifest's HTTP Date/Age/cache policy is checked against its original receipt time and the producer's 60-second freshness bound; the service never treats that capture as fresh now. The manifest is local and has no public route. Current UI departures continue to require the existing fresh Unified read and all existing publication, service-date, line/station status and closure checks. The installed current package consumes the exact producer manifest (SHA-256 `c67adb7466260e041a151661893a58d3e37f8915a76735569c73ed6273c82d11`) and binds 15 bodies across 14 qualified station/line scopes, including separate Northern Goodge Street inbound/outbound bodies. The process validates the finite proof-bound package once at startup and serves an immutable bounded in-memory index; an incomplete/corrupt package contributes no scopes, and package updates become visible together on the next image deployment/restart. This package and route are source evidence only; no new production deployment, current observation or passenger-facing acceptance is implied.

For the preceding resource-only source slice, six focused loopback resource tests and all 240 repository tests passed, together with syntax, formal schema-shape and whitespace checks. The app and service resource schema bytes match. Required Fly configuration validation could not complete on 3 October 2026 because the local CLI had no access token. The workspace audit found the separately prepared v2 registration contract absent from service main; it does not establish a merged, deployed or production contract pass. PR #24 remains draft and this slice remains undeployed.

The timetable-renewal verification consumed actual Swift-produced original-clock
fixtures for all 13 legacy proof entries and the complete Goodge Street
two-direction context, including its exact 32-row registration seed. Stage 8
passed three preparatory syntax checks, all 79 focused tests, all 264 repository
tests, 11 formal checks, whitespace and the complete 19-path scoped diff; its
exact source was independently reviewed. The preceding stage-7 run remains
retained: 259/264 tests passed, five failed, and the test failure prevented the
chained production syntax checks and diff from running. Its preparatory syntax
and formal checks had passed. The minimal stage-8 corrections preserve legacy
restart shape, per-record rejection evidence and original publication
corroboration in the closure fixture.

All eight local endpoint checks passed after an initial seven-of-eight failure
was corrected by an explicit Node HTTP Host transport. Authenticated Fly
configuration validation remains blocked by the local CLI's missing session;
this is not a demonstrated configuration defect. The exact Node 22.21.1 slim
image was acquired and its Linux arm64 version verified. Its isolated runtime
run reported 255 passes and nine failures out of 264 tests, with no skips. All
nine failures are unchanged website-deploy tests whose Python 3 subprocess is
unavailable in that image (`spawnSync python3 ENOENT`); no timetable or publication
authority test failed. This remains a failed full runtime check, separate from
the passed host suite. The existing Service Quality workflow runs the full check
under Node 22 on Ubuntu with Python 3 available. For source22 checkpoint78061231,
run37147980594/job111275752522 actually passed all264 tests under Nodev22.23.3,
syntax and repository checks. Its Python Fly TOML parse passed independently of
the unauthenticated flyctl result. This CI is not the exact22.21.1 image run. No test, workflow or Dockerfile was
changed to bypass this result. These checks are not current HTTP,
physical-station, native closed-surface or APNs acceptance.

Current assets and maintenance, installed default-client adoption, 19-line
current source coverage, native own/source expiry, capability ACK and real APNs,
authenticated Fly validation, the exact-image full runtime gate and authorized
deployment remain explicit gates. No beta, deployment or release action follows
this source pass. Service version remains 1.4.4; optional capabilities do not
change the existing contract name or public version.

The separate server-owned-directory adapter passed two syntax checks, all seven
resource tests (six existing plus one default-reader/HTTP agreement regression),
and all265 host tests, chained syntax/repository checks, whitespace and its exact
three-path diff. The new test owns one exclusive synthetic asset and confirms
matching default local bytes, HTTP GET/HEAD/304 and absent-asset rejection from a
changed working directory; teardown preserves unrelated data. It does not install
a maintained publication or renew any timetable clock. Its actual receipt is
`1ebf1f7b70d1f0b39979a48a1ee1a12803d91c631c3b757f7c50464a8c1d3847`.
The source22 CI and prior host264 evidence remain distinct; this later adapter
checkpoint's CI and deployment are not established by those preceding checks.


## Reviewed f97 resource preparation, 7 October 2026

The owner’s current takeover resumes the existing app/service workspaces serially, preserving prior source and failures. The previously empty module-relative asset directory now contains the first reviewed resource for `f97de0fa662df0d693a7b27d03eccc914daf540434e5d6fa649db3a951b31457`, revision1, exact50,022-byte proof `82aa1930…` and66,927-byte wrapper `ed5ca462…`. [Resource scope and maintenance](../server/timetable-publications/v1/README.md) retain the13 original needed-day passes, current Amersham gap, historical other16 scopes and all live qualification requirements. This supersedes only the earlier empty-source-directory statement; it does not change the historical no-deployment observations.

`npm run check` passed278 tests with zero failures/skips, plus syntax/repository checks. Five actual local HTTP controls (GET, HEAD, strong-ETag304, query rejection, method rejection) and the default local reader verified the same exact resource/body. No external request or APNs ran in those checks. Fresh `flyctl status --app tubeboard-co-uk --json` is blocked because this host has no access token. No credential was exposed or changed. Deployment retains the explicit owner authorization and clean protected-main guards. Current production remains separate; no new deployed revision, operational source/adoption, normal ACK/APNs, closed-host rendering or TestFlight readiness follows from this package.


## UF269 optional primary-arrivals source v1

Central tracking: TB150 / olly-j/My-Train-Times#618. This additive public fixed GET source is independent of LiveActivity registration/APNs and their persistent stores. `/api/primary-arrivals/v1/central/940GZZLUWOF` maps only to the HTTPS official TrackerNet Detailed C/WFD endpoint. All other selections, client queries and methods are rejected. No arbitrary URL, provider code, install ID, activity ID or private user data is accepted. DLR/rail/other lines retain existing sources. No route changes existing LiveActivity contracts.

`TUBEBOARD_PRIMARY_ARRIVALS_ENABLED` defaults false; only literal true enables requests. `TFL_TRACKERNET_APP_KEY` is a separately provisioned Fly secret, never a client or source value. The upstream credential is sent only in fixed `app_key` header; actual owned-product acceptance of this header must be verified before enabling, because retained research used a private app_key query. No key-bearing URL or provider error text is published/logged. No new dependencies are installed. Missing key/disabled/timeout/failure yields an explicit unavailable envelope, not an empty source.

The JSON contract is `contracts/primary-arrivals-source-v1.schema.json`: fixed `sourceID:trackernet-arrivals-v1`, selected scope, original UTF8 XML and SHA256, raw upstream Date/Age/Cache-Control/Content-Type and original backend request/receipt UTC times. Absent headers stay null. A complete transport body with no trains stays an uninterpreted source body; only the strict Swift XML/clock/identity/role decoder can establish semantic empty/current rows. It must not use backend HTTP Date/receipt as a replacement for provider WhenCreated or HTTP observation. DepartTime is not a production freshness clock or departure proof. Clock/timezone/DST/role qualification remains an explicit client gate.

One shared in-flight request serves the fixed source, with at most one upstream read and no retries. A fixed thirty-second admission floor bounds repeated cache misses without storing caller identity. A successful original transport observation can be replayed for at most thirty seconds, even when HTTP metadata is absent or old; hits return the identical original timestamps/body/HTTP metadata, never renew them or assert source qualification. Explicit no-store/private forbids this observation retention. HTTP freshness remains independently checked by the client; this buffer is not positive HTTP cache authority. Failure does not synthesize successful empty or retain an unqualified current source. Existing client admission, independent qualified Unified fallback and source-local newer-empty/order/conflict guards remain client responsibilities. Shared waiter disconnects do not abort another consumer; the absolute eight-second deadline bounds work.

Transport allows no redirects, at most65536 decoded body bytes/1024 bytes per published header, strict UTF8 and at most524288 encoded envelope bytes. DTD/entity declarations, invalid/residual compressed bytes, key reflection in bounded decoded representations and overflows fail closed. Published headers are the four contract fields only; raw errors/headers/URLs and private credentials are never returned. Downstream responses are no-store so proxy delivery clocks cannot masquerade as official observations. No user IDs/station histories or raw provider bodies are persisted in a new data store. The fixed source is already represented by public station selection, not a new device/location collection.

Before production: complete exact-source independent/security review, injected transport/clock tests and local HTTP controls, `npm run check`, production-compatible Node22 tests and `flyctl config validate --config fly.toml`. Privately stage the existing owned-product key; do not expose it to source/artifacts. Existing owner-approved guarded deployment uses clean protected main and `scripts/deploy-production.sh --confirm-production`, preserving Fly volume, APNs secrets/environments, token stores and workers. Retain prior source/service/Fly revision as rollback, verify actual health source and one fixed sanitized owned-product response, then enable client qualification only after the reviewed source-clock gate. Disable new capability or revert this provider route to stop new reads; existing Unified fallback remains. Merge, transport HTTP200 and deployment are not owner-phone/complete-line/public acceptance. Service version allocation and final deployment evidence remain integration-owner work.


## TB-132: Active Live Activity freshness

An active typed station board targets a station-arrivals read within 60 seconds
of the previous read. An approaching original expiry can bring the next read
forward. Serialization, the shared 30-second URL floor and failure cooldowns
still govern admission. Active Elizabeth and Overground boards also target
one qualified rail-departures read per minute for their exact station and line.
The two feeds share the serialized worker and maintain separate request
cooldowns. An idle or ended activity makes no live-source requests. Full-board,
legacy activity, timetable, status and other supplemental source intervals
remain 90 seconds in production.

A newly qualified observation of the displayed board can update its visible
clock even when the train details are identical. Repeated source timestamps
retain their original clocks and expiration. During a failed live-source read,
an empty waiting update does not replace a delivered through train or estimated
departure before its original ETA. The service keeps the exact delivered future
live rows, preserves their original observation, expiry and APNs stale-date,
and removes elapsed rows on cache-only boundaries. If the last observation
reaches five minutes old and a held ETA remains future, one cache-only push
gives an asleep phone a chance to display the delayed-update warning. An APNs
acknowledgement records that transition across restarts. A fresh complete empty,
withdrawal, disruption, or closure can supersede the held snapshot. The warning
and routine renewals are delivery opportunities, with no guarantee the phone
receives each update.

At the original station-arrival expiry boundary, the same hold applies when
the last qualified generation has expired before another source observation
can replace it. A repeated HTTP 200 with the same provider timestamp leaves
the generation unchanged. This prevents an empty update solely because a
cache-only boundary fell between reads. The hold uses only future rows from
the last delivered board and yields to qualified replacements, including a
complete empty response. The original observation, source expiry, and
TfL request schedule stay intact.

The existing machine, volume and worker serve these opportunities. Before
expiry or full-cycle effects, a healthy station can move from roughly one
logical read per 90 seconds toward one per minute. The existing ceiling
remains two logical reads per minute per station URL, with at most one
additional request per read if the HTTP Age header is absent. The rail URL
floor allows at most one logical read per minute per station and line, up to
20 more per hour than the full-cycle cadence, with the same optional readback.
Registrations of the same source URL share the read.

## UF276: Timestamped Live Activity Source Renewal (1.4.6)

This source correction addresses a captured HTTP200 station-arrivals response
with Age51/max-age30 and valid original train timestamps about78 seconds old.
The earlier generic HTTP cache qualifier rejected those timestamped predictions,
while the 90-second full-board cycle could also exceed their remaining lifetime.
The sanitized clock reconstruction retains exactly41.52 seconds at its original
receipt; it is not a replay of the private nine-row response.

Only newly received HTTP200 station-arrivals predictions use the dedicated
qualifier: finite original Date, explicit nonnegative integer Age, at most60
seconds apparent HTTP age, exact station/line/destination and existing row-clock
checks. Each fact expires120 seconds after the earlier original HTTP observation
or provider timestamp. The earlier observation is never replaced by dispatch,
push receipt, a repeated body or a newer HTTP Date. Max-age/no-cache/no-store/
must-revalidate keep their response-cache meaning; no completed response body is
retained as an HTTP cache hit or used to stand in for a new read. A still-valid
timestamped fact is not a claim that an HTTP-stale response became HTTP-fresh.
The generic HTTP qualifier for status, closure, timetable, Journey, rail and
clockless destination facts remains unchanged.

A genuinely complete empty station response has no provider row clock and keeps
the generic strict HTTP expiry (for example, Age0/max-age30 expires30 seconds
later). Failure, malformed input and an HTTP-stale empty response cannot erase a
live source. The single original empty context retains its observation as an
ordering floor after expiry, without becoming current evidence or renewing its
expiry; an older delayed positive cannot revive trains. A strictly newer
qualified source can recover. This bounded context has the existing activity
record lifecycle and adds no client identity or wire field.

The full worker runs every 90 seconds. For an active station-board registration,
a station-arrivals read is due within 60 seconds of the last attempt, or sooner
when the original source expires. The early read targets 15 seconds before expiry.
All registrations for the same official URL share the 30-second attempt floor. The same URL coalesces across
full/source-only cycles and multiple registrations; completed bodies are not
cached between cycles. Normal operation permits at most2 logical requests/min;
the existing one missing-Age retry permits at most4 HTTP requests/min. Source-only
work makes no extra status, closure, Journey or timetable request. Saved source
cooldowns are primed across all active records, including records in APNs
backoff, so record order or a restarted reader cannot bypass them. HTTP429 honors
Retry-After with the existing five-minute minimum; source5xx/transport failures
back off two minutes. Cancellation keeps only the admitted floor and does not
become a retry or successful observation.

Full, source-only and cache-only triggers share the existing single SerialWorker,
with priority in that order and at most one pending rerun. Countdown/expiry
cache-only callbacks remain network-free. Source timers are installed only after
the existing post-await registration/publication guard, using the actual retained
cache. Earlier accepted source expiry can shorten a timer; an old scheduling
value cannot push it back beyond that deadline. APNs semantics, environment,
registration compatibility, token custody, volume, existing pause/end behavior
and default full-worker configuration are unchanged.

The floor/deadline balance cannot guarantee continuous data when the provider
stops advancing original clocks or source/APNs latency exceeds the remaining
window. Rows still expire honestly. Source review, deterministic sustained tests
and HTTP200/APNs acceptance do not prove phone delivery, all-station correctness
or a physical thirty-minute session. Protected-main/Node22 checks, separately
authorized exact-main deployment with preserved image/volume rollback, automatic
live-source/push observation over several original120-second boundaries and
owner physical confirmation remain release/operational gates.

## UF277: Ignore Locally Derived Countdown Text In Typed Push Digests (1.4.7)

The typed worker compares a semantic digest before sending an APNs update.
For an uncached through-arrival prediction, reported incoming arrival or
estimated departure with finite numeric ETA and original expiry, the shipped
clients derive their timer from that ETA. A cache-only cycle changing only the
derived countdown text therefore no longer creates another push. Only the
digest comparison copy omits that text; the APNs payload retains every field,
including the countdown fallback. Scheduled, cached, unverified, clockless and
incomplete rows keep their existing countdown sensitivity. The older delivered
1.2.3/20261008115502 typed client and current1.2.4/20261019092042 client both
render these qualified numeric clocks locally.

Real ETA, original expiry, status, role, selection and row-removal changes remain
part of the digest. Source acquisition, timers, default90-second full refresh,
shared30-second source admission, APNs priority10 and honest expiry are unchanged.
Suppressed countdown-only cycles do not advance lastSuccessAt. A previous raw
digest may cause one migration push per active typed record; only successful
APNs acceptance stores the new digest, preserving retry/backoff after failure.
No store rewrite, registration field, wire contract, dependency or app build is
required. Legacy worker and empty-state behavior remain unchanged.

This is a verified avoidable-send correction, not proof that Apple throttling
caused the reported phone failure. Source tests and APNs acceptance cannot prove
device receipt. The1.4.6 private observer's raw digest reconstruction is not valid
for1.4.7; a new observer must bind the reviewed normalization and exact source/version.
Merge/deployment/physical acceptance remain separate, with explicit authorization
required for a production rollout.


## UF278 optional WidgetKit push transport — source 1.4.8

`PUT /api/widgets/token` accepts exactly the copied widget-push-registration-v1
contract: schemaVersion1, lowercase even-length token (2–512 hex characters),
sandbox/production APNs environment, sorted unique allowlisted widget kinds,
positive JavaScript-safe revision and ephemeral transactionJWS (at most24576
UTF-8 bytes). DELETE accepts only schemaVersion/token/environment/revision.
Neither request contains an installation ID, station, widget configuration,
location or history. The encoded body limit is32768 bytes. The app and service
retain byte-identical schema/fixture copies. Older endpoints/contracts remain
unchanged; without explicit widget enablement this route returns503 and creates
no widget store or worker.

The untrusted JWS environment hint chooses the existing official Apple verifier
only; signature, bundle, product, revocation and expiry checks remain mandatory.
Subscription proofs additionally require finite expiry. TestFlight's sandbox
StoreKit proof can authorize its independent production APNs route. No JWS,
product identifier or transaction is persisted. A successful lease ends at the
earlier of commit time+24hours and verified subscription expiry. Equal-revision
identical operational state can renew after fresh verification, including after
ordinary lease expiry. Equal altered state and equal/older explicitly deleted or
invalid-token revisions return409. A new internal generation also fences stale
verification and APNs completions; wire revision need not change on renewal.
PUT200 is exactly schemaVersion/revision/expiresAt; DELETE200 is exactly
schemaVersion/revision/deleted:true. A non200 never acknowledges registration.

Widget admission is separate from existing consumers:32 retained handler owners,
5-second body read,20-second logical handler response deadline, four retained
Apple-verification owners and15-second proof response timeout. Apple's verifier
may finish after cancellation; its slot remains occupied until actual settlement
and a late result cannot register. IP/token maps each have at most4096 keys,
12 IP requests/minute,6 token-route requests/minute,120 global requests/minute
and60 proof starts/minute. Denied requests do not append timestamps. These
finite global controls also bound work when caller IP claims change. No raw IP,
token, JWS, response body or arbitrary error text is logged. Failed stores and
bounded parser errors produce fixed response enums. Persisted input is read
through a nofollow regular-file descriptor into a fixed buffer plus one-byte
growth sentinel, at most8MiB, with bounded depth, duplicate-key rejection and
strict record/field validation. The shared store's optional loader defaults to
its original behavior for every other consumer.

The existing volume holds only `/data/widget-push.json`, with atomic0600 writes
and AES-256-GCM tokens using the existing alert encryption key. At most1024
active encrypted entries fit within4096 total route entries. Of those entries,
at most256 are fences created by previously unknown, unverified DELETE requests;
3840 remain reserved for verified routes and their fences. A persisted boolean
operational-origin marker survives proofless deletion/revision updates and is
cleared only by a newly verified higher-revision PUT. This is not persisted
purchase evidence. Unknown-delete quota exhaustion rejects further new unknown
deletes without evicting fences or blocking a new verified route's reserved
capacity. Accepted unknown deletion still fences any in-flight proof completion.
Reload validates the marker's type/state and both quota bounds; finite cleanup
reclaims expired classes. Deleting a known
active route converts its entry in place even at capacity; unknown additions
cannot evict an anti-replay fence. Ordinary expiry removes ciphertext at the
next normal cycle/start/request cleanup, retaining only operational hash,
revision/kinds and delivery timing. Deleted/invalid fences reject equal/older
revisions; ordinary-expired fences permit identical fresh-proof renewal.
Hash-only fences expire after seven days at the next operating cleanup. Finite
anti-replay retention is not indefinite authority, and cleanup cannot execute
while the service is stopped. Restart loads the same original clocks/floors;
loading is not proof renewal. Privacy copy describes these actual limits.

### Operating modes and rollback

Keep `WIDGET_PUSH_WORKER_ENABLED=true` to accept widget registrations, renewals
and deletions using the existing contract. This is the only mode that starts the
widget worker when the existing encryption configuration is ready. Set
`WIDGET_PUSH_TIMED_HINTS_ENABLED=true` to opt in to periodic WidgetKit hints.
Timed hints default to off when the setting is absent. With timed hints off,
the worker runs local expiry maintenance six seconds after startup and every 60 seconds on its
regular timer while the process is running. Expired leases lose their ciphertext
and old revision records are pruned under the original retention clocks even
when nobody calls the registration endpoint. WidgetKit's ordinary timeline
reloads and Live Activity registration, pushes and cadence are independent.

In `/healthz`, `widgetPushWorkerEnabled` retains its existing meaning that widget
registration and worker configuration are enabled. The additive
`widgetPushTimedHintsEnabled` field reports whether the same configuration also
allows timed hints. Expect `true` and `false` respectively with registration
and maintenance only. Both fields are `false` when the overall widget feature
is disabled. In that mode the widget registration endpoint still returns HTTP
503 and the process starts no widget worker.

With timed hints enabled, `WIDGET_PUSH_TIMED_HINT_INTERVAL_MS` selects a minimum
admission interval of `60000` (legacy), `120000` or `180000` milliseconds. Local
configuration without this variable keeps the legacy interval. The production
Fly configuration explicitly enables the approved 120-second mode so subsequent
normal deploys retain it. An unsupported setting leaves registration and
cleanup enabled and sends no timed hints. The effective interval is reported as `widgetPushTimedHintIntervalMs` in
`/healthz`, with `null` whenever timed hints cannot run.

Apply or reverse these settings through the approved deployment process. The
server reads them once at startup. To return to maintenance-only mode, set
`WIDGET_PUSH_TIMED_HINTS_ENABLED=false` and confirm health reports timed hints
disabled and a null interval. Re-enabling hints resumes still-valid leases
subject to their last durable attempt and any existing retry deadline.
Expired leases need the usual verified renewal. Preserve the existing volume
and notification credentials when changing these settings.

When timed hints are enabled, the same serial worker makes no TfL requests. It
wakes every five seconds by default, configurable from one to 60 seconds, admits
at most 16 hints within a 15-second cycle, and caps each APNs transport at the
smaller of five seconds and the remaining cycle budget. Original creation and
last-attempt times determine due ordering. Durable admission applies the
configured floor per APNs environment and token. An unchanged-data hour can
admit at most 60, 30 or 20 attempts respectively at the 60-, 120- or 180-second
floor. Renewal and restart preserve the last attempt and retry deadline.
HTTP 429 backs off five minutes. Transient failures start with a two-minute
backoff and extend to one hour. Configuration errors back off for at least
ten minutes. Invalid tokens lose ciphertext and retain the revision record.
Stopping the worker aborts the sole in-flight request and clears timers.
The worker checks the lease generation after each relevant await so a completion
from an obsolete lease cannot acknowledge, retire or back off a newer route.
A due lease can receive a hint even if widget data is unchanged. The worker
does not compare content or detect content changes. A hint asks WidgetKit to
reload. Delivery and the resulting fetch or render depend on connectivity,
system scheduling and valid source data. A hint does not extend source expiry.

Each payload is exactly `{"aps":{"content-changed":true}}`, with push type
`widgets`, fixed containing-app topic
`OllyJ.My-Train-Times.push-type.widgets`, fixed collapse ID and APNs expiration
no later than the lease or one minute. Priority is omitted: the retained
WidgetKit documentation establishes no widget-specific priority mandate;
normal APNs default behavior applies. Existing Live Activity priority/cadence,
source freshness, disruption/status workers and all old consumers are unchanged.
One hint/minute/token is a send upper bound, not a delivery promise. APNs200
means service acceptance, not phone receipt or a guaranteed WidgetKit refresh.

This source includes merged undeployed1.4.7 digest behavior. Source preparation,
mocked checks and protected-main integration do not establish deployment.
Required gates remain independent review, Node22 hosted Service Quality, Fly
configuration validation, explicit exact-source production approval, existing
volume/image rollback, signed widget APS/topic verification and actual supported
physical-device proof/token/renewal/push-triggered closed-host reload acceptance.

### Timetable edition observation

The London service independently checks the fixed official Journey Planner ZIP
headers at startup and every five minutes. GET or HEAD on
`/api/timetable-publication-observation/v1` reads the last observation from
memory. Its version 1 JSON records the canonical source, publication SHA-256,
and ISO UTC observation and expiry times derived from the publisher Date and
Age. Reads never initiate a poll. The route disallows query parameters and
returns 503 when cold, expired, or after a failed observation. All responses
use `Cache-Control: no-store`. The observation identifies an edition only.
Qualification and publication of its timetable proof are separate operations.

The source-only `GET /api/timetable-source-archives/v1/{publicationSHA256}`
route is a bounded fallback for the protected timetable publication workflow
when its direct TfL ZIP request is denied. It accepts only a short-lived GitHub
Actions OIDC token with audience `tubeboard-timetable-source-archive`, from
repository ID `1267669215`, `refs/heads/main`, the exact
`.github/workflows/timetable-publication.yml` workflow, and the `schedule` or
`workflow_dispatch` event. The workflow requests an OIDC token with only
`id-token: write`; there is no shared bearer secret. The route still requires
the requested SHA to equal the service's fresh official publication
observation, fetched from the fixed TfL URL with redirects disabled. It checks
the publisher SHA metadata, HTTP Date/Age, ZIP content type, byte bounds and
the full downloaded SHA-256 before returning a response. It first sends HEAD
to a unique cache-busted TfL URL and, if that cold-cache response omits Age,
repeats HEAD once with the same URL before making exactly one GET to that same
URL. Both HEAD and GET must identify the requested publication SHA. If GET
omits Age, the still-fresh warmed HEAD clock is used; the response records
`X-TubeBoard-Source-Clock-Method: HEAD` or `GET` to identify the clock source.
TfL's ZIP endpoint can return HTTP `Content-Encoding: gzip`; Node Fetch decodes
that wrapper before the route hashes and returns the body. The route accepts
only matching `identity` or `gzip` metadata, compares optional HEAD/GET lengths
as wire metadata, then applies byte bounds and the publisher SHA to the decoded
ZIP bytes. Unsupported or inconsistent encodings fail closed. The route logs
only fixed failure-reason codes, never upstream error text or credentials. Its maximum is
160 MiB, timeout is 30 seconds, and one process permits only one transfer per
ten minutes. The 30-second deadline covers both the upstream read and the
downstream response; a stalled transfer is aborted and its temporary file is
removed. The response is `no-store` and includes
`X-TubeBoard-Source-Use: verified-qualification-input-only` plus the exact
publication and upstream clock metadata. Bytes are spooled to a unique
permission-restricted temporary directory and removed after the response;
they are never written to `/data`, published as timetable rows, or treated as
proof. Authentication or path failures return 404, a stale/unavailable
edition 409, a rate limit 429, and upstream/validation failures 503. This
route does not qualify a timetable or authorize production publication; a
source merge is not deployment, and deploying it requires the separate
explicit production authorization in the deployment section.
