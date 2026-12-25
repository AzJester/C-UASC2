"""Two isolated Chromium clients against the actual exercise UI and server.

Runs against the local FastAPI fixture by default. To include an authorized
WebSocket deployment, set C_UAS_ROOM_URL to the frontend's HTTPS origin
or exercise.html URL. The deployed check also requires a live push frame.
This creates and ends a real synthetic room. If the deployment requires
a setup key, pass it privately in C_UAS_SETUP_KEY. Do not enable trace logs.
"""
from contextlib import ExitStack, nullcontext
import json
import os
from urllib.parse import urlsplit

import pytest

pytest.importorskip("playwright.sync_api")
from playwright.sync_api import expect
from test_exercise_ui import browser, service  # noqa: F401 - pytest fixtures

REMOTE = os.getenv("C_UAS_ROOM_URL", "")
SYNC_MS = 15_000


@pytest.fixture(params=["local", "deployed"] if REMOTE else ["local"])
def room_url(request):
    if request.param == "local":
        return request.getfixturevalue("service") + "/exercise.html"
    url = urlsplit(REMOTE)
    if (url.scheme != "https" or not url.hostname or url.username is not None or
            url.query or url.fragment or url.path not in ("", "/", "/exercise.html")):
        pytest.fail("C_UAS_ROOM_URL must be an HTTPS origin or exercise.html with no credentials or parameters")
    return "https://" + url.netloc + "/exercise.html"


def create_room(page, url):
    page.goto(url)
    expect(page.locator("#connectionStatus")).to_have_text("SERVICE READY", timeout=SYNC_MS)
    if not page.is_visible("#createRoomName"):
        page.click("#sessionButton")
    page.fill("#createRoomName", "C-UAS C2 automated coordination check")
    page.fill("#createParticipantName", "Exercise lead")
    if page.is_visible("#setupKey"):
        if not url.startswith("https://") or page.url != url or not os.getenv("C_UAS_SETUP_KEY"):
            pytest.fail("An explicit matching URL and C_UAS_SETUP_KEY are required")
        try:
            page.fill("#setupKey", os.environ["C_UAS_SETUP_KEY"])
        except Exception:
            pytest.fail("Unable to fill the deployment setup field", pytrace=False)
    page.click("#dialogSubmitButton")
    expect(page.locator("#exerciseDialog")).to_be_hidden(timeout=SYNC_MS)
    expect(page.locator("#connectionStatus")).to_have_text("CONNECTED", timeout=SYNC_MS)
    expect(page.locator("#participantName")).to_have_text("Exercise lead", timeout=SYNC_MS)


def join_once(lead, peer, retry, url):
    lead.click("#inviteButton")
    lead.fill("#inviteName", "Exercise reviewer")
    lead.select_option("#inviteRole", "reviewer")
    lead.click("#dialogSubmitButton")
    # Avoid printing invitation fragments even if a navigation times out.
    try:
        link = lead.input_value("#joinLink")
        lead.keyboard.press("Escape")
        if not link.startswith(url + "#invite="):
            raise ValueError
        for client, success in ((peer, True), (retry, False)):
            client.goto(link)
            expect(client.locator("#dialogSubmitButton")).to_have_text("Join exercise", timeout=SYNC_MS)
            if urlsplit(client.url).fragment:
                raise ValueError
            with client.expect_response(lambda r: r.request.method == "POST" and
                                         urlsplit(r.url).path == "/api/exercise/join") as response:
                client.click("#dialogSubmitButton")
            if success != response.value.ok:
                raise ValueError
            if not success and response.value.status not in (401, 403, 409, 410):
                raise ValueError
    except Exception:
        pytest.fail("Invitation delivery, URL cleanup or single-use enforcement failed", pytrace=False)
    finally:
        link = None
    expect(retry.locator("#dialogError")).to_be_visible()
    expect(retry.locator("#newReportButton")).to_be_disabled()
    expect(peer.locator("#exerciseDialog")).to_be_hidden(timeout=SYNC_MS)
    expect(peer.locator("#connectionStatus")).to_have_text("CONNECTED", timeout=SYNC_MS)
    expect(peer.locator("#participantName")).to_have_text("Exercise reviewer", timeout=SYNC_MS)
    expect(lead.locator("#activeParticipantCount")).to_have_text("2", timeout=SYNC_MS)
    expect(peer.locator("#clockButton")).to_be_disabled()


def export_record(page):
    with page.expect_download() as download:
        page.click("#exportButton")
    return json.loads(download.value.path().read_text(encoding="utf-8"))


def changed_push(peer, sockets):
    if sockets is None:
        return nullcontext()  # Local FastAPI uses polling.
    expect(peer.locator("#connectionAge")).to_contain_text("Live ·", timeout=SYNC_MS)
    if not sockets:
        pytest.fail("Live status without a room WebSocket")
    return sockets[-1].expect_event("framereceived", predicate=lambda data: data == "changed", timeout=SYNC_MS)


def test_shared_exercise_across_browsers(browser, room_url):
    errors = []
    with ExitStack() as stack:
        def new_client():
            context = browser.new_context(viewport={"width": 1440, "height": 900})
            stack.callback(context.close)
            context.route("https://server.arcgisonline.com/**", lambda route: route.abort())
            page = context.new_page()
            page.set_default_timeout(SYNC_MS)
            page.on("pageerror", lambda error: errors.append(type(error).__name__))
            return page

        lead, peer, retry = new_client(), new_client(), new_client()
        sockets = None
        if room_url.startswith("https://"):
            sockets = []

            def remember_socket(ws):
                if urlsplit(ws.url).path == "/api/exercise/live":
                    sockets.append(ws)

            peer.on("websocket", remember_socket)
        create_room(lead, room_url)
        join_once(lead, peer, retry, room_url)
        retry.close()

        # Every second-client change below must arrive without user refresh.
        lead.click("#clockButton")
        expect(peer.locator("#roomStatus")).to_have_text("running", timeout=SYNC_MS)
        with changed_push(peer, sockets):
            lead.click("#advanceButton")
        expect(peer.locator("#reportList")).to_contain_text("Initial visual report", timeout=SYNC_MS)

        peer.context.set_offline(True)
        expect(peer.locator("#connectionStatus")).to_have_text("CONNECTION LOST", timeout=SYNC_MS)
        expect(peer.locator("#newReportButton")).to_be_disabled()
        lead.click("#advanceButton")
        expect(lead.locator("#reportList")).to_contain_text("Conflicting visual account", timeout=SYNC_MS)
        expect(peer.locator("#reportList")).not_to_contain_text("Conflicting visual account")
        peer.context.set_offline(False)
        expect(peer.locator("#connectionStatus")).to_have_text("CONNECTED", timeout=SYNC_MS)
        expect(peer.locator(".report-item")).to_have_count(2, timeout=SYNC_MS)
        expect(peer.locator("#reportList")).to_contain_text("Conflicting visual account")

        lead.locator(".report-item").filter(has_text="Conflicting visual account").click()
        lead.click("#requestReviewButton")
        assignee = lead.locator("#requestAssignee option").filter(has_text="Exercise reviewer")
        lead.select_option("#requestAssignee", assignee.get_attribute("value"))
        lead.fill("#requestSummary", "Compare the two fictional reports")
        with changed_push(peer, sockets):
            lead.click("#dialogSubmitButton")
        peer.click('[data-request-action="ack"]')
        expect(lead.locator("#requestList")).to_contain_text("Acknowledged rev 1", timeout=SYNC_MS)
        peer.click('[data-request-action="resolve"]')
        peer.fill("#resolutionReason", "Accounts conflict. Classification remains unknown.")
        peer.click("#dialogSubmitButton")
        expect(lead.locator("#requestList")).to_contain_text("Outcome on rev 1", timeout=SYNC_MS)

        lead.click("#handoverButton")
        lead.fill("#handoverNote", "Check the final record and end this test")
        lead.click("#dialogSubmitButton")
        peer.click('[data-handover-action="accept"]')
        expect(peer.locator("#participantRole")).to_have_text("controller", timeout=SYNC_MS)
        expect(lead.locator("#participantRole")).to_have_text("reviewer", timeout=SYNC_MS)
        expect(lead.locator("#endButton")).to_be_disabled()
        peer.click("#endButton")
        peer.click("#dialogSubmitButton")
        for client in (peer, lead):
            expect(client.locator("#roomStatus")).to_have_text("ended", timeout=SYNC_MS)
            expect(client.locator("#newReportButton")).to_be_disabled()
        first, second = export_record(lead), export_record(peer)
        if first["room"]["id"] != second["room"]["id"] or first["events"] != second["events"]:
            pytest.fail("The two exported exercise ledgers diverged", pytrace=False)
        assert first["events"][-1]["type"] == "clock.end"
        assert first["requests"][0]["status"] == "resolved"
        assert first["handovers"][0]["status"] == "accepted"
        assert not errors
