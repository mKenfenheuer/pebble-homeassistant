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

test('app: dashboards skip strategy and auto-generated dashboards', async function () {
  var env = makeApp();
  await waitReady(env);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  var rows = rowsOf(env.sent);
  assert.deepStrictEqual(rows.map(function (r) { return r.title; }), ['Zuhause']);
  assert.strictEqual(rows[0].sub, '4 Ansichten');
});

test('app: confirm flow for Hauswasserwerk and live row update', async function () {
  var env = makeApp();
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  env.app.onWatchMessage({ cmd: App.CMD.GET_VIEWS, idx: 0 });
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_VIEW, idx: 0 });
  var rows = rowsOf(env.sent);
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

test('app: thermostat adjust sends set_temperature', async function () {
  var env = makeApp();
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  env.app.onWatchMessage({ cmd: App.CMD.GET_VIEWS, idx: 0 });
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_VIEW, idx: 1 });
  var row = rowsOf(env.sent).filter(function (r) { return r.title === 'Wohnzimmer' && /Heizt/.test(r.sub); })[0];
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_OPTIONS, idx: row.idx });
  var opts = rowsOf(env.sent);
  var adj = opts.filter(function (o) { return o.title === 'Zieltemperatur …'; })[0];
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.OPTION, idx: row.idx, value: adj.idx });
  var m = env.sent[0];
  assert.strictEqual(m.cmd, App.MSG.ADJUST);
  assert.deepStrictEqual([m.value, m.vmin, m.vmax, m.vstep], [225, 50, 300, 5]);
  env.app.onWatchMessage({ cmd: App.CMD.SET_VALUE, idx: row.idx, value: 210 });
  assert.deepStrictEqual(env.ha.calls[0], { service: 'climate.set_temperature', data: { entity_id: 'climate.fussbodenheizung_wohnzimmer', temperature: 21 } });
});

test('app: rendered markdown warning becomes a row', async function () {
  var env = makeApp();
  env.ha.states.forEach(function (s) { if (s.entity_id === 'switch.gosund_sp1_03_gosund_sp1_03_relay') s.state = 'off'; });
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  env.app.onWatchMessage({ cmd: App.CMD.GET_VIEWS, idx: 0 });
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_VIEW, idx: 2 });
  var rows = rowsOf(env.sent);
  assert.ok(/^Hauptsteckdose ist aus/.test(rows[0].title), rows[0].title);
});

test('app: missing settings tells the watch what to do', function () {
  var sent = [];
  var app = new App({ createClient: function () {}, send: function (m) { sent.push(m); }, settings: null });
  app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.strictEqual(sent[0].cmd, App.MSG.ERROR);
  assert.ok(/Token/.test(sent[0].text));
});

test('app: start dashboard and view open once after the lists arrive', async function () {
  var env = makeApp({ dashboard: 'dashboard-zuhause', view: 'klima' });
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  var open = env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; });
  assert.deepStrictEqual(open, [{ cmd: App.MSG.OPEN, level: App.LEVEL.DASHBOARDS, idx: 0 }]);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_VIEWS, idx: 0 });
  open = env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; });
  assert.deepStrictEqual(open, [{ cmd: App.MSG.OPEN, level: App.LEVEL.VIEWS, idx: 1 }]);
  // Going back and reopening the lists does not jump again.
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  env.app.onWatchMessage({ cmd: App.CMD.GET_VIEWS, idx: 0 });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; }).length, 0);
});

test('app: start dashboard without view stops at the view list', async function () {
  var env = makeApp({ dashboard: 'dashboard-zuhause', view: '' });
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  env.app.onWatchMessage({ cmd: App.CMD.GET_VIEWS, idx: 0 });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; }).length, 1);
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
    ['Zuhause: Ansichtenliste', 'Übersicht', 'Klima & Energie', 'Aquarium', 'Technik']);
  var html = decodeURIComponent(cfg.page({ url: 'x', token: 'y', start: { dashboard: 'dashboard-zuhause', view: 'klima' } }, choices)
    .replace(/^data:text\/html;charset=utf-8,/, ''));
  assert.ok(/<option value="[^"]*klima[^"]*" selected>Klima &amp; Energie<\/option>/.test(html), html);
  var empty = decodeURIComponent(cfg.page({ url: 'x', token: 'y', start: { dashboard: 'd', view: '' } }, []));
  assert.ok(/selected>Gespeichert: d<\/option>/.test(empty));
});
