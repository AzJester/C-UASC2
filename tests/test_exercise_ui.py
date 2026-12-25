"""Browser checks for the shared fictional evidence-review workspace.

Runs in the existing Chromium CI job. These tests exercise human coordination,
persistence and map presentation, not weapon or sensing performance.
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
from urllib.request import urlopen

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import expect
ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(scope="module")
def browser():
    from playwright.sync_api import sync_playwright

    with sync_playwright() as pw:
        try:
            instance = pw.chromium.launch(executable_path=os.environ.get("COP_SMOKE_CHROMIUM") or None)
        except Exception as exc:
            pytest.skip(f"Chromium unavailable: {exc}")
        yield instance
        instance.close()


@pytest.fixture
def service(tmp_path):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = os.environ.copy()
    for key in ("EXERCISE_SETUP_TOKEN", "EXERCISE_TAK_CONFIG"):
        env.pop(key, None)
    env["EXERCISE_ALLOWED_HOSTS"] = "127.0.0.1,localhost,testserver"
    output = (tmp_path / "service.log").open("w", encoding="utf-8")
    process = subprocess.Popen(
        [sys.executable, str(ROOT / "scripts/run_exercise.py"), "--port", str(port),
         "--db", str(tmp_path / "exercise.sqlite3")],
        cwd=ROOT, env=env, stdout=output, stderr=subprocess.STDOUT,
    )
    base = f"http://127.0.0.1:{port}"
    try:
        for _ in range(100):
            try:
                with urlopen(base + "/api/exercise/health", timeout=0.3) as response:
                    if response.status == 200:
                        break
            except OSError:
                if process.poll() is not None:
                    pytest.fail("Exercise service failed to start")
                time.sleep(0.1)
        else:
            pytest.fail("Exercise service did not become ready")
        yield base
    finally:
        process.terminate()
        process.wait(timeout=10)
        output.close()


@pytest.fixture
def page(browser, service):
    context = browser.new_context(viewport={"width": 1280, "height": 720})
    context.route("https://server.arcgisonline.com/**", lambda route: route.abort())
    pg = context.new_page()
    errors = []
    pg.on("pageerror", lambda error: errors.append(str(error)))
    pg.goto(service + "/exercise.html")
    yield pg
    context.close()
    assert not errors


def create_room(page):
    page.click("#sessionButton")
    page.fill("#createRoomName", "Shared evidence proof")
    page.fill("#createParticipantName", "Morgan")
    page.click("#dialogSubmitButton")
    expect(page.locator("#participantName")).to_have_text("Morgan")


def invite_participant(page, name="Alex", role="reviewer"):
    page.click("#inviteButton")
    page.fill("#inviteName", name)
    page.select_option("#inviteRole", role)
    page.click("#dialogSubmitButton")
    page.locator("#joinLink").wait_for(state="visible")
    link = page.input_value("#joinLink")
    page.keyboard.press("Escape")
    return link


def add_report(page):
    page.click("#newReportButton")
    page.fill("#reportTitle", "Training observation")
    page.fill("#reportSource", "Exercise observer A")
    page.fill("#reportText", "A fictional observation requiring a second review.")
    page.click("#dialogSubmitButton")
    page.locator(".report-item").filter(has_text="Training observation").click()


def test_shared_report_acknowledgment_resolution_and_refresh(page, service):
    create_room(page)
    link = invite_participant(page)
    reviewer = page.context.new_page()
    reviewer.goto(link)
    reviewer.get_by_role("button", name="Join exercise", exact=True).click()
    expect(reviewer.locator("#participantName")).to_have_text("Alex")
    assert "invite=" not in reviewer.url
    add_report(page)
    reviewer.locator(".report-item").filter(has_text="Training observation").wait_for()
    page.click("#requestReviewButton")
    value = page.locator("#requestAssignee option").filter(has_text="Alex").first.get_attribute("value")
    page.select_option("#requestAssignee", value)
    page.fill("#requestSummary", "Please review the original observation.")
    page.click("#dialogSubmitButton")
    reviewer.locator('[data-request-action="ack"]').first.click()
    reviewer.locator('[data-request-action="resolve"]').first.click()
    reviewer.fill("#resolutionReason", "Reviewed; the evidence is insufficient for a firm identification.")
    reviewer.click("#dialogSubmitButton")
    expect(page.locator("#requestList")).to_contain_text("RESOLVED")
    page.reload()
    expect(page.locator("#participantName")).to_have_text("Morgan")
    assert "Training observation" in page.locator("#reportList").inner_text()
    assert "resolved" in page.locator("#requestList").inner_text().lower()
    reviewer.close()


def test_corrections_preserve_history_and_export_has_no_credentials(page, tmp_path):
    create_room(page)
    add_report(page)
    page.click("#reviseReportButton")
    page.fill("#revisionText", "Corrected report after human clarification.")
    page.fill("#revisionReason", "The source corrected its initial description.")
    page.click("#dialogSubmitButton")
    with page.expect_download() as download:
        page.click("#exportButton")
    path = tmp_path / "record.json"
    download.value.save_as(path)
    record = json.loads(path.read_text())
    text = json.dumps(record)
    assert "Corrected report after human clarification." in text
    assert "A fictional observation requiring a second review." in text
    assert "The source corrected its initial description." in text
    for forbidden in ('"tokenHash"', '"inviteToken"', '"sessionToken"', '"privateKey"'):
        assert forbidden not in text


def test_observer_cannot_mutate_and_dialog_focus_survives_poll(page):
    create_room(page)
    link = invite_participant(page, "Taylor", "observer")
    observer = page.context.new_page()
    observer.goto(link)
    observer.get_by_role("button", name="Join exercise", exact=True).click()
    expect(observer.locator("#participantName")).to_have_text("Taylor")
    assert observer.locator("#newReportButton").is_disabled()
    assert observer.locator("#inviteButton").is_disabled()
    assert observer.locator("#clockButton").is_disabled()
    page.click("#newReportButton")
    with page.expect_response("**/api/exercise/state?after=*"):
        page.fill("#reportText", "Draft remains while the shared state refreshes.")
    assert page.input_value("#reportText") == "Draft remains while the shared state refreshes."
    assert page.evaluate("document.activeElement.id") == "reportText"
    page.keyboard.press("Escape")
    assert page.evaluate("document.activeElement.id") == "newReportButton"
    observer.close()


@pytest.mark.parametrize("width,height", [(1280, 720), (1920, 1080)])
def test_desktop_layout_and_terrain_default(page, width, height):
    page.set_viewport_size({"width": width, "height": height})
    create_room(page)
    add_report(page)
    assert page.input_value("#basemapSelect") == "imagery"
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")
    assert page.evaluate("document.documentElement.scrollHeight <= window.innerHeight + 1")
    for selector in ("#sessionButton", "#newReportButton", "#replayButton", "#takDetailsButton"):
        box = page.locator(selector).bounding_box()
        assert box and box["y"] >= 0 and box["y"] + box["height"] <= height


def test_cop_entry_opens_shared_workspace(page, service):
    page.goto(service + "/index.html?basemap=tac&debug=1")
    original = page.url
    with page.context.expect_page() as opened:
        page.click("#btnExerciseRoom")
    room = opened.value
    room.wait_for_url("**/exercise.html")
    expect(room.locator("#exerciseApp")).to_be_visible()
    assert page.url == original
    room.close()


def test_room_revision_conflict_and_reacknowledgment(page):
    create_room(page)
    add_report(page)
    expect(page.locator("#capacityNotice")).to_contain_text("Closure reserved")
    page.click("#requestReviewButton")
    page.fill("#requestSummary", "Check the training report")
    page.click("#dialogSubmitButton")
    page.click('[data-request-action="ack"]')
    expect(page.locator("#requestList")).to_contain_text("Acknowledged rev 1")
    page.click('[data-request-action="resolve"]')
    page.fill("#resolutionReason", "Old rationale")
    page.click("#dialogCancelButton")
    page.click("#reviseReportButton")
    page.fill("#revisionText", "Withdrawn by the source")
    page.fill("#revisionReason", "Source correction")
    page.click("#dialogSubmitButton")
    expect(page.locator('[data-request-action="resolve"]')).to_be_disabled()
    page.get_by_role("button", name="Compare revisions").click()
    expect(page.locator(".revision-compare")).to_have_count(2)
    expect(page.locator("#dialogBody")).to_contain_text("Withdrawn by the source")
    page.click("#dialogSubmitButton")
    page.click('[data-request-action="resolve"]')
    expect(page.locator("#resolutionReason")).to_have_value("")
    expect(page.locator("#dialogBody")).to_contain_text("Unsaved draft for revision 1")
    page.click("#reuseDraft")
    expect(page.locator("#resolutionReason")).to_have_value("Old rationale")
    page.fill("#resolutionReason", "The corrected account is withdrawn")
    page.click("#dialogSubmitButton")
    expect(page.locator("#requestList")).to_contain_text("Outcome on rev 2")


def test_room_owner_can_withdraw_an_unanswered_offer(page):
    create_room(page)
    reviewer = page.context.new_page()
    reviewer.goto(invite_participant(page))
    reviewer.get_by_role("button", name="Join exercise", exact=True).click()
    expect(reviewer.locator("#participantName")).to_have_text("Alex")
    expect(page.locator("#activeParticipantCount")).to_have_text("2")
    page.click("#handoverButton")
    page.fill("#handoverNote", "Review outstanding requests")
    page.click("#dialogSubmitButton")
    expect(reviewer.locator('[data-handover-action="decline"]')).to_be_visible()
    page.click('[data-handover-action="withdraw"]')
    expect(reviewer.locator("#handoverNotice")).to_be_empty()
    expect(page.locator("#handoverButton")).to_be_enabled()
    expect(page.locator("#participantRole")).to_have_text("controller")
    reviewer.close()


def test_hosted_room_live_voice_and_fallback(browser):
    """Intercept the hosted origins. No external requests or real room credentials."""
    from urllib.parse import parse_qs, urlsplit

    origin = "https://cuas.insightfuldefense.com"
    host = "cuas-c2-exercise.shane0372.workers.dev"
    with browser.new_context(viewport={"width": 1280, "height": 720}) as context:
        page = context.new_page()
        errors, sockets, events, requests = [], [], [], []
        person = {"id": "member1", "role": "reviewer", "name": "Training reviewer"}
        room = {"id": "room1", "name": "Two desks", "status": "running",
                "createdAt": "2026-04-01T00:00:00Z", "scenarioStep": -1}
        now = "2026-04-01T00:01:00Z"
        session = {"participant": person, "token": "fixture.token", "roomId": room["id"]}

        def event(kind, when=now):
            events.append({"seq": len(events) + 1, "type": kind, "at": when})

        def serve(route):
            parsed = urlsplit(route.request.url)
            if parsed.hostname == urlsplit(origin).hostname and parsed.path in (
                "/exercise.html", "/exercise.js", "/exercise.css"
            ):
                return route.fulfill(path=ROOT / "site" / parsed.path[1:])
            if parsed.hostname != host or not parsed.path.startswith("/api/exercise/"):
                return route.abort()
            path = parsed.path.rsplit("/", 1)[-1]
            requests.append(path)
            headers = {"Access-Control-Allow-Origin": origin,
                       "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
                       "Access-Control-Allow-Headers": "authorization,content-type"}
            if route.request.method == "OPTIONS":
                return route.fulfill(status=204, headers=headers)
            if path == "health":
                payload = {"service": "exercise", "hosted": True, "realtime": "websocket", "canCreate": True}
            elif path == "join":
                payload = session
            elif path == "state":
                after = int(parse_qs(parsed.query).get("after", ["0"])[0])
                payload = {"participant": person, "room": room, "latestSeq": len(events),
                           "capacity": {"eventsUsed": len(events), "eventsRemaining": 50, "bytesRemaining": 1000},
                           "events": events[after:], "serverTime": now}
                if after:
                    payload.update(after=after, changes={})
                else:
                    payload.update(participants=[person], reports=[], requests=[], handovers=[])
            else:
                return route.abort()
            route.fulfill(headers=headers, json=payload)

        def mock_socket(ws):
            sockets.append(ws)
            ws.send("ready")

        context.route("**/*", serve)
        page.route_web_socket("**/api/exercise/live", mock_socket)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.add_init_script("""
          window.cues = [];
          window.Audio = class {
            paused = true;
            play() { window.cues.push(this.src); this.paused = false; window.playing = this; }
            pause() { this.paused = true; }
          };
        """)
        event("participant.joined")
        page.goto(origin + "/exercise.html#invite=synthetic-invitation-only")
        expect(page.locator("#dialogSubmitButton")).to_have_text("Join exercise")
        assert "join" not in requests and "#" not in page.url
        assert page.title() == "C-UAS C2"
        page.click("#dialogSubmitButton")
        expect(page.locator("#connectionAge")).to_contain_text("Live ·")
        expect(page.locator("#takPanel")).to_be_hidden()
        assert sockets[0].url == f"wss://{host}/api/exercise/live"
        assert "cuas-v1" in sockets[0].protocols
        assert "session.fixture.token" in sockets[0].protocols
        assert page.evaluate("window.cues") == []
        page.click("#voiceButton")
        assert page.evaluate("window.cues") == ["./audio/ready.mp3"]
        event("request.created")
        sockets[0].send("changed")
        expect(page.locator("#eventCount")).to_have_text("2")
        assert page.evaluate("window.cues.length") == 1  # no overlap
        page.evaluate("window.playing.pause()")
        event("clock.pause", room["createdAt"])
        sockets[0].send("changed")
        expect(page.locator("#eventCount")).to_have_text("3")
        assert page.evaluate("window.cues.length") == 1  # old event
        event("request.resolved")
        sockets[0].send("changed")
        expect(page.locator("#eventCount")).to_have_text("4")
        assert page.evaluate("window.cues") == ["./audio/ready.mp3", "./audio/resolved.mp3"]
        page.click("#voiceButton")
        assert page.evaluate("window.playing.paused")
        event("clock.end")
        sockets[0].close()
        expect(page.locator("#connectionAge")).to_contain_text("Polling ·")
        expect(page.locator("#eventCount")).to_have_text("5")
        assert page.evaluate("window.cues.length") == 2
        expect(page.locator("#connectionAge")).to_contain_text("Live ·")
        assert len(sockets) == 2 and not errors
