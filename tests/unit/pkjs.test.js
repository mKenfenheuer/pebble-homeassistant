var test = require('node:test');
var assert = require('node:assert');
var path = require('path');
var src = path.join(__dirname, '..', '..', 'src', 'pkjs');
var dashboard = require(path.join(src, 'dashboard'));
var format = require(path.join(src, 'format'));
var actions = require(path.join(src, 'actions'));
var text = require(path.join(src, 'text'));
var App = require(path.join(src, 'app'));
var fake = require('./fake-pebble');
var PluginClient = require(path.join(src, 'plugin'));
var states = require(path.join(src, 'states'));
var audio = require(path.join(src, 'audio'));
var double = require('../plugin-double/logic');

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


// ------------------------------------------------------------ plugin data

function pluginStates() {
  var home = double.createHome(fake.load('states.json'), fake.load('rooms.json'));
  var byItem = {};
  ['entity'].concat(Object.keys(states.ITEM_PROPERTIES)).forEach(function (item) {
    byItem[item] = double.source(home, item, states.ITEM_PROPERTIES[item]).instances;
  });
  return states.build(byItem).states;
}

test('plugin instances become Home Assistant states again', function () {
  var orig = stateMap();
  var back = pluginStates();
  ['switch.nas_1', 'light.alle_lichter', 'binary_sensor.hausture_door', 'alarm_control_panel.alarm', 'lock.haustur',
    'cover.rollladen_wohnzimmer', 'media_player.wohnzimmer', 'climate.fussbodenheizung_wohnzimmer', 'person.sam',
    'vacuum.s8_maxv_ultra', 'weather.home', 'time.wecker', 'sensor.temperatur_kuche', 'timer.waschmaschine',
    'automation.alarmanlage', 'script.telefon_suchen_alex', 'switch.desktop_pc'].forEach(function (id) {
    assert.strictEqual(back[id].state, orig[id].state, id);
  });
  assert.strictEqual(back['light.alle_lichter'].attributes.brightness, 171);
  assert.strictEqual(back['climate.fussbodenheizung_wohnzimmer'].attributes.temperature, 22.5);
  assert.deepStrictEqual(back['climate.fussbodenheizung_wohnzimmer'].attributes.hvac_modes, ['auto', 'heat', 'off']);
  assert.strictEqual(back['climate.fussbodenheizung_wohnzimmer'].attributes.hvac_action, 'heating');
  assert.strictEqual(back['media_player.wohnzimmer'].attributes.volume_level, 0.3);
  assert.strictEqual(back['cover.rollladen_wohnzimmer'].attributes.current_position, 40);
  assert.strictEqual(back['binary_sensor.hausture_door'].attributes.device_class, 'door');
  assert.strictEqual(back['sensor.temperatur_kuche'].attributes.unit_of_measurement, '°C');
  assert.strictEqual(back['cover.rollladen_wohnzimmer'].attributes.area, 'Wohnzimmer');
  // The German status lines are the same as from Home Assistant itself.
  ['sensor.gosund_sp1_03_wattage', 'sensor.gw1100a_humidity', 'climate.fussbodenheizung_wohnzimmer',
    'binary_sensor.hausture_door', 'person.sam', 'alarm_control_panel.alarm', 'light.alle_lichter', 'switch.desktop_pc',
    'cover.rollladen_wohnzimmer', 'lock.haustur', 'vacuum.s8_maxv_ultra'].forEach(function (id) {
    assert.strictEqual(format.describe(id, back[id]).sub, format.describe(id, orig[id]).sub, id);
  });
});

test('services map to plugin actions', function () {
  function a(svc, data) { var r = PluginClient.toAction(svc, data); return [r.action, r.args]; }
  var id = { entity_id: 'x.y' };
  assert.deepStrictEqual(a('switch.toggle', id), ['toggle', { instanceId: 'x.y' }]);
  assert.deepStrictEqual(a('light.turn_on', { entity_id: 'light.a', brightness_pct: 40 }), ['set_brightness', { instanceId: 'light.a', percent: 40 }]);
  assert.deepStrictEqual(a('light.turn_off', { entity_id: 'light.a' }), ['set_on', { instanceId: 'light.a', on: false }]);
  assert.deepStrictEqual(a('script.turn_on', { entity_id: 'script.s' }), ['activate', { instanceId: 'script.s' }]);
  assert.deepStrictEqual(a('cover.open_cover', { entity_id: 'cover.c' }), ['set_on', { instanceId: 'cover.c', on: true }]);
  assert.deepStrictEqual(a('cover.set_cover_position', { entity_id: 'cover.c', position: 70 }), ['set_position', { instanceId: 'cover.c', position: 70 }]);
  assert.deepStrictEqual(a('lock.unlock', { entity_id: 'lock.l', code: '0042' }), ['unlock', { instanceId: 'lock.l', code: '0042' }]);
  assert.deepStrictEqual(a('alarm_control_panel.alarm_arm_night', { entity_id: 'alarm_control_panel.a' }), ['alarm_arm', { instanceId: 'alarm_control_panel.a', mode: 'night' }]);
  assert.deepStrictEqual(a('alarm_control_panel.alarm_disarm', { entity_id: 'alarm_control_panel.a', code: '1234' }), ['alarm_disarm', { instanceId: 'alarm_control_panel.a', code: '1234' }]);
  assert.deepStrictEqual(a('media_player.volume_set', { entity_id: 'media_player.m', volume_level: 0.45 }), ['set_volume', { instanceId: 'media_player.m', percent: 45 }]);
  assert.deepStrictEqual(a('media_player.turn_off', { entity_id: 'media_player.m' }), ['call_service', { instanceId: 'media_player.m', service: 'turn_off' }]);
  assert.deepStrictEqual(a('input_select.select_next', { entity_id: 'input_select.s' }), ['call_service', { instanceId: 'input_select.s', service: 'select_next' }]);
  assert.deepStrictEqual(a('climate.set_temperature', { entity_id: 'climate.c', temperature: 21 }), ['set_temperature', { instanceId: 'climate.c', temperature: 21 }]);
  assert.deepStrictEqual(a('input_datetime.set_datetime', { entity_id: 'input_datetime.d', time: '07:00:00' }),
    ['call_service', { instanceId: 'input_datetime.d', service: 'set_datetime', data: { time: '07:00:00' } }]);
});

test('rooms dashboard: one view per room, kinds inside, entities without a room last', function () {
  var back = pluginStates();
  var d = dashboard.roomsDashboard(back, Object.keys(back));
  var titles = d.views.map(function (v) { return v.title; });
  assert.deepStrictEqual(titles, ['Arbeitszimmer', 'Bad', 'Flur', 'Garten', 'Küche', 'Schlafzimmer', 'Technik', 'Wohnzimmer', 'Ohne Raum']);
  var wohn = d.views[7].cards.map(function (c) { return c.title; });
  assert.deepStrictEqual(wohn, ['Rollläden und Tore', 'Licht', 'Schalter', 'Klima', 'Medien', 'Saugroboter', 'Fenster, Türen, Melder', 'Sensoren']);
  assert.strictEqual(d.views[2].path, 'room-flur');
});

test('audio: IMA ADPCM of silence and a tone, and the end of a question', function () {
  var enc = new audio.Encoder();
  var out = [];
  enc.encode([0, 0, 0, 0], out);
  assert.deepStrictEqual(out, [0, 0]);
  assert.strictEqual(audio.base64([0xfb, 0xff, 0x00]), '+/8A');
  assert.strictEqual(audio.base64([1, 2]), 'AQI=');
  // 1 s of a loud tone, then silence: the recorder says "end" after the pause.
  var rec = new audio.Recorder(16000);
  function chunk(loud) {
    var b = new ArrayBuffer(3200);
    var v = new DataView(b);
    for (var i = 0; i < 1600; i++) v.setInt16(2 * i, loud ? Math.round(8000 * Math.sin(i / 3)) : 0, true);
    return b;
  }
  var verdicts = [];
  for (var i = 0; i < 3; i++) verdicts.push(rec.push(chunk(false)));
  for (i = 0; i < 10; i++) verdicts.push(rec.push(chunk(true)));
  for (i = 0; i < 13; i++) verdicts.push(rec.push(chunk(false)));
  assert.strictEqual(verdicts.indexOf('end'), 3 + 10 + 11, verdicts.join(','));
  assert.ok(rec.base64().length > 4000);
  // Nobody speaks: give up after 8 s.
  var quiet = new audio.Recorder(16000);
  var v = null;
  for (i = 0; i < 80 && !v; i++) v = quiet.push(chunk(false));
  assert.strictEqual(v, 'silent');
});

// ------------------------------------------------------------ app against the plugin double

function makeApp(start, opts) {
  var sent = [];
  var pebble = new fake.FakePebble(opts);
  var app = new App({
    createClient: function () { return new PluginClient(pebble); },
    send: function (m) { sent.push(m); },
    settings: { start: start }
  });
  return { app: app, pebble: pebble, sent: sent };
}

function tick(n) {
  return new Promise(function (resolve) {
    (function go(k) { if (k <= 0) resolve(); else setImmediate(function () { go(k - 1); }); })(n || 5);
  });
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

function openRooms(env) {
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARD, idx: 0 });
  return rowsOf(env.sent);
}

function lastCall(env) {
  return env.pebble.calls[env.pebble.calls.length - 1];
}

test('app: dashboard list is Assist, rooms and all devices; it starts in the rooms', async function () {
  var env = makeApp();
  await waitReady(env);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  var rows = rowsOf(env.sent);
  assert.deepStrictEqual(rows.map(function (r) { return [r.title, r.sub]; }),
    [['Assist', 'Frage an Home Assistant'], ['Räume', '9 Räume'], ['Alle Geräte', 'Nach Gerätetyp']]);
  assert.deepStrictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; }),
    [{ cmd: App.MSG.OPEN, level: App.LEVEL.DASHBOARDS, idx: 0 }]);
  // Only the typed sources this home needs are subscribed, every one with the plugin named.
  var items = env.pebble.subs.map(function (s) { return s.config.item; });
  assert.strictEqual(items[0], 'entity');
  assert.ok(items.indexOf('climate') > 0 && items.indexOf('alarm') > 0);
  assert.ok(env.pebble.subs.every(function (s) { return s.config.plugin === fake.PLUGIN && s.config.category === 'home'; }));
});

test('app: rooms list with a divider per room', async function () {
  var env = makeApp();
  await waitReady(env);
  var rows = openRooms(env);
  var secs = env.sent.filter(function (m) { return m.cmd === App.MSG.SECTION; });
  var views = secs.filter(function (m) { return m.flags === 1; }).map(function (m) { return m.sub; });
  assert.deepStrictEqual(views, ['Arbeitszimmer', 'Bad', 'Flur', 'Garten', 'Küche', 'Schlafzimmer', 'Technik', 'Wohnzimmer', 'Ohne Raum']);
  assert.ok(rows.length >= 59, 'rows: ' + rows.length);
  var begin = env.sent.filter(function (m) { return m.cmd === App.MSG.LIST_BEGIN; })[0];
  assert.deepStrictEqual([begin.level, begin.title], [App.LEVEL.ITEMS, 'Räume']);
});

test('app: toggle goes through the plugin and the row follows the refreshed source', async function () {
  var env = makeApp();
  await waitReady(env);
  var rows = openRooms(env);
  var nas = rows.filter(function (r) { return r.title === 'Urlaub'; })[0];
  assert.ok(nas, rows.map(function (r) { return r.title; }).join());
  assert.strictEqual(nas.sub, 'Aus');
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.PRIMARY, idx: nas.idx });
  await tick(10);
  assert.deepStrictEqual(lastCall(env), { action: 'toggle', args: { instanceId: 'input_boolean.urlaub' } });
  assert.ok(env.sent.some(function (m) { return m.cmd === App.MSG.TOAST && m.text === 'Erledigt'; }));
  var upd = env.sent.filter(function (m) { return m.cmd === App.MSG.ROW_UPDATE && m.idx === nas.idx; })[0];
  assert.strictEqual(upd.sub, 'An');
});

function optionsOf(env, idx) {
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_OPTIONS, idx: idx });
  return rowsOf(env.sent);
}

function pick(env, row, title) {
  var opt = optionsOf(env, row.idx).filter(function (o) { return o.title === title; })[0];
  assert.ok(opt, 'option ' + title + ' in ' + optionsOf(env, row.idx).map(function (o) { return o.title; }));
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.OPTION, idx: row.idx, value: opt.idx });
  return env.sent[0];
}

test('app: thermostat, cover, volume and select through the plugin', async function () {
  var env = makeApp();
  await waitReady(env);
  var rows = openRooms(env);
  function row(t) { return rows.filter(function (r) { return r.title === t; })[0]; }

  var climate = row('Wandthermostat Wohnzimmer');
  var m = pick(env, climate, 'Zieltemperatur …');
  assert.deepStrictEqual([m.cmd, m.value, m.vmin, m.vmax, m.vstep], [App.MSG.ADJUST, 225, 50, 300, 5]);
  env.app.onWatchMessage({ cmd: App.CMD.SET_VALUE, idx: climate.idx, value: 210 });
  await tick();
  assert.deepStrictEqual(lastCall(env), { action: 'set_temperature', args: { instanceId: 'climate.fussbodenheizung_wohnzimmer', temperature: 21 } });
  assert.ok(optionsOf(env, climate.idx).some(function (o) { return o.title === 'Modus: Auto'; }));

  var cover = row('Rollladen Wohnzimmer');
  m = pick(env, cover, 'Position …');
  assert.deepStrictEqual([m.cmd, m.value], [App.MSG.ADJUST, 400]);
  env.app.onWatchMessage({ cmd: App.CMD.SET_VALUE, idx: cover.idx, value: 700 });
  await tick();
  assert.deepStrictEqual(lastCall(env), { action: 'set_position', args: { instanceId: 'cover.rollladen_wohnzimmer', position: 70 } });

  var speaker = row('Wohnzimmer Lautsprecher');
  m = pick(env, speaker, 'Lautstärke …');
  assert.strictEqual(m.value, 300);
  env.app.onWatchMessage({ cmd: App.CMD.SET_VALUE, idx: speaker.idx, value: 450 });
  await tick();
  assert.deepStrictEqual(lastCall(env), { action: 'set_volume', args: { instanceId: 'media_player.wohnzimmer', percent: 45 } });

  var select = row('Fußbodenheizung Bedarf');
  pick(env, select, 'Nächste Option');
  await tick(10);
  assert.deepStrictEqual(lastCall(env), { action: 'call_service', args: { instanceId: 'input_select.fussbodenheizung_bedarf', service: 'select_next' } });
  assert.strictEqual(env.pebble.home.states['input_select.fussbodenheizung_bedarf'].state, 'kühlen');

  // Timers and time entities are read only through the plugin.
  assert.deepStrictEqual(optionsOf(env, row('Wecker').idx).map(function (o) { return o.title; }), ['Details']);
});

test('app: alarm panel asks for the code once Home Assistant wants one', async function () {
  var env = makeApp();
  await waitReady(env);
  var rows = openRooms(env);
  var row = rows.filter(function (r) { return r.title === 'Alarm'; })[0];
  var m = pick(env, row, 'Scharf (abwesend)');
  assert.strictEqual(m.cmd, App.MSG.CONFIRM);
  env.app.onWatchMessage({ cmd: App.CMD.CONFIRMED, idx: row.idx, value: m.value });
  await tick(10);
  assert.strictEqual(env.pebble.home.states['alarm_control_panel.alarm'].state, 'armed_away', 'arming needs no code');

  m = pick(env, row, 'Unscharf');
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.CONFIRMED, idx: row.idx, value: m.value });
  await tick(10);
  assert.deepStrictEqual(lastCall(env), { action: 'alarm_disarm', args: { instanceId: 'alarm_control_panel.alarm' } });
  var code = env.sent.filter(function (x) { return x.cmd === App.MSG.CODE; })[0];
  assert.ok(code, 'code dialog after the refusal');
  env.app.onWatchMessage({ cmd: App.CMD.CODE, idx: row.idx, value: 10042 });
  await tick(10);
  assert.deepStrictEqual(lastCall(env).args, { instanceId: 'alarm_control_panel.alarm', code: '0042' });
  assert.ok(env.sent.some(function (x) { return x.cmd === App.MSG.TOAST && /Code falsch/.test(x.text); }));
  // From now on the code comes first, without a call that is bound to fail.
  var before = env.pebble.calls.length;
  m = pick(env, row, 'Unscharf');
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.CONFIRMED, idx: row.idx, value: m.value });
  assert.strictEqual(env.sent[0].cmd, App.MSG.CODE);
  assert.strictEqual(env.pebble.calls.length, before);
  env.app.onWatchMessage({ cmd: App.CMD.CODE, idx: row.idx, value: 11234 });
  await tick(10);
  assert.strictEqual(env.pebble.home.states['alarm_control_panel.alarm'].state, 'disarmed');
});

test('app: without the plugin the watch says what to install', async function () {
  var env = makeApp(null, { installed: false });
  env.app.start();
  await tick();
  var err = env.sent.filter(function (m) { return m.cmd === App.MSG.ERROR; })[0];
  assert.ok(/Home Assistant WS/.test(err.text), err.text);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.ok(/Home Assistant WS/.test(env.sent[0].text));

  var old = makeApp();
  old.pebble.subscribeToSource = undefined;
  old.app.start();
  await tick();
  assert.ok(/unterstützt keine Plugins/.test(old.sent[0].text), old.sent[0].text);
});

test('app: plugin not set up shows its reason in German', async function () {
  var env = makeApp(null, { failWith: 'AUTH_REQUIRED' });
  env.app.start();
  await tick();
  assert.strictEqual(env.sent[0].text, 'Home Assistant WS ist nicht mit Home Assistant verbunden.');
});

test('app: configured start room scrolls to its divider', async function () {
  var env = makeApp({ dashboard: 'rooms', view: 'room-kueche' });
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; })[0].idx, 0);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARD, idx: 0 });
  var focus = env.sent.filter(function (m) { return m.cmd === App.MSG.FOCUS; })[0];
  var section = env.sent.filter(function (m) { return m.cmd === App.MSG.SECTION && m.sec === focus.sec; })[0];
  assert.strictEqual(section.sub, 'Küche');
  // Back to the list does not jump again.
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; }).length, 0);
});

test('app: all devices as start, unknown start shows a toast', async function () {
  var env = makeApp({ dashboard: 'auto', view: '' });
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; })[0].idx, 1);
  var bad = makeApp({ dashboard: 'dashboard-zuhause', view: '' });
  await waitReady(bad);
  bad.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  assert.ok(bad.sent.some(function (m) { return m.cmd === App.MSG.TOAST && /Start-Dashboard/.test(m.text); }));
});

test('settings page: no address or token, rooms as start choices', async function () {
  var cfg = require(path.join(src, 'config'));
  var env = makeApp();
  await waitReady(env);
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  var choices = env.app.startChoices();
  assert.deepStrictEqual(choices.slice(0, 3).map(function (c) { return c.label; }), ['Räume (oben)', 'Arbeitszimmer', 'Bad']);
  var html = decodeURIComponent(cfg.page({ start: { dashboard: 'rooms', view: 'room-kueche' } }, choices)
    .replace(/^data:text\/html;charset=utf-8,/, ''));
  assert.ok(/<option value="[^"]*room-kueche[^"]*" selected>Küche<\/option>/.test(html), html);
  assert.ok(!/token/i.test(html.replace(/Token eintragen/, '')), 'no token field');
  assert.ok(/Home Assistant WS/.test(html));
});

test('settings: phrases are saved one per line', function () {
  var cfg = require(path.join(src, 'config'));
  var html = decodeURIComponent(cfg.page({}, [], ['A?', 'B & C']));
  assert.ok(/<textarea id="phrases"[^>]*>A\?\nB &amp; C<\/textarea>/.test(html), html);
});

test('app: Assist asks through the plugin and keeps the conversation', async function () {
  var env = makeApp();
  await waitReady(env);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_ASSIST });
  assert.deepStrictEqual(rowsOf(env.sent).map(function (r) { return [r.idx, r.title]; }),
    [[-1, 'Sprechen'], [0, 'Wie ist das Wetter?'], [1, 'Welche Lichter sind an?']]);
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.ASSIST_TEXT, text: 'Mach die Musik an' });
  await tick();
  assert.deepStrictEqual(lastCall(env), { action: 'ask_assistant', args: { text: 'Mach die Musik an', json: true } });
  var d = env.sent.filter(function (m) { return m.cmd === App.MSG.ANSWER; })[0];
  assert.deepStrictEqual([d.sub, d.text], ['Mach die Musik an', 'Antwort auf: Mach die Musik an']);
  env.app.onWatchMessage({ cmd: App.CMD.ASSIST_PHRASE, idx: 0 });
  await tick();
  assert.deepStrictEqual(lastCall(env).args, { text: 'Wie ist das Wetter?', json: true, conversation_id: 'conv-1' });
});

test('app: Assist from quick launch waits for the plugin data', async function () {
  var env = makeApp();
  env.app.onWatchMessage({ cmd: App.CMD.ASSIST_TEXT, text: 'Hallo' });
  assert.strictEqual(env.pebble.calls.length, 0);
  await waitReady(env);
  await tick();
  assert.strictEqual(lastCall(env).args.text, 'Hallo');
  env.sent.length = 0;
  env.app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS, value: 1 });
  assert.strictEqual(env.sent.filter(function (m) { return m.cmd === App.MSG.OPEN; }).length, 0);
});

test('app: Assist by voice records until the pause, transcribes and answers', async function () {
  var env = makeApp();
  await waitReady(env);
  function chunk(loud) {
    var b = new ArrayBuffer(3200);
    var v = new DataView(b);
    for (var i = 0; i < 1600; i++) v.setInt16(2 * i, loud ? Math.round(8000 * Math.sin(i / 3)) : 0, true);
    return b;
  }
  env.sent.length = 0;
  env.app.voiceStart(16000);
  for (var i = 0; i < 3; i++) env.app.voiceData(chunk(false));
  for (i = 0; i < 10; i++) env.app.voiceData(chunk(true));
  for (i = 0; i < 12; i++) env.app.voiceData(chunk(false));
  assert.strictEqual(env.sent[0].cmd, App.MSG.MIC_STOP, 'the pause stops the microphone');
  env.app.voiceData(chunk(false)); // late audio is ignored
  env.app.voiceEnd();
  await tick(10);
  var transcribe = env.pebble.calls.filter(function (c) { return c.action === 'transcribe'; });
  assert.strictEqual(transcribe.length, 1);
  assert.strictEqual(transcribe[0].args.format, 'ima_adpcm');
  var answers = env.sent.filter(function (m) { return m.cmd === App.MSG.ANSWER; });
  assert.deepStrictEqual(answers.map(function (a) { return [a.sub, a.text]; }),
    [['Wie ist das Wetter?', 'Denke nach …'], ['Wie ist das Wetter?', 'Draußen ist es bewölkt bei 0,2 Grad.']]);
  assert.strictEqual(env.app.voice, null);

  // Select on the watch ends a recording that HA has not cut; back cancels one.
  env.sent.length = 0;
  env.app.voiceStart(16000);
  env.app.onWatchMessage({ cmd: App.CMD.ASSIST_CANCEL });
  env.app.voiceEnd();
  await tick();
  assert.strictEqual(env.pebble.calls.filter(function (c) { return c.action === 'transcribe'; }).length, 1);
  assert.strictEqual(env.sent.length, 0);
});
