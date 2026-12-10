// Pebble with the plugin API of the Core Devices app, serving the Home Assistant WS plugin double.
var fs = require('fs');
var path = require('path');
var double = require('../plugin-double/logic');

var PLUGIN = '61ae3254-ce00-49db-aad8-23143f649b90';

function load(name) {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'fixtures', name), 'utf8'));
}

function FakePebble(opts) {
  opts = opts || {};
  this.home = double.createHome(load('states.json'), load('rooms.json'));
  this.subs = [];
  this.calls = [];
  this.installed = opts.installed !== false;
  this.failWith = opts.failWith || null; // error code every source answers with
}

FakePebble.prototype.enumeratePlugins = function () {
  return this.installed ? [{ uuid: PLUGIN, name: 'Home Assistant WS' }] : [];
};

FakePebble.prototype.subscribeToSource = function (config) {
  var self = this;
  var sub = { config: config, active: true };
  this.subs.push(sub);
  setImmediate(function () { self.emit(sub); });
  return { unsubscribe: function () { sub.active = false; } };
};

FakePebble.prototype.emit = function (sub) {
  if (!sub.active) return;
  if (sub.config.plugin !== PLUGIN || !this.installed) {
    return sub.config.onError({ code: 'PLUGIN_UNAVAILABLE', message: 'no plugin' });
  }
  if (this.failWith) return sub.config.onError({ code: this.failWith, message: 'refused' });
  sub.config.onData(double.source(this.home, sub.config.item, sub.config.properties));
};

// What the phone does after an action names sources to refresh, and every poll.
FakePebble.prototype.refresh = function () {
  var self = this;
  this.subs.forEach(function (s) { self.emit(s); });
};

FakePebble.prototype.invokeAction = function (config) {
  var self = this;
  this.calls.push({ action: config.action, args: JSON.parse(JSON.stringify(config.args || {})) });
  var result = double.act(this.home, config.action, config.args || {});
  return new Promise(function (resolve) {
    setImmediate(function () {
      if (result.ok && result.refreshed) self.refresh();
      resolve(result);
    });
  });
};

module.exports = { FakePebble: FakePebble, load: load, PLUGIN: PLUGIN };
