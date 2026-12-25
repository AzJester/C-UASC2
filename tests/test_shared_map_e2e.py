"""Multiplayer training map regression using three independent browsers.

Run locally by default. Setting C_UAS_ROOM_URL on an authorized deployment
creates and ends a synthetic exercise there and requires WebSocket delivery.
Do not enable browser trace logs, which could retain invitation fragments.
"""
from contextlib import ExitStack
from urllib.parse import urlsplit

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import expect

from test_exercise_ui import browser, invite_participant, service  # noqa: F401
from test_shared_exercise_e2e import (
    SYNC_MS, changed_push, create_room, export_record, room_url,  # noqa: F401
)

ROWS = "#simTracks [data-track-id]"


def join(lead, other, url, role):
    # Do not expose credentials in assertion diffs or Playwright call logs.
    try:
        link = invite_participant(lead, f"Training {role}", role)
        if not link.startswith(url + "#invite="):
            raise ValueError
        other.goto(link, wait_until="domcontentloaded")
        join_button = other.get_by_role("button", name="Join exercise", exact=True)
        join_button.wait_for(state="visible")
        if urlsplit(other.url).fragment:
            raise ValueError
        join_button.click()
    except Exception:
        pytest.fail("Named invitation or join confirmation failed", pytrace=False)
    finally:
        link = None
    expect(other.locator("#exerciseDialog")).to_be_hidden(timeout=SYNC_MS)
    expect(other.locator("#participantRole")).to_have_text(role, timeout=SYNC_MS)
    expect(other.locator("#simScenario")).to_be_disabled(timeout=SYNC_MS)
    expect(other.locator("#simAck")).to_be_disabled(timeout=SYNC_MS)


def panel(page):
    return page.locator("#simPanel")


def check_frame(page):
    # Check the original COP renderer as well as the parent room controls.
    canvas = page.frame_locator("#simFrame").locator("#plot")
    expect(canvas).to_be_visible(timeout=SYNC_MS)
    for key in ("data-scenario", "data-generation", "data-revision"):
        expect(canvas).to_have_attribute(key, panel(page).get_attribute(key), timeout=SYNC_MS)
    expect(canvas).to_have_attribute("data-tracks", str(page.locator(ROWS).count()), timeout=SYNC_MS)


def check_picture(page, scenario):
    expect(panel(page)).to_be_visible(timeout=SYNC_MS)
    expect(page.locator("#simScenario")).to_have_value(scenario, timeout=SYNC_MS)
    expect(panel(page)).to_have_attribute("data-scenario", scenario, timeout=SYNC_MS)
    expect(page.locator(ROWS).first).to_be_attached(timeout=SYNC_MS)
    check_frame(page)


def positions(page):
    points = page.locator(ROWS).evaluate_all(
        "rows => rows.map(({dataset:d}) => [d.trackId,d.x,d.y])")
    by_id = {key: (int(x), int(y)) for key, x, y in points}
    assert points and len(by_id) == len(points)
    return by_id


def expect_motion(page):
    """The same contact must move without clicks or a page refresh."""
    track_id, (x, y) = next(iter(positions(page).items()))
    page.wait_for_function(
        """([selector, id, x, y]) => {
            const row = [...document.querySelectorAll(selector)]
                .find(row => row.dataset.trackId === id);
            return row && (+row.dataset.x !== x || +row.dataset.y !== y);
        }""", arg=[ROWS, track_id, x, y], timeout=SYNC_MS)


def expect_same_picture(*pages):
    """Compare coordinates only when time is frozen. Drawing can lag the UI."""
    reference = pages[0]
    expected = positions(reference)
    revision = panel(reference).get_attribute("data-revision")
    for page in pages[1:]:
        expect(panel(page)).to_have_attribute("data-revision", revision, timeout=SYNC_MS)
        page.wait_for_function(
            """([selector, expected]) => {
                const rows = [...document.querySelectorAll(selector)];
                return rows.length === Object.keys(expected).length &&
                  rows.every(({dataset:d}) => expected[d.trackId] &&
                    +d.x === expected[d.trackId][0] && +d.y === expected[d.trackId][1]);
            }""", arg=[ROWS, expected], timeout=SYNC_MS)
        assert positions(page) == expected
    return expected


def test_shared_map_sync_across_browsers(browser, room_url):
    errors = []
    with ExitStack() as stack:
        def user(width, height):
            context = browser.new_context(viewport={"width": width, "height": height})
            stack.callback(context.close)
            # Skip external imagery to verify that synchronization is independent of tiles.
            context.route("https://server.arcgisonline.com/**", lambda route: route.abort())
            page = context.new_page()
            page.set_default_timeout(SYNC_MS)
            page.on("pageerror", lambda error: errors.append(type(error).__name__))
            return page

        lead, peer = user(1440, 900), user(1280, 720)
        sockets = None
        if room_url.startswith("https://"):
            sockets = []
            peer.on("websocket", lambda ws: sockets.append(ws)
                    if urlsplit(ws.url).path == "/api/exercise/live" else None)

        create_room(lead, room_url)
        join(lead, peer, room_url, "reviewer")
        for page in (lead, peer):
            check_picture(page, "washington")
        initial = expect_same_picture(lead, peer)

        # A local view change must not alter anyone else's map or the room.
        peer.click("#simExpand")
        peer_map = peer.frame_locator("#simFrame")
        peer_map.locator("#plot").press("=")
        expect(peer_map.locator("#mapZoom")).to_have_text("125%")
        expect(lead.frame_locator("#simFrame").locator("#mapZoom")).to_have_text("100%")
        peer_map.locator("#plot").press("0")
        expect(peer_map.locator("#mapZoom")).to_have_text("100%")
        peer.click("#simExpand")
        peer.click("#simToEvidence")
        expect(peer.locator("#exerciseMap")).to_be_visible()
        expect(panel(lead)).to_be_visible()
        peer.click("#simToMap")
        check_picture(peer, "washington")
        assert expect_same_picture(lead, peer) == initial

        with changed_push(peer, sockets):
            lead.select_option("#simScenario", "guam")
        for page in (lead, peer):
            check_picture(page, "guam")
            expect(panel(page)).to_have_attribute("data-alerts", "1", timeout=SYNC_MS)
        scene = expect_same_picture(lead, peer)
        assert not initial.keys() & scene.keys()
        lead.click("#simAdd")
        for page in (lead, peer):
            expect(page.locator(ROWS)).to_have_count(len(scene) + 3, timeout=SYNC_MS)
        assert scene.keys() < expect_same_picture(lead, peer).keys()

        lead.click("#clockButton")
        expect(peer.locator("#roomStatus")).to_have_text("running", timeout=SYNC_MS)
        expect_motion(peer)
        lead.click("#clockButton")
        for page in (lead, peer):
            expect(page.locator("#roomStatus")).to_have_text("paused", timeout=SYNC_MS)
        paused = expect_same_picture(lead, peer)
        lead.select_option("#simWeather", "WIND")
        expect(peer.locator("#simWeather")).to_have_value("WIND", timeout=SYNC_MS)
        assert expect_same_picture(lead, peer) == paused
        check_frame(peer)

        # Reset in the same location creates a new generation, never a second clock.
        generation = panel(lead).get_attribute("data-generation")
        lead.click("#simReset")
        for page in (lead, peer):
            expect(panel(page)).not_to_have_attribute("data-generation", generation, timeout=SYNC_MS)
            expect(page.locator("#roomStatus")).to_have_text("paused", timeout=SYNC_MS)
            check_picture(page, "guam")
        reset = expect_same_picture(lead, peer)
        assert len(reset) == len(scene) and not reset.keys() & paused.keys()

        # A feed hold stops motion without pausing the exercise clock.
        lead.click("#clockButton")
        expect(peer.locator("#roomStatus")).to_have_text("running", timeout=SYNC_MS)
        expect_motion(peer)
        lead.click("#simHold")
        for page in (lead, peer):
            expect(panel(page)).to_have_attribute("data-held", "true", timeout=SYNC_MS)
        held = expect_same_picture(lead, peer)
        late = user(1366, 768)
        join(lead, late, room_url, "observer")
        check_picture(late, "guam")
        expect(late.locator("#roomStatus")).to_have_text("running", timeout=SYNC_MS)
        expect(panel(late)).to_have_attribute("data-held", "true", timeout=SYNC_MS)
        assert expect_same_picture(lead, peer, late) == held
        lead.click("#simHold")
        expect(panel(late)).to_have_attribute("data-held", "false", timeout=SYNC_MS)
        expect_motion(late)

        # Drop a reviewer while the controller changes scenario and alerts.
        peer.context.set_offline(True)
        expect(peer.locator("#connectionStatus")).to_have_text("CONNECTION LOST", timeout=SYNC_MS)
        lead.select_option("#simScenario", "norfolk")
        check_picture(late, "norfolk")
        expect(peer.locator("#simScenario")).to_have_value("guam")
        lead.click("#simAlert")
        expect(panel(lead)).to_have_attribute("data-alerts", "2", timeout=SYNC_MS)
        expect(panel(late)).to_have_attribute("data-alerts", "2", timeout=SYNC_MS)
        peer.context.set_offline(False)
        expect(peer.locator("#connectionStatus")).to_have_text("CONNECTED", timeout=SYNC_MS)
        check_picture(peer, "norfolk")
        top = lead.locator("#simAlertText").inner_text()
        assert top.strip()
        for page in (peer, late):
            expect(panel(page)).to_have_attribute("data-alerts", "2", timeout=SYNC_MS)
            expect(page.locator("#simAlertText")).to_have_text(top, timeout=SYNC_MS)
        with changed_push(peer, sockets):
            lead.click("#simAck")
        for page in (lead, peer, late):
            expect(panel(page)).to_have_attribute("data-alerts", "1", timeout=SYNC_MS)
            expect(page.locator("#simAlertText")).not_to_have_text(top, timeout=SYNC_MS)

        lead.click("#handoverButton")
        lead.fill("#handoverNote", "Verify synchronized map and close this training exercise")
        lead.click("#dialogSubmitButton")
        peer.click('[data-handover-action="accept"]')
        expect(peer.locator("#simScenario")).to_be_enabled(timeout=SYNC_MS)
        expect(lead.locator("#simScenario")).to_be_disabled(timeout=SYNC_MS)
        peer.select_option("#simDaylight", "NIGHT")
        for page in (lead, late):
            expect(page.locator("#simDaylight")).to_have_value("NIGHT", timeout=SYNC_MS)
        peer.click("#endButton")
        peer.click("#dialogSubmitButton")
        for page in (lead, peer, late):
            expect(page.locator("#roomStatus")).to_have_text("ended", timeout=SYNC_MS)
            expect(page.locator("#simScenario")).to_be_disabled(timeout=SYNC_MS)
            expect(page.locator("#simAck")).to_be_disabled(timeout=SYNC_MS)
            check_frame(page)
        final = expect_same_picture(lead, peer, late)
        records = [export_record(p) for p in (lead, peer, late)]
        model = records[0]["room"]["map"]
        assert model["scenario"] == "norfolk" and model["daylight"] == "NIGHT"
        assert set(final) == {t["id"] for t in model["tracks"]}
        assert len(model["alerts"]) == 1
        for record in records[1:]:
            if record["room"]["map"] != model or record["events"] != records[0]["events"]:
                pytest.fail("Final room maps or event ledgers diverged", pytrace=False)
        assert not errors
