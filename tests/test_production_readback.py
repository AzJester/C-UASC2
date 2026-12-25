"""One-time readback of public release. No real participants or service secrets."""
from pathlib import Path
import pytest
pytest.importorskip('playwright.sync_api')

from playwright.sync_api import expect
from test_exercise_ui import browser

HOME = "https://cuas.insightfuldefense.com/"


def test_public_assets_and_entry(browser):
    ctx = browser.new_context(viewport={"width": 1440, "height": 900})
    try:
        pg = ctx.new_page()
        pg.goto(HOME, wait_until='domcontentloaded')
        assert pg.title() == 'C-UAS C2'
        with ctx.expect_page() as opened:
            pg.locator('[data-session="room"]').click()
        room = opened.value
        room.wait_for_url(HOME + "exercise.html")
        expect(room.locator("#createRoomName")).to_be_visible(timeout=20000)
        expect(room.locator("#connectionStatus")).to_have_text("SERVICE READY")
        print('Verified Session -> Shared exercise room opens the hosted service')
        for current in (pg,room):
            for name in ('favicon.ico','favicon.svg','apple-touch-icon.png'):
                assert current.locator('link[href="'+name+'"]').count() == 1
        for name in ('favicon.ico','favicon.svg','apple-touch-icon.png'):
            asset = ctx.request.get(HOME + name)
            assert asset.ok and asset.body() == (Path.cwd()/'site'/name).read_bytes()
        print('Both pages link the three correct public icons. Bytes match the release.')
        room.close()
        pg.bring_to_front()
        if pg.locator('#desk').is_visible():
            pg.locator('[data-session="observer"]').click()
        expect(pg.get_by_text("v1.5.0 · c458a0d9",exact=True)).to_be_visible()
        with pg.expect_response(lambda r: r.url.endswith("/audio/ready.mp3")) as received:
            pg.locator('#btnExercise').click()
            pg.locator('#btnSound').click()
        assert received.value.ok
        pg.locator('#btnSound').click()
        files = sorted((Path.cwd()/'site'/'audio').glob('*.mp3'))
        assert len(files) == 21
        for f in files:
            response = ctx.request.get(HOME + 'audio/' + f.name)
            assert response.ok and response.body() == f.read_bytes(), f.name
        durations = pg.evaluate("""async names => {
            const ctx=new OfflineAudioContext(1,1,24000);
            return await Promise.all(names.map(async name => {
                const b=await (await fetch('audio/'+name)).arrayBuffer();
                const buffer=await ctx.decodeAudioData(b);
                if(!buffer.getChannelData(0).some(s=>Math.abs(s)>0.02))throw new Error('silent audio');
                return buffer.duration;
            }));
        }""",[f.name for f in files])
        assert min(durations) > 0.5 and max(durations)<6
        print("All 21 public MP3s match the originals and decoded with audible samples in Chromium")
    finally:
        ctx.close()


def test_public_assets_observer_audio_and_persistence(browser):
    from test_exercise_ui import invite_participant, add_report
    from test_shared_exercise_e2e import create_room, export_record
    import pytest
    ctx = browser.new_context(viewport={"width": 1280, "height":720})
    second = browser.new_context(viewport={"width":1440,"height":900})
    try:
        pg = ctx.new_page()
        obs = second.new_page()
        obs.add_init_script("""const NativeAudio = Audio; window.cueLog = [];
            window.Audio = function(url) {
              const el = new NativeAudio(url);
              el.addEventListener('playing',()=>window.cueLog.push(el.currentSrc.split('/').pop()));
              el.addEventListener('ended',()=>window.cueLog.push('ended'));
              return el;
            };""")
        create_room(pg,HOME+'exercise.html')
        try:
            obs.goto(invite_participant(pg,'Training observer','observer'))
            obs.get_by_role('button',name='Join exercise',exact=True).click()
        except Exception:
            pytest.fail("Observer join failed",pytrace=False)
        expect(obs.locator("#participantRole")).to_have_text('observer',timeout=15000)
        expect(obs.locator("#newReportButton")).to_be_disabled()
        expect(obs.locator("#clockButton")).to_be_disabled()
        expect(obs.locator("#connectionAge")).to_contain_text("Live ·", timeout=15000)
        assert pg.evaluate("document.documentElement.scrollWidth<=innerWidth")
        obs.locator("#voiceButton").click()
        obs.wait_for_function("cueLog.includes('ready.mp3') && cueLog.includes('ended')",timeout=10000)
        add_report(pg)
        expect(obs.locator("#reportList")).to_contain_text("Training observation",timeout=15000)
        obs.wait_for_function("cueLog.includes('report.mp3')",timeout=8000)
        obs.locator("#voiceButton").click()
        pg.click("#reviseReportButton")
        pg.fill("#revisionText","Public deployment test correction")
        pg.fill("#revisionReason","Exercise clarification")
        pg.click("#dialogSubmitButton")
        expect(obs.locator("#evidenceDetail")).to_contain_text("Public deployment test correction",timeout=15000)
        obs.reload()
        expect(obs.locator("#participantRole")).to_have_text('observer',timeout=15000)
        expect(obs.locator("#reportList")).to_contain_text("Training observation")
        from test_shared_map_e2e import check_picture, expect_motion, expect_same_picture
        check_picture(obs, "washington")
        pg.click("#clockButton")
        expect_motion(obs)
        expect(obs.locator("#roomStatus")).to_have_text("running",timeout=15000)
        pg.goto("about:blank")
        expect_motion(obs)
        obs.wait_for_timeout(1000)
        expect_motion(obs)
        pg.goto(HOME+'exercise.html')
        expect(pg.locator("#participantRole")).to_have_text("controller",timeout=15000)
        expect(pg.locator("#roomStatus")).to_have_text("running",timeout=15000)
        pg.click("#clockButton")
        expect(pg.locator("#roomStatus")).to_have_text("paused",timeout=15000)
        expect(obs.locator("#roomStatus")).to_have_text("paused",timeout=15000)
        expect_same_picture(pg, obs)
        pg.select_option("#simScenario","elpaso")
        check_picture(obs, "elpaso")
        pg.click("#replayButton")
        pg.locator('input[name="replaySequence"]').last.check()
        pg.click("#dialogSubmitButton")
        expect(pg.locator("#replayBanner")).to_be_visible()
        check_picture(pg, "washington")
        expect(pg.locator("#simScenario")).to_be_disabled()
        check_picture(obs,"elpaso")
        pg.click("#exitReplayButton")
        check_picture(pg,"elpaso")
        expect_same_picture(pg, obs)
        print("Tracks kept moving without the controller tab, matched on return, and replay stayed local.")
        pg.click("#endButton")
        pg.click("#dialogSubmitButton")
        expect(obs.locator("#roomStatus")).to_have_text("ended", timeout=15000)
        record = export_record(pg)
        assert record['reports'][0]['version'] == 2
        print("Observer permissions, reload, new report, corrected report and two audible cues passed")
    finally:
        second.close()
        ctx.close()
