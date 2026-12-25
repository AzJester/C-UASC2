// Browser-independent regressions against the inline workstation code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
function section(start, end) {
  const a = html.indexOf(start), b = html.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, 'Missing implementation section ' + start);
  return html.slice(a, b);
}
function workstation() {
  const S = { alerts: [], alertHistory: [], alertSeq: 0, tracks: new Map(), view: 'ALL', trackQuery: '' };
  let now = 0;
  const ui = { alertLatch: {}, alertCount: {}, alertText: {}, btnAckAlert: {dataset: {}, setAttribute() {}} };
  const m = vm.createContext({
    S, ui, $: id => ui[id], perf: () => ++now, missionNow: () => now,
    renderCommandState() {}, esc: String
  });
  for (const label of ['operator observations', 'picture filters', 'identity marks']) {
    vm.runInContext(section('// ---- ' + label + ' ----', '// ---- end ' + label + ' ----'), m);
  }
  vm.runInContext(section('  function reportFreshness(', '\n  }') + '\n  }', m);
  vm.runInContext(section('  function setConnectionState(', '  function renderCommandState('), m);
  return m;
}

test('Missing sources or a delayed delivery hold the last point, height and trail across alternative hidden paths', () => {
  const m = workstation();
  function trace(direction) {
    const t = {x: 0, y: 0, altMeters: 42, heading: 1};
    assert.equal(m.recordSimulationObservation(t, [], 0, true), false);
    assert.equal(m.operatorPosition(t), null);
    assert.equal(m.recordSimulationObservation(t, ['synthetic'], 0, true), true);
    assert.equal(m.operatorPosition(t).altitudeDatum, 'SIM_LOCAL');
    const frames = [];
    for (let ms = 1000; ms <= 3000; ms += 1000) {
      t.x = direction * ms / 100;
      t.y += direction * 5;
      t.altMeters += direction;
      assert.equal(m.recordSimulationObservation(t, [], ms, true), false);
      assert.equal(t.sampleHeld, true);
      const p = m.operatorPosition(t);
      assert.equal(p.x, 0);
      assert.equal(p.altMeters, 42);
      assert.equal(t.trail.length, 1);
      assert.equal(m.reportFreshness(t, false, ms).displayed, ms / 1000);
      frames.push(JSON.stringify([p, t.trail]));
    }
    assert.equal(m.recordSimulationObservation(t, ['synthetic'], 4000, false), false);
    assert.equal(m.operatorPosition(t).x, 0);
    assert.equal(m.recordSimulationObservation(t, ['synthetic'], 5000, true), true);
    assert.equal(t.trail.length, 2);
    assert.equal(t.sampleHeld, false);
    return frames;
  }
  assert.deepEqual(trace(1), trace(-1));
});

test('Successive heartbeats never rejuvenate a repeated two-second-old observation', () => {
  const m = workstation(), t = {};
  const tk = { timeObserved: '2026-06-26T11:59:58Z', timeUpdated: '2026-06-26T12:00:00Z', dataAgeSeconds: 2 };
  const wall = Date.parse(tk.timeUpdated);
  for (let ms = 0; ms <= 5000; ms += 1000) {
    assert.equal(m.ingestObservation(t, tk, {x: ms, y: 0}, ms, wall + ms), ms === 0);
    assert.equal(m.reportFreshness(t, true, ms).displayed, 2 + ms / 1000);
  }
  assert.equal(t.trail.length, 1);
  assert.equal(t.receivedAt, 0);
  assert.equal(m.operatorPosition(t).x, 0);
});

test('An older sequence cannot replace a newer position even with a later processing time', () => {
  const m = workstation(), t = {};
  const receive = (seq, at) => m.ingestObservation(t, {
    observationSequence: seq, timeObserved: new Date(at).toISOString()
  }, {x: seq, y: 0}, at, at);
  assert.equal(receive(2, 2000), true);
  assert.equal(receive(1, 3000), false);
  assert.equal(receive(3, 1000), false);
  assert.equal(m.operatorPosition(t).x, 2);
  assert.equal(receive(3, 4000), true);
  assert.equal(m.operatorPosition(t).x, 3);
});

test('Unavailable or inconsistent clocks stay explicitly unknown', () => {
  const m = workstation();
  for (const tk of [{}, {dataAgeSeconds: 2}, {timeObserved: '2026-12-25T11:00:00Z'}, {timeObserved: '2026-12-25T11:00:00'}]) {
    const t = {};
    m.ingestObservation(t, tk, {x: 0, y: 0}, 0, 0);
    assert.equal(m.reportFreshness(t, true, 1000).displayed, null);
    assert.ok(t.sourceWarning);
  }
});

test('Connection alert updates in place, raises severity and rejects stale acknowledgment', () => {
  const m = workstation();
  m.setConnectionState('DEGRADED', 'degraded');
  const {id, revision} = m.S.alerts[0];
  m.setConnectionState('OFFLINE', 'offline');
  assert.equal(m.S.alerts.length, 1);
  assert.match(m.ui.alertText.textContent, /CRITICAL.*offline/);
  assert.equal(m.acknowledgeAlert(id, revision), false);
  assert.equal(m.S.alerts[0].revision, revision + 1);
  assert.equal(m.S.alertHistory[0].message, 'degraded');
  m.setConnectionState('LIVE');
  assert.match(m.ui.alertText.textContent, /restored/);
});

test('Critical first, no eviction at 31, and only the reviewed version can be acknowledged', () => {
  const m = workstation();
  m.latchAlert('critical', 'first', 'a');
  const {id, revision} = m.S.alerts[0];
  for (let i = 1; i <= 30; i++) m.latchAlert('warning', 'test ' + i, 'w' + i);
  assert.match(m.ui.alertText.textContent, /first/);
  assert.equal(m.S.alerts.length, 31);
  assert.equal(m.alertsPanel().match(/data-alert-id=/g).length, 31);
  m.latchAlert('critical', 'next', 'b');
  assert.equal(m.acknowledgeAlert(), false);
  assert.equal(m.acknowledgeAlert(id, revision), true);
  assert.match(m.ui.alertText.textContent, /next/);
  assert.equal(m.S.alerts.length, 31);
  assert.equal(m.S.alertHistory.at(-1).event, 'acknowledged');
});

test('Identity counters, search, pinning and unresolved work share the same displayed tracks', () => {
  const m = workstation(), S = m.S;
  for (const identity of ['HOSTILE', 'SUSPECT', 'UNKNOWN', 'FRIEND', 'NEUTRAL']) {
    const trackId = 'ID-' + S.tracks.size;
    S.tracks.set(trackId, {trackId, identity, observation: {x: 1, y: 2}});
  }
  S.tracks.set('hidden', {trackId: 'hidden', identity: 'HOSTILE'});
  const counts = m.summarizeTracks(S.tracks.values());
  assert.equal(counts.total, 5);
  assert.equal(counts.HOSTILE + counts.SUSPECT + counts.UNKNOWN + counts.FRIEND + counts.NEUTRAL, 5);
  assert.equal(counts.NEUTRAL, 1);
  S.view = 'UNRESOLVED';
  assert.equal(m.visibleTracks().length, 2);
  S.trackQuery = 'id-2';
  assert.equal(m.visibleTracks()[0].identity, 'UNKNOWN');
  S.trackQuery = ''; S.view = 'ALL'; S.pinnedId = 'ID-3';
  assert.equal(m.orderTracks(m.visibleTracks())[0].trackId, 'ID-3');
  S.view = 'PINNED';
  assert.equal(m.visibleTracks().length, 1);
});

test('Dense and ordinary maps retain distinct identity shapes without color', () => {
  const m = workstation();
  const marks = ['HOSTILE', 'SUSPECT', 'UNKNOWN', 'FRIEND', 'ASSUMED_FRIEND', 'NEUTRAL'].map(identity => {
    const operations = [];
    m.ctx = new Proxy({}, {get: (_, name) => (...args) => operations.push([name, ...args])});
    m.drawIdentityMark(identity, 10, 10, 4);
    return JSON.stringify(operations);
  });
  assert.equal(new Set(marks).size, 6);
  const draw = section('  function drawTrack(', '  const MONO =');
  assert.equal(draw.match(/drawIdentityMark\(/g).length, 2);
  assert.ok(!draw.includes('LOD_DOT_THRESHOLD'));
});

test('A focused row follows its track across pages and announces its removal', () => {
  const m = workstation(), S = m.S;
  const row = {dataset: {trackSelect: 'ID-7'}};
  const notices = [];
  Object.assign(m, {
    window: {innerHeight: 1080}, document: {activeElement: row}, displayRange: () => '1 km',
    fmtAge: String, stableHTML: (el, body) => {el.content = body;},
    clamp: (x, min, max) => Math.min(max, Math.max(min, x)), toast: (type, msg) => notices.push(msg)
  });
  Object.assign(m.ui, {
    trackList: {contains: el => el === row}, filteredCounts: {}, trackIdentityFilter: {},
    pinTrack: {setAttribute() {}}, trackSearch: {focus: () => {m.document.activeElement = m.ui.trackSearch;}}
  });
  vm.runInContext(section('  function renderTrackList(', '  function renderSensorPosture('), m);
  for (let i = 0; i < 9; i++) {
    const trackId = 'ID-' + i;
    S.tracks.set(trackId, {trackId, identity: 'UNKNOWN', observation: {x: 1, y: 2}});
  }
  S.selected = 'ID-7';
  m.renderTrackList();
  assert.equal(S.trackPage, 1);
  assert.match(m.ui.trackList.content, /data-track-select="ID-7" aria-current="true"/);
  S.pinnedId = 'ID-7';
  m.renderTrackList();
  assert.equal(S.trackPage, 0);
  assert.match(m.ui.trackList.content, /data-track-select="ID-7" aria-current="true"/);
  S.tracks.delete('ID-7');
  m.renderTrackList();
  assert.equal(m.document.activeElement, m.ui.trackSearch);
  assert.match(notices.at(-1), /ID-7.*Focus returned/);
});

test('A newer poll can complete before an earlier one without losing its reported track', async () => {
  const m = workstation(), requests = [];
  Object.assign(m, {
    fetch: () => new Promise(resolve => requests.push(body => resolve({ok: true, json: async () => body}))),
    toLocal: () => ({x: 1, y: 2}), isRed: () => false,
  });
  vm.runInContext(section('  let pollSequence =', '  async function liveTask('), m);
  const old = m.livePoll(), latest = m.livePoll();
  requests[1]([{trackId: 'A', identity: 'UNKNOWN', kinematics: { position: {} }}]);
  await latest;
  requests[0]([]);
  await old;
  assert.equal(m.S.tracks.size, 1);
  assert.equal(m.S.tracks.get('A').identity, 'UNKNOWN');
  assert.equal(m.S.connectionState, 'LIVE');
});
