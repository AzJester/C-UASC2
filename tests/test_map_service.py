"""Room-wide display fixtures. No real tracks or command interfaces."""
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
import json
import math
import sqlite3
import threading

import pytest

from services.exercise_service import store as records
from services.exercise_service.app import API
from services.exercise_service.store import ExerciseError
from test_exercise_service import client, headers, participant, post, room, state  # noqa: F401
from test_hosted_room import room as hosted  # noqa: F401


def change(client, owner, action, revision, value=None):
    data = {"action": action, "expectedRevision": revision}
    if value is not None:
        data["value"] = value
    response = post(client, owner, "/map", data)
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["event"]["type"] == "map." + action
    assert result["result"]["revision"] == revision + 1
    return result["result"]


def test_shared_map_generations_and_recovery(client):
    owner = room(client)
    watcher = participant(client, owner, "Pat", "observer")
    other = room(client)
    before = state(client, watcher)
    original = before["room"]["map"]
    assert original["scenario"] == "washington" and original["revision"] == 1
    assert len(original["tracks"]) == 9
    assert {track["identity"] for track in original["tracks"]} == {"NEUTRAL", "FRIEND", "SUSPECT", "UNKNOWN"}
    first = change(client, owner, "scenario", 1, "guam")
    assert not {t["id"] for t in first["tracks"]} & {t["id"] for t in original["tracks"]}
    assert len(first["alerts"]) == 1 and first["generation"] == 2
    midway = state(client, watcher)["latestSeq"]
    change(client, owner, "weather", 2, "RAIN")
    change(client, owner, "daylight", 3, "NIGHT")
    more = change(client, owner, "add", 4)
    assert more["tracks"][:9] == first["tracks"] and len(more["tracks"]) == 12
    assert more["weather"] == "RAIN" and more["daylight"] == "NIGHT"
    cursor = before["latestSeq"]
    delta = client.get(f"{API}/state?after={cursor}", headers=headers(watcher)).json()
    assert delta["room"]["map"] == more
    assert [e["type"] for e in delta["events"]] == ["map.scenario", "map.weather", "map.daylight", "map.add"]
    late = participant(client, owner, "Jo")
    assert state(client, late)["room"]["map"] == more
    assert state(client, other)["room"]["map"]["revision"] == 1
    replay = client.get(f"{API}/replay?through={midway}", headers=headers(watcher)).json()
    assert replay["room"]["map"] == first
    renewed = change(client, owner, "reset", 5)
    assert renewed["generation"] == 3 and renewed["scenario"] == "guam"
    assert renewed["tracks"] != first["tracks"] and len(renewed["alerts"]) == 1
    record = client.get(f"{API}/export", headers=headers(late)).json()
    assert record["room"]["map"] == renewed


def test_hold_restore_and_room_clock(client, monkeypatch):
    now = records.utcnow().replace(microsecond=0)
    monkeypatch.setattr(records, "utcnow", lambda: now)
    owner = room(client)
    post(client, owner, "/clock", {"action": "start"})
    now += timedelta(seconds=10)
    held = change(client, owner, "hold", 1)
    assert held["heldAtSeconds"] == 10 and held["feedHeld"]
    assert held["alerts"][0]["severity"] == "critical"
    assert post(client, owner, "/map", {"action": "add", "expectedRevision": 2}).status_code == 409
    now += timedelta(seconds=25)
    post(client, owner, "/clock", {"action": "pause"})
    now += timedelta(seconds=55)
    paused = state(client, owner)["room"]
    assert paused["map"] == held and paused["elapsedSeconds"] == 35
    restored = change(client, owner, "restore", 2)
    assert restored["heldAtSeconds"] is None and not restored["feedHeld"]
    assert restored["tracks"] == held["tracks"]
    assert paused["elapsedSeconds"] - restored["epochSeconds"] == held["heldAtSeconds"] - held["epochSeconds"]
    post(client, owner, "/clock", {"action": "resume"})
    now += timedelta(seconds=6)
    current = state(client, owner)["room"]
    assert current["elapsedSeconds"] - current["map"]["epochSeconds"] == 16
    assert current["map"]["revision"] == 3
    post(client, owner, "/clock", {"action": "end"})
    ended = state(client, owner)
    now += timedelta(seconds=33)
    assert post(client, owner, "/map", {"action": "reset", "expectedRevision": 3}).status_code == 409
    assert state(client, owner)["room"] == ended["room"]


def test_roles_alert_ack_and_handover(client):
    owner = room(client)
    reviewer = participant(client, owner)
    watcher = participant(client, owner, "Pat", "observer")
    for unauthorized in (reviewer, watcher):
        assert post(client, unauthorized, "/map", {"action": "add", "expectedRevision": 1}).status_code == 403
    first = change(client, owner, "alert", 1)["alerts"][0]
    assert post(client, owner, "/scenario/advance").status_code == 200
    assert post(client, owner, "/scenario/advance").status_code == 200
    old_ack = {"action": "ack", "value": first["id"], "expectedRevision": 2}
    assert post(client, owner, "/map", old_ack).status_code == 409
    current = state(client, watcher)["room"]["map"]
    assert current["revision"] == 3 and len(current["alerts"]) == 2
    offer = post(client, owner, "/handover", {"toParticipantId": reviewer["participant"]["id"], "note": "Continue"})
    assert post(client, reviewer, "/handover/" + offer.json()["result"]["id"] + "/accept").status_code == 200
    assert state(client, reviewer)["room"]["map"] == current
    assert post(client, owner, "/map", {**old_ack, "expectedRevision": 3}).status_code == 403
    edited = change(client, reviewer, "ack", 3, first["id"])
    assert edited["alerts"] == current["alerts"][1:]
    assert state(client, watcher)["room"]["map"] == edited
    assert post(client, reviewer, "/map", {**old_ack, "expectedRevision": 4}).status_code == 409


def test_stale_command_race(client):
    lead = room(client)
    store = client.app.state.exercise_store
    auth = store.authenticate(lead["token"])
    gate = threading.Barrier(2)

    def submit(action):
        gate.wait(timeout=5)
        try:
            return store.update_map(auth, {"action": action, "expectedRevision": 1})["result"]["revision"]
        except ExerciseError as exc:
            return exc.status

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(submit, ["reset", "add"])) == [2, 409]
    current = state(client, lead)
    assert current["room"]["map"]["revision"] == 2
    assert len(current["events"]) == 2


@pytest.mark.parametrize("bad", [
    {"action": "alert", "expectedRevision": True}, {"action": "hold", "expectedRevision": "1"},
    {"action": "add", "expectedRevision": 1, "tracks": []},
    {"action": "reset", "expectedRevision": 1, "value": None},
    {"action": "scenario", "expectedRevision": 1, "value": "nowhere"},
    {"action": "ack", "expectedRevision": 1, "value": ["id"]},
    {"action": "daylight", "expectedRevision": 1}, {"action": "weather", "expectedRevision": 1, "value": "AUTO"},
    {"action": "unknown", "expectedRevision": 1}, {"action": [], "expectedRevision": 1},
])
def test_reject_invalid_changes(client, hosted, bad):
    lead = room(client)
    assert post(client, lead, "/map", bad).status_code == 422
    key = hosted("/rooms", {"name": "Edge", "participantName": "A"})["token"]
    with pytest.raises(ExerciseError) as error:
        hosted("/map", bad, key)
    assert error.value.status == 422
    assert hosted("/state", key=key)["room"]["map"]["revision"] == 1


def test_bound_display_and_ledger(hosted):
    owner = hosted("/rooms", {"name": "Hosted test", "participantName": "Controller"})["token"]
    for revision in range(1, 18):
        changed = hosted("/map", {"action": "add", "expectedRevision": revision}, owner)
    tracks = changed["result"]["tracks"]
    assert len(tracks) == len({t["id"] for t in tracks}) == 60
    for track in tracks:
        for axis in "xy":
            radius = track["r" + axis]
            assert radius > 0 and abs(track[axis]) + radius <= 0.8
        assert 0 <= track["phase"] <= math.tau and track["period"] > 0
    with pytest.raises(ExerciseError, match="60 tracks"):
        hosted("/map", {"action": "add", "expectedRevision": 18}, owner)
    for revision in range(18, 42):
        hosted("/map", {"action": "alert", "expectedRevision": revision}, owner)
    with pytest.raises(ExerciseError, match="Acknowledge"):
        hosted("/map", {"action": "alert", "expectedRevision": 42}, owner)
    hosted("/map", {"action": "hold", "expectedRevision": 42}, owner)
    for _ in range(6):
        hosted("/scenario/advance", {}, owner)
    hosted("/clock", {"action": "end"}, owner)
    export = hosted("/export", key=owner)
    assert len(export["room"]["map"]["alerts"]) == 28
    assert export["room"]["status"] == "ended"
    history = hosted("/replay?through=31", key=owner)
    assert history["room"]["map"]["tracks"] == tracks
    assert history["room"]["map"]["revision"] == 31


def test_open_legacy_room_lazy_upgrade(client):
    owner = room(client)
    with sqlite3.connect(client.app.state.exercise_store.db_path) as db:
        snapshot = json.loads(db.execute("SELECT state FROM rooms").fetchone()[0])
        del snapshot["room"]["map"]
        db.execute("UPDATE rooms SET state=?", (json.dumps(snapshot),))
    current = state(client, owner)
    assert len(current["events"]) == 1 and current["room"]["map"]["revision"] == 1
    assert state(client, owner)["room"]["map"] == current["room"]["map"]
    assert change(client, owner, "weather", 1, "WIND")["tracks"] == current["room"]["map"]["tracks"]
