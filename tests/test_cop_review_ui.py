"""Desktop evidence, inventory, export, and accessibility regressions.

These checks exercise review/presentation behavior, not operational performance.
"""
from __future__ import annotations

import io
import json
import os
import wave
from pathlib import Path

import pytest

pytest.importorskip("playwright.sync_api")
COP = Path(__file__).resolve().parents[1] / "services/c2-core/app/static/cop.html"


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
def page(browser):
    context = browser.new_context(viewport={"width": 1280, "height": 720})
    pg = context.new_page()
    errors = []
    pg.on("pageerror", lambda error: errors.append(str(error)))
    pg.goto(f"file://{COP}?debug=1&basemap=tac&seed=42&wx=CLEAR&tod=DAY")
    pg.wait_for_function("!!window.__CUAS__")
    pg.evaluate("window.__CUAS__.setPaused(true)")
    yield pg
    context.close()
    assert not errors


def select_unknown(page):
    return page.evaluate("""() => {
      const C = window.__CUAS__, t = [...C.S.tracks.values()].find(t => t.identity === 'UNKNOWN');
      C.selectTrack(t.trackId); return t.trackId;
    }""")


def test_session_room_keeps_local_map_and_supports_offline_preview(page):
    assert page.title() == "C-UAS C2"
    assert page.locator(".brand b").inner_text() == "C-UAS C2"
    original = page.evaluate("window.__CUAS__.S.runId")
    page.click("#sessionBtn")
    choice = page.locator('[data-session="room"]')
    assert "Shared exercise room" in choice.inner_text()
    with page.context.expect_page() as opened:
        choice.click()
    room = opened.value
    try:
        room.wait_for_url("**/exercise.html")
        room.wait_for_function("document.getElementById('connectionStatus').textContent.includes('PREVIEW')")
        assert room.locator("#newReportButton").is_disabled()
        assert room.evaluate("window.opener === null")
    finally:
        room.close()
    assert page.evaluate("window.__CUAS__.S.runId") == original
    assert page.evaluate("window.__CUAS__.S.paused")


def test_training_audio_is_opt_in_and_cancels_playback(page):
    # Play a silent fixture through real media elements without external requests.
    with io.BytesIO() as buffer:
        with wave.open(buffer, "wb") as wav:
            wav.setparams((1, 2, 8000, 0, "NONE", ""))
            wav.writeframes(bytes(8000 * 2 * 12))
        sample = buffer.getvalue()
    page.route("https://exercise.test/index.html?*", lambda r: r.fulfill(path=COP))
    page.route("https://exercise.test/audio/*", lambda r: r.fulfill(content_type="audio/wav", body=sample))
    page.add_init_script("""const NativeAudio = Audio; window.media = [];
      window.Audio = function(url) {
        const element = new NativeAudio(url);
        element.onplay = () => window.media.push({url, element});
        return element;
      };""")
    page.goto("https://exercise.test/index.html?debug=1&basemap=tac&seed=42")
    page.click("#btnExercise")
    assert page.evaluate("media.length") == 0
    page.click("#btnSound")
    page.wait_for_function("media[0]?.element.currentTime > 0")
    assert page.evaluate("media[0].url") == "audio/ready.mp3"
    # An observer's request is denied. The higher priority cue interrupts ready.
    page.evaluate("""() => {const c = window.__CUAS__;
      c.selectTrack([...c.S.tracks.keys()][0]); c.taskSensor();}""")
    page.wait_for_function("media[1]?.element.currentTime > 0")
    assert page.evaluate("media[0].element.paused && media[1].url === 'audio/deny-1.mp3'")
    page.click("#btnSound")
    assert page.evaluate("media[1].element.paused")
    page.click("#btnSound")
    page.wait_for_function("media[2]?.element.currentTime > 0")
    page.evaluate("window.__CUAS__.resetScenario()")
    assert page.evaluate("media[2].element.paused")


def test_operator_evidence_excludes_instructor_intent(page):
    select_unknown(page)
    page.click("#btnDecisionDetails")
    detail = page.locator("#decisionDetailBody").inner_text()
    assert "Not established by these reports" in detail
    assert "FLIGHT-PROFILE ASSESSMENT" in detail
    labels = page.locator("#decisionDetailBody dt").all_text_contents()
    assert "Assigned objective" not in labels
    assert "Scripted intent" not in labels
    assert "Not calibrated or independently validated" in detail
    assert page.locator("#decisionDetailBody dd").first.evaluate("e => getComputedStyle(e).color") != "rgb(0, 0, 0)"
    page.keyboard.press("Escape")
    page.click("#btnExercise")
    assert page.locator('[data-review="instructor"]').is_hidden()
    page.evaluate("window.__CUAS__.setTrainingMode('instructor')")
    page.click('[data-review="instructor"]')
    assert "INSTRUCTOR TRUTH" in page.locator("#reviewBody").inner_text()
    instructor_labels = page.locator("#reviewBody dt").all_text_contents()
    assert "Scripted intent" in instructor_labels
    assert "Assigned objective" in instructor_labels


def test_complete_inventory_search_and_system_details(page):
    total = page.evaluate("window.__CUAS__.currentScenario().sensors.length + window.__CUAS__.S.effectors.length")
    page.click("#btnInventory")
    assert page.locator("#inventoryRows tr").count() == total
    page.fill("#inventorySearch", "SEN-AIR-RAD")
    assert page.locator("#inventoryRows button").count() == 1
    page.locator("#inventoryRows button").click()
    assert page.locator("#reviewBack").is_hidden()
    assert "SEN-AIR-RAD" in page.locator("#trackBody").inner_text()
    assert page.locator("#btnSystemDetails").is_visible()
    page.click("#btnSystemDetails")
    assert "full status" in page.locator("#decisionDialogTitle").inner_text()
    assert "LOCAL MODEL / NO TRANSPORT TEST" in page.locator("#decisionDetailBody").inner_text()


def test_review_modal_escape_restores_focus(page):
    page.click("#btnInventory")
    page.keyboard.press("Escape")
    page.wait_for_function("document.activeElement.id === 'btnInventory'")
    assert page.locator("#reviewBack").is_hidden()


def test_aar_is_a_fixed_snapshot_and_end_accounts_for_unresolved_tracks(page):
    page.click("#wsAar")
    assert page.locator("#aarVerdict").inner_text().startswith("INTERIM REVIEW")
    first = page.locator("#aarRecord").inner_text()
    page.evaluate("window.__CUAS__.S.simTimeMs += 30000")
    assert page.locator("#aarRecord").inner_text() == first
    page.keyboard.press("Escape")
    page.click("#btnExercise")
    page.click("#btnEndRun")
    assert "REVIEW INCOMPLETE" in page.locator("#aarVerdict").inner_text()
    assert page.evaluate("window.__CUAS__.S.paused") is True
    assert "ENDED" in page.locator("#missionSummary").inner_text()


def test_focused_control_does_not_freeze_freshness(page):
    page.evaluate("window.__CUAS__.S.role='SENSOR_MANAGER'")
    track_id = select_unknown(page)
    page.evaluate("""id => {
      const C = window.__CUAS__, t = C.S.tracks.get(id);
      t.lastUpdate = t.syncT = t.displayObservedAt = C.S.simTimeMs;
    }""", track_id)
    page.focus("#btnTask")
    page.evaluate("window.__CUAS__.S.simTimeMs += 10000")
    page.wait_for_function("document.querySelector('#trackBody').textContent.includes('10 s')")
    assert page.evaluate("document.activeElement.id") == "btnTask"


def test_case_records_reports_reason_and_no_command_in_export(page, tmp_path):
    page.click("#btnExercise")
    page.click('[data-review="case"]')
    page.click('[data-case-action="start"]')
    assert "No human review decisions recorded" in page.locator("#reviewBody").inner_text()
    page.click('[data-case-action="next"]')
    page.click('[data-case-action="next"]')
    assert "Delivery interruption" in page.locator("#reviewBody").inner_text()
    assert "60 s" in page.locator("#caseReports").inner_text()
    page.fill("#caseReason", "Reports conflict; wait for clarified evidence and coordination.")
    page.click('[data-case-action="next"]')
    assert page.input_value("#caseReason").startswith("Reports conflict")
    assert "likely biological" in page.locator("#caseReports").inner_text()
    page.click('[data-case-decision="Record no action"]')
    page.click('[data-case-action="next"]')
    page.click('[data-case-action="next"]')
    assert "ENDED" in page.locator("#caseStatus").inner_text()
    assert "5:00" in page.locator("#caseStatus").inner_text()
    with page.expect_download() as result:
        page.click('[data-case-export="1"]')
    destination = tmp_path / "review.json"
    result.value.save_as(destination)
    record = json.loads(destination.read_text())
    assert record["metadata"]["build"]
    assert "rngState" not in record["metadata"]["initial"]
    assert "seed" not in record["metadata"] and "instructorEvents" not in record
    assert record["caseStudy"]["decisions"][0]["reason"].startswith("Reports conflict")
    assert len([r for r in record["caseStudy"]["reports"] if r["source"] in {"A", "B"}]) == 4
    assert {"rid", "utm", "fusion"} == set(record["caseStudy"]["modules"])
    assert "checkpoints" not in record["caseStudy"]
    assert len([e for e in record["caseStudy"]["events"] if e["source"] == "SCRIPTED CASE"]) == 6
    assert record["metrics"]["engagements"] == 0
    assert record["metadata"]["coordination"]["airspace"] == "Not requested"


@pytest.mark.parametrize("workspace", ["COP", "SENSORS", "FIRES", "SUPERVISOR"])
@pytest.mark.parametrize("width,height", [(1280, 720), (1920, 1080)])
def test_desktop_glance_cards_do_not_clip_controls(page, workspace, width, height):
    page.set_viewport_size({"width": width, "height": height})
    # Chromium exposes the new innerHeight before the app's resize event has
    # refitted its explicitly sized root. Wait for that fit, otherwise the
    # tall-screen inventory can be rendered into the previous 720px layout.
    page.wait_for_function(
        "size => document.querySelector('#cuas').dataset.viewportCss === size",
        arg=f"{width}x{height}",
    )
    select_unknown(page)
    page.evaluate("value => window.__CUAS__.setWorkspace(value)", workspace)
    clipped = page.evaluate("""() => [...document.querySelectorAll('.rail-scroll > .card')]
      .filter(e => e.offsetParent && e.scrollHeight > e.clientHeight + 2)
      .map(e => ({id:e.id, height:e.clientHeight, content:e.scrollHeight}))""")
    assert not clipped


def test_tour_uses_readable_text_and_keyboard_focus(page):
    page.evaluate("window.__CUAS__.startTour()")
    assert page.locator("#tourTitle").evaluate("e => getComputedStyle(e).color") == "rgb(231, 238, 247)"
    page.keyboard.press("Escape")
    assert page.locator("#tourTitle").count() == 0


def test_paused_observer_and_fixed_steps(page):
    assert page.evaluate("window.__CUAS__.S.role") == "OBSERVER"
    assert page.evaluate("window.__CUAS__.S.simTimeMs") == 0
    page.click("#queueFilter")
    assert page.input_value("#trackIdentityFilter") == "UNRESOLVED"
    page.click("#clearTracks")
    result = page.evaluate("""() => {
      const C=window.__CUAS__, at=Date.UTC(2026,5,26,18,0);
      const night=[C.nightAt(at,32.7,-117.2),C.nightAt(at,13.4,144.8)];
      const times=[10,30,60].map(fps=>{
        C.resetScenario(); C.setPaused(false);
        for (let i=0;i<fps;i++) C.stepClocks(1000/fps);
        C.setPaused(true);
        return C.S.simTimeMs;
      });
      C.setPaused(false); C.stepClocks(750);
      return [night,times,C.S.paused,C.S.clockWarning];
    }""")
    assert result[:3] == [[False, True], [1000, 1000, 1000], True]
    assert "Slow display" in result[3]
    assert not page.evaluate("window.__CUAS__.nightAt(Date.UTC(2026,5,26,21,56),32.7,-117.2)")


def test_brief_clocks_and_cues_freeze(page):
    page.click("#btnExercise")
    page.click("#btnAuto")
    page.wait_for_function("window.__CUAS__.S.autoplay.running && window.__CUAS__.S.simTimeMs > 0")
    page.click("#btnExercise")
    page.click("#btnPauseTop")
    before = page.evaluate("""() => [window.__CUAS__.briefNow(), window.__CUAS__.S.simTimeMs,
      document.querySelector('#narrator').textContent, window.__CUAS__.S.events.length]""")
    page.wait_for_timeout(10050)
    assert page.evaluate("""() => [window.__CUAS__.briefNow(), window.__CUAS__.S.simTimeMs,
      document.querySelector('#narrator').textContent, window.__CUAS__.S.events.length]""") == before
    page.click("#btnExercise")
    page.click("#btnPause")
    page.wait_for_function("t => window.__CUAS__.briefNow()>t", arg=before[0])
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("Space")
    assert page.evaluate("window.__CUAS__.S.paused && window.__CUAS__.S.autoplay.running")
    page.click("#btnAuto")
    assert not page.evaluate("window.__CUAS__.S.autoplay.running")


def test_no_late_decisions_and_new_run_lineage(page):
    page.click("#queuePractice")
    page.click('[data-case-action="start"]')
    page.click('[data-case-action="next"]')
    page.click('[data-case-action="stop"]')
    assert page.locator("#caseReason,[data-case-decision]").count() == 0
    assert not page.evaluate("window.__CUAS__.recordCaseDecision('Record conflicting evidence')")
    page.click("#reviewClose")
    page.click("#btnExercise")
    page.click("#btnEndRun")
    parent = page.evaluate("window.__CUAS__.S.runId")
    page.click("#aarClose")
    page.click("#btnExercise")
    assert not page.evaluate("window.__CUAS__.setPaused(false)")
    page.click("#btnPauseTop")
    page.fill("#newReviewNote", "Debrief only")
    page.click('[data-session="note"]')
    assert page.evaluate("window.__CUAS__.S.reviewNotes.length") == 1
    assert "Debrief only" not in page.evaluate("JSON.stringify(window.__CUAS__.S.finalSnapshot)")
    page.click('[data-session="continue"]')
    page.click("#saveLeave")
    assert page.evaluate("window.__CUAS__.S.parentRunId") == parent
    assert page.evaluate("window.__CUAS__.S.runId") != parent
    assert page.evaluate("window.__CUAS__.S.paused")


def test_unsaved_exit_cancel_and_recovery(page):
    page.click("#queuePractice")
    page.click('[data-case-action="start"]')
    page.click('[data-case-action="next"]')
    page.fill("#caseReason", "Need the original report")
    page.click("#reviewClose")
    parent = page.evaluate("window.__CUAS__.S.runId")
    page.click("#btnExercise")
    page.click("#btnReset")
    page.click("#stayHere")
    assert page.evaluate("window.__CUAS__.S.runId") == parent
    assert page.evaluate("window.__CUAS__.S.caseStudy.reason") == "Need the original report"
    assert not page.evaluate("window.__CUAS__.setPaused(false)")
    page.click('#scnSeg [data-v="norfolk"]')
    page.click("#saveLeave")
    assert page.evaluate("window.__CUAS__.S.scenario") == "norfolk"
    page.reload()
    page.click("#sessionBtn")
    page.get_by_role("button", name="Recover case").click()
    assert page.evaluate("window.__CUAS__.S.parentRunId") == parent
    assert page.evaluate("window.__CUAS__.S.caseStudy.paused")
    assert page.input_value("#caseReason") == "Need the original report"
    assert page.evaluate("window.__CUAS__.S.scenario") == "sandiego"


def test_storage_error_preserves_run_and_reason(page):
    page.evaluate("""() => { Storage.prototype.setItem = () => {throw Error("quota")}; }""")
    page.click("#queuePractice")
    page.click('[data-case-action="start"]')
    page.fill("#caseReason", "Pending clarification")
    page.click("#reviewClose")
    page.click("#btnExercise")
    page.click("#btnReset")
    page.click("#saveLeave")
    assert "unavailable" in page.locator("#saveError").inner_text()
    page.click("#stayHere")
    assert page.evaluate("window.__CUAS__.S.caseStudy.reason") == "Pending clarification"


def test_technologies_and_replay_at_checkpoint(page):
    page.click("#queuePractice")
    for box in page.locator('[name="caseModule"]').all():
        box.check()
    page.click('[data-case-action="start"]')
    initial = page.evaluate("window.__CUAS__.captureReview()")
    assert all(r["receivedAt"] <= initial["caseStudy"]["elapsedMs"] for r in initial["caseStudy"]["reports"])
    assert "instructorScenario" not in initial
    page.click('[data-transfer="offer"]')
    page.click('[data-case-action="next"]')
    page.click('[data-case-action="next"]')
    page.fill("#caseReason", "Reports differ")
    page.click('[data-case-decision="Record conflicting evidence"]')
    d = page.evaluate("window.__CUAS__.captureReview().caseStudy.decisions[0]")
    assert "Plan-2" in d["current"] and "Plan-1" not in d["current"]
    assert not {"5G relay-1", "Relay-1", "Classifier-2", "Adapter 3-1"}.intersection(d["current"])
    assert page.locator('[data-transfer="accept"]').count() == 0
    page.click('[data-case-action="next"]')
    page.click('[data-transfer="accept"]')
    assert page.evaluate("window.__CUAS__.S.caseStudy.transfer.owner") == "B"
    page.click('[data-case-action="next"]')
    page.click('[data-case-action="next"]')
    assert not page.evaluate("window.__CUAS__.recordCaseDecision('Refer for coordination')")
    page.click("#reviewClose")
    page.click("#wsAar")
    page.evaluate("""() => {
      const el=document.getElementById("repSlider"); el.value=120000; el.dispatchEvent(new Event("input"));
    }""")
    evidence = page.locator("#repEvidence").text_content()
    assert "likely biological" not in evidence and "Optical-1" in evidence
    assert "missing" in page.locator("#aarVerdict").inner_text().lower()


def test_on_device_ordering_has_an_exact_fallback(page):
    page.click("#btnExercise")
    page.click("#btnEndRun")
    page.locator("#aarDraft summary").click()
    template = page.locator("#aarAssess").inner_text()
    page.evaluate("""() => {window.LanguageModel={availability:async()=>"available",
      create:async()=>({prompt:async()=>"[0,999999]",destroy(){}})};}""")
    page.click("#arrangeDraft")
    page.wait_for_function("document.querySelector('#draftStatus').textContent.includes('retained')")
    assert page.locator("#aarAssess").inner_text() == template
    assert not page.is_checked("#aarChecked")

