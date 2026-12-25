# Shared map, evidence and coordination exercises

In v1.5.0, everyone in an exercise room sees the same fictional tracks, alerts,
scenario and clock. The room records map changes alongside evidence, review
requests and handovers. Use a desktop browser and fictional training data.

## Join a hosted room

Open [C-UAS C2](https://cuas.insightfuldefense.com/) and select **Shared room**
on the toolbar or **Shared exercise room** under **Session**.
You can also [open the room directly](https://cuas.insightfuldefense.com/exercise.html).

1. Choose **Join / create**, enter the exercise and display names and select
   **Create room**. You are the controller. The example shown before joining
   is read-only.
2. Select **Invite** for each reviewer or observer and send their link privately.
   Each link works once for up to one hour.
3. Have each participant open their own link and select **Join exercise**.
   Check **Participants** to see who has joined. A reviewer can accept a
   controller handover. Observers have read-only access.

The public demo allows any visitor to create a separate room. Invite holders can
see that room's history and export its contents. Display names are self-asserted.
Use fictional data only. Keep your participant tab open. Closing it can lose the
session, including controller access. If changing computers, hand control to a
reviewer first. **Export record** before the room's 24-hour lifetime expires.
Ending a room freezes edits. It remains available for review until expiry.

**Live** means the server pushes a notification and the client reads the latest
changes. **Polling** means that the app checks every two seconds while it
reconnects. An offline client shows the last received record and disables edits.

## Run a shared map exercise

The controller can set up the map before starting the clock. Try the following
sequence with another participant watching from a second browser.

1. Check that both maps open on Washington with the same nine track IDs.
   Choose **Start exercise** to move them. **Pause** stops the clock and
   motion together. **Resume** restarts the clock.
2. Choose a scenario, weather and lighting. Everyone sees the changes. The
   location choices are Washington, San Diego, Miramar, El Paso, Norfolk and
   Guam. Weather and lighting are visual settings.
3. Select **+3 tracks**. The room adds three simulated tracks, up to 60 in
   total. Select a track to inspect it on your own screen.
4. While the clock runs, select **Hold feed**. All positions freeze and a
   critical alert appears. The clock continues. **Restore feed** resumes
   from the held positions and allows more tracks to be added.
5. Select **Add alert** to prompt a review. Open the alert count to see the
   queue. Critical alerts appear first, newest first within each priority.
   **Acknowledge** clears the displayed alert for everyone and records
   who acknowledged it. Restoring the feed leaves the hold alert available
   for acknowledgment. Map acknowledgments are separate from report reviews.
6. Use **Reset map** to start a fresh set of tracks in the current location.
   Resetting or changing location replaces the tracks and active alerts,
   releases a feed hold and posts one new alert. The clock, weather, lighting,
   reports, checkpoint progress and history are preserved.

**Personal views.** Use **Expand map** for more space and **Restore layout**
to bring the side panels back. Camera position, zoom,
track selection, basemap and audio are personal. Choose **Tactical** if
**Imagery** tiles are unavailable. Select **Report map** to see the fictional
Washington-area case locations. **Shared map** returns to the simulation.
Switching views leaves the exercise running for everyone.

**Training limits.** The map animates synthetic paths from the room clock.
It receives no operational feeds and offers no sensor tasking or engagement
commands. The scripted evidence case stays in Washington whichever scenario
you choose. Its report markers are independent of the moving tracks.
The separate solo simulator keeps its own run, controls and local records.

Choose **Voice off** to enable prerecorded US English cues in the shared room.
On the solo map, use **Demo audio**. Voices start off. The recordings contain
fixed prompts only. Participant names, notes and reports are never sent to a
speech provider. See the [deployment notes](12-hosted-rooms.md) for validation,
retention and release instructions.

## Start a local pilot

Run these commands from the repository root with Python 3.11 or later.

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r services/exercise_service/requirements.txt
.venv\Scripts\python scripts/run_exercise.py
```

Open `http://127.0.0.1:8787/exercise.html`. Create a room with an exercise name and
your participant name. Invite a reviewer or observer using the Invite control.
Invitation links are single-use and have an expiry. A participant receives a
room-scoped bearer session. The service stores token hashes.
Participant sessions live in browser session storage so two tabs can hold
different exercise identities. This is invitation-based exercise authentication,
not proof of a person's organizational identity or an accredited identity system.

The default database is `work/exercise.sqlite3`. Room records survive browser
refresh and service restart. Back up that database when the service is stopped.
Keep it outside the repository. Session expiry is independent of saved rooms.

For Linux or macOS, the corresponding executable is `.venv/bin/python`.
The service uses the existing local hardware and has no mandatory hosted-service
subscription. Setup, maintenance, backups, and any optional cloud hosting remain
the deployment owner's responsibility.

## Review evidence and hand over control

1. With a reviewer in the room, switch to **Report map**.
2. Choose **Next case checkpoint** or add a training report. Checkpoints for
   conflicting accounts, delayed delivery and pending coordination also
   publish alerts on the shared map.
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
8. Open **Review history** and inspect a past map change. Choose **Return to
   current incident**. The controller can now select **End** to freeze the room.
   Select **Export record** to save the map, evidence and event history.
   Ended rooms preserve unresolved requests and become read-only.

The exercise clock measures elapsed room time. The scripted checkpoint's narrative
time is separate, so advancing a five-minute case does not invent five minutes of
actual participant activity. The event history records human actions and script
injections distinctly. Historical mode disables mutation controls.

## Shared room API changes

The routes below use the `/api/exercise` prefix. Refresh the room client when
upgrading the service. Stop the service and back up the database before upgrade.
The new service reads legacy JSON snapshots alongside compressed checkpoints.
Earlier versions cannot read the new rows. To roll back, restore the backup.

### Map changes

Read `room.map` from `GET /state`. Only the current controller can call
`POST /map`. Send `action`, the positive integer `expectedRevision` from
`room.map.revision` and the indicated `value` when required.

| Action | Required value |
| --- | --- |
| `scenario` | `washington`, `sandiego`, `miramar`, `elpaso`, `norfolk` or `guam` |
| `weather` | `CLEAR`, `WIND` or `RAIN` |
| `daylight` | `DAY` or `NIGHT` |
| `ack` | An active alert ID from `room.map.alerts` |
| `add`, `alert`, `hold`, `restore`, `reset` | Omit `value` |

Each successful action increments the map revision and writes a `map.<action>`
event. Checkpoints that add an alert also increment the revision. A stale
revision or closed room returns 409. Read the latest state and check what
changed before retrying. Reviewers and observers receive 403. Invalid fields,
including client-supplied tracks or alert text, return 422.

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
entities, plus the room with its map and clock, participant, capacity and
sequence. Replace the room from the response. Merge other entities by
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
At 24 open map alerts, acknowledge an alert before using **Add alert** again.
The room reserves extra space for feed holds and scripted notices.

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

For a supplied TAK connection package, inspect its configuration metadata first.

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

### TAK references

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
