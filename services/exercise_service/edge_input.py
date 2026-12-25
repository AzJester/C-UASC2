"""Validate exercise JSON on Python Workers without importing the ASGI stack.

The browser sends typed JSON numbers and offset-aware ISO timestamps. Do not
coerce strings or booleans to numbers. Keep the clean output in sync with
app.py's request models and never reflect request data in validation errors.
"""
from __future__ import annotations

import re
from datetime import datetime


def _text(limit, minimum=1):
    def clean(value):
        if not isinstance(value, str):
            raise ValueError("Expected a text field")
        value = value.strip()
        if not minimum <= len(value) <= limit:
            raise ValueError("Text field is empty or outside its length limit")
        if _INVALID_TEXT.search(value):
            raise ValueError("Invalid characters in text field")
        return value

    return clean


_INVALID_TEXT = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff]")
_ISO = re.compile(
    r"[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt ][0-9]{2}:[0-9]{2}"
    r"(?::[0-9]{2}(?:[.,][0-9]+)?)?(?:[Zz]|[+-][0-9]{2}:?[0-5][0-9])"
)


def _timestamp(value):
    if isinstance(value, str) and _ISO.fullmatch(value):
        try:
            dt = datetime.fromisoformat(value.replace("z", "Z"))
            return dt.isoformat().replace("+00:00", "Z")
        except ValueError:
            pass
    raise ValueError("Enter a valid date and time with a UTC offset")


def _choice(*choices):
    def clean(value):
        if value not in choices:
            raise ValueError("Invalid selection")
        return value

    return clean


def _version(value):
    if type(value) is not int or not 1 <= value <= 200:
        raise ValueError("A report version from 1 through 200 is required")
    return value


def _coordinate(limit):
    def clean(value):
        if type(value) not in (int, float) or not -limit <= value <= limit:
            raise ValueError("Invalid training coordinates")
        return float(value)

    return clean


# Each schema pairs required validators with fields that default to null.
_SCHEMAS = {
    "NewRoom": ({"name": _text(120), "participantName": _text(80)}, {}),
    "Invitation": ({"name": _text(80), "role": _choice("controller", "reviewer", "observer")}, {}),
    "Join": ({"inviteToken": _text(256, 20)}, {}),
    "TextAttachment": ({"name": _text(120), "content": _text(50_000)}, {}),
    "Report": (
        {"title": _text(160), "text": _text(10_000), "source": _text(160)},
        {"observedAt": _timestamp, "lat": _coordinate(90), "lon": _coordinate(180),
         "attachment": lambda data: validate("TextAttachment", data)},
    ),
    "Revision": (
        {"expectedVersion": _version, "text": _text(10_000), "reason": _text(2_000)},
        {"source": _text(160), "observedAt": _timestamp},
    ),
    "ReportVersion": ({"reportVersion": _version}, {}),
    "ReviewRequest": (
        {"reportVersion": _version, "reportId": _text(80), "assigneeId": _text(80), "summary": _text(2_000)},
        {"dueAt": _timestamp},
    ),
    "Resolution": ({"reportVersion": _version, "reason": _text(2_000)}, {}),
    "Handover": ({"toParticipantId": _text(80), "note": _text(2_000)}, {}),
    "Clock": ({"action": _choice("start", "pause", "resume", "end")}, {}),
    "Empty": ({}, {}),
}


def validate(model: str, data: dict) -> dict:
    """Return the cleaned request body, raising ValueError for invalid JSON fields."""
    if not isinstance(model, str) or model not in _SCHEMAS or not isinstance(data, dict):
        raise ValueError("Invalid exercise request")
    required, optional = _SCHEMAS[model]
    if required.keys() - data.keys() or data.keys() - required.keys() - optional.keys():
        raise ValueError("Missing or unexpected exercise fields")
    clean = {name: check(data[name]) for name, check in required.items()}
    for name, check in optional.items():
        value = data.get(name)
        clean[name] = None if value is None else check(value)
    if model == "Report" and (clean["lat"] is None) != (clean["lon"] is None):
        raise ValueError("Supply both latitude and longitude or omit both")
    if model == "TextAttachment":
        if clean["name"] in {".", ".."} or any(c in clean["name"] for c in '/\\:<>|?*'):
            raise ValueError("Use an attachment name without a path")
        if len(clean["content"].encode("utf-8")) > 50_000:
            raise ValueError("Text attachments are limited to 50 KB")
    return clean
