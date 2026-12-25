# C-UAS C2 hosted rooms

[Open the training room](https://cuas.insightfuldefense.com/exercise.html) or
[read the participant guide](10-shared-exercises.md). In v1.5.0, hosted rooms
share a simulated map, alerts and evidence review by invitation.
Keep sensitive information, real
operations and privileged credentials out of the demo.

## What runs where

* GitHub Pages serves the public map and the room client. Only the dedicated
  room client at the published origin selects the remote API. Local copies
  use their own origin. A saved tab session is specific to that browser tab.
* The hosted [Python Worker](../services/exercise_service/worker.py) routes
  each new exercise to its own SQLite-backed Durable Object. It uses the
  existing Python Store for the shared map, report history, authorization, decisions,
  controller handover, clocks, exports and replay. The hosted validation and
  database adapters avoid loading the local ASGI stack on the edge.
* The [health endpoint](https://cuas-c2-exercise.shane0372.workers.dev/api/exercise/health)
  identifies the available transport. A healthy response alone does not
  verify a room. The separate FastAPI launcher remains available for local
  SQLite databases and privately configured training integrations.
  Public rooms have no TAK transport, sensor feed or command endpoints.

## How the shared map stays in sync

The Python service owns the room clock, synthetic paths, alert queue and
scenario. The room embeds the map renderer from `index.html` in a dedicated
view. Each browser calculates motion from those paths and the elapsed room
time between updates. The service sends no per-frame position stream.
Network delay can cause small timing differences during motion. Compare track
IDs and coordinates while paused or held to check agreement across browsers.

The controller uses [versioned map changes](10-shared-exercises.md#map-changes)
at `POST /api/exercise/map`. The service checks role, map revision and room
status in the same transaction as the change. Each accepted change goes
into the event history. A feed hold freezes the shared motion while the
exercise clock can continue. Restoring the feed removes the held interval
from the animation time. Camera, basemap, layout, audio and track selection
remain local. The solo simulator does not participate in the room.

The current map is included in full and incremental state responses, history
snapshots and room exports. Active rooms created before v1.5.0 receive a
default Washington map on their next state read. Earlier snapshots and
previously ended rooms keep their original records without a synthetic map.

## Access and lifetime

Room creation is open to visitors. Invitations are single-use, scoped to a
role and valid up to one hour or the expiry of the room. The service checks
a separate participant credential on every request. A routing prefix selects
a database. Possession of the prefix does not grant membership. The browser
removes the invitation fragment before prompting to join. Treat unused links,
session storage, exports and browser diagnostics as private.

The application accepts the exact public frontend origin and rate-limits
creation and other calls separately. Origin filtering is a browser safeguard.
It cannot authenticate a person. The hosted endpoint is a public demo without
organizational sign-in, admin recovery or an availability guarantee. Multiple
users on a shared network may encounter a temporary rate limit. Public limits
start at six room creations and 240 other service requests per minute per
source address at a Cloudflare location. The room limits in the participant
guide are storage limits, not a simultaneous-user benchmark.

The service checks room expiry on access. A scheduled alarm closes connections
and deletes the active room database after 24 hours from creation, even for an
unfinished exercise. Provider recovery policies are separate. Export before
closing the controller tab or reaching the deadline. A participant who closes
the only controller tab may lose access. No existing self-hosted database
or credential file was uploaded as part of this release.

## Transport and reconnect

The WebSocket at `/api/exercise/live` carries only ready and change notifications.
Its handshake uses a participant credential in a protocol header. Do not record
that header. The HTTP client fetches authorized state after each change,
using the last sequence when available. A changed session or invalid cursor
causes a new snapshot. The client rechecks state about every 45 seconds while
live, switches to two-second polling on socket loss, and retries the socket
with increasing delays. Edits are disabled when state cannot be refreshed.
After a disconnect, verify the current incident ledger before resubmitting work.

## Release and checks

Publishing Pages and updating the Worker are separate releases. For a compatible
change, publish the Python service first. In the Cloudflare account that owns
the Worker, use the Workers multipart upload API for `cuas-c2-exercise` with
[worker-metadata.json](../services/exercise_service/worker-metadata.json) as
the JSON metadata part and these five source files as individual
`text/x-python` parts, each with its basename as the field name and filename.

* `worker.py`
* `store.py`
* `edge_db.py`
* `edge_api.py`
* `edge_input.py`

Keep the existing ROOMS binding. Only a first deployment to a new namespace
needs the initial migration, with `new_tag` set to `v1` and `new_sqlite_classes`
set to `["ExerciseRoom"]`. Preserve the namespace across updates. Use separate
rate-limit IDs if creating an independent environment. The public endpoint
uses the script's workers.dev hostname and has preview URLs disabled.
To roll back, redeploy the previous compatible Worker sources and restore
the corresponding site revision through the normal Pages workflow. Do not
delete the namespace or migrate active rooms backward.

Run the regular checks, including `python scripts/build_cop.py --check`,
`node --test tests/*.mjs` and `python -m pytest` in the project environment.
The following additional production checks use Playwright and Chromium.
Each creates and ends a real training room with synthetic content and verifies
both WebSocket notifications and state changes. Keep traces disabled.

```sh
C_UAS_ROOM_URL=https://cuas.insightfuldefense.com/exercise.html \
  python -m pytest -v tests/test_shared_exercise_e2e.py tests/test_shared_map_e2e.py -k deployed
```

Use separate browser contexts for the controller and reviewer. Confirm
that an invitation cannot be reused, disconnect the reviewer, advance the
case and reconnect. Assign and resolve a review. Transfer control, end the
exercise and compare the exported event lists. They must match even though
participant details and export timestamps differ.

The map check adds a late observer and verifies shared motion, feed hold and
restore, scenario changes, alert acknowledgment and controller handover. It
compares the final map and event list across all three browser contexts. It
also checks that expanding or zooming a map affects only that participant.

## Spoken cues

The 21 fixed MP3s under `site/audio/` use two synthetic US English voices,
am_michael and af_heart, generated locally with Kokoro-82M. The application
ships no model weights. No live speech generation or paid API is needed.
The player ignores overlapping routine announcements and provides manual mute.
The map can fall back to an installed local voice when recordings cannot play.
The room uses fixed files only. Browser autoplay rules require a user gesture.
