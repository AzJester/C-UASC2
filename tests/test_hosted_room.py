"""Run the hosted dispatcher + SQL translation against SQLite in-process."""
import sqlite3

import pytest

from services.exercise_service.edge_api import dispatch
from services.exercise_service.edge_db import RoomDatabase, RoomStore, SCHEMA
from services.exercise_service.store import ExerciseError


class SQLite:
    def __init__(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        for statement in SCHEMA:
            self.db.execute(statement)

    def exec(self, sql, *args):
        self.rows = [dict(row) for row in self.db.execute(sql, args)]
        return self

    def toArray(self):
        return self

    def to_py(self):
        return self.rows


@pytest.fixture
def room():
    sql = SQLite()

    def call(path, data=None, key=""):
        with sql.db:
            url, _, query = path.partition("?")
            store = RoomStore(RoomDatabase(sql))
            return dispatch(store, "GET" if data is None else "POST", url, query, data, key)[0]

    yield call
    sql.db.close()


def test_room_snapshot_and_replay(room):
    lead = room("/rooms", {"name": "Synthetic", "participantName": "A"})["token"]
    invitation = room("/invitations", {"name": "B", "role": "reviewer"}, lead)["inviteToken"]
    peer = room("/join", {}, invitation)
    key = peer["token"]
    with pytest.raises(ExerciseError, match="already used"):
        room("/join", {}, invitation)
    assert room("/live", key=key) is None
    before = room("/state", key=lead)
    report = room("/scenario/advance", {}, lead)["result"]["report"]
    delta = room("/state?after=" + str(before["latestSeq"]), key=key)
    assert delta["changes"]["reports"][0]["id"] == report["id"]
    request = room("/requests", {"summary": "Compare", "reportId": report["id"],
                   "reportVersion": 1, "assigneeId": peer["participant"]["id"]}, lead)["result"]["id"]
    room(f"/requests/{request}/ack", {"reportVersion": 1}, key)
    room(f"/reports/{report['id']}/revisions", {"expectedVersion": 1, "text": "Changed",
                                               "reason": "Later evidence"}, lead)
    with pytest.raises(ExerciseError, match="changed"):
        room(f"/requests/{request}/resolve", {"reportVersion": 1, "reason": "Stale"}, key)
    room(f"/requests/{request}/ack", {"reportVersion": 2}, key)
    room(f"/requests/{request}/resolve", {"reportVersion": 2, "reason": "Reviewed"}, key)
    assert room("/replay?through=" + str(delta["latestSeq"]), key=lead)["reports"][0]["version"] == 1
    handover = room("/handover", {"note": "Review", "toParticipantId": peer["participant"]["id"]}, lead)
    room("/handover/" + handover["result"]["id"] + "/accept", {}, key)
    room("/clock", {"action": "end"}, key)
    assert room("/export", key=lead)["events"] == room("/export", key=key)["events"]
    with pytest.raises(ExerciseError, match="read-only"):
        room("/scenario/advance", {}, key)


def test_observer_and_isolation(room):
    lead = room("/rooms", {"name": "Synthetic", "participantName": "A"})["token"]
    invitation = room("/invitations", {"name": "B", "role": "observer"}, lead)["inviteToken"]
    guest = room("/join", {}, invitation)["token"]
    with pytest.raises(ExerciseError, match="role"):
        room("/clock", {"action": "start"}, guest)
    with pytest.raises(ExerciseError, match="Unknown"):
        room("/tak/send", {}, lead)
    with pytest.raises(ExerciseError, match="session"):
        room("/state", key="absent")
    with pytest.raises(ExerciseError, match="sequence"):
        room("/events?after=-1", key=lead)
    with pytest.raises(ExerciseError, match="Invalid selection"):
        room("/invitations", {"name": "P", "role": "admin"}, lead)
    assert room("/state", key=guest)["capacity"]["eventsUsed"] == 3
