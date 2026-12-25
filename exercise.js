/* Shared fictional exercise. No operational sensor, weapon, or release interfaces. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  // Only the published workstation sends exercise data off-origin. Local
  // FastAPI, offline previews and other copies never connect to hosted rooms.
  const published = location.origin === 'https://cuas.insightfuldefense.com';
  const API = (published ? 'https://cuas-c2-exercise.shane0372.workers.dev' : '') + '/api/exercise';
  const SESSION_KEY = 'cuas.exercise.session.v1';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const dateMs = value => value == null || value === '' ? NaN : typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : Date.parse(value);
  const iso = ms => new Date(ms).toISOString();
  const utc = value => Number.isFinite(dateMs(value)) ? new Date(dateMs(value)).toISOString().replace('T',' ').replace(/\.\d{3}Z$/, ' UTC') : 'Unavailable';
  const shortTime = value => Number.isFinite(dateMs(value)) ? new Date(dateMs(value)).toISOString().slice(11,19) + 'Z' : 'Time unavailable';
  const ageText = (value, now = referenceTime()) => {
    const at = dateMs(value); if (!Number.isFinite(at)) return 'Unavailable';
    const age = Math.max(0, Math.floor((now - at) / 1000));
    return age < 60 ? age + 's' : age < 3600 ? Math.floor(age / 60) + 'm ' + age % 60 + 's' : Math.floor(age / 3600) + 'h ' + Math.floor(age % 3600 / 60) + 'm';
  };
  const duration = seconds => {
    const n = Math.max(0, Math.floor(Number(seconds) || 0));
    return (n >= 3600 ? String(Math.floor(n / 3600)).padStart(2,'0') + ':' : '') + String(Math.floor(n / 60) % 60).padStart(2,'0') + ':' + String(n % 60).padStart(2,'0');
  };
  let state = null, currentState = null, session = null, health = null, healthChecked = false, selectedId = null;
  let online = false, historical = false, fetching = false, refreshDone = Promise.resolve(), lastSync = 0, tak = null;
  let dialogHandler = null, dialogReturnFocus = null, busy = false, toastTimer = null, pendingInvite = '';
  let socket = null, live = false, retry = null, handshake = null, reconnects = 0, invalidated = false;
  let suspended = false, expired = false, submitting = false;
  const hosted = () => published || health?.hosted;
  try { session = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); } catch (_) { /* An unavailable local session is not a connected session. */ }
  const controller = () => state?.participant?.role === 'controller';
  const canWrite = () => Boolean(session?.token && online && !historical && !busy && state?.room?.status !== 'ended');
  const canReview = () => canWrite() && ['controller','reviewer'].includes(state?.participant?.role);
  const referenceTime = () => historical ? dateMs(state?.snapshotAt || state?.events?.at(-1)?.at || state?.events?.at(-1)?.createdAt || state?.serverTime) : Date.now();
  const actorName = id => state?.participants?.find(p => p.id === id)?.name || (typeof id === 'object' ? id?.name : id) || 'System';
  const reports = () => Array.isArray(state?.reports) ? state.reports : [];
  const requests = () => Array.isArray(state?.requests) ? state.requests : [];
  const report = () => reports().find(r => r.id === selectedId) || null;
  const show = (id, value) => { $(id).hidden = !value; };
  const setText = (id, value) => { const next = String(value ?? ''); if ($(id).textContent !== next) { $(id).textContent = next; delete $(id).dataset.rendered; } };
  function markup(id, html) {
    const target = $(id);
    if (target.dataset.rendered === html) return;
    const focused = target.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused && {id:focused.id, reportId:focused.dataset.reportId, action:focused.dataset.requestAction, requestId:focused.dataset.requestId};
    target.innerHTML = html; target.dataset.rendered = html;
    if (focusKey) {
      const replacement = focusKey.id ? $(focusKey.id) : [...target.querySelectorAll('button')].find(b => focusKey.reportId ? b.dataset.reportId === focusKey.reportId : b.dataset.requestAction === focusKey.action && b.dataset.requestId === focusKey.requestId);
      replacement?.focus({preventScroll:true});
    }
  }
  function toast(message, error = false) {
    clearTimeout(toastTimer); setText('toast', message); $('toast').className = 'toast' + (error ? ' error' : ''); show('toast', true);
    toastTimer = setTimeout(() => show('toast', false), error ? 10000 : 6500);
  }
  const reviewDrafts = new Map();
  // Only pre-recorded, generic cues. Text, names and identifiers never
  // become audio or leave the room for narration.
  const cues = new Map([
    ['participant.joined','joined'], ['clock.start','running'], ['clock.resume','running'],
    ['clock.pause','paused'], ['report.created','report'], ['report.corrected','report'],
    ['request.created','assigned'], ['request.acknowledged','acknowledged'],
    ['request.resolved','resolved'], ['handover.offered','offered'],
    ['handover.accepted','accepted'], ['clock.end','ended']
  ]);
  let voice = null;
  function muteVoice() {
    const previous = voice;
    voice = null;
    if (previous) previous.pause();
    $('voiceButton').setAttribute('aria-pressed','false');
    setText('voiceButton','Voice off');
  }
  async function playCue(name) {
    const player = voice;
    if (!player || !player.paused || !name) return;
    try {
      player.src = './audio/' + name + '.mp3';
      await player.play();
    } catch (_) {
      if (player !== voice) return;
      muteVoice();
      toast('Spoken cues are unavailable. Follow the incident ledger for updates.',true);
    }
  }
  $('voiceButton').onclick = () => {
    if (voice) { muteVoice(); return; }
    if (!hosted() || !session || !online || historical) return;
    voice = new Audio();
    $('voiceButton').setAttribute('aria-pressed','true');
    setText('voiceButton','Voice on');
    playCue('ready');
  };
  function announceLatest(delta) {
    const event = delta.events.at(-1);
    if (!voice || !event || historical || document.hidden) return;
    const age = dateMs(delta.serverTime) - dateMs(event.at);
    if (!(age >= 0 && age <= 5000)) return;
    playCue(event.type === 'scenario.checkpoint' && event.payload?.report ? 'report' : cues.get(event.type));
  }
  function saveSession(value) {
    if (session?.token !== value?.token) {
      stopLive(); muteVoice();
      reviewDrafts.clear();
      currentState = null; tak = null; lastSync = 0; selectedId = null;
      online = false; expired = false; historical = false; reconnects = 0;
      $('reportSearch').value = '';
      show('replayBanner',false);
      state = value ? waitingState(value) : previewState();
    }
    session = value;
    try { if (value) sessionStorage.setItem(SESSION_KEY, JSON.stringify(value)); else sessionStorage.removeItem(SESSION_KEY); }
    catch (_) { toast('This browser cannot retain the session in this tab. Keep the page open.', true); }
    render();
  }
  function stopLive() {
    clearTimeout(handshake); clearTimeout(retry); retry = null;
    const old = socket;
    socket = null; live = false; invalidated = false;
    if (old) old.close();
  }
  function connectLive() {
    if (!session?.token || expired || suspended || socket || retry || health?.realtime !== 'websocket') return;
    if (!window.WebSocket || !API.startsWith('https://')) return;
    // Never put the session credential into a URL or a retry/error message.
    let client;
    const reconnect = () => {
      const delay = Math.min(30000, 1000 * 2 ** Math.min(5, reconnects++));
      retry = setTimeout(() => { retry = null; connectLive(); }, delay + Math.random() * 500);
    };
    try {
      client = new WebSocket(API.replace(/^https:/,'wss:') + '/live', ['cuas-v1', 'session.' + session.token]);
    } catch (_) { reconnect(); return; }
    socket = client;
    // A proxy can accept the upgrade and never forward notifications.
    handshake = setTimeout(() => { if (socket === client && !live) client.close(); }, 8000);
    client.onmessage = ({data}) => {
      if (client !== socket || (data !== 'ready' && data !== 'changed')) return;
      clearTimeout(handshake);
      live = true; reconnects = 0;
      // Notifications contain no room data. Fetch the authenticated delta.
      // Coalesce bursts, retaining a final read if the first is still in flight.
      if (fetching) invalidated = true;
      else refresh();
    };
    client.onclose = () => {
      if (client !== socket) return;
      clearTimeout(handshake);
      socket = null; live = false; updateAges();
      reconnect();
      refresh();
    };
  }
  async function api(path, {method='GET', body, setupKey, raw=false, authenticated=true, timeout=10000} = {}) {
    const abort = new AbortController(); const timer = setTimeout(() => abort.abort(), timeout);
    const headers = {'Accept':raw ? '*/*' : 'application/json'};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (authenticated && session?.token) headers.Authorization = 'Bearer ' + session.token;
    if (setupKey) headers['X-Setup-Key'] = setupKey;
    try {
      const response = await fetch(API + path, {method, headers, body:body === undefined ? undefined : JSON.stringify(body), signal:abort.signal, cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer', redirect:'error'});
      if (!response.ok) {
        let data; try { data = await response.json(); } catch (_) { data = null; }
        const detail = data?.detail ?? data?.error ?? data?.message;
        const message = typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map(x => x.msg || x.message || 'Invalid field').join('; ') : response.status === 401 ? 'This session is unavailable or has expired. Join with a new invitation.' : response.status === 409 ? 'The record changed while you were editing. Your draft is preserved. Review the current version before submitting again.' : 'Service returned HTTP ' + response.status + '.';
        const error = new Error(message); error.status = response.status; error.detail = data; throw error;
      }
      if (raw) return response;
      if (!(response.headers.get('content-type') || '').includes('application/json')) throw new Error('The shared exercise service is not available at this address.');
      return await response.json();
    } finally { clearTimeout(timer); }
  }
  function mergeRoomUpdate(previous, update) {
    // A cursor belongs to a room. Global event IDs may have gaps from other
    // rooms, so validate the room count and ordering, not consecutive IDs.
    if (update.after == null) return update;
    if (!previous || previous.room.id !== update.room.id || previous.latestSeq !== update.after ||
        previous.participant.id !== update.participant.id || !Array.isArray(update.events)) return null;
    let seq = previous.latestSeq;
    for (const event of update.events) {
      if (!Number.isSafeInteger(event.seq) || event.seq <= seq) return null;
      seq = event.seq;
    }
    if (seq !== update.latestSeq || previous.events.length + update.events.length !== update.capacity?.eventsUsed) return null;
    const {after, changes, ...meta} = update;
    const merged = {...previous, ...meta, events:previous.events.concat(update.events)};
    for (const [key, rows] of Object.entries(changes)) {
      if (!['reports','participants','requests','handovers','takAttempts'].includes(key) || !Array.isArray(rows)) return null;
      const items = new Map((previous[key] || []).map(item => [item.id, item]));
      for (const row of rows) items.set(row.id, row);
      merged[key] = [...items.values()];
    }
    return merged;
  }
  async function refresh(force = false) {
    if (fetching) { if (force) { await refreshDone; return refresh(true); } return; }
    if (!session?.token || !health || expired || suspended) return;
    let finishRefresh;
    refreshDone = new Promise(resolve => { finishRefresh = resolve; });
    fetching = true;
    const sessionAtStart = session;
    try {
      const previous = currentState, started = performance.now();
      const update = await api(previous?.latestSeq ? '/state?after=' + previous.latestSeq : '/state');
      if (sessionAtStart !== session) return;
      const merged = mergeRoomUpdate(previous, update);
      const fresh = merged || await api('/state');
      if (sessionAtStart !== session) return;
      if (merged && online && previous && update.after === previous.latestSeq) announceLatest(update);
      const changed = !online || !previous || previous.latestSeq !== fresh.latestSeq || state !== previous || update.after == null;
      currentState = fresh; online = true; lastSync = Date.now();
      const tick = performance.now();
      anchor = {id:fresh.room.id, tick, seconds:fresh.room.elapsedSeconds + Math.min(.8,(tick-started)/2000)};
      if (!historical) {
        state = fresh;
        if (changed) render(); else updateAges();
      } else renderConnection();
      connectLive();
      if (!hosted() && (!tak || force || Date.now() - (tak._checkedAt || 0) > 15000)) {
        try {
          const status = await api('/tak/status');
          if (sessionAtStart !== session) return;
          tak = {...status, _checkedAt:Date.now()}; renderTak();
        } catch (_) {
          if (sessionAtStart !== session) return;
          tak = {configured:false, unavailable:true, _checkedAt:Date.now()}; renderTak();
        }
      }
    } catch (error) {
      if (sessionAtStart !== session) return;
      if (error.status === 401 || error.status === 410) { expired = true; stopLive(); muteVoice(); }
      online = false; renderConnection(); renderControls();
    } finally {
      fetching = false; finishRefresh();
      if (invalidated) { invalidated = false; refresh(); }
    }
  }
  function waitingState(value) {
    return {
      room:{id:value.roomId, name:'Waiting for shared room', status:'pending', scenarioStep:-1,
        checkpointSummary:'No exercise records received yet. The service will retry automatically.'},
      participant:value.participant, participants:[], reports:[], requests:[], handovers:[], events:[]
    };
  }
  function previewState() {
    const now = Date.now();
    return {
      room:{id:'preview',name:'Washington-area evidence exercise',status:'preview',createdAt:iso(now - 150000),elapsedSeconds:120,scenarioStep:1,
        checkpointTitle:'Conflicting source reports',checkpointSummary:'Two sources disagree. Compare their reports and record what remains unknown.'},
      participant:{id:'visitor',name:'Visitor',role:'observer'},
      participants:[{id:'preview-control',name:'Exercise Control',role:'controller'},{id:'preview-review',name:'Evidence Reviewer',role:'reviewer'}],
      reports:[
        {id:'TRAIN-A',title:'Source A: object classification unresolved',text:'Fictional observer reports a small airborne object near the exercise reference point. No independent confirmation is available. Request a human review; do not infer intent from location.',source:'Fictional observer A',observedAt:iso(now-95000),receivedAt:iso(now-82000),lat:38.903,lon:-77.055,version:1,revisions:[],createdBy:'preview-control'},
        {id:'TRAIN-B',title:'Source B: possible biological observation',text:'A second fictional observer describes the same area as possible bird activity. The observations conflict and require clarification. This preview has no live sensor connection.',source:'Fictional observer B',observedAt:iso(now-65000),receivedAt:iso(now-57000),lat:38.879,lon:-77.016,version:1,revisions:[],createdBy:'preview-control'}
      ],
      requests:[{id:'preview-request',reportId:'TRAIN-A',requestedVersion:1,assigneeId:'preview-review',summary:'Compare source accounts and record the unresolved disagreement.',status:'open',createdAt:iso(now-40000),createdBy:'preview-control'}],
      handovers:[],events:[{seq:3,type:'request.created',actorId:'preview-control',createdAt:iso(now-40000),summary:'Human review assigned to Evidence Reviewer'},{seq:2,type:'report.created',actorId:'preview-control',createdAt:iso(now-57000),summary:'Source B reported possible biological activity'},{seq:1,type:'report.created',actorId:'preview-control',createdAt:iso(now-82000),summary:'Source A report received; classification unresolved'}],latestSeq:3,serverTime:iso(now)
    };
  }
  function renderConnection() {
    const connected = Boolean(session && online);
    const status = !healthChecked ? 'CONNECTING' : expired ? 'SESSION EXPIRED' : historical ? 'HISTORICAL' : connected ? 'CONNECTED' : session ? 'CONNECTION LOST' : health ? 'SERVICE READY' : 'READ-ONLY PREVIEW';
    setText('connectionStatus', status);
    $('connectionStatus').className = 'pill ' + (historical ? '' : connected ? 'good' : 'warn');
    $('connectionBanner').className = 'connection-banner' + (connected && !historical ? ' connected' : '');
    if (!healthChecked) setText('connectionBanner', 'Checking the shared exercise service…');
    else if (expired) setText('connectionBanner', 'This session is no longer valid. Use Session to leave this tab’s session and join with a new invitation.');
    else if (historical) setText('connectionBanner', 'Historical evidence snapshot. All changes are disabled. Return to the current incident to continue coordination.' + (!online ? ' The connection to the current incident is unavailable.' : ''));
    else if (connected && hosted()) setText('connectionBanner', 'Shared training room · Fictional data only · Export before ' + utc(dateMs(state.room.createdAt) + 86400000) + ' when the room expires.');
    else if (connected) setText('connectionBanner', 'Shared training room. Reports and decisions are saved by the service. Source age describes the evidence, not the connection.');
    else if (session) setText('connectionBanner', lastSync ? 'Connection unavailable. Showing the last received snapshot. Changes are disabled until the service reconnects. Open drafts are preserved.' : 'Waiting for the first room update. Changes are disabled until the service connects.');
    else if (health) setText('connectionBanner', 'Shared exercise service is available. Create a room or use a named invitation to participate. The example below is a read-only preview.');
    else if (published) setText('connectionBanner', 'Shared service unavailable. This example is read-only. Select Join / create to retry.');
    else markup('connectionBanner', 'Read-only preview. Shared participants, saved decisions, and TAK exchange require the exercise service.<a id="localServiceLink" href="http://127.0.0.1:8787/exercise.html">Open local exercise service ↗</a>');
    setText('participantName', session ? state?.participant?.name || session?.participant?.name || 'Participant' : 'Visitor');
    setText('participantRole', session ? state?.participant?.role || session?.participant?.role || 'participant' : 'Read-only preview');
    setText('sessionButton', session ? 'Session' : 'Join / create');
    $('sessionButton').disabled = !healthChecked || busy;
    show('voiceButton', Boolean(hosted() && session));
    $('voiceButton').disabled = !voice && (!online || historical);
    const capacity = !historical && session && state?.capacity;
    const low = capacity?.nearLimit && state.room.status !== 'ended';
    $('capacityNotice').classList.toggle('warn', Boolean(low));
    setText('capacityNotice', !capacity ? 'To resume a previous run, return to its tab' :
      state.room.status === 'ended' ? 'Exercise ended · Export the complete record for review' :
      (low ? 'Low capacity · End and export soon · ' : 'Available · ') +
      Math.max(0, capacity.eventsRemaining) + ' events · ' + Math.max(0, capacity.bytesRemaining).toLocaleString() +
      ' bytes · Closure reserved');
    setText('footerState', historical ? 'Historical sequence ' + (state?.throughSeq ?? 'unknown') : session ? (online ? 'Shared service · Record ' : 'Offline snapshot · Record ') + (state?.latestSeq ?? 0) : 'Public preview · No shared room joined');
    updateAges();
  }
  // Extrapolate only from an authenticated room sample. All clients use the
  // same paths and phase. Pauses, replay and final snapshots use exact time.
  let anchor = null, evidenceView = false, pickedTrack = null;
  let animation = 0, lastPaint = 0, lastReadout = 0;
  const frame = $('simFrame'), workspace = document.querySelector('.workspace');
  function roomSeconds() {
    const room = state?.room;
    if (!room || historical || room.status !== 'running' || anchor?.id !== room.id) return room?.elapsedSeconds || 0;
    if (!online) anchor.stop ??= performance.now();
    return anchor.seconds + ((anchor.stop ?? performance.now()) - anchor.tick) / 1000;
  }
  function paintShared(now, force = false) {
    const room = state?.room;
    if ($('simPanel').hidden || !room?.map || !frame.contentWindow?.sharedPlot) return;
    const picture = room.map;
    const moving = online && !historical && room.status === 'running' && !picture.feedHeld;
    if (!force && now - lastPaint < (moving ? 30 : 90)) return;
    lastPaint = now;
    const rows = frame.contentWindow.sharedPlot(picture, roomSeconds(), pickedTrack, $('simBase').value, room.id);
    if (!rows.length || (!force && now - lastReadout < 240)) return;
    lastReadout = now;
    const buttons = $('simTracks').children;
    for (let i=0; i<rows.length; i++) {
      const point = rows[i], track = picture.tracks[i], button = buttons[i];
      if (!button || point.id !== button.dataset.trackId) continue;
      if (button.dataset.x !== String(point.x)) button.dataset.x = point.x;
      if (button.dataset.y !== String(point.y)) button.dataset.y = point.y;
      if (point.id === pickedTrack) {
        setText('simTrackInfo', [point.id,track.label,track.identity,track.altMeters+' m alt',
          'E '+point.x+' m · N '+point.y+' m'].join(' · '));
      }
    }
  }
  function animateShared(now) {
    animation = requestAnimationFrame(animateShared);
    paintShared(now);
  }
  function pickTrack(id) {
    pickedTrack = id;
    for (const button of $('simTracks').children) {
      const selected = button.dataset.trackId === id;
      button.setAttribute('aria-pressed',String(selected));
      if (selected) button.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    if (!id) setText('simTrackInfo','Select a track for details · Drag to pan · Scroll to zoom');
    paintShared(performance.now(),true);
  }
  function expandMap(on) {
    workspace.classList.toggle('map-wide',on);
    $('simExpand').setAttribute('aria-pressed',String(on));
    setText('simExpand',on ? 'Restore layout' : 'Expand map');
  }
  function orderedAlerts() {
    // Most recent first within each priority.
    return [...state.room.map.alerts].reverse().sort((a,b) =>
      Number(b.severity === 'critical') - Number(a.severity === 'critical'));
  }
  function alertText(item) {
    return duration(item.atSeconds)+' · '+item.id+' · '+item.message;
  }
  function renderSim(control) {
    const picture = session && state?.room?.map;
    const visible = !!picture && !evidenceView;
    show('simNotices',!!picture);
    show('simPanel',visible);
    show('evidenceMap',!visible);
    show('simToMap',!!picture);
    if (!visible) {
      cancelAnimationFrame(animation); animation = 0;
      expandMap(false);
    }
    if (!picture) {
      if (frame.hasAttribute('src')) frame.removeAttribute('src');
      $('simTracks').replaceChildren();
      pickedTrack = null; evidenceView = false;
      setText('simAlertText',''); setText('simTrackInfo','');
      return;
    }
    const {revision,generation,scenario,weather,daylight,feedHeld,tracks,alerts} = picture;
    Object.assign($('simPanel').dataset,{revision,generation,scenario,held:feedHeld,alerts:alerts.length});
    $('simScenario').value = scenario;
    $('simWeather').value = weather;
    $('simDaylight').value = daylight;
    for (const id of ['simScenario','simWeather','simDaylight','simReset','simHold']) $(id).disabled = !control;
    $('simAdd').disabled = !control || feedHeld || tracks.length >= 60;
    $('simAlert').disabled = !control || alerts.length >= 24;
    $('simAck').disabled = !control || !alerts.length;
    $('simAll').disabled = !alerts.length;
    setText('simHold',feedHeld ? 'Restore feed' : 'Hold feed');
    const mode = historical ? 'REPLAY' : !online ? 'OFFLINE' : state.room.status.toUpperCase();
    setText('simStatus',mode + (feedHeld ? ' · FEED HELD' : ' · SHARED'));
    setText('simCount',tracks.length+' TRACKS');
    const top = orderedAlerts()[0];
    setText('simAll',alerts.length + (alerts.length === 1 ? ' alert' : ' alerts'));
    setText('simAlertText',top ? alertText(top) : 'No open map alerts');
    if (top) $('simNotices').dataset.level = top.severity;
    else delete $('simNotices').dataset.level;
    if (!visible) return;
    if (!frame.hasAttribute('src')) frame.src = './index.html?roomMap=1&v=1.5.0';
    const list = $('simTracks');
    if (tracks.length !== list.childElementCount || tracks.some((t,i) => t.id !== list.children[i].dataset.trackId)) {
      const buttons = tracks.map(track => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.trackId = track.id;
        button.dataset.identity = track.identity;
        button.textContent = track.id.slice(-2)+' '+track.identity;
        button.title = track.id+' · '+track.label+' · '+track.altMeters+' m';
        button.setAttribute('aria-label',button.title+' · '+track.identity);
        return button;
      });
      list.replaceChildren(...buttons);
      pickTrack(tracks.some(t => t.id === pickedTrack) ? pickedTrack : null);
    }
    paintShared(performance.now(),true);
    if (!animation) animation = requestAnimationFrame(animateShared);
  }
  function changeMap(action,value) {
    if (!controller() || !canWrite()) return;
    return mutate('/map',{action,expectedRevision:state.room.map.revision,value});
  }
  for (const [id,action] of [['simScenario','scenario'],['simWeather','weather'],['simDaylight','daylight']]) {
    $(id).onchange = safeAction(() => changeMap(action,$(id).value));
  }
  $('simAdd').onclick = safeAction(() => changeMap('add'));
  $('simReset').onclick = safeAction(() => changeMap('reset'));
  $('simHold').onclick = safeAction(() => changeMap(state.room.map.feedHeld ? 'restore' : 'hold'));
  $('simAlert').onclick = safeAction(() => changeMap('alert'));
  $('simAck').onclick = safeAction(() => changeMap('ack',orderedAlerts()[0].id));
  $('simAll').onclick = () => openDialog('Open alerts at '+duration(roomSeconds()),
    orderedAlerts().map(a => '<p><strong>'+esc(a.severity.toUpperCase())+'</strong> '+esc(alertText(a))+'</p>').join(''),
    {submit:null,cancel:'Close'});
  $('simExpand').onclick = () => expandMap(!workspace.classList.contains('map-wide'));
  $('simToEvidence').onclick = () => { evidenceView = true; render(); $('simToMap').focus(); };
  $('simToMap').onclick = () => { evidenceView = false; render(); $('simToEvidence').focus(); };
  $('simTracks').onclick = e => {
    const button = e.target.closest('[data-track-id]');
    if (button) pickTrack(button.dataset.trackId);
  };
  $('simBase').onchange = () => {
    show('simCredit',$('simBase').value === 'SAT');
    paintShared(performance.now(),true);
  };
  frame.addEventListener('load',() => paintShared(performance.now(),true));
  frame.addEventListener('picktrack',e => pickTrack(e.detail));
  frame.addEventListener('localtactical',() => { $('simBase').value = 'TAC'; $('simBase').onchange(); });

  function renderControls() {
    const write = canWrite(), control = write && controller(), editable = canReview(), ended = state?.room?.status === 'ended';
    renderSim(control);
    $('inviteButton').disabled = !control;
    const canTransfer = state.participants?.some(p => p.id !== state.participant?.id && p.role === 'reviewer');
    $('handoverButton').disabled = !control || !canTransfer || state.handovers?.some(h => h.status === 'pending');
    $('handoverButton').title = canTransfer ? 'Offer responsibility to a reviewer' : 'A reviewer must join before transfer';
    $('clockButton').disabled = !control || ended;
    $('clockButton').textContent = state?.room?.status === 'running' ? 'Pause' : state?.room?.status === 'paused' ? 'Resume' : 'Start exercise';
    $('advanceButton').disabled = !control || ended || Number(state?.room?.scenarioStep) >= 5;
    $('endButton').disabled = !control || ended;
    $('newReportButton').disabled = !editable;
    $('reviseReportButton').disabled = !editable || !report();
    $('requestReviewButton').disabled = !editable || !report();
    $('sessionButton').disabled = !healthChecked || busy;
    for (const id of ['exportButton','replayButton']) $(id).disabled = !session || !online || busy || historical;
    $('takExportButton').disabled = hosted() || $('exportButton').disabled;
    $('takSendButton').disabled = hosted() || !control || !tak?.configured || Boolean(tak?.pendingAttemptId) || historical;
    document.querySelectorAll('[data-request-action]').forEach(button => {
      const request = requests().find(r => r.id === button.dataset.requestId);
      const action = button.dataset.requestAction;
      const report = reports().find(r => r.id === request?.reportId);
      const acked = request?.status === 'acknowledged' && request.acknowledgedVersion === report?.version;
      button.disabled = !editable || !request || !report || request.assigneeId !== state?.participant?.id ||
        request.status === 'resolved' || (action === 'ack' ? acked : !acked);
    });
    document.querySelectorAll('[data-handover-action]').forEach(button => button.disabled = !write);
  }
  function render() {
    if (!state) return;
    if (!reports().some(r => r.id === selectedId)) selectedId = reports()[0]?.id || null;
    setText('roomName', state.room?.name || 'Shared exercise');
    setText('roomStatus', historical ? 'HISTORICAL' : state.room?.status || 'unknown');
    $('roomStatus').className = 'pill ' + (state.room?.status === 'running' && !historical ? 'good' : '');
    const step = Number(state.room?.scenarioStep);
    setText('checkpointLabel', step >= 0 ? 'Case checkpoint ' + (step + 1) + ' / 6' : 'Case not started');
    setText('caseTitle', state.room.checkpointTitle || 'Shared evidence review');
    setText('caseSummary', state.room.checkpointSummary || 'Start the fictional case or submit a training report. Each checkpoint is advanced by the controller so discussion can take the time it needs.');
    setText('activeParticipantCount', state.participants?.length || 0);
    setText('openRequestCount', requests().filter(r => r.status !== 'resolved').length);
    renderConnection(); renderReports(); renderEvidence(); renderRequests(); renderEvents(); renderTak(); renderControls(); updateAges(); drawMap();
  }
  function renderReports() {
    const filter = $('reportSearch').value.trim().toLowerCase();
    const visible = reports().filter(r => [r.title,r.source,r.id,r.text].some(x => String(x || '').toLowerCase().includes(filter)));
    setText('reportCount', reports().length);
    markup('reportList', visible.length ? visible.map(r => `<div role="listitem"><button class="report-item" type="button" data-report-id="${esc(r.id)}" aria-current="${r.id === selectedId}"><span class="report-item-top"><span>${esc(r.id)}</span><span>REV ${esc(r.version || 1)}</span></span><span class="report-item-title">${esc(r.title)}</span><span class="report-item-source">${esc(r.source || 'Source unavailable')}</span><span class="report-item-age">Observation age <span data-age-at="${esc(r.observedAt || '')}">Unavailable</span></span></button></div>`).join('') : `<p class="empty-state">${filter ? 'No reports match this filter.' : 'No reports received. Add a fictional report or advance the evidence case.'}</p>`);
    updateAges();
  }
  function renderEvidence() {
    const r = report();
    setText('selectedReportVersion', r ? 'REV ' + (r.version || 1) : 'NO SELECTION');
    setText('mapSelection', r ? r.title : 'Fictional Washington-area exercise');
    if (!r) { markup('evidenceDetail','<p class="empty-state">Select a report to inspect its source, observation time, receipt time, and correction history.</p>'); return; }
    const location = Number.isFinite(Number(r.lat)) && Number.isFinite(Number(r.lon)) && r.lat != null && r.lon != null ? Number(r.lat).toFixed(5) + ', ' + Number(r.lon).toFixed(5) : 'Not supplied';
    const revisionHTML = (r.revisions || []).map((rev,i) => `<div class="revision-item"><strong>Revision ${esc(rev.version || i + 1)} · ${esc(actorName(rev.actor || rev.createdBy || rev.actorId || rev.authorId))}</strong><span>${esc(utc(rev.createdAt || rev.revisedAt || rev.receivedAt || rev.at))}</span>${rev.reason ? `<p>Reason: ${esc(rev.reason)}</p>` : ''}<details><summary>Evidence at this revision</summary><p>Source: ${esc(rev.source || 'Unavailable')}<br>Observed: ${esc(utc(rev.observedAt))}<br>Received: ${esc(utc(rev.receivedAt))}</p><p>${esc(rev.text || rev.previousText || 'No wording available')}</p></details></div>`).join('');
    markup('evidenceDetail', `<h3 class="report-heading">${esc(r.title)}</h3><div class="report-body">${esc(r.text)}</div><dl class="detail-grid"><div><dt>Source</dt><dd>${esc(r.source || 'Unavailable')}</dd></div><div><dt>Recorded by</dt><dd>${esc(actorName(r.createdBy))}</dd></div><div><dt>Observed at</dt><dd>${esc(utc(r.observedAt))}</dd></div><div><dt>Received at</dt><dd>${esc(utc(r.receivedAt))}</dd></div><div><dt>Observation age</dt><dd class="age" data-age-at="${esc(r.observedAt || '')}">Unavailable</dd></div><div><dt>Receipt age</dt><dd data-age-at="${esc(r.receivedAt || '')}">Unavailable</dd></div><div><dt>Reported location</dt><dd>${esc(location)}</dd></div><div><dt>Evidence status</dt><dd>Human review required</dd></div></dl>${r.attachment ? `<section class="evidence-section"><h3>Source attachment</h3><button id="viewAttachmentButton" type="button" class="small">Open ${esc(r.attachment.name || 'text attachment')}</button></section>` : ''}<section class="evidence-section"><h3>Correction history</h3>${revisionHTML || '<p class="muted fine-print">No corrections recorded. A correction preserves the original report and its author.</p>'}</section><section class="evidence-section"><p class="muted fine-print">This is fictional training evidence. A report marker does not establish identity, intent, or a validated track.</p></section>`);
  }
  function renderRequests() {
    const items = [...requests()].sort((a,b) => Number(a.status === 'resolved') - Number(b.status === 'resolved') || dateMs(b.createdAt) - dateMs(a.createdAt));
    setText('requestCount', items.filter(r => r.status !== 'resolved').length);
    const html = items.map(r => {
      const evidence = reports().find(item => item.id === r.reportId);
      const version = evidence?.version;
      const changed = (r.acknowledgedVersion ?? r.requestedVersion) !== version;
      const acked = r.status === 'acknowledged' && r.acknowledgedVersion === version;
      const resolved = r.status === 'resolved';
      const needsReview = changed && !resolved;
      return `<div class="request-card ${esc(r.status)}">
        <div class="request-meta"><span>${esc(r.reportId)}</span><span>${esc(needsReview ? 'REVIEW CHANGE' : r.status?.toUpperCase())}</span></div>
        <p>${esc(r.summary)}</p>
        <div class="request-assignee">Assigned to ${esc(actorName(r.assigneeId))}</div>
        <p>Requested rev ${esc(r.requestedVersion ?? 'unknown')} · Current rev ${esc(version ?? 'unknown')}</p>
        ${r.acknowledgedAt ? `<p>Acknowledged rev ${esc(r.acknowledgedVersion ?? 'unknown')} · ${esc(shortTime(r.acknowledgedAt))}</p>` : ''}
        ${needsReview ? '<p class="review-due">Review the changes before recording an outcome.</p>' : ''}
        ${r.dueAt ? `<p class="muted fine-print">Due ${esc(utc(r.dueAt))}</p>` : ''}
        ${resolved ? `<p>Outcome on rev ${esc(r.reviewedVersion ?? 'unknown')} · ${esc(r.resolution)}</p>` :
          `<div class="button-row">
            ${!acked ? `<button type="button" class="small" data-request-action="ack" data-request-id="${esc(r.id)}">${needsReview ? 'Compare revisions' : 'Acknowledge rev ' + esc(version)}</button>` : ''}
            <button type="button" class="small" data-request-action="resolve" data-request-id="${esc(r.id)}">Record outcome</button>
          </div>`}
      </div>`;
    });
    markup('requestList', html.join('') || '<p class="empty-state">No review requests. Assign a report to a named participant to begin coordination.</p>');
  }
  function eventSummary(event) {
    if (event.summary || event.message || event.description) return event.summary || event.message || event.description;
    const kind = String(event.type || event.kind || 'record').replace(/[._]/g,' ');
    const data = event.data || event.payload || {};
    const detail = data.reason || data.summary || data.note || data.title || data.reportId || data.name;
    return kind + (detail ? ': ' + (typeof detail === 'object' ? JSON.stringify(detail) : detail) : '');
  }
  function renderEvents() {
    const events = [...(state.events || [])].sort((a,b) => Number(b.seq) - Number(a.seq));
    setText('eventCount', events.length);
    markup('eventList', events.length ? events.slice(0,120).map(e => `<div class="event-row"><div class="event-meta"><span>${esc(shortTime(e.createdAt || e.at || e.timestamp))}</span><span>#${esc(e.seq)} · ${esc(actorName(e.actor || e.actorId || e.participantId))}</span></div><p>${esc(eventSummary(e))}</p></div>`).join('') : '<p class="empty-state">Saved participant actions will appear here.</p>');
    const pending = (state.handovers || []).filter(h => h.status === 'pending' &&
      [h.fromParticipantId,h.toParticipantId].includes(state.participant?.id));
    markup('handoverNotice', pending.map(h => {
      const incoming = h.toParticipantId === state.participant.id;
      const action = (name,label) => `<button type="button" class="small" data-handover-action="${name}" data-handover-id="${esc(h.id)}">${label}</button>`;
      return `<div class="handover-pending"><strong>${incoming ? 'From ' + esc(actorName(h.fromParticipantId)) : 'Offered to ' + esc(actorName(h.toParticipantId))}</strong>
        · Expires ${esc(shortTime(h.expiresAt))}<details><summary>Handover notes</summary><p>${esc(h.note)}</p></details>
        <div class="button-row">${incoming ? action('accept','Accept handover') + action('decline','Decline') : action('withdraw','Withdraw offer')}</div></div>`;
    }).join(''));
  }
  function renderTak() {
    show('takPanel', !hosted());
    if (hosted()) return;
    setText('takStatus', tak?.configured ? 'CONFIGURED' : 'MANUAL');
    $('takStatus').className = 'pill ' + (tak?.configured ? 'good' : '');
    setText('takSummary', !session ? 'Training report markers only. Connect the exercise service to export or send.' : tak?.unavailable ? 'TAK status unavailable. No delivery or client receipt is confirmed.' : tak?.lastError ? 'Last transfer failed. Open Details for the transport status.' : tak?.lastSentAt ? 'Last transport write ' + shortTime(tak.lastSentAt) + '. WinTAK receipt unverified.' : tak?.configured ? 'Manual training report transfer available. WinTAK receipt remains unverified.' : 'Export a training XML review bundle. Client import compatibility is unverified.');
    renderControls();
  }
  function updateAges() {
    if (!state) return;
    document.querySelectorAll('[data-age-at]').forEach(e => e.textContent = ageText(e.dataset.ageAt));
    setText('exerciseClock', duration(roomSeconds()));
    const channel = !online ? 'Offline' : live ? 'Live' : 'Polling';
    setText('connectionAge', lastSync ? channel + ' · Synced ' + ageText(lastSync,Date.now()) + ' ago' : health ? 'Shared service available' : 'No shared state received');
  }
  function openDialog(title, html, {submit='Save', handler=null, cancel='Cancel'} = {}) {
    if (!$('exerciseDialog').open) dialogReturnFocus = document.activeElement;
    dialogHandler = handler;
    setText('dialogTitle', title); $('dialogBody').innerHTML = html;
    $('dialogError').hidden = true; setText('dialogError','');
    $('dialogSubmitButton').textContent = submit || ''; $('dialogSubmitButton').hidden = !submit;
    $('dialogCancelButton').textContent = cancel; $('dialogSubmitButton').disabled = false;
    if (!$('exerciseDialog').open) $('exerciseDialog').showModal();
    const first = $('dialogBody').querySelector('input:not([readonly]),textarea,select,button');
    (first || $('dialogCloseButton')).focus();
  }
  function closeDialog() {
    $('exerciseDialog').close(); dialogHandler = null;
    // Remove invitations and setup keys from the closed dialog.
    $('dialogBody').replaceChildren(); dialogReturnFocus?.focus({preventScroll:true});
  }
  function dialogError(message) { setText('dialogError',message); show('dialogError',true); }
  function field(id,label,{value='',type='text',required=false,placeholder='',hint='',maxLength=200}={}) {
    return `<label class="field" for="${id}">${esc(label)}<input id="${id}" name="${id}" type="${type}" value="${esc(value)}" ${required?'required':''} maxlength="${maxLength}" placeholder="${esc(placeholder)}">${hint?`<small>${esc(hint)}</small>`:''}</label>`;
  }
  const textField = (id,label,value='',required=true,maxLength=10000) => `<label class="field" for="${id}">${esc(label)}<textarea id="${id}" name="${id}" maxlength="${maxLength}" ${required?'required':''}>${esc(value)}</textarea></label>`;
  const selectField = (id,label,options) => `<label class="field" for="${id}">${esc(label)}<select id="${id}" name="${id}" required>${options.map(o=>`<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select></label>`;
  function value(id) { return $(id).value.trim(); }
  async function mutate(path, body, message) {
    if (!canWrite()) throw new Error('A current service connection is required. Your draft is preserved.');
    busy = true; renderControls();
    try { const result = await api(path,{method:'POST',body}); await refresh(true); if (message) toast(message); return result; }
    catch (error) { if (error.status === 409) await refresh(true); throw error; }
    finally { busy = false; renderControls(); }
  }
  function trainingNote() {
    return hosted()
      ? '<div class="form-note">Use fictional names and data only. Anyone with a valid invitation can access this exercise. Rooms expire 24 hours after creation. Export the record before then.</div>'
      : '<div class="form-note">The server saves fictional reports and decisions. No operational commands are exchanged.</div>';
  }
  function sessionDialog() {
    if (!health && published) {
      openDialog('Shared service unavailable', '<p>Check your connection and retry. The example behind this window is read-only.</p>',
        {submit:'Retry connection',handler:async()=>{
          if (!await checkHealth()) throw new Error('Still unavailable. Try again in a moment.');
          if (session) await refresh(true);
          sessionDialog();
        }});
      return;
    }
    if (!health) {
      openDialog('Connect the shared exercise service','<p>This copy is a read-only preview. For a shared room, open the <a href="https://cuas.insightfuldefense.com/exercise.html" rel="noopener" target="_blank">hosted training service ↗</a> or your own server.</p><div class="form-note">Start the local exercise service to use your own database or configure optional TAK exchange.</div><p><a href="http://127.0.0.1:8787/exercise.html">Open http://127.0.0.1:8787/exercise.html ↗</a></p>',{submit:null,cancel:'Close'}); return;
    }
    if (pendingInvite) {
      const invite = pendingInvite;
      pendingInvite = '';
      const change = session ? `<div class="form-note warn">Joining will replace the session for ${esc(session.participant?.name)} in this tab. Open the original link in a different browser or tab to keep your existing role.</div>` : '';
      openDialog('Join a shared exercise', `<p>Your single-use invitation is ready. Join only if the controller sent it to you.</p>${change}${trainingNote()}`,
        {submit:'Join exercise',handler:()=>join(invite)});
      return;
    }
    if (session) {
      openDialog('Your exercise session',`<p>${esc(state.participant?.name)} · ${esc(state.participant?.role)}</p>
        <p>Room · ${esc(state.room?.name)}<br>Room ID · ${esc(state.room?.id)}</p>
        ${expired ? '<div class="form-note warn">Your session expired. Ask the controller for a new invitation to an active room.</div>' : '<div class="form-note">This tab holds your access to the room. Reload to reconnect. Leaving removes access in this tab. Transfer responsibility to a reviewer before leaving an active room as controller.</div>'}
        <button id="leaveSessionButton" type="button" class="danger">Leave this tab's session</button>`,{submit:null,cancel:'Close'});
      $('leaveSessionButton').onclick = () => {
        if (!expired && controller() && state.room.status !== 'ended') {
          openDialog('Leave as controller?', '<p>The room will lose its controller if this is your only session. Cancel and use Handover or End first to preserve the record.</p>',
            {submit:'Leave anyway', handler:()=>{ saveSession(null); closeDialog(); }});
        } else { saveSession(null); closeDialog(); }
      };
      return;
    }
    openDialog('Create a shared training room',`
      <div class="join-switch"><span>Already have an invitation?</span><button id="joinExistingButton" type="button">Join with a link</button></div>
      <p>Start as controller, then use Invite to share a private link with each reviewer or observer.</p>
      ${field('createRoomName','Exercise name',{value:'Washington-area evidence exercise',required:true,maxLength:100})}
      ${field('createParticipantName','Your display name',{required:true,placeholder:'Exercise controller',maxLength:80})}
      ${health.setupRequired ? field('setupKey','Service setup key',{type:'password',required:true,hint:'Required by this service. The value is sent once and is not stored.'}) : ''}
      ${trainingNote()}`,{submit:'Create room',cancel:'View example',handler:async()=>{
      const data = await api('/rooms',{method:'POST',authenticated:false,body:{name:value('createRoomName'),participantName:value('createParticipantName')},setupKey:$('setupKey')?.value});
      saveSession(data); await refresh(true); closeDialog();
      if (session === data) toast('Shared room created. Select Invite to add a participant.');
    }});
    $('createRoomName').focus();
    $('dialogSubmitButton').disabled = !health.canCreate;
    if (!health.canCreate) dialogError('Room creation is unavailable from this connection. Join with an invitation or create the room on the service host.');
    $('joinExistingButton').onclick = () => {
      openDialog('Join a shared exercise',`
        <p>Use the invitation sent directly to you by the controller. Each link works once.</p>
        <label class="field" for="joinInviteToken">Invitation link or token<input id="joinInviteToken" type="password" autocomplete="off" required maxlength="600"></label>
        ${trainingNote()}`, {submit:'Join exercise',handler:async()=>{
        let token = value('joinInviteToken');
        if (token.includes('://')) {
          let url;
          try { url = new URL(token); } catch (_) { throw new Error('Paste a valid invitation link.'); }
          if (url.origin !== location.origin || url.pathname !== location.pathname) throw new Error('Use an invitation issued by this service.');
          token = new URLSearchParams(url.hash.slice(1)).get('invite') || '';
        }
        await join(token);
      }});
    };
  }
  async function join(inviteToken) {
    if (!/^[a-zA-Z0-9._-]{20,256}$/.test(inviteToken)) throw new Error('Paste a valid invitation link or token.');
    const data = await api('/join',{method:'POST',body:{inviteToken},authenticated:false});
    saveSession(data); await refresh(true); closeDialog();
    if (session === data) toast('Joined the shared training room as ' + (data.participant?.name || 'the invited participant') + '.');
  }
  function inviteDialog() {
    openDialog('Invite a named participant',`${field('inviteName','Participant name',{required:true,maxLength:80})}${selectField('inviteRole','Role',[{value:'reviewer',label:'Reviewer · Reports and assigned review requests'},{value:'observer',label:'Observer · Read-only access'}])}<div class="form-note">The invitation grants the named role to whoever redeems it. Share it directly with that participant. The token is carried in the URL fragment and removed when the link opens.</div>`,{submit:'Create invitation',handler:async()=>{
      const data = await mutate('/invitations',{name:value('inviteName'),role:value('inviteRole')});
      const link = location.origin + location.pathname + '#invite=' + encodeURIComponent(data.inviteToken);
      openDialog('Invitation ready',`<p>Send this link to the intended participant. It opens the same shared room with their assigned identity.</p><label class="field" for="joinLink">Named invitation link<div class="link-copy"><input id="joinLink" readonly value="${esc(link)}"><button id="copyInviteButton" type="button">Copy link</button></div></label><p>Expires: ${esc(utc(data.expiresAt))}</p><div class="form-note warn">Anyone with this link can redeem this invitation. Keep it out of public screenshots and shared reports.</div>`,{submit:null,cancel:'Close'});
      $('copyInviteButton').onclick = () => copyText(link,'Invitation link copied.');
    }});
  }
  function participantsDialog() {
    const items = state.participants || [];
    openDialog('Participants',`<p>${session ? 'Named identities and responsibilities in this incident. A participant list does not confirm that everyone is currently connected.' : 'These identities are examples in the read-only preview.'}</p>${items.map(p=>`<div class="participant-row"><div><strong>${esc(p.name)}</strong><small>${esc(p.id)}${p.lastSeenAt ? '<br>Last contact ' + esc(utc(p.lastSeenAt)) : '<br>Connection presence unavailable'}</small></div><span class="pill">${esc(p.role)}</span></div>`).join('')}`,{submit:null,cancel:'Close'});
  }
  function reportDialog() {
    const observed = new Date().toISOString().slice(0,19);
    openDialog('Record a fictional report',`<div class="form-note">Report the source's wording and when it was observed. Receipt time is assigned by the service. A location is optional and represents a reported point.</div>${field('reportTitle','Report title',{required:true,maxLength:160})}${field('reportSource','Source name',{required:true,maxLength:120})}${field('reportObservedAt','Observed at (UTC)',{type:'datetime-local',value:observed,hint:'Leave empty if the observation time is unknown.'})}<div class="field-row">${field('reportLat','Latitude',{type:'number',placeholder:'38.8900'})}${field('reportLon','Longitude',{type:'number',placeholder:'-77.0350'})}</div>${textField('reportText','Original report wording') }<label class="field" for="reportAttachment">Optional source text file<input id="reportAttachment" type="file" accept=".txt,.md,.csv,text/plain,text/markdown,text/csv"><small>Plain text only, maximum 50 KB. Attach fictional material. Files are stored as text, never executed.</small></label>`,{submit:'Save report',handler:async()=>{
      const lat = value('reportLat'), lon = value('reportLon');
      if (Boolean(lat) !== Boolean(lon)) throw new Error('Provide both latitude and longitude, or leave both empty.');
      if (lat && (!Number.isFinite(Number(lat)) || Math.abs(Number(lat))>90 || !Number.isFinite(Number(lon)) || Math.abs(Number(lon))>180)) throw new Error('Latitude must be between -90 and 90; longitude between -180 and 180.');
      const file = $('reportAttachment').files[0]; let attachment;
      if (file) {
        if (file.size > 50000) throw new Error('Choose a text attachment of 50 KB or less.');
        if (!/\.(txt|md|csv)$/i.test(file.name)) throw new Error('Choose a .txt, .md, or .csv text attachment.');
        const content = await file.text(); if (content.includes('\u0000')) throw new Error('This attachment does not appear to be plain text.');
        attachment = {name:file.name,content};
      }
      const data = await mutate('/reports',{title:value('reportTitle'),source:value('reportSource'),text:value('reportText'),observedAt:value('reportObservedAt') ? value('reportObservedAt') + 'Z' : null,lat:lat ? Number(lat) : null,lon:lon ? Number(lon) : null,...(attachment?{attachment}:{})},'Fictional report saved with its source and receipt time.');
      selectedId = data.result?.id || data.report?.id || data.id || selectedId; closeDialog(); render();
    }});
    $('reportLat').step = 'any'; $('reportLon').step = 'any';
    $('reportLat').min = '-90'; $('reportLat').max = '90'; $('reportLon').min = '-180'; $('reportLon').max = '180';
    $('reportObservedAt').step = '1';
  }
  function revisionDialog() {
    const original = report(); if (!original) return;
    let expectedVersion = original.version;
    openDialog('Record an evidence correction',`<p>Editing report <strong>${esc(original.id)}</strong>, revision <strong id="revisionExpectedVersion">${esc(expectedVersion)}</strong>. The existing wording stays in the saved history.</p>${textField('revisionText','Corrected report wording',original.text)}${textField('revisionReason','Reason for the correction','',true,2000)}<div id="revisionConflict" hidden class="form-note warn"><strong>This report changed while you were editing.</strong><p id="revisionCurrentText"></p><button id="revisionRefreshButton" type="button">Use current version as baseline; keep my draft</button></div>`,{submit:'Save correction',handler:async()=>{
      try { await mutate('/reports/'+encodeURIComponent(original.id)+'/revisions',{expectedVersion,text:value('revisionText'),reason:value('revisionReason')},'Correction saved. Earlier wording remains in the record.'); closeDialog(); }
      catch(error) {
        if(error.status===409) { await refresh(true); const current = reports().find(r=>r.id===original.id); show('revisionConflict',true); setText('revisionCurrentText','Current revision ' + current?.version + ': ' + (current?.text || 'Refresh required.')); $('revisionRefreshButton').onclick = () => { expectedVersion=current?.version; setText('revisionExpectedVersion',expectedVersion); show('revisionConflict',false); show('dialogError',false); }; }
        throw error;
      }
    }});
  }
  function requestDialog() {
    const r = report(); if (!r) return;
    const people = (state.participants || []).filter(p=>['reviewer','controller'].includes(p.role));
    openDialog('Request a human review',`<p>Evidence: <strong>${esc(r.title)}</strong><br>Report ${esc(r.id)}, revision ${esc(r.version || 1)}</p>${selectField('requestAssignee','Assign to',people.map(p=>({value:p.id,label:p.name+' · '+p.role})))}${textField('requestSummary','What must the participant review?','',true,2000)}${field('requestDueAt','Optional due time (UTC)',{type:'datetime-local'})}<div class="form-note">The recipient acknowledges receipt and records an outcome. A request remains unresolved until an outcome is saved.</div>`,{submit:'Send review request',handler:async()=>{
      await mutate('/requests',{reportId:r.id,reportVersion:r.version,assigneeId:value('requestAssignee'),summary:value('requestSummary'),...(value('requestDueAt')?{dueAt:value('requestDueAt')+'Z'}:{})},'Review request saved and assigned.'); closeDialog();
    }});
  }
  function acknowledgeDialog(requestId) {
    const request = requests().find(r => r.id === requestId);
    const evidence = reports().find(r => r.id === request?.reportId);
    if (!evidence) return;
    const reportVersion = evidence.version;
    const before = request.acknowledgedVersion ?? request.requestedVersion;
    const acknowledge = () => mutate('/requests/'+encodeURIComponent(requestId)+'/ack',
      {reportVersion}, 'Acknowledged revision '+reportVersion+'.');
    if (before === reportVersion) return acknowledge();
    const revisions = (evidence.revisions || []).filter(row => before == null || row.version >= before);
    const comparison = revisions.map(row => `<section class="revision-compare">
      <strong>Revision ${esc(row.version)} · ${esc(row.source)} · ${esc(utc(row.receivedAt))}</strong>
      <p>${esc(row.text)}</p><p>Reason for revision · ${esc(row.reason)}</p>
      <p>Observed ${esc(utc(row.observedAt))}</p></section>`).join('');
    openDialog('Review changed evidence', `<p>${esc(request.summary)}</p>${comparison}
      <p>Confirm you have reviewed revision ${esc(reportVersion)} before recording an outcome.</p>`,
      {submit:'Acknowledge rev '+reportVersion, handler:async()=>{await acknowledge(); closeDialog();}});
  }
  function resolveDialog(requestId) {
    const request = requests().find(r=>r.id===requestId); if(!request) return;
    // Capture the exact version when opening this draft. Background updates
    // must never silently move a reviewer’s rationale to another revision.
    const reportVersion = request.acknowledgedVersion;
    const draft = reviewDrafts.get(requestId);
    openDialog('Record the review outcome',`<p>${esc(request.summary)}</p>
      <p>Reviewing revision ${esc(reportVersion)} of ${esc(request.reportId)}</p>
      ${draft ? `<section class="revision-compare"><strong>Unsaved draft for revision ${esc(draft.version)}</strong>
        <p>${esc(draft.reason)}</p><button type="button" id="reuseDraft">Copy draft for editing</button></section>` : ''}
      ${textField('resolutionReason','Outcome and supporting reason','',true,2000)}
      <div class="form-note">Describe what was established, what remains uncertain and any follow-up required.</div>`,
      {submit:'Resolve request',handler:async()=>{
        const reason = value('resolutionReason');
        reviewDrafts.set(requestId,{version:reportVersion, reason});
        try {
          await mutate('/requests/'+encodeURIComponent(requestId)+'/resolve',
            {reportVersion, reason},'Review outcome recorded.');
        } catch (error) {
          if (error.status === 409) throw new Error('The report changed. Your draft is kept in this tab. Close and review the current revision before recording an outcome.');
          throw error;
        }
        reviewDrafts.delete(requestId);
        closeDialog();
      }});
    if (draft) $('reuseDraft').onclick=()=>{
      $('resolutionReason').value=draft.reason;
      $('resolutionReason').focus();
    };
    $('resolutionReason').oninput=()=>{
      const reason=value('resolutionReason');
      if (reason) reviewDrafts.set(requestId,{version:reportVersion,reason});
      else reviewDrafts.delete(requestId);
    };
  }
  function handoverDialog() {
    const people = (state.participants || []).filter(p=>p.id!==state.participant?.id && p.role==='reviewer');
    openDialog('Transfer exercise responsibility',`${people.length ? '<p>The current controller remains responsible until the recipient accepts. The offer expires after 15 minutes and can be withdrawn or declined.</p>' : '<p>Invite a reviewer before offering a handover.</p>'}${selectField('handoverTo','Incoming controller',people.map(p=>({value:p.id,label:p.name+' · '+p.role})))}${textField('handoverNote','Current situation, unresolved items, and handover notes','',true,2000)}`,{submit:people.length?'Offer handover':null,handler:async()=>{ await mutate('/handover',{toParticipantId:value('handoverTo'),note:value('handoverNote')},'Handover offered. Responsibility transfers when the recipient accepts.'); closeDialog(); }});
  }
  function replayDialog() {
    const events = [...(currentState?.events || state.events || [])].sort((a,b)=>Number(b.seq)-Number(a.seq));
    openDialog('Review the saved incident history','<p>Choose a saved event to inspect what the room contained at that point. Historical mode disables all changes.</p>' + (events.length ? events.map((e,i)=>`<label class="replay-event-choice"><input type="radio" name="replaySequence" value="${esc(e.seq)}" ${i===0?'checked':''}>#${esc(e.seq)} <span>${esc(shortTime(e.createdAt || e.at || e.timestamp))}</span><br>${esc(eventSummary(e))}</label>`).join('') : '<p>No saved events are available.</p>'),{submit:events.length?'Open historical snapshot':null,handler:async()=>{
      const seq = $('dialogBody').querySelector('input[name="replaySequence"]:checked')?.value;
      if(!seq) return; const snapshot=await api('/replay?through='+encodeURIComponent(seq));
      state=snapshot; historical=true; show('replayBanner',true); setText('replayLabel','Incident record through event #'+(snapshot.throughSeq ?? seq)); closeDialog(); render();
    }});
  }
  function takDialog() {
    openDialog('TAK training report exchange',`<div class="form-note">The browser never receives a TAK client private key or server credential. Server connection settings belong on the exercise service host.</div><dl class="detail-grid"><div><dt>Transport</dt><dd>${tak?.configured?'Configured on service':'Not configured'}</dd></div><div><dt>Send mode</dt><dd>Manual, controller initiated</dd></div><div><dt>Last attempt</dt><dd>${esc(utc(tak?.lastAttemptAt))}</dd></div><div><dt>Last transport write</dt><dd>${esc(utc(tak?.lastSentAt))}</dd></div><div><dt>Client receipt</dt><dd>Unverified</dd></div><div><dt>Content</dt><dd>Fictional report point markers</dd></div></dl>${tak?.lastError?`<p class="form-note warn spaced">${esc(tak.lastError)}</p>`:''}<p class="spaced">Export XML creates a training report review file. A single located report is a CoT event; multiple reports use an XML review bundle. WinTAK import compatibility for the bundle is unverified. Send to server writes selected room reports through the configured transport. A successful transport write does not prove that WinTAK displayed or acknowledged the data.</p><p>Open WinTAK separately and verify the marker labels and locations during your integration test. This room has no operational tracking, targeting, or command interface.</p>`,{submit:null,cancel:'Close'});
  }
  async function copyText(text,message) {
    try { await navigator.clipboard.writeText(text); toast(message); }
    catch(_) { $('joinLink')?.select(); toast('Clipboard access is unavailable. Select the link and copy it manually.',true); }
  }
  function download(content,name,type) {
    const blob = content instanceof Blob ? content : new Blob([content],{type});
    const url=URL.createObjectURL(blob), a=document.createElement('a'); a.href=url; a.download=name; document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function safeAction(action) { return async()=>{ try { await action(); } catch(error) { toast(error.message || 'The action could not be completed.',true); } }; }

  $('sessionButton').onclick=sessionDialog;
  $('participantsButton').onclick=participantsDialog;
  $('inviteButton').onclick=inviteDialog;
  $('newReportButton').onclick=reportDialog;
  $('reviseReportButton').onclick=revisionDialog;
  $('requestReviewButton').onclick=requestDialog;
  $('handoverButton').onclick=handoverDialog;
  $('replayButton').onclick=replayDialog;
  $('takDetailsButton').onclick=takDialog;
  $('reportSearch').oninput=renderReports;
  $('reportList').onclick=event=>{ const button=event.target.closest('[data-report-id]'); if(button){selectedId=button.dataset.reportId;renderReports();renderEvidence();renderControls();updateAges();drawMap();} };
  $('requestList').onclick=event=>{
    const button=event.target.closest('[data-request-action]');
    if (!button || button.disabled) return;
    if (button.dataset.requestAction === 'ack') safeAction(()=>acknowledgeDialog(button.dataset.requestId))();
    else resolveDialog(button.dataset.requestId);
  };
  $('handoverNotice').onclick=event=>{
    const button=event.target.closest('[data-handover-action]');
    if (!button || button.disabled) return;
    const {handoverId, handoverAction} = button.dataset;
    const confirmation = {accept:'Handover accepted. You are now the controller.',
      decline:'Offer declined. The current controller remains responsible.',
      withdraw:'Offer withdrawn. You may now select another recipient.'};
    safeAction(()=>mutate('/handover/'+encodeURIComponent(handoverId)+'/'+handoverAction,{},confirmation[handoverAction]))();
  };
  $('evidenceDetail').onclick=event=>{if(event.target.closest('#viewAttachmentButton')){const attachment=report()?.attachment;if(attachment)openDialog(attachment.name||'Source attachment',`<p>Stored source text from this fictional report.</p><pre>${esc(attachment.content)}</pre>`,{submit:null,cancel:'Close'});}};
  $('clockButton').onclick=safeAction(()=>mutate('/clock',{action:state.room.status==='running'?'pause':state.room.status==='paused'?'resume':'start'},'Exercise clock updated.'));
  $('advanceButton').onclick=safeAction(()=>mutate('/scenario/advance',{},'Next fictional case checkpoint recorded.'));
  $('endButton').onclick=()=>openDialog('End this exercise',`<p>Ending freezes the exercise clock. The incident record remains available for review and export.</p><div class="form-note warn">${requests().filter(r=>r.status!=='resolved').length} review request(s) remain unresolved. Ending the exercise does not mark them complete or establish a successful outcome.</div>`,{submit:'End exercise',handler:async()=>{await mutate('/clock',{action:'end'},'Exercise ended. Review unresolved items in the saved record.');closeDialog();}});
  $('exitReplayButton').onclick=safeAction(async()=>{historical=false;show('replayBanner',false);state=currentState||state;render();await refresh(true);});
  $('exportButton').onclick=safeAction(async()=>{const data=await api('/export');download(JSON.stringify(data,null,2),'training-incident-'+state.room.id+'.json','application/json');toast('Saved incident record exported. Participant tokens are not part of the export.');});
  $('takExportButton').onclick=safeAction(async()=>{const response=await api('/tak/export',{raw:true});download(await response.blob(),'training-report-review-'+state.room.id+'.xml','application/xml');toast('Training XML review file exported. WinTAK import compatibility is unverified.');});
  $('takSendButton').onclick=()=>openDialog('Send training reports to TAK',`<p>This manually sends ${reports().filter(r=>r.lat!=null&&r.lon!=null).length} located report(s) from this exercise through the configured server transport.</p><div class="form-note">Markers are labeled fictional training data. A successful write confirms transport activity only. Check WinTAK separately to verify client receipt and display.</div>`,{submit:'Send training markers',handler:async()=>{const result=await mutate('/tak/send',{});closeDialog();tak=null;await refresh(true);toast(result.message || 'Training markers written to configured transport. WinTAK client receipt is unverified.');}});
  function dismissDialog() { if (!submitting && !busy) closeDialog(); }
  $('dialogCancelButton').onclick = dismissDialog;
  $('dialogCloseButton').onclick = dismissDialog;
  $('exerciseDialog').addEventListener('cancel',event=>{ event.preventDefault(); dismissDialog(); });
  $('dialogForm').onsubmit = async event => {
    event.preventDefault();
    if (!dialogHandler || submitting || $('dialogSubmitButton').disabled) return;
    const handler = dialogHandler;
    submitting = true;
    $('dialogSubmitButton').disabled = true;
    if ($('joinExistingButton')) $('joinExistingButton').disabled = true;
    show('dialogError',false);
    try { await handler(); }
    catch (error) { dialogError(error.message || 'Unable to save this action. Your draft is preserved.'); }
    finally {
      submitting = false;
      if (dialogHandler === handler) {
        $('dialogSubmitButton').disabled = false;
        if ($('joinExistingButton')) $('joinExistingButton').disabled = false;
      }
    }
  };

  /* Geographic context only. Imagery is the default; tactical grid is an explicit choice. */
  const canvas=$('exerciseMap'), ctx=canvas.getContext('2d');
  let map={lat:38.891,lon:-77.034,zoom:12,mode:'imagery',width:0,height:0}, tiles=new Map(), markerHits=[], drag=null, moved=false;
  const worldPoint=(lat,lon,z)=>{const size=256*Math.pow(2,z),bounded=Math.max(-85.0511,Math.min(85.0511,lat)),sin=Math.sin(bounded*Math.PI/180);return{x:(lon+180)/360*size,y:(.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))*size};};
  const coordinate=(x,y,z)=>{const size=256*Math.pow(2,z);return{lon:((x/size*360-180+540)%360)-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*y/size)))*180/Math.PI};};
  function requestTile(z,x,y){
    const max=Math.pow(2,z);if(y<0||y>=max)return null;const wrapped=(x%max+max)%max,key=z+'/'+wrapped+'/'+y;
    if(tiles.has(key))return tiles.get(key);
    const item={image:new Image(),loaded:false,error:false};tiles.set(key,item);item.image.referrerPolicy='no-referrer';
    item.image.onload=()=>{item.loaded=true;drawMap();};item.image.onerror=()=>{item.error=true;drawMap();};
    item.image.src='https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/'+z+'/'+y+'/'+wrapped;
    if(tiles.size>240){const first=tiles.keys().next().value;tiles.delete(first);}return item;
  }
  function drawMap(){
    if(!ctx||!state||$('evidenceMap').hidden)return;const rect=canvas.getBoundingClientRect();const dpr=Math.min(window.devicePixelRatio||1,2);
    if(canvas.width!==Math.round(rect.width*dpr)||canvas.height!==Math.round(rect.height*dpr)){canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr);}
    map.width=rect.width;map.height=rect.height;ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,map.width,map.height);ctx.fillStyle='#13212b';ctx.fillRect(0,0,map.width,map.height);
    const center=worldPoint(map.lat,map.lon,map.zoom),left=center.x-map.width/2,top=center.y-map.height/2;
    let failures=0,loaded=0;
    if(map.mode==='imagery'){
      for(let x=Math.floor(left/256);x<=Math.floor((left+map.width)/256);x++)for(let y=Math.floor(top/256);y<=Math.floor((top+map.height)/256);y++){const tile=requestTile(map.zoom,x,y);if(tile?.loaded){ctx.drawImage(tile.image,x*256-left,y*256-top,256,256);loaded++;}if(tile?.error)failures++;}
      ctx.fillStyle='rgba(5,16,22,.18)';ctx.fillRect(0,0,map.width,map.height);
    }else{
      ctx.strokeStyle='#2a4352';ctx.lineWidth=1;for(let x=-(left%80);x<map.width;x+=80){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,map.height);ctx.stroke();}for(let y=-(top%80);y<map.height;y+=80){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(map.width,y);ctx.stroke();}
      ctx.font='10px ui-monospace, monospace';ctx.fillStyle='#668d9e';ctx.fillText('TACTICAL GRID · GEOGRAPHIC CONTEXT ONLY',16,map.height-47);
    }
    show('mapTileStatus',map.mode==='imagery'&&failures>0&&loaded===0);
    markerHits=[];reports().forEach((r,i)=>{
      if(r.lat==null||r.lon==null||!Number.isFinite(Number(r.lat))||!Number.isFinite(Number(r.lon)))return;
      const p=worldPoint(Number(r.lat),Number(r.lon),map.zoom),x=p.x-left,y=p.y-top;
      if(x<-30||x>map.width+30||y<-30||y>map.height+30)return;
      const selected=r.id===selectedId;ctx.beginPath();ctx.arc(x,y,selected?11:8,0,Math.PI*2);ctx.fillStyle=selected?'#68d3f0':'#c9a96d';ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#06121c';ctx.stroke();ctx.fillStyle='#06121c';ctx.font='bold 10px ui-monospace, monospace';ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillText(String(i+1),x,y);ctx.textAlign='left';ctx.textBaseline='alphabetic';
      const text=String(r.id).slice(0,24),width=ctx.measureText(text).width+12;const labelX=Math.min(Math.max(5,x+16),Math.max(5,map.width-width-5));const labelY=Math.max(18,y-10);ctx.fillStyle='#081522ed';ctx.fillRect(labelX,labelY-14,width,21);ctx.strokeStyle=selected?'#68c5e5':'#4f6b7c';ctx.lineWidth=1;ctx.strokeRect(labelX,labelY-14,width,21);ctx.fillStyle=selected?'#d1f5ff':'#bfd2dd';ctx.fillText(text,labelX+6,labelY);markerHits.push({x,y,id:r.id});
    });
    const metersPerPixel=156543.03392*Math.cos(map.lat*Math.PI/180)/Math.pow(2,map.zoom);const raw=metersPerPixel*80;const unit=raw>=1000?1000:100;const nice=Math.max(unit,Math.round(raw/unit)*unit);setText('mapScale',nice>=1000?(nice/1000).toFixed(nice%1000?1:0)+' km':nice+' m');$('mapScale').style.width=Math.min(130,Math.max(35,nice/metersPerPixel))+'px';
    setText('mapAttribution',map.mode==='imagery'?'Imagery © Esri and its data providers. Imagery is not an elevation model.':'Tactical reference grid. No geographic basemap or elevation data.');
  }
  function mapZoom(delta){map.zoom=Math.max(4,Math.min(18,map.zoom+delta));drawMap();}
  $('basemapSelect').onchange=()=>{map.mode=$('basemapSelect').value;drawMap();};
  $('zoomInButton').onclick=()=>mapZoom(1);$('zoomOutButton').onclick=()=>mapZoom(-1);
  $('fitMapButton').onclick=()=>{const points=reports().filter(r=>r.lat!=null&&r.lon!=null&&Number.isFinite(Number(r.lat))&&Number.isFinite(Number(r.lon)));if(points.length){map.lat=points.reduce((sum,r)=>sum+Number(r.lat),0)/points.length;map.lon=points.reduce((sum,r)=>sum+Number(r.lon),0)/points.length;map.zoom=12;}else{map.lat=38.891;map.lon=-77.034;map.zoom=12;}drawMap();};
  canvas.addEventListener('pointerdown',event=>{const p=worldPoint(map.lat,map.lon,map.zoom);drag={x:event.clientX,y:event.clientY,worldX:p.x,worldY:p.y};moved=false;canvas.setPointerCapture(event.pointerId);});
  canvas.addEventListener('pointermove',event=>{const rect=canvas.getBoundingClientRect();if(drag){const dx=event.clientX-drag.x,dy=event.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>4)moved=true;const next=coordinate(drag.worldX-dx,drag.worldY-dy,map.zoom);map.lat=Math.max(-80,Math.min(80,next.lat));map.lon=next.lon;drawMap();}const center=worldPoint(map.lat,map.lon,map.zoom),point=coordinate(center.x+event.clientX-rect.left-map.width/2,center.y+event.clientY-rect.top-map.height/2,map.zoom);setText('mapCoordinate',point.lat.toFixed(5)+'°, '+point.lon.toFixed(5)+'°');});
  canvas.addEventListener('pointerup',event=>{if(drag&&!moved){const rect=canvas.getBoundingClientRect(),hit=markerHits.find(m=>Math.hypot(m.x-event.clientX+rect.left,m.y-event.clientY+rect.top)<17);if(hit){selectedId=hit.id;renderReports();renderEvidence();renderControls();updateAges();drawMap();}}drag=null;});
  canvas.addEventListener('pointercancel',()=>{drag=null;});
  canvas.addEventListener('wheel',event=>{event.preventDefault();mapZoom(event.deltaY<0?1:-1);},{passive:false});
  canvas.addEventListener('keydown',event=>{if(['+','=','-','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();if(['+','=','-'].includes(event.key))mapZoom(event.key==='-'?-1:1);else{const p=worldPoint(map.lat,map.lon,map.zoom),dx=event.key==='ArrowLeft'?-80:event.key==='ArrowRight'?80:0,dy=event.key==='ArrowUp'?-80:event.key==='ArrowDown'?80:0;const next=coordinate(p.x+dx,p.y+dy,map.zoom);map.lat=next.lat;map.lon=next.lon;drawMap();}}});
  new ResizeObserver(drawMap).observe(canvas);
  function readInvitation() {
    const fragment = new URLSearchParams(location.hash.slice(1));
    pendingInvite = fragment.get('invite') || '';
    if (pendingInvite) history.replaceState(null,'',location.pathname + location.search);
  }
  async function checkHealth() {
    try {
      const result = await api('/health',{authenticated:false,timeout:published ? 10000 : 4000});
      if (result.service !== 'exercise') throw new Error('Unexpected service');
      health = result;
    } catch (_) { health = null; online = false; }
    healthChecked = true;
    render();
    return Boolean(health);
  }
  async function initialize(){
    readInvitation();
    state = session ? waitingState(session) : previewState();
    render();
    await checkHealth();
    if (health && session) await refresh(true);
    if (health && (pendingInvite || (hosted() && !session))) sessionDialog();
    else if (pendingInvite) toast('Unable to reach this invitation’s service. Select Join / create to retry.',true);
    // WebSocket invalidations trigger immediate refresh. Periodic reads
    // still catch idle expiry and recover from missing network events.
    setInterval(() => {
      if (!live || !online || Date.now() - lastSync >= 45000) refresh();
    }, 2000);
    setInterval(updateAges,1000);
    const resume = async () => {
      suspended = false;
      if (!health && published) {
        if (!await checkHealth()) return;
        if (pendingInvite && !$('exerciseDialog').open) sessionDialog();
      }
      if (session) { connectLive(); await refresh(true); }
    };
    window.addEventListener('online',resume);
    window.addEventListener('offline',()=>{
      stopLive(); online = false; renderConnection(); renderControls();
    });
    window.addEventListener('pagehide',()=>{ suspended = true; stopLive(); });
    window.addEventListener('pageshow',event=>{ if (event.persisted) resume(); });
    document.addEventListener('visibilitychange',()=>{
      if (document.visibilityState === 'visible' && session && !suspended) refresh();
    });
    window.addEventListener('hashchange',()=>{
      readInvitation();
      if (!pendingInvite) return;
      if (!$('exerciseDialog').open && !busy) sessionDialog();
      else toast('Finish your current edit, then open Session to review the invitation.');
    });
  }
  initialize();
})();
