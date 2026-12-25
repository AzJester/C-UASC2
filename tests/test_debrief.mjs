// Test the shipped reporting implementation against fixed fictional data, offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
const section = (a,b) => html.split(a)[1].split(b)[0];
const model = vm.createContext({});
vm.runInContext(section('// ---- review model: pure reporting functions, never release policy ----', '// ---- end pure review model ----') +
  '\n  function reviewForRole' + section('  function reviewForRole', '  function captureReview') +
  '\n  function replayEvents' + section('  function replayEvents', '  function configureReplay'), model);

const sample = () => ({
  version: 'v1', elapsedMs: 300000, running: false, modules: ['multi'],
  events: [{ t: 0, source: 'SCRIPTED CASE', message: 'Opened' }, { t: 300000, source: 'SCRIPTED CASE', message: 'Closed' }],
  reports: [
    { source: 'A', id: 'A1', revision: 1, description: 'Observation', observedAt: 0, receivedAt: 0 },
    { source: 'B', id: 'B1', revision: 1, description: 'Unclear', observedAt: 55000, receivedAt: 60000 },
    { source: 'B', id: 'B2', revision: 2, description: 'Correction', observedAt: 76000, receivedAt: 180000 },
    { source: 'B', id: 'B1-copy', revision: 1, description: 'Late copy', observedAt: 55000, receivedAt: 190000 }
  ],
  decisions: [{ t: 120000, action: 'Clarify', evidence: ['A1', 'B1', 'B2'], reason: 'Reason not supplied; rationale requires review' }],
  checkpoints: [['hidden script']], reason: 'unsubmitted', coordinationPending: true,
});
const metrics = { live: false, runEnded: true, activeHostile: 0, unresolved: 0, pending: 0, leakers: 0, defeated: 1 };
function makeRecord() {
  const record = {
    metadata: { build: 'sim', scenario: 'demo', source: 'EMBEDDED SIMULATION', reviewVersion: '1', startedAtMs: 0,
      initial: { inventory: [{ id: 'box', inventory: '3' }], architecture: 'demo', speed: 1 } },
    inventory: [{ id: 'box', inventory: '3' }], metrics: { ...metrics }, events: [], alertHistory: [],
    caseStudy: model.caseForReview(sample())
  };
  record.summary = model.reviewSummary(record.metrics, {}, record.caseStudy);
  record.manifest = model.trialManifest(record);
  return record;
}

test('missing rationale and open coordination preclude a complete review even with no arrivals', () => {
  const r = makeRecord();
  assert.match(r.summary.headline, /REVIEW INCOMPLETE/);
  assert.equal(r.summary.missing[0], 'D1');
  assert.equal(r.summary.open[0], 'case liaison');
  assert.doesNotMatch(r.summary.headline, /100|MET/);
  assert.equal(model.reviewSummary(metrics, { airspace: 'Unresolved', authority: 'Not requested' }, null).open.length, 1);
  assert.equal(model.reviewSummary({ ...metrics, openAlerts: 1 }, {}, null).incomplete, true);
  assert.equal(model.reviewSummary(metrics, {}, { ...r.caseStudy, coordinationPending: false, decisions: [] }).incomplete, true);
});
test('scores live inside the collapsed model section, never the replay overlay', () => {
  assert.match(html, /<details id="aarModel">[\s\S]*?<div class="aar-grid" id="aarModelGrid"/);
  assert.doesNotMatch(section('  function renderReplay(', '  let _modalReturn'), /assetIntegrity|\/100/);
});
test('an operator export omits unreceived reports, seed, script, instructor notes and draft text', () => {
  const record = makeRecord();
  record.metadata.initial.rngState = 72;
  record.metadata.seed = 42;
  record.instructorEvents = [{ msg: 'hidden' }];
  record.instructorScenario = { checkpoints: [['hidden']] };
  record.caseStudy = model.caseForReview({ ...sample(), elapsedMs: 120000, running: true });
  record.manifest = model.trialManifest(record);
  const projected = model.reviewForRole(record, false);
  assert.doesNotMatch(JSON.stringify(projected), /Correction|Late copy|rngState|seed|hidden|unsubmitted/);
  assert.equal(projected.caseStudy.reports.length, 2);
  assert.equal(model.reviewForRole(record, true).instructorEvents.length, 1);
});
test('case replay binds decisions to received revisions and ignores late copies', () => {
  const r = makeRecord(), c = r.caseStudy;
  assert.equal(c.decisions[0].evidence.join(','), 'A1,B1');
  assert.equal(model.evidenceAt(c.reports, 179999).at(-1).id, 'B1');
  assert.equal(model.evidenceAt(c.reports, 180000).at(-1).id, 'B2');
  assert.equal(model.evidenceAt(c.reports, 195000).at(-1).id, 'B2');
  const timeline = model.replayEvents(r, true);
  assert.equal(timeline.find(e => e.id === 'D1').t, 120000);
  assert.equal(timeline.find(e => e.id === 'B2').t, 180000);
  assert.match(model.debriefDraft(r).join('\n'), /D1, A1, B1.*Reason missing[\s\S]*Later revisions.*B2/);
});
test('crossing observations retain their IDs; a gap never falls through to hidden coordinates', () => {
  const point = (id, x, t) => ({ trackId: id, x: 999, y: 999, observation: { x, y: 2, observedAt: t, altMeters: 3 } });
  const read = tracks => model.replayPositions(tracks, track => track.observation);
  const initial = [point('A', -2, 0), point('B', 2, 0)];
  const first = read(initial);
  initial[0].x = 1234;
  assert.deepEqual(read(initial), first);
  assert.equal(read([{ x: 5, trackId: 'C' }]).length, 0);
  assert.equal(first[0].altitude, null);
  const last = [point('B', -2, 6000), point('A', 2, 6000)];
  last[1].observation.altitudeDatum = 'SIM_LOCAL';
  const frames = [{t:0,snap:first},{t:1800,snap:read(initial)},{t:6000,snap:read(last)}];
  const sampled = model.sampleReplay(frames, 2, 4);
  assert.equal(sampled.sampled, true);
  assert.equal(model.frameAt(sampled.frames, -1), null);
  const xAt = ms => model.frameAt(sampled.frames, ms).snap.find(p => p.id === 'A');
  assert.equal(xAt(5999).x, -2);
  assert.equal(xAt(5999).observedAt, 0);
  assert.equal(xAt(6000).x, 2);
  assert.equal(xAt(6000).altitude, 3);
});
test('a recovered node preserves both transitions and alert revisions in history', () => {
  const r = makeRecord();
  r.events = [{id:'E1',t:100,nodeTransition:'lost'}, {id:'E2',t:1300,nodeTransition:'restored'}];
  r.alertHistory = [{eventId:'A1',missionMs:110,id:1,revision:1,event:'opened'}, {eventId:'A2',missionMs:250,id:1,revision:2,event:'acknowledged'}];
  assert.equal(model.nodeHistory(r.events).nodeLosses, 1);
  assert.equal(model.nodeHistory(r.events).nodeRecoveries, 1);
  assert.equal(model.replayEvents(r, false).map(e => e.id).join(','), 'E1,A1,A2,E2');
});
test('repeated scripted inputs yield the same state; mismatched or altered trials cannot pair', () => {
  const left = makeRecord(), right = makeRecord();
  assert.deepEqual(model.replayEvents(left, true), model.replayEvents(right, true));
  assert.deepEqual(model.debriefDraft(left), model.debriefDraft(right));
  assert.deepEqual(left.summary, right.summary);
  assert.match(model.compareCases(left, JSON.parse(JSON.stringify(right))), /^Matched case inputs/);
  right.inventory[0].inventory = '2';
  assert.match(model.compareCases(left, right), /Unmatched inputs · inventory/);
  const late = makeRecord();
  late.caseStudy.reports[1].receivedAt += 100;
  assert.match(model.compareCases(left, late), /Unmatched inputs · reports/);
  const changed = JSON.parse(JSON.stringify(left));
  changed.inventory[0].inventory = '5';
  assert.match(model.compareCases(left, changed), /differ from the manifest/);
  const partial = makeRecord();
  partial.caseStudy.elapsedMs = 1000;
  partial.manifest = model.trialManifest(partial);
  assert.match(model.compareCases(left, partial), /Illustrative only/);
});

test('rendered headline, clipboard and JSON agree; subsequent input cannot mutate a final review', () => {
  const fields = new Map();
  function $(id) {
    if (!fields.has(id)) fields.set(id, { setAttribute() {}, querySelector: () => null });
    return fields.get(id);
  }
  const S = {
    events: [{t:0,msg:'Run seed 42'}, {t:2000,msg:'Node lost',nodeTransition:'lost'},
      {t:3100,msg:'Node restored',nodeTransition:'restored'}, {audience:'INSTRUCTOR',msg:'hidden'}],
    tracks: new Map([
      ['recorded', {identity:'UNKNOWN',observation:{x:1,y:2}}],
      ['unobserved', {identity:'HOSTILE'}],
    ]), pendingEng:new Set(), workspaceMode:'practice', coordination:{authority:'Pending exercise review'},
    runInitial:{rngState:1234, inventory:[{id:'A'}]}, runId:'test', runStart:0, reviewEndedAt:5000, reviewNotes:[],
    stats:{defeatTimes:[], engagements:0, defeated:0, leakers:0}, effectors:[], replay:[], echelon:{},
    unresolvedExits:[], caseStudy:sample(), alertHistory:[], live:false
  };
  const ui = vm.createContext({
    S, $, SCN:{label:'Fictional'}, ASSET:{name:'Demo'}, SENSORS:[], COP_VERSION:'v', COP_BUILD:'build',
    SEED:42, nowClock:()=> '10:00', missionNow:()=> 5000, fmtCost:String, isRed:()=>false, operatorPosition:t => t.observation,
  });
  const until = (a,b) => a + section(a,b);
  vm.runInContext(until('  function reviewPercent(', '  function downloadReview()') +
    until('  function inventoryRecords()', '  function inventoryPanel()') +
    until('  function esc(s)', '  let _modalReturn'), ui);
  S.finalSnapshot = ui.captureReview();
  S.aarSnapshot = S.finalSnapshot;
  ui.buildAAR(S.finalSnapshot);
  const record = ui.reviewExport();
  assert.equal($('aarVerdict').textContent, record.summary.headline + ' ' + record.summary.detail);
  assert.ok(ui.aarPlainText().includes(record.summary.detail));
  assert.equal(record.metrics.observedDefeatPct, null);
  assert.equal(record.metrics.nodeLosses, 1);
  assert.equal(record.metrics.activeHostile, 0);
  assert.equal(record.metrics.unresolved, 1);
  assert.equal(record.eventIndex.exercise[0].t, 2000);
  assert.equal(record.eventIndex.evidenceCase.find(e => e.id === "D1").t, 120000);
  assert.equal(record.metrics.nodeLost, false);
  assert.doesNotMatch(JSON.stringify(record), /hidden|rngState|Run seed/);
  assert.equal(record.draftReview, 'Unreviewed template');
  const before = JSON.stringify(S.finalSnapshot);
  S.caseStudy.decisions[0].reason = 'revision after end';
  S.events.push({t:8000,msg:'late event'});
  S.reviewNotes.push({runId:'test',text:'annotation',createdAt:'2026-12-25T14:00:00Z'});
  $('aarChecked').checked = true;
  assert.equal(ui.reviewExport().reviewNotes.length, 1);
  assert.equal(ui.reviewExport().draftReview, 'Reviewed by user');
  assert.equal(JSON.stringify(S.finalSnapshot), before);
  $('repDomain').value = 'case';
  ui.renderReplay(120000, 'D1');
  assert.match($('repEvidence').innerHTML, /Clarify/);
  assert.doesNotMatch($('repEvidence').innerHTML, /Correction/);
  ui.renderReplay(180000);
  assert.match($('repEvidence').innerHTML, /Correction/);
});
