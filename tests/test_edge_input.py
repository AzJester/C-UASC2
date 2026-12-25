"""Keep the public Python Worker's JSON contract aligned with the local API."""
from copy import deepcopy

import pytest
from pydantic import ValidationError

from services.exercise_service import app
from services.exercise_service.edge_input import validate

REPORT = {"title": " Exercise report ", "source": " Desk A ", "text": "  First line\nSecond line "}
REVIEW = {"reportVersion": 2, "reportId": "r1", "assigneeId": "p2", "summary": " Verify revision "}


@pytest.mark.parametrize(("model", "data"), [
    ("NewRoom", {"name": "  Sample  ", "participantName": "  Participant "}),
    ("Invitation", {"name": " Dana ", "role": "reviewer"}),
    ("Join", {"inviteToken": " " + "a" * 20 + " "}),
    ("TextAttachment", {"name": " note.txt ", "content": "é" * 25_000}),
    ("Report", REPORT),
    ("Report", {**REPORT, "observedAt": "2026-04-17T15:17Z", "lat": 0, "lon": -180,
                "attachment": {"name": " text.txt ", "content": " line 1\r\nline 2 "}}),
    ("Report", {**REPORT, "observedAt": "2026-04-17T15:17:00.123+00:00",
                "lat": 89.45, "lon": 180.0, "attachment": None}),
    ("Revision", {"expectedVersion": 1, "text": " Updated ", "reason": " New account "}),
    ("Revision", {"expectedVersion": 9, "text": "Revised", "reason": "Correction",
                  "observedAt": "2026-04-17T16:00:00.005-07:00", "source": None}),
    ("ReportVersion", {"reportVersion": 200}),
    ("ReviewRequest", REVIEW),
    ("ReviewRequest", {**REVIEW, "dueAt": "2026-04-17T17:09:03+05:30"}),
    ("Resolution", {"reportVersion": 1, "reason": " Reviewed "}),
    ("Handover", {"toParticipantId": " p2 ", "note": " Awaiting confirmation "}),
    ("Clock", {"action": "resume"}),
    ("Empty", {}),
])
def test_browser_payload_matches_local_model(model, data):
    before = deepcopy(data)
    result = validate(model, data)
    assert result == getattr(app, model).model_validate(data).model_dump(mode="json")
    assert before == data


@pytest.mark.parametrize(("model", "data"), [
    ("NewRoom", {"name": "\t  ", "participantName": "name"}),
    ("NewRoom", {"name": "Trial", "participantName": "x" * 81}),
    ("Invitation", {"name": "A", "role": "admin"}),
    ("Join", {"inviteToken": "private"}),
    ("Join", {"inviteToken": "a" * 257}),
    ("TextAttachment", {"name": "../note", "content": "summary"}),
    ("TextAttachment", {"name": "a.txt", "content": "é" * 25_001}),
    ("Report", {**REPORT, "attachment": {"name": "a.txt", "content": "a", "extra": 2}}),
    ("Report", {**REPORT, "attachment": "private"}),
    ("Report", {**REPORT, "text": "private\x00line"}),
    ("Report", {**REPORT, "lat": 0}),
    ("Report", {**REPORT, "lat": 90.1, "lon": 0}),
    ("Report", {**REPORT, "lat": float("nan"), "lon": 0}),
    ("Report", {**REPORT, "lat": 0, "lon": float("inf")}),
    ("Report", {**REPORT, "observedAt": "2026-02-29T02:12:04Z"}),
    ("Report", {**REPORT, "observedAt": "2026-04-17T05:00:00"}),
    ("Revision", {"expectedVersion": 201, "reason": "reason", "text": "text"}),
    ("Revision", {"expectedVersion": 1, "reason": "x" * 2_001, "text": "text"}),
    ("ReportVersion", {"reportVersion": 0}),
    ("ReviewRequest", {**REVIEW, "dueAt": "private"}),
    ("Resolution", {"reason": "review"}),
    ("Handover", {"toParticipantId": "abc", "note": None}),
    ("Clock", {"action": "start "}),
    ("Empty", {"private": "unexpected"}),
    ("Empty", []),
])
def test_rejects_invalid_inputs_without_echoing_values(model, data):
    with pytest.raises(ValidationError):
        getattr(app, model).model_validate(data)
    with pytest.raises(ValueError) as exc:
        validate(model, data)
    assert "private" not in str(exc.value)


@pytest.mark.parametrize(("model", "data"), [
    ("ReportVersion", {"reportVersion": True}),
    ("ReportVersion", {"reportVersion": "1"}),
    ("Report", {**REPORT, "lat": False, "lon": 1}),
    ("Report", {**REPORT, "lat": 0, "lon": "7"}),
    ("Report", {**REPORT, "observedAt": 0}),
    ("TakSend", {}),
    ("Unknown", {}),
])
def test_edge_only_accepts_declared_browser_types_and_models(model, data):
    with pytest.raises(ValueError):
        validate(model, data)
