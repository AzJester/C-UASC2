// Reporting regressions use the shipped implementation without a browser or DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const source = html.split('// ---- review model: pure reporting functions, never release policy ----')[1]
  .split('// ---- end pure review model ----')[0];
const model = vm.createContext({});
vm.runInContext(source, model);
const base = { live: false, runEnded: true, activeHostile: 0, unresolved: 0, pending: 0, leakers: 0, defeated: 1 };

test('all shipped inline JavaScript parses', () => {
  for (const match of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
});
test('an open run cannot claim objectives met even after a defeat', () => {
  assert.match(model.reviewVerdict({ ...base, runEnded: false }), /^INTERIM REVIEW/);
});
for (const field of ['activeHostile', 'unresolved', 'pending']) {
  test(`an ended run remains incomplete when ${field} is present`, () => {
    assert.match(model.reviewVerdict({ ...base, [field]: 1 }), /REVIEW INCOMPLETE/);
  });
}
test('recorded arrivals prevent an objectives-met result', () => {
  assert.match(model.reviewVerdict({ ...base, leakers: 1 }), /OBJECTIVES NOT MET/);
});
test('a run with no outcome has no success result', () => {
  assert.match(model.reviewVerdict({ ...base, defeated: 0 }), /No defense outcome established/);
});
test('only a closed and fully accounted run can meet the illustrative objective', () => {
  assert.match(model.reviewVerdict(base), /^EXERCISE OBJECTIVES MET/);
  assert.match(model.reviewVerdict(base), /Simulated result only/);
});
test('live data never establishes mission completion', () => {
  assert.match(model.reviewVerdict({ ...base, live: true }), /^LIVE SNAPSHOT/);
});
test('empty denominators remain unavailable instead of showing zero effectiveness', () => {
  assert.equal(model.reviewPercent(0, 0), null);
  assert.equal(model.reviewPercent(0, 5), 0);
  assert.equal(model.reviewPercent(1, 4), 25);
});
test('source, receipt, and displayed-sample ages remain independent', () => {
  const f = model.reportFreshness({ lastUpdate: 10000, syncT: 9000, displayObservedAt: 7500 }, false, 12000);
  assert.equal(f.observed, 2);
  assert.equal(f.received, 3);
  assert.equal(f.displayed, 4.5);
});
test('a fresh live poll does not make an old source observation fresh', () => {
  const f = model.reportFreshness({ receivedAt: 9000, sourceTimeKnown: true, sourceAgeAtReceipt: 7 }, true, 10000);
  assert.equal(f.received, 1);
  assert.equal(f.observed, 8);
  assert.equal(f.displayed, 8);
});
test('missing source timestamps remain unknown, even with a fresh receipt', () => {
  const live = model.reportFreshness({ receivedAt: 10000, sourceTimeKnown: false }, true, 10000);
  assert.equal(live.observed, null);
  assert.equal(live.displayed, null);
  assert.equal(live.received, 0);
  const sim = model.reportFreshness({ lastUpdate: null }, false, 10000);
  assert.equal(sim.observed, null);
  assert.equal(sim.displayed, null);
});
test('replay sampling preserves the full time span and order', () => {
  const frames = Array.from({ length: 9001 }, (_, i) => ({ t: i * 500, snap: [[i, 0]] }));
  const sampled = model.sampleReplay(frames);
  assert.equal(sampled.sampled, true);
  assert.ok(sampled.frames.length <= 7200);
  assert.equal(sampled.frames[0], frames[0]);
  assert.equal(sampled.frames.at(-1), frames.at(-1));
  assert.ok(sampled.frames.every((f, i, a) => i === 0 || f.t > a[i - 1].t));
  assert.equal(frames.length, 9001);
});
test('dense replay sampling respects the point budget while keeping endpoints', () => {
  const frames = Array.from({ length: 601 }, (_, i) => ({ t: i * 500, snap: Array(1000).fill([1, 2]) }));
  const sampled = model.sampleReplay(frames);
  assert.ok(sampled.points <= 600000);
  assert.equal(sampled.frames[0].t, 0);
  assert.equal(sampled.frames.at(-1).t, 300000);
});
test('ordinary fifteen-minute replay is retained without sampling', () => {
  const frames = Array.from({ length: 1801 }, (_, i) => ({ t: i * 500, snap: [[1, 2]] }));
  const sampled = model.sampleReplay(frames);
  assert.equal(sampled.sampled, false);
  assert.equal(sampled.frames, frames);
});

// Exercise actual playback policy with a deterministic media device and clock.
function trainingAudio() {
  let now = 0;
  const clips = [], spoken = [], timers = new Set();
  const button = {setAttribute() {}};
  const engine = {
    getVoices: () => [{lang: 'en-US', localService: true}],
    speak(line) { spoken.push(line); },
    cancel() { spoken.at(-1).cancelled = true; }
  };
  const context = vm.createContext({
    Audio: class {
      constructor(src) { this.src = src; clips.push(this); }
      play() { return {catch: callback => { this.fail = callback; }}; }
      pause() { this.stopped = true; }
      removeAttribute() {}
      load() {}
    },
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    document: {hidden: false}, S: {live: false}, location: {protocol: 'https:'},
    window: {speechSynthesis: engine}, perf: () => now, $: () => button,
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  vm.runInContext(html.split('// ---- demo audio ----')[1].split('// ---- end demo audio ----')[0], context);
  const toggle = html.slice(html.indexOf('  $("btnSound").onclick ='), html.indexOf('  document.querySelectorAll("#logFmtSeg'));
  vm.runInContext(toggle, context);
  return {clips, spoken, timers, toggle: button.onclick, alert: context.playAlert, reset: context.clearAudio,
    advance: ms => { now += ms; }, S: context.S};
}

test('Training callouts use the correct recording, alternate on repeated events and ignore unrelated codes', () => {
  const a = trainingAudio();
  a.alert('LEAKER');
  assert.equal(a.clips.length, 0);
  a.toggle();
  assert.equal(a.clips[0].src, 'audio/ready.mp3');
  a.clips[0].onended();
  for (const type of ['INFO', 'MISS', 'GRANTED', 'DENY', 'DECLARE']) a.alert(type);
  assert.equal(a.clips.length, 1);
  for (const [type, reason] of [['DECLARE', 'declaration'], ['PERMIT'], ['COMPLETE'], ['DENY', 'engagement'], ['LEAKER']]) {
    for (const variant of [1, 2]) {
      a.alert(type, reason);
      const clip = a.clips.at(-1);
      assert.equal(clip.src, 'audio/' + type.toLowerCase() + '-' + variant + '.mp3');
      clip.onplaying();
      clip.onended();
      a.advance(1300);
    }
  }
  for (let i = 0; i < 2; i++) {
    a.alert('DENY', 'request');
    assert.equal(a.clips.at(-1).src, 'audio/deny-1.mp3');
    a.clips.at(-1).onended();
    a.advance(1300);
  }
  a.S.live = true;
  a.alert('LEAKER');
  assert.equal(a.clips.length, 13);
  assert.equal(a.timers.size, 0);
});

test('Urgent audio replaces a lower priority clip and never leaves queued or stale speech', () => {
  const a = trainingAudio();
  a.toggle();
  a.alert('LEAKER');
  a.alert('DENY', 'engagement');
  a.alert('LEAKER');
  assert.equal(a.clips.length, 2);
  assert.equal(a.clips[0].stopped, true);
  a.clips[0].fail();
  a.toggle();
  a.clips[1].fail();
  assert.equal(a.clips[1].stopped, true);
  a.toggle();
  a.reset();
  a.clips[2].fail();
  assert.equal(a.clips[2].stopped, true);
  a.alert('COMPLETE');
  a.advance(3000);
  a.clips[3].fail();
  assert.equal(a.spoken.length, 0);
  assert.equal(a.timers.size, 0);
});

test('Unavailable media falls back once to a local voice and mute cancels it', () => {
  const a = trainingAudio();
  a.toggle();
  a.clips[0].onerror();
  a.clips[0].fail();
  assert.equal(a.spoken.length, 1);
  assert.match(a.spoken[0].text, /Training audio enabled/);
  a.toggle();
  assert.equal(a.spoken[0].cancelled, true);
  assert.equal(a.timers.size, 0);
});
