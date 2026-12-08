var test = require('node:test');
var assert = require('node:assert');
var path = require('path');
var src = path.join(__dirname, '..', '..', 'src', 'pkjs');
var dashboard = require(path.join(src, 'dashboard'));
var format = require(path.join(src, 'format'));
var actions = require(path.join(src, 'actions'));
var text = require(path.join(src, 'text'));
var App = require(path.join(src, 'app'));
var fake = require('./fake-ha');

function stateMap() {
  var m = {};
  fake.load('states.json').forEach(function (s) { m[s.entity_id] = s; });
  return m;
}
var config = fake.load('dashboard.json');

test('Übersicht: sections follow the headings and hide the empty "Offen" filter', function () {
  var sections = dashboard.flattenView(config.views[0], stateMap());
  assert.deepStrictEqual(sections.map(function (s) { return s.title; }),
    ['Status', 'Sicherheit', 'Wetter', 'Schnellzugriff', 'Saugroboter']);
  assert.strictEqual(sections[0].items.length, 5);
  // camera cards are skipped
  assert.ok(!sections[1].items.some(function (i) { return /camera/.test(i.entity || ''); }));
});

test('entity-filter shows open windows', function () {
  var states = stateMap();
  states['binary_sensor.kuche_fenster_kuche_links_door'].state = 'on';
  var sections = dashboard.flattenView(config.views[0], states);
  var offen = sections.filter(function (s) { return s.title === 'Offen'; })[0];
  assert.ok(offen);
  assert.deepStrictEqual(offen.items.map(function (i) { return i.entity; }), ['binary_sensor.kuche_fenster_kuche_links_door']);
});

test('conditional markdown appears only when the condition holds', function () {
  var states = stateMap();
  var view = config.views[2];
  assert.ok(!dashboard.flattenView(view, states)[0].items.some(function (i) { return i.markdown; }));
  states['switch.gosund_sp1_03_gosund_sp1_03_relay'].state = 'off';
  assert.ok(dashboard.flattenView(view, states)[0].items[0].markdown);
});

test('state formatting in German', function () {
  var s = stateMap();
  assert.strictEqual(format.describe('sensor.gosund_sp1_03_wattage', s['sensor.gosund_sp1_03_wattage']).sub, '67,3 W');
  assert.strictEqual(format.describe('sensor.gw1100a_humidity', s['sensor.gw1100a_humidity']).sub, '95 %');
  assert.strictEqual(format.describe('climate.fussbodenheizung_wohnzimmer', s['climate.fussbodenheizung_wohnzimmer']).sub, 'Heizt · 22,5 » 22,5 °C');
  assert.strictEqual(format.describe('binary_sensor.hausture_door', s['binary_sensor.hausture_door']).sub, 'Geschlossen');
  assert.strictEqual(format.describe('person.sam', s['person.sam']).sub, 'Zuhause');
  assert.strictEqual(format.describe('alarm_control_panel.alarm', s['alarm_control_panel.alarm']).sub, 'Unscharf');
  assert.strictEqual(format.describe('light.alle_lichter', s['light.alle_lichter']).sub, 'An · 67 %');
  var unavailable = format.describe('switch.desktop_pc', s['switch.desktop_pc']);
  assert.strictEqual(unavailable.sub, 'Nicht verfügbar');
  assert.strictEqual(unavailable.flags, format.ROW_UNAVAILABLE);
});

test('truncate respects UTF-8 byte budget and strips emoji', function () {
  assert.strictEqual(text.truncate('⚠️ **Hauptsteckdose**', 32), 'Hauptsteckdose');
  var t = text.truncate('Gartenbewässerung freigeben für zwei Stunden', 32);
  assert.ok(Buffer.byteLength(t, 'utf8') <= 31, t);
  assert.ok(/…$/.test(t));
});

test('markdown stripping keeps underscores inside entity ids', function () {
  assert.strictEqual(text.stripUnsupported('_kursiv_ und __fett__ light.wohnzimmer_decke'), 'kursiv und fett light.wohnzimmer_decke');
  assert.strictEqual(text.stripUnsupported('## Titel\n> Zitat'), 'Titel Zitat');
});

test('detail text keeps one attribute per line', function () {
  var s = stateMap();
  var body = format.detail('climate.fussbodenheizung_bad', s['climate.fussbodenheizung_bad']);
  var lines = text.truncate(body, 500, true).split('\n');
  assert.ok(lines.length > 4, body);
  assert.ok(lines.indexOf('min temp: 5') >= 0, body);
  assert.strictEqual(lines[lines.length - 1], 'climate.fussbodenheizung_bad');
});

test('primary actions follow the dashboard tap_action', function () {
  var s = stateMap();
  var items = dashboard.flattenView(config.views[0], s);
  var all = [];
  items.forEach(function (sec) { all = all.concat(sec.items); });
  function find(id) { return all.filter(function (i) { return i.entity === id; })[0]; }
  var pump = actions.primary(find('switch.gosund_sp1_04_gosund_sp1_04_relay'), s);
  assert.strictEqual(pump.service, 'switch.toggle');
  assert.strictEqual(pump.confirm, 'Hauswasserwerk wirklich schalten?');
  var script = actions.primary(find('script.telefon_suchen_alex'), s);
  assert.strictEqual(script.service, 'script.turn_on');
  assert.deepStrictEqual(script.data, { entity_id: 'script.telefon_suchen_alex' });
  assert.strictEqual(script.confirm, null);
  assert.strictEqual(actions.primary(find('automation.haushalt_roborock_tiefenreinigung_wohnung'), s), null);
  assert.strictEqual(actions.primary(find('sensor.gw1100a_humidity'), s), null);
});

test('alarm options use the configured modes and always confirm', function () {
  var s = stateMap();
  var item = { entity: 'alarm_control_panel.alarm', name: 'Alarmanlage', features: [{ type: 'alarm-modes', modes: ['armed_away', 'disarmed'] }] };
  var opts = actions.options(item, s);
  assert.deepStrictEqual(opts.map(function (o) { return o.label; }), ['Scharf (abwesend)', 'Unscharf', 'Details']);
  assert.strictEqual(opts[0].service, 'alarm_control_panel.alarm_arm_away');
  assert.ok(opts[0].confirm);
});

function makeApp(start) {
  var sent = [];
  var ha = new fake.FakeHA();
  var app = new App({
    createClient: function () { return ha; },
    send: function (m) { sent.push(m); },
    settings: { url: 'http://ha.test:8123', token: 'x', start: start }
  });
  return { app: app, ha: ha, sent: sent };
}

function waitReady(env) {
  return new Promise(function (resolve) {
    env.app.start();
    (function poll() { if (env.app.connected) resolve(); else setImmediate(poll); })();
  });
}

function rowsOf(sent) {
  var rows = [];
  sent.filter(function (m) { return m.cmd === App.MSG.ROWS; }).forEach(function (m) {
    for (var i = 0; i < m.rcount; i++) rows.push({ idx: m['ridx' + i], title: m['rtitle' + i], sub: m['rsub' + i], flags: m['rflags' + i] });
  });
  return rows;
}

// Opens the Zuhause dashboard (index 1, after the built-in one) and returns its rows.
function openZuhause(env) {
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARD, idx: 1 });
  return rowsOf(env.sent);
}

test('app: dashboards skip strategy dashboards, the built-in one lists entities', async function () {
  var env = makeApp();
  await waitReady(env);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  var rows = rowsOf(env.sent);
  assert.deepStrictEqual(rows.map(function (r) { return r.title; }), ['Assist', 'Alle Geräte', 'Zuhause']);
  assert.strictEqual(rows[2].sub, '4 Ansichten');
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARD, idx: 0 });
  var secs = env.sent.filter(function (m) { return m.cmd === App.MSG.SECTION; }).map(function (m) { return m.title; });
  assert.ok(secs.indexOf('Licht') >= 0 && secs.indexOf('Rollläden und Tore') >= 0, secs.join(','));
});

test('app: a dashboard lists all views with a divider per view', async function () {
  var env = makeApp();
  await waitReady(env);
  var rows = openZuhause(env);
  var secs = env.sent.filter(function (m) { return m.cmd === App.MSG.SECTION; });
  var views = secs.filter(function (m) { return m.flags === 1; }).map(function (m) { return m.sub; });
  assert.deepStrictEqual(views, ['Übersicht', 'Klima & Energie', 'Aquarium', 'Technik']);
  assert.strictEqual(secs[0].title, 'Status');
  assert.ok(rows.length > 30, 'rows of all views: ' + rows.length);
  var begin = env.sent.filter(function (m) { return m.cmd === App.MSG.LIST_BEGIN; })[0];
  assert.deepStrictEqual([begin.level, begin.title], [App.LEVEL.ITEMS, 'Zuhause']);
});

test('app: confirm flow for Hauswasserwerk and live row update', async function () {
  var env = makeApp();
  await waitReady(env);
  var rows = openZuhause(env);
  var pump = rows.filter(function (r) { return r.title === 'Hauswasserwerk'; })[0];
  assert.strictEqual(pump.sub, 'Aus');
  assert.ok(pump.flags & 1, 'has primary action');

  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.PRIMARY, idx: pump.idx });
  assert.strictEqual(env.sent[0].cmd, App.MSG.CONFIRM);
  assert.strictEqual(env.ha.calls.length, 0, 'nothing runs before confirmation');
  env.app.onWatchMessage({ cmd: App.CMD.CONFIRMED, idx: pump.idx, value: -1 });
  assert.deepStrictEqual(env.ha.calls[0], { service: 'switch.toggle', data: { entity_id: 'switch.gosund_sp1_04_gosund_sp1_04_relay' } });

  env.sent.length = 0;
  env.ha.emitState('switch.gosund_sp1_04_gosund_sp1_04_relay', { entity_id: 'switch.gosund_sp1_04_gosund_sp1_04_relay', state: 'on', attributes: {} });
  var upd = env.sent.filter(function (m) { return m.cmd === App.MSG.ROW_UPDATE; })[0];
  assert.strictEqual(upd.sub, 'An');
  assert.strictEqual(upd.idx, pump.idx);
});

function optionsOf(env, idx) {
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_OPTIONS, idx: idx });
  return rowsOf(env.sent);
}

function pick(env, row, title) {
  var opt = optionsOf(env, row.idx).filter(function (o) { return o.title === title; })[0];
  assert.ok(opt, 'option ' + title);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.OPTION, idx: row.idx, value: opt.idx });
  return env.sent[0];
}

test('app: thermostat adjust sends set_temperature', async function () {
  var env = makeApp();
  await waitReady(env);
  var row = openZuhause(env).filter(function (r) { return r.title === 'Wohnzimmer' && /Heizt/.test(r.sub); })[0];
  var m = pick(env, row, 'Zieltemperatur …');
  assert.strictEqual(m.cmd, App.MSG.ADJUST);
  assert.deepStrictEqual([m.value, m.vmin, m.vmax, m.vstep, m.flags], [225, 50, 300, 5, 0]);
  env.app.onWatchMessage({ cmd: App.CMD.SET_VALUE, idx: row.idx, value: 210 });
  assert.deepStrictEqual(env.ha.calls[0], { service: 'climate.set_temperature', data: { entity_id: 'climate.fussbodenheizung_wohnzimmer', temperature: 21 } });
});

test('app: alarm panel asks for the code and sends it', async function () {
  var env = makeApp();
  await waitReady(env);
  var row = openZuhause(env).filter(function (r) { return r.title === 'Alarmanlage'; })[0];
  var m = pick(env, row, 'Unscharf');
  assert.strictEqual(m.cmd, App.MSG.CODE, 'code dialog instead of a confirmation');
  assert.strictEqual(m.title, 'Alarmanlage: Unscharf');
  assert.strictEqual(env.ha.calls.length, 0);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.CODE, idx: row.idx, value: 11234 });
  assert.deepStrictEqual(env.ha.calls[0], { service: 'alarm_control_panel.alarm_disarm', data: { entity_id: 'alarm_control_panel.alarm', code: '1234' } });
  // Leading zeros survive the trip.
  pick(env, row, 'Unscharf');
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.CODE, idx: row.idx, value: 10042 });
  assert.strictEqual(env.ha.calls[1].data.code, '0042');
  assert.ok(env.sent.some(function (x) { return x.cmd === App.MSG.TOAST && /Falscher Code/.test(x.text); }));
  // Arming without code_arm_required needs no code.
  m = pick(env, row, 'Scharf (abwesend)');
  assert.strictEqual(m.cmd, App.MSG.CONFIRM);
});

test('app: cover position, media volume, time and lock with code', async function () {
  var env = makeApp();
  await waitReady(env);
  var rows = openZuhause(env);
  function row(t) { return rows.filter(function (r) { return r.title === t; })[0]; }

  var cover = row('Rollladen');
  assert.deepStrictEqual(optionsOf(env, cover.idx).map(function (o) { return o.title; }),
    ['Umschalten', 'Öffnen', 'Schließen', 'Stopp', 'Position …', 'Details']);
  var m = pick(env, cover, 'Position …');
  assert.deepStrictEqual([m.cmd, m.value, m.vstep], [App.MSG.ADJUST, 400, 100]);
  env.app.onWatchMessage({ cmd: App.CMD.SET_VALUE, idx: cover.idx, value: 700 });
  assert.deepStrictEqual(env.ha.calls.pop(), { service: 'cover.set_cover_position', data: { entity_id: 'cover.rollladen_wohnzimmer', position: 70 } });

  var speaker = row('Lautsprecher');
  m = pick(env, speaker, 'Lautstärke …');
  assert.strictEqual(m.value, 300);
  env.app.onWatchMessage({ cmd: App.CMD.SET_VALUE, idx: speaker.idx, value: 450 });
  assert.deepStrictEqual(env.ha.calls.pop(), { service: 'media_player.volume_set', data: { entity_id: 'media_player.wohnzimmer', volume_level: 0.45 } });

  var alarm = row('Wecker');
  m = pick(env, alarm, 'Uhrzeit …');
  assert.deepStrictEqual([m.value, m.vstep, m.flags], [3900, 50, 1]);
  env.app.onWatchMessage({ cmd: App.CMD.SET_VALUE, idx: alarm.idx, value: 4200 });
  assert.deepStrictEqual(env.ha.calls.pop(), { service: 'time.set_value', data: { entity_id: 'time.wecker', time: '07:00:00' } });

  var timer = row('Waschmaschine');
  assert.ok(optionsOf(env, timer.idx).some(function (o) { return o.title === 'Starten'; }));

  var lock = row('Haustür');
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.PRIMARY, idx: lock.idx });
  assert.strictEqual(env.sent[0].cmd, App.MSG.CODE);
  env.app.onWatchMessage({ cmd: App.CMD.CODE, idx: lock.idx, value: 11234 });
  assert.deepStrictEqual(env.ha.calls.pop(), { service: 'lock.unlock', data: { entity_id: 'lock.haustur', code: '1234' } });
});

test('app: rendered markdown warning becomes a row', async function () {
  var env = makeApp();
  env.ha.states.forEach(function (s) { if (s.entity_id === 'switch.gosund_sp1_03_gosund_sp1_03_relay') s.state = 'off'; });
  await waitReady(env);
  var rows = openZuhause(env);
  assert.ok(rows.some(function (r) { return /^Hauptsteckdose ist aus/.test(r.title); }));
});

test('app: missing settings tells the watch what to do', function () {
  var sent = [];
  var app = new App({ createClient: function () {}, send: function (m) { sent.push(m); }, settings: null });
  app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.strictEqual(sent[0].cmd, App.MSG.ERROR);
  assert.ok(/Token/.test(sent[0].text));
});

test('app: starts in the default dashboard from Home Assistant', async function () {
  var env = makeApp();
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  var open = env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; });
  assert.deepStrictEqual(open, [{ cmd: App.MSG.OPEN, level: App.LEVEL.DASHBOARDS, idx: 1 }]);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARD, idx: 1 });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.FOCUS; }).length, 0);
  // Back to the dashboard list does not jump again.
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; }).length, 0);
});

test('app: built-in dashboard when Home Assistant names none', async function () {
  var env = makeApp();
  env.ha.defaultPanel = null;
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  var open = env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; });
  assert.strictEqual(open[0].idx, 0);
});

test('app: configured start view scrolls to its divider', async function () {
  var env = makeApp({ dashboard: 'dashboard-zuhause', view: 'klima' });
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; })[0].idx, 1);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARD, idx: 1 });
  var focus = env.sent.filter(function (m) { return m.cmd === App.MSG.FOCUS; })[0];
  var section = env.sent.filter(function (m) { return m.cmd === App.MSG.SECTION && m.sec === focus.sec; })[0];
  assert.strictEqual(section.sub, 'Klima & Energie');
  assert.strictEqual(section.flags, 1);
});

test('app: configured built-in dashboard', async function () {
  var env = makeApp({ dashboard: 'lovelace', view: '' });
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; })[0].idx, 0);
});

test('app: unknown start dashboard shows a toast and stays on the list', async function () {
  var env = makeApp({ dashboard: 'gibts-nicht', view: '' });
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; }).length, 0);
  assert.ok(env.sent.some(function (m) { return m.cmd === App.MSG.TOAST && /Start-Dashboard/.test(m.text); }));
});

test('settings page lists dashboards and views and keeps the saved choice', async function () {
  var cfg = require(path.join(src, 'config'));
  var env = makeApp();
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  var choices = env.app.startChoices();
  assert.deepStrictEqual(choices.map(function (c) { return c.label; }),
    ['Alle Geräte', 'Zuhause (oben)', 'Übersicht', 'Klima & Energie', 'Aquarium', 'Technik']);
  var html = decodeURIComponent(cfg.page({ url: 'x', token: 'y', start: { dashboard: 'dashboard-zuhause', view: 'klima' } }, choices)
    .replace(/^data:text\/html;charset=utf-8,/, ''));
  assert.ok(/<option value="[^"]*klima[^"]*" selected>Klima &amp; Energie<\/option>/.test(html), html);
  var empty = decodeURIComponent(cfg.page({ url: 'x', token: 'y', start: { dashboard: 'd', view: '' } }, []));
  assert.ok(/selected>Gespeichert: d<\/option>/.test(empty));
});

test('app: Assist list, phrases and the answer of the preferred pipeline', async function () {
  var env = makeApp();
  await waitReady(env);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_ASSIST });
  var rows = rowsOf(env.sent);
  assert.deepStrictEqual(rows.map(function (r) { return [r.idx, r.title]; }),
    [[-1, 'Sprechen'], [0, 'Wie ist das Wetter?'], [1, 'Welche Lichter sind an?']]);

  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.ASSIST_TEXT, text: 'Mach das Licht an' });
  assert.deepStrictEqual(env.ha.conversations[0], { text: 'Mach das Licht an', agent_id: 'conversation.test', language: 'de' });
  var d = env.sent.filter(function (m) { return m.cmd === App.MSG.ANSWER; })[0];
  assert.strictEqual(d.sub, 'Mach das Licht an');
  assert.strictEqual(d.text, 'Antwort auf: Mach das Licht an');

  // A follow-up keeps the conversation; a phrase is sent by its index.
  env.app.onWatchMessage({ cmd: App.CMD.ASSIST_PHRASE, idx: 0 });
  assert.deepStrictEqual(env.ha.conversations[1], { text: 'Wie ist das Wetter?', agent_id: 'conversation.test', language: 'de', conversation_id: 'c1' });
});

test('app: Assist from quick launch skips the start dashboard and waits for the connection', async function () {
  var env = makeApp();
  env.app.onWatchMessage({ cmd: App.CMD.ASSIST_TEXT, text: 'Hallo' });
  assert.strictEqual(env.ha.conversations.length, 0);
  await waitReady(env);
  await new Promise(function (r) { setImmediate(r); });
  assert.strictEqual(env.ha.conversations[0].text, 'Hallo');
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS, value: 1 });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; }).length, 0);
});

test('app: Assist by voice buffers audio until the pipeline runs and shows question and answer', async function () {
  var env = makeApp();
  await waitReady(env);
  env.sent.length = 0;
  env.app.voiceStart(16000);
  assert.deepStrictEqual(env.ha.pipelineRuns[0], { sampleRate: 16000, timeout: 60, pipeline: 'p1' });
  env.app.voiceData(new ArrayBuffer(3200));
  env.app.voiceData(new ArrayBuffer(3200));
  assert.strictEqual(env.ha.audio.length, 0);
  env.ha.pipelineEvent('run-start', { runner_data: { stt_binary_handler_id: 7 } });
  env.app.voiceData(new ArrayBuffer(3200));
  assert.deepStrictEqual(env.ha.audio, [{ id: 7, bytes: 3200 }, { id: 7, bytes: 3200 }, { id: 7, bytes: 3200 }]);
  env.ha.pipelineEvent('stt-vad-end', {});
  assert.strictEqual(env.sent[0].cmd, App.MSG.MIC_STOP);
  env.app.voiceEnd();
  assert.deepStrictEqual(env.ha.audio[3], { id: 7, bytes: 0 });
  env.ha.pipelineEvent('stt-end', { stt_output: { text: 'Licht an' } });
  assert.deepStrictEqual(env.sent[env.sent.length - 1], { cmd: App.MSG.ANSWER, sub: 'Licht an', text: 'Denke nach \u2026' });
  env.ha.pipelineEvent('intent-end', { intent_output: { conversation_id: 'c9', response: { speech: { plain: { speech: 'Erledigt.' } } } } });
  assert.deepStrictEqual(env.sent[env.sent.length - 1], { cmd: App.MSG.ANSWER, sub: 'Licht an', text: 'Erledigt.' });
  assert.strictEqual(env.app.voice, null);
  // The next question continues the conversation.
  env.app.voiceStart(16000);
  assert.strictEqual(env.ha.pipelineRuns[1].conversation_id, 'c9');
  // Back on the watch: the audio ends and later events are ignored.
  env.ha.pipelineEvent('run-start', { runner_data: { stt_binary_handler_id: 8 } });
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.ASSIST_CANCEL });
  assert.deepStrictEqual(env.ha.audio[env.ha.audio.length - 1], { id: 8, bytes: 0 });
  env.ha.pipelineEvent('error', { code: 'stt-no-text-recognized' });
  assert.strictEqual(env.sent.length, 0);
});

test('settings: phrases are saved one per line', function () {
  var cfg = require(path.join(src, 'config'));
  var html = decodeURIComponent(cfg.page({ url: 'x', token: 'y' }, [], ['A?', 'B & C']));
  assert.ok(/<textarea id="phrases"[^>]*>A\?\nB &amp; C<\/textarea>/.test(html), html);
});
