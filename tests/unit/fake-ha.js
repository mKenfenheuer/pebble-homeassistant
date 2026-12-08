// In-memory stand-in for the HomeAssistant client used by app.js.
var fs = require('fs');
var path = require('path');

function load(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8'));
}

function FakeHA() {
  this.calls = [];
  this.conversations = [];
  this.states = load('states.json');
  this.config = load('dashboard.json');
  this.eventHandler = null;
}
FakeHA.prototype.connect = function () { var self = this; setImmediate(function () { self.onReady(); }); };
FakeHA.prototype.close = function () {};
FakeHA.prototype.getStates = function (cb) { cb(null, JSON.parse(JSON.stringify(this.states))); };
FakeHA.prototype.subscribe = function (p, onEvent) { this.eventHandler = onEvent; };
FakeHA.prototype.listDashboards = function (cb) {
  cb(null, [{ url_path: 'dashboard-zuhause', title: 'Zuhause', mode: 'storage' }, { url_path: 'map', title: 'Karte', mode: 'storage' }]);
};
FakeHA.prototype.getDashboardConfig = function (urlPath, cb) {
  if (urlPath === 'dashboard-zuhause') return cb(null, this.config);
  if (urlPath === 'map') return cb(null, { strategy: { type: 'map' } });
  var e = new Error('No config found.'); e.code = 'config_not_found'; cb(e);
};
FakeHA.prototype.defaultPanel = 'dashboard-zuhause';
FakeHA.prototype.getPreferredPipeline = function (cb) { cb({ id: 'p1', agent_id: 'conversation.test', language: 'de' }); };
FakeHA.prototype.converse = function (opts, cb) {
  this.conversations.push(JSON.parse(JSON.stringify(opts)));
  cb(null, { conversation_id: 'c1', response: { response_type: 'action_done', speech: { plain: { speech: 'Antwort auf: ' + opts.text } } } });
};
// Assist pipeline: the test drives the events with pipelineEvent(); audio frames are recorded.
FakeHA.prototype.runPipeline = function (opts, onEvent, cb) {
  this.pipelineRuns = (this.pipelineRuns || []).concat([JSON.parse(JSON.stringify(opts))]);
  this.audio = [];
  this.pipelineEvent = function (type, data) { onEvent({ type: type, data: data }); };
  if (cb) cb(null);
};
FakeHA.prototype.sendAudio = function (id, audio) {
  this.audio.push({ id: id, bytes: audio ? audio.byteLength : 0 });
  return true;
};
FakeHA.prototype.getDefaultPanel = function (cb) { cb(this.defaultPanel); };
FakeHA.prototype.callService = function (service, data, cb) {
  this.calls.push({ service: service, data: data });
  if (data && data.code !== undefined && data.code !== '1234') return cb(new Error('Falscher Code'));
  cb(null, {});
};
FakeHA.prototype.renderTemplate = function (tpl, cb) {
  cb(null, tpl.indexOf('Hauptsteckdose') >= 0 ? '⚠️ **Hauptsteckdose ist aus.** Die Aquarientechnik hat möglicherweise keinen Strom.' : '');
};
FakeHA.prototype.emitState = function (entityId, newState) {
  this.eventHandler({ data: { entity_id: entityId, new_state: newState } });
};

module.exports = { FakeHA: FakeHA, load: load };
