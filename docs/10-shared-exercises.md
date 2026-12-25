# Shared evidence and coordination exercises

The Exercise room is a desktop workspace for a fictional incident shared by named
participants. It preserves reports, corrections, review requests, acknowledgments,
handover, and the evidence available at each event. It does not mount c2-core's
sensor-tasking, engagement, or command endpoints.

## Join a hosted room

Open [C-UAS C2](https://cuas.insightfuldefense.com/) and select **Shared exercise room**.
You can also [open the room directly](https://cuas.insightfuldefense.com/exercise.html).
Create a room under a training name. Each **Invite** link belongs to a single
reviewer or observer, works once and expires after one hour. Send links privately.
Opening a link requires an explicit **Join exercise** action. A controller can
offer responsibility to a reviewer. Observers have read-only access.

The public demo allows any visitor to create a separate room. Invite holders can
see that room's history and export its contents. Display names are self-asserted.
Use fictional data only. Keep your participant tab open. Closing it can lose the
session, including controller access. If changing computers, hand control to a
reviewer first. **Export record** before the room's 24-hour lifetime expires.
Ending a room freezes edits. It remains available for review until expiry.

**Live** means the server pushes a notification and the client reads the latest
changes. **Polling** means that the app checks every two seconds while it
reconnects. An offline client shows the last received record and disables edits.
The clock, reports, assigned work, handovers and history are shared. Each
participant controls their own map view and audio. The separate solo simulation
does not broadcast its map, local review or instructor controls into the room.

Choose **Voice off** to enable prerecorded US English cues in the shared room.
On the solo map, use **Demo audio**. Voices start off. The recordings contain
fixed prompts only. Participant names, notes and reports are never sent to a
speech provider. See the [deployment notes](12-hosted-rooms.md) for validation,
retention and release instructions.

## Start a local pilot

From the repository root, use Python 3.11 or later:

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r services/exercise_service/requirements.txt
.venv\Scripts\python scripts/run_exercise.py
```

Open `http://127.0.0.1:8787/exercise.html`. Create a room with an exercise name and
your participant name. Invite a reviewer or observer using the Invite control.
Invitation links are single-use and have an expiry. A participant receives a
room-scoped bearer session; the service stores token hashes, not readable tokens.
Participant sessions live in browser session storage so two tabs can hold
different exercise identities. This is invitation-based exercise authentication,
not proof of a person's organizational identity or an accredited identity system.

The default database is `work/exercise.sqlite3`. Room records survive browser
refresh and service restart. Back up that database when the service is stopped;
do not publish it in the repository. Session expiry is independent of saved rooms.

For Linux or macOS, the corresponding executable is `.venv/bin/python`.
The service uses the existing local hardware and has no mandatory hosted-service
subscription. Setup, maintenance, backups, and any optional cloud hosting remain
the deployment owner's responsibility.

## Desktop exercise walkthrough

1. Create a room and invite a reviewer in a second tab or browser.
2. Start the clock. Advance the fictional case checkpoint or add a training report.
3. Inspect the report's source, observed time, receipt time, original text, and
   optional text attachment. Report marker coordinates provide map context only.
4. Assign a review to the named reviewer. The reviewer acknowledges the report
   revision and records an outcome and reason.
5. Correct the report while a second request is open. A previous acknowledgment
   no longer applies. Select **Compare revisions**, review the original and
   corrected accounts, acknowledge the new version, then record the outcome.
   The service rejects a stale draft and preserves earlier revisions.
6. Pause or disconnect a participant. Reconnect and reconcile to the saved room.
7. Offer a controller handover. The recipient can accept or decline. The owner
   can withdraw an unanswered offer and choose a replacement.
8. Review a historical event snapshot, return to the current incident, and export
   the final record. Ended rooms preserve unresolved requests and become read-only.

The exercise clock measures elapsed room time. The scripted checkpoint's narrative
time is separate, so advancing a five-minute case does not invent five minutes of
actual participant activity. The event history records human actions and script
injections distinctly. Historical mode disables mutation controls.

## Shared room API changes

The routes below use the `/api/exercise` prefix. Refresh the room client when
upgrading the service. Stop the service and back up the database before upgrade.
The new service reads legacy JSON snapshots alongside compressed checkpoints.
Earlier versions cannot read the new rows. To roll back, restore the backup.

### Review revisions

Include an integer `reportVersion` in the body of `POST /requests`,
`POST /requests/{id}/ack` and `POST /requests/{id}/resolve`. Use the revision
visible when the form opened. Resolution also requires a nonempty `reason`.
Missing version fields return 422. Stale versions and attempts to resolve
without acknowledging the current revision return 409. A correction reopens
an acknowledged request. Completed outcomes remain attached to the reviewed
revision. Create a separate request if a subsequent correction needs review.

The request retains `requestedVersion`, `acknowledgedVersion`, `reviewedVersion`,
actor IDs, timestamps and the resolution. The event ledger retains earlier
acknowledgments. Older requests can lack these fields. The client displays unknown
versions and requires a fresh acknowledgment before resolving an open request.
Correction events carry the new revision. Read the full report for its complete
revision history and any original attachment.

### Controller responsibility

Invite a reviewer or observer. Transfer the single controller role through
`POST /handover`. Only the outgoing controller may use
`POST /handover/{id}/withdraw`. The named recipient alone may use
`POST /handover/{id}/decline` or `POST /handover/{id}/accept`. Send an empty
JSON object for these three actions. Offers expire after 15 minutes of server
time, even while the exercise clock is paused. The next state read or handover
operation records an expired offer. An expired or completed offer cannot
change ownership. If the exercise ends, the service closes outstanding offers.
The event log records every transition. Only acceptance changes ownership.

### Refresh and recovery

Use `GET /state` to initialize the room and `GET /state?after={latestSeq}`
for subsequent refreshes. A valid cursor returns only newer events and changed
entities, plus the clock, participant, capacity and sequence. Merge entities by
stable ID and use the returned sequence as the next cursor. Event numbers may
skip when other rooms are active. Re-fetch a full snapshot if the cursor,
event count or participant does not match. An unknown cursor automatically
returns a full snapshot. A disconnected client retains a read-only snapshot.

The service writes a compressed checkpoint at the first event and every 25
events thereafter. It stores the intervening room changes with their event.
Historical review reads at most 24 intervening patches. The service publishes
case prompts only as the controller advances the exercise. Each client sees
the current exercise record, including all previously released reports.

### Room limits

Each room supports 2,000 events and 1,000,000 serialized bytes of current state.
These are application limits. Disk usage includes event history and database
overhead. The footer shows the remaining usable events and bytes after setting
aside capacity for closure, pending handovers and pending transfer results.
A warning appears at 10% remaining in either budget. Legacy rooms already
over these reservations can finish outstanding transitions and close, even if
the terminal records exceed the former room budget. End and export the room
before starting another. The client retains unresolved review requests.

## Optional local TAK connection

The hosted service has no TAK transport. WinTAK is a separate Windows client. The exercise service has an optional adapter
for generic training report markers. It uses a configured TAK Server connection
with server certificate validation and a client certificate. Destinations and
private keys are set on the service, not accepted from browser requests.

Set `EXERCISE_TAK_CONFIG` to a private JSON file or pass `--tak-config` to the
launcher. That file contains `host`, `port`, `caFile`, `certFile`, and `keyFile`.
Keep downloaded packages and generated credentials outside the checkout, or in
the ignored `work/` directory. Never commit a connection package, database, or
participant invitation.

For a supplied TAK connection package, inspect its configuration metadata first:

```powershell
.venv\Scripts\python scripts/configure_exercise_tak.py --package C:\private\connection.zip --inspect
.venv\Scripts\python scripts/configure_exercise_tak.py --package C:\private\connection.zip --output C:\private\exercise-tak
.venv\Scripts\python scripts/run_exercise.py --tak-config C:\private\exercise-tak\config.json
```

The setup tool requests protected certificate passwords without echoing them.
It creates a new private output directory and validates the certificate material
locally before any network connection. A software installer alone is not a server
connection package. Run `--help` for separate PKCS12 or PEM files.

The XML review export contains a standard CoT event for one located report or a
clearly labeled review bundle for multiple reports. Direct WinTAK import of the
multi-report wrapper is unverified. The transport sends individual CoT events.

Live testing with TAK Server 5.8-RELEASE-79 confirmed forwarding to an independent
certificate-authenticated receiver. To support that server, provenance uses an
unqualified `exerciseReport` detail element with a `schema` attribute. The server
rewrote the previous namespaced extension into malformed forwarded XML. The
adapter also allows a bounded interval for
the server's initial subscription setup and TLS shutdown. That protocol traffic
is not a report acknowledgment, and this check does not establish WinTAK display.

TAK transmission is manual. Each marker carries explicit EXERCISE/TRAINING labels
and an exercise-specific ID. The adapter does not transmit simulation target
tracks, sensor feeds, or command/release messages. The interface distinguishes a
successful TLS write from a verified WinTAK receipt. A complete interoperability
test must inspect the actual authorized client and confirm the intended marker,
source information, timestamp, and stale behavior.

Source references:

- [TAK product descriptions](https://tak.gov/products.com)
- [TAK Server source](https://github.com/TAK-Product-Center/Server)
- [TAK distribution and access policy](https://tak.gov/pages/our-process)

## Self-hosting the local FastAPI service

The launcher binds to loopback by default. To allow other computers, configure a
long random `EXERCISE_SETUP_TOKEN` (or `--setup-key-file`) and a controlled network
deployment. Use HTTPS and a reverse proxy that preserves the correct origin,
and set `EXERCISE_ALLOWED_HOSTS` to the deployment's comma-separated hostnames.
Protect the SQLite data and certificate files, and restrict who receives invites.
Use a suitable database and identity provider before expanding beyond a small
exercise pilot. Do not directly expose the reference c2-core service as the
shared-room backend.

The service checks room membership, role, request transitions, origin, and revision
numbers server-side. This is a tested pilot implementation, not an operational
certification, security accreditation, or validation of sensing/weapon models.
