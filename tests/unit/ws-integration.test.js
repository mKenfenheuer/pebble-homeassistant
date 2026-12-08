// Runs app.js + ha.js against tools/mock_ha.py over a real WebSocket.
var test = require('node:test');
var assert = require('node:assert');
var path = require('path');
var fs = require('fs');
var os = require('os');
var spawn = require('child_process').spawn;
var App = require('../../src/pkjs/app');
var HomeAssistant = require('../../src/pkjs/ha');

test('end to end against the mock Home Assistant', async function (t) {
  var log = path.join(os.tmpdir(), 'ha-calls-' + process.pid + '.jsonl');
  var port = 18000 + (process.pid % 1000);
  var server = spawn('python3', [path.join(__dirname, '..', '..', 'tools', 'mock_ha.py'), '--port', String(port), '--log', log]);
  t.after(function () { server.kill(); });
  await new Promise(function (resolve) { server.stdout.on('data', resolve); });

  var sent = [];
  var app = new App({
    createClient: function (u, tok) { return new HomeAssistant(u, tok); },
    send: function (m) { sent.push(m); },
    settings: { url: 'http://127.0.0.1:' + port, token: 'test-token' }
  });
  app.start();
  async function waitFor(pred) {
    for (var i = 0; i < 100; i++) {
      var m = sent.filter(pred)[0];
      if (m) return m;
      await new Promise(function (r) { setTimeout(r, 30); });
    }
    throw new Error('timeout');
  }
  await waitFor(function (m) { return m.cmd === App.MSG.READY; });
  app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARDS });
  await waitFor(function (m) { return m.cmd === App.MSG.LIST_END && m.level === 0; });
  // The mock names "dashboard-zuhause" as default; the app opens it by itself.
  var open = await waitFor(function (m) { return m.cmd === App.MSG.OPEN; });
  assert.strictEqual(app.dashboards[open.idx].url_path, 'dashboard-zuhause');
  app.onWatchMessage({ cmd: App.CMD.GET_DASHBOARD, idx: open.idx });
  await waitFor(function (m) { return m.cmd === App.MSG.LIST_END && m.level === 2; });
  var urlaubIdx = app.items.findIndex(function (i) { return i.entity === 'input_boolean.urlaub'; });
  app.onWatchMessage({ cmd: App.CMD.PRIMARY, idx: urlaubIdx });
  var confirm = await waitFor(function (m) { return m.cmd === App.MSG.CONFIRM; });
  assert.ok(/Urlaubsmodus umschalten\?/.test(confirm.text));
  app.onWatchMessage({ cmd: App.CMD.CONFIRMED, idx: urlaubIdx, value: -1 });
  var upd = await waitFor(function (m) { return m.cmd === App.MSG.ROW_UPDATE && m.idx === urlaubIdx; });
  assert.strictEqual(upd.sub, 'An');
  await waitFor(function (m) { return m.cmd === App.MSG.TOAST; });
  var calls = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepStrictEqual([calls[0].domain, calls[0].service, calls[0].target], ['input_boolean', 'toggle', { entity_id: 'input_boolean.urlaub' }]);
  // Alarm panel with code_format: the mock only accepts the right code.
  var alarmIdx = app.items.findIndex(function (i) { return i.entity === 'alarm_control_panel.alarm'; });
  app.onWatchMessage({ cmd: App.CMD.GET_OPTIONS, idx: alarmIdx });
  var disarm = app.pendingOptions.options.findIndex(function (o) { return o.label === 'Unscharf'; });
  sent.length = 0;
  app.onWatchMessage({ cmd: App.CMD.OPTION, idx: alarmIdx, value: disarm });
  await waitFor(function (m) { return m.cmd === App.MSG.CODE; });
  app.onWatchMessage({ cmd: App.CMD.CODE, idx: alarmIdx, value: 19999 });
  var wrong = await waitFor(function (m) { return m.cmd === App.MSG.TOAST; });
  assert.ok(/Falscher Code/.test(wrong.text), wrong.text);
  app.onWatchMessage({ cmd: App.CMD.OPTION, idx: alarmIdx, value: disarm });
  sent.length = 0;
  app.onWatchMessage({ cmd: App.CMD.CODE, idx: alarmIdx, value: 11234 });
  var ok = await waitFor(function (m) { return m.cmd === App.MSG.TOAST; });
  assert.strictEqual(ok.text, 'Erledigt');

  // Assist by voice: raw watch audio (here 1 s of a 440 Hz tone, then silence, in 100 ms chunks
  // like the watch's) streams to the pipeline; the mock's VAD ends it and it answers.
  sent.length = 0;
  app.onWatchMessage({ cmd: App.CMD.ASSIST_LISTEN });
  app.voiceStart(16000);
  for (var c = 0; c < 25; c++) {
    var pcm = new Int16Array(1600);
    for (var k = 0; k < pcm.length; k++) {
      var n = c * 1600 + k;
      pcm[k] = c < 10 ? Math.round(8000 * Math.sin(2 * Math.PI * 440 * n / 16000)) : 0;
    }
    app.voiceData(pcm.buffer);
    await new Promise(function (r) { setTimeout(r, 5); });
  }
  await waitFor(function (m) { return m.cmd === App.MSG.MIC_STOP; });
  app.voiceEnd();
  var answer = await waitFor(function (m) { return m.cmd === App.MSG.ANSWER && /bewölkt/.test(m.text); });
  assert.strictEqual(answer.sub, 'Wie ist das Wetter?');
  assert.ok(/^Draußen ist es bewölkt/.test(answer.text), answer.text);
  var runs = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse)
    .filter(function (e) { return e.domain === 'assist_pipeline'; });
  assert.strictEqual(runs.length, 1);
  assert.strictEqual(runs[0].service_data.pipeline, 'p1');
  assert.deepStrictEqual(runs[0].service_data.input, { sample_rate: 16000 });
  assert.ok(runs[0].service_data.audio_bytes >= 16 * 3200, String(runs[0].service_data.audio_bytes));

  // Silence only: Home Assistant recognises nothing.
  sent.length = 0;
  app.voiceStart(16000);
  for (c = 0; c < 5; c++) app.voiceData(new Int16Array(1600).buffer);
  app.voiceEnd();
  var none = await waitFor(function (m) { return m.cmd === App.MSG.ANSWER; });
  assert.strictEqual(none.text, 'Nichts verstanden.');
  app.ha.close();
});
