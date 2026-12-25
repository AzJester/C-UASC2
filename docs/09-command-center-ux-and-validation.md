# 09 — Command-Center UX and Validation Baseline

> This chapter defines the human-machine-interface baseline for the reference
> COP. It is an illustrative, unvalidated command-center concept. It is not a
> fielded fire-control system and does not replace operational, weapons-safety,
> airspace, cybersecurity, or rules-of-engagement certification.

## 1. Intended environment

The COP is a fixed-site, role-based Counter-UAS command-center application. It
does not target phones. Supported workstation targets are:

- 1280x720 effective display resolution minimum;
- 1920x1080, 2560x1440, 4K, 5K, and wall displays;
- ultrawide and multi-display layouts where available; and
- high-DPI Windows display scaling with desktop scale-to-fit behavior.

Unsupported sizes must receive an explicit workstation requirement instead of
a partially functional compact layout. Desktop zoom, keyboard access, focus,
contrast, and alarm behavior remain safety and accessibility requirements.

## 2. Workstation responsibilities

The application separates responsibilities instead of giving every user every
control:

| Workspace | Primary responsibility | State-changing authority |
|---|---|---|
| Shared COP | Common operational picture and critical alarms | Normally view-only |
| Fire Control | Prioritize, propose, authorize, release, hold, and abort | Policy and role gated |
| Sensor Manager | Sensor health, coverage, tasking, and custody | Sensor-task authority |
| Supervisor | WCS/ROE, authority, assignments, handover, and resource posture | Command-authority gated |
| AAR / Analyst | Reconstruct events, decisions, latency, expenditure, and BDA | Review/export only |
| Exercise Control | Threat injection, node/comms faults, autoplay, and reset | Simulation-only, isolated |

Identity, role, sector, WCS, authority source, policy version, controlling node,
communication condition, data age, and simulation/live state are persistent and
cannot be inferred solely from color.

The primary operator rail is a bounded glance surface, not a document. At the
minimum 1280x720 workstation target it must expose the prioritized track list,
selected-track release summary, current command state, hold/abort control, and
latest actionable events without vertical scrolling. Display settings,
supporting evidence, complete inventories, and audit history use explicit
panels or dialogs. Historical logs may scroll inside their dedicated review
surface; nested scroll regions are not permitted in the primary decision rail.

## 3. Operator decision loop

The primary workflow follows:

`DETECT → CORRELATE → IDENTIFY → PRIORITIZE → PROPOSE → AUTHORIZE → ORDER → ACKNOWLEDGE → EFFECT → ASSESS`

Before a release, the decision pane must answer:

1. What is the object, and what evidence supports identity and classification?
2. How current and uncertain is the track?
3. What protected asset is threatened, and what is the predicted trajectory?
4. Which sensors contribute, and are they healthy?
5. Which effectors are feasible, why, and with what limitations?
6. Which policy, WCS, authority, and safety checks permit action?
7. Is another node or shooter already assigned?
8. Was the command delivered and acknowledged?

Denials are first-class results. A denial remains visible with the failed gate,
reason, policy version, and corrective action; it is not a transient toast only.

## 4. Alert and control behavior

Alerts are latched by severity and object, expose the required action, support
acknowledgement, and retain transition history. Audio is generated from actual
state, never from unrelated presentation chatter.

WEAPONS HOLD and ABORT are persistent, unambiguous controls. WEAPONS FREE or a
delegated automatic-release envelope requires a deliberate acknowledgement and
permanently visible armed state. The pending WEAPONS FREE acknowledgement flashes
red warning text. Once confirmed, WEAPONS FREE activates eligible ground, air,
and naval simulated effectors together while preserving identity, track-quality,
range, and no-fire checks. Exercise injects and resets require confirmation and
are audited separately from operational actions.

AutoBrief is a scripted exercise workflow with three selectable narratives
(joint defense, airport defense, and network resilience) and active foreground 2-, 5-,
10-, or 15-minute limits. It performs detect, fuse, task, warning, simulated
release confirmation, and joint engagement without operator clicks, then
sustains bounded waves until the chosen time expires. LIVE release remains
governed by backend WCS; the browser does not override authoritative policy.

## 5. Truth and uncertainty

Every operational value declares its source and freshness. LIVE data never falls
back silently to simulation. Connection states are explicit:

`CONNECTING → LIVE → DEGRADED → OFFLINE`

`SIM` is a separate truth domain. Static demonstration inventory or assumptions
are labeled `STATIC DEMO`.

The embedded model's track quality is an illustrative score based on configured
sensor contributions, dwell, and injected delay. It is not a validated covariance,
source-trust estimate, or probability of correct identification. Tasking changes
future modeled observations rather than directly changing quality.

Operator details distinguish supplied observations, scenario/source declarations,
and unavailable information. True scenario intent, assigned objectives, and flight
profiles appear in the separate instructor workspace. The existing scripted
HOSTILE declaration rule is explicitly labeled; it is not independent evidence
of intent. Missing identity confidence, altitude datum, declaring authority, or
source timestamp remains unavailable instead of being invented.

Observation age measures the source sample; receipt age measures delivery to the
display; displayed-sample age measures the sample represented by the map position.
SIM ages use simulation time and freeze when paused. LIVE source age advances
from a supplied age or observation timestamp; receipt time alone does not establish
source freshness. Position and sensor models remain illustrative.

Regional peers have no feed. Their roster and inventory fractions are presets,
not current readiness. The scenario score is a scripted point score, not damage
or mission availability. Cost and architecture displays link to assumptions,
exclusions, and the deliberately unequal enabled inventories used by the example.

## 6. Engagement and AAR semantics

Authorization, transport, and effect are separate. The implemented lifecycle is:

`PROPOSED → AUTHORIZED → ACCEPTED → ACTIVE → ASSESSING → COMPLETE`

`NOT_SENT`, `DELIVERY_UNKNOWN`, and `BROKER_ACCEPTED` are orthogonal transport
outcomes, not evidence that an effector acted. Terminal lifecycle alternatives are
`DENIED`, `ABORTED`, and `FAILED`. A disconnected transport cannot report a queued
or delivered order unless durable storage or acknowledgement exists.

The public demo's AAR captures an in-memory snapshot of the run counters,
inventory, assumptions, and recorded events. It is not a tamper-proof audit or an
independently reconciled lifecycle ledger. The backend scaffold has separate
audit capabilities; those do not make the standalone browser record immutable.
Defeats divided by engagements is labeled “Observed defeats / attempt,” never
“hit rate (Pk).” Missing denominators are shown as **Not measured**.

An open run is an interim review. Ending a run freezes the embedded simulation;
active hostile contacts, unresolved identities (including expired reports), or
pending outcomes keep the review incomplete. An illustrative objective-met result
also requires at least one recorded defeat and no recorded arrivals at scenario
objectives. LIVE data does not establish mission completion. Reopening an interim AAR captures a new snapshot. The final snapshot stays
fixed. Subsequent notes carry their own creation times. Continuing starts a
linked run.

Operator exports include build, run ID, settings, recorded operator events,
inventory, coordination, received case evidence, decisions and replay frames.
Instructor exports also include the starting random state, seed, case script and
instructor events. The on-screen history shows the latest 200 operator events.
The local recovery option keeps browser records for 24 hours. See the
[review guide](11-training-review.md) for the scope and limits of recovery.
Replay preserves its first and last recorded frames and decimates intermediate
positions when exceeding 7,200 frames or 600,000 points. Sampling is disclosed.
A seed reproduces the initial laydown, not all timing-dependent outcomes.

The five-minute fictional review case runs on a separate exercise clock while
the COP is paused. It includes conflicting reports, interrupted delivery, a benign
revision, and pending coordination. Human decisions retain their stated reasons;
missing input remains explicit. This case sends no tasking or release command.

The scaffold remains a single-process demonstration: request idempotency,
reservations, consumed token IDs, simulator inventory, and active lifecycle state
are held in memory. A process restart or duplicate effector replica is therefore a
release inhibit/reconciliation boundary, not a supported continuity path. A fielded
adapter must persist monotonic command state and inventory at the authoritative
effector, restore reservations before accepting releases, and use durable workload
identity and replay protection shared across replicas.

## 7. Validation gates

A change is not complete until the following automated or operator-in-the-loop
checks pass:

- keyboard-only selection, tasking, proposal, authorization, abort, and AAR;
- focus retention across dynamic updates and modal focus trap/restore;
- 1280x720, 1920x1080, 2560x1440, 3840x2160, and high-DPI display-scaling checks;
- one backend-published track visible inside the configured AO;
- server enforcement of WCS HOLD regardless of browser state;
- explicit disconnect, expiry, replay, stale-track, and duplicate-order failures;
- deterministic pause, speed, seed, and replay across every simulation subsystem;
- tasking outside sensor coverage does not increase track quality;
- ambiguous identity does not become hostile solely because time elapsed;
- AAR totals reconcile exactly with the engagement event chain; and
- defined frame-time and memory budgets for 150, 350, and 1,200 tracks.

Parameters and scenarios require subject-matter-expert review and provenance
before any claim of operational or comparative validity.

## 8. Demonstration scenario extensions

San Diego, El Paso, Norfolk / Hampton Roads, and Guam are selectable notional
area-of-operations presets. San Diego models bidirectional civilian airport traffic with
synthetic Mode-S / ADS-B callsign, ICAO address, squawk, quality, altitude, speed,
and flight-plan fields. Its airport counter-UAS additions are soft-kill / capture
illustrations constrained by the existing no-fire geometry. MCAS Miramar is a
second defended target with three local sensors, six complementary effector
types, and an armed USMC F-35B patrol; simulated threats can be assigned to
North Island or Miramar. The 5G overlay also terminates at a visible, explicitly
off-scale San Clemente Island inset. El Paso
adds KELP arrivals/departures, local airport defenses, and three Border Patrol
stations with paired sensors and non-kinetic effectors. Every El Paso sensor,
effector, and station marker remains physically north of the configured border.
Norfolk includes KORF traffic and defenses, multiple naval and commercial
surface tracks, and a 5G backbone terminating at a boxed, explicitly inland,
notional terrestrial fiber handoff rather than an offshore tower or island. Guam
uses a whole-island public Census outline, prefers satellite imagery, anchors
PGUM and PGUA to public FAA reference points, and adds PGUM traffic and airport
defense plus dense, multi-axis sensor and effector layers around four additional
notional protected sites. Every fixed Guam site is validated inside the island
polygon. The 5G footprint is clipped at the shoreline, and its fiber polyline is
sampled end-to-end to ensure that it remains on land. Guam's regional rollup
switches to an INDOPACOM roster centered on Camp H.M. Smith, Pearl
Harbor-Hickam, Kadena, and MCAS Iwakuni. These lines are
communications symbology, not statements of real coverage or infrastructure.

5G infrastructure descriptions are hidden during normal map viewing. Selecting
the gNB or terrestrial POP on the canvas opens its contextual information box on
every scenario; selecting the node again or selecting elsewhere closes it.

The fixed-site layout separates the former wide decision rail into compact left
and right operator wings around a wider center map that always scales the
complete AO. Rail typography and controls are slightly reduced at the minimum
workstation width while remaining keyboard-operable and readable.
Notifications use a single replace-in-place status line in workstation chrome,
never a stack over the map. The latest-events strip has added vertical room for
wrapped incoming messages. One monospace command-display family is used across
the primary workstation, dialogs, controls, guided tour, AAR, and regional view.

No scenario inventory, location, route, coverage envelope, performance value, or
command relationship is authoritative. Operational use requires approved source
data, classification review, spectrum coordination, airspace integration,
weapons-safety analysis, and subject-matter-expert validation.
