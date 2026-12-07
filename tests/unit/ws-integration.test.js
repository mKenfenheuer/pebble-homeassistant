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
  app.onWatchMessage({ cmd: App.CMD.GET_VIEWS, idx: 0 });
  await waitFor(function (m) { return m.cmd === App.MSG.LIST_END && m.level === 1; });
  app.onWatchMessage({ cmd: App.CMD.GET_VIEW, idx: 0 });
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
  app.ha.close();
});
