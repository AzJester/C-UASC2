# Simulation training and review in v1.5.0

Open the [public workstation](https://cuas.insightfuldefense.com/) for a solo run or [create a shared room](https://cuas.insightfuldefense.com/exercise.html) to work with other participants. The solo map starts paused. **Session** opens the mode chooser, local recovery, export and dated notes for final records. Joining a room keeps the solo run separate.

## Check the shared map with a partner

1. Select **Join / create** and **Create room**. Use **Invite** to send a reviewer their own link. Have them select **Join exercise** on another computer.
2. Choose **Start exercise**, select Guam and use **+3 tracks**. Compare the track count and selected track ID on both screens. The reviewer can choose **Expand map**, change basemap or move the camera independently.
3. Select **Hold feed**. Compare positions while the clock continues. Choose **Restore feed**, then **Acknowledge** the hold alert. Use **Add alert** to practice clearing a shared notice. Only the controller can make these changes.
4. Open **Report map** to check Washington-area evidence, then **Shared map** to return. The case locations remain fixed as the scenario changes. The moving tracks follow synthetic paths and do not corroborate reports.
5. Select **Reset map**. Check **Review history** to compare track IDs before and after the reset. **Return to current incident** restores the latest picture. Select **End** and **Export record** to keep the final map and the event history.

The [participant guide](10-shared-exercises.md) covers room limits, controller handover and reconnects. The solo exercise below uses a separate clock and browser-local records.

## Try a five-minute solo review

1. Choose **Practice an evidence review**. Leave Remote ID, flight plans, and multiple sources selected. Enable **Two desks** to practice ownership transfer. Clear all modules to use the earlier four-report exercise.
2. Start the exercise. It has a separate clock. The map stays paused. Move to 01:00 and read the conflicting accounts. Compare the age of each observation with its receipt age. Record a reason for your decision.
3. Advance to 02:00. The original plan arrives after the amendment. Verify that v2 remains current, and check the history for the older copy. A relay adds no independent corroboration.
4. Advance to 03:00. Inspect the correction and the plan outage. If using Two desks, offer responsibility and switch to desk B to accept after reconnection. This is a single-browser role rehearsal. Use the [shared service](10-shared-exercises.md) for separate participants.
5. Reach 04:00 and check the outstanding liaison request. Continue to 05:00 or end early. Verify that the decision controls disappear.
6. Close the case. Select **Exercise control** and **End run and review**. Select the original decision in the case timeline. The evidence pane shows the versions available to the reviewer at that time. Switch the replay to the map for position history where samples exist.
7. Download the JSON. To test matched inputs, run the full case again with identical configuration and checkpoint inputs, then open **Compare completed evidence cases**. The comparison reports differences and missing data. It makes no effectiveness ranking.

## Implementation and verification map

| ID | Change | Regression coverage |
| --- | --- | --- |
| F01 | Keep a delivered observation separate from hidden motion. Hold position and trail during gaps. | Workstation tests with two different unseen paths |
| F02 | Age the original observation across heartbeats. Check observation sequence and source time. | Duplicate, missing and late sample tests |
| F03 | Order active alerts by severity, identify revision on acknowledgment and preserve history. | 31 alerts, escalation and replacement races |
| F04 | Pause briefing deadlines and scripted prompts with the map. Keep the case clock separate. | Ten-second pause, Space and tray controls |
| F05 | Freeze final reviews and lock terminal cases. Continue under a child ID with a separate record. | Early and natural case closure, annotation and lineage checks |
| F06 | Guard replacement, keep shared rooms separate and support opt-in local saves. | Storage failure, cancel, scenario switch and recovery tests |
| F07 | Require reportVersion in the shared service. Compare revisions and acknowledge again after corrections. | Stale write and two-version browser checks |
| F08 | Let the current controller withdraw and the recipient decline. Expire unaccepted offers after 15 minutes. | Withdrawal, expiry, pending and concurrent transitions |
| F09 | Display identity totals and a review queue with search, pin and unresolved filters. | Reconciliation, filtering and focus tests |
| F10 | Lead reviews with completeness, pending work and missing reasons. Put points in optional model details. | Consistency across headline, clipboard and JSON |
| F11 | Seek by elapsed time and retain event IDs, observed positions, historical outages and report versions. | Crossing contacts, corrections and loss/restoration tests |
| F12 | Start as observer. Separate instructor facts and exports from practice. | Export projection and unpublished checkpoint tests |
| F13 | Add a reading mode, larger controls and identity cues on dense maps. | Desktop viewport, keyboard and marker regressions |
| F14 | Use site/date lighting, label overrides and integrate simulation time in 20 ms steps. Pause on long stalls. | 10, 30 and 60 fps, opposite lighting and slow frame tests |
| F15 | Sync shared room deltas, reserve closure capacity and reconstruct history from checkpoints. | Sequence recovery, legacy records and both limits |
| F16 | Compare versioned inputs, inventory and case event streams. | Matched, incomplete, altered and mismatched case records |

## Experiments and limits

- **Remote ID and UTM** use simulated observations with different location meanings, delayed amendments, expiry and loss of service. They cannot establish intent or permission.
- **Multiple sensors, acoustic and 5G** show conflicting observations, delayed copies, poor input quality and outages. All reports are scripted. Changing the map transport overlay does not create independent sensing evidence.
- **Evidence exchange** decodes two small offline formats. It rejects unknown versions and missing units. It is a teaching example, with no SAPIENT conformance claim.
- **Classification** uses fixed suggestions, including an abstention and a correction. Run the case with and without this option to discuss automation bias. Human decisions remain separate.
- **3D replay** projects local simulated heights. Unknown heights remain in the list. The view has no streamed terrain, line-of-sight model or terrain accuracy claim.
- **Debrief** starts from deterministic evidence references. Optional on-device ordering sends only reference identifiers and flags to an already installed browser language model on a finalized simulation. Only a complete permutation of the original lines is accepted. All other results fall back to the template. Review the references and tick the review box before sharing. No cloud model, model download or automatic approval is used.

## Retention and deployment

Hosted rooms expire 24 hours after creation. Use **Export record** before expiry. Reloading the same tab can restore the participant session. Hand over control before leaving the only controller tab.

Solo snapshots are local to this browser and origin. Automatic saves are opt-in per run. The app removes expired copies on the next storage scan after 24 hours. Clear copies before leaving a shared workstation. A saved practice case from the same build can resume paused under a linked ID. Other snapshots can be downloaded. An exported file is a review record, not an executable save of the map, in-flight callbacks or briefing. Keep the original for comparison.

Standalone training has presentation roles. Anyone with access to the static application can inspect its scripts or open instructor mode. For assessed work, use access-controlled service sessions and server-side records. Do not use sensitive or operational data.

The Pages workflow publishes the contents of site/ on changes to main. The hosted Python Worker has a [separate deployment](12-hosted-rooms.md). The following database notes apply to the local FastAPI host. Back up an existing exercise database before updating the service. Older code cannot read new compressed history. Deploy the room frontend and API together. See [migration and API details](10-shared-exercises.md).

## Checks

Run the spec validator, the copy drift check and the Python suite using the repository setup. The command `node --test tests/*.mjs` runs all JavaScript checks. The browser job uses Chromium. Tests cover synthetic software behavior. Operator workload, field performance, external interoperability and production capacity require separate evaluation.

