var App = require('./app');
var HomeAssistant = require('./ha');
var watch = require('./watch');
var config = require('./config');
var keys = require('message_keys');

// App builds dictionaries with names such as "rtitle3"; array keys need numeric ids.
function toWire(msg) {
  var out = {};
  for (var name in msg) {
    if (!msg.hasOwnProperty(name)) continue;
    var m = /^(ridx|rsec|rtitle|rsub|rflags)(\d+)$/.exec(name);
    if (m) {
      out[keys[m[1]] + parseInt(m[2], 10)] = msg[name];
    } else {
      out[keys[name]] = msg[name];
    }
  }
  return out;
}

var STORAGE_KEY = 'ha_settings';

function loadSettings() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch (e) {
    return null;
  }
}

var app = new App({
  createClient: function (url, token) { return new HomeAssistant(url, token); },
  send: function (msg) { watch.send(toWire(msg), msg.level); },
  dropLevel: watch.dropLevel,
  settings: loadSettings()
});

Pebble.addEventListener('ready', function () {
  app.start();
});

Pebble.addEventListener('appmessage', function (e) {
  var p = e.payload;
  app.onWatchMessage({
    cmd: p.cmd !== undefined ? p.cmd : p[keys.cmd],
    idx: p.idx !== undefined ? p.idx : p[keys.idx],
    value: p.value !== undefined ? p.value : p[keys.value],
    text: p.text !== undefined ? p.text : p[keys.text]
  });
});

// Raw audio from the watch microphone (emery, gabbro): 16 kHz, 16 bit mono PCM in ~100 ms chunks.
Pebble.addEventListener('audiostreamstart', function (e) {
  app.voiceStart(e && e.sampleRate);
});

Pebble.addEventListener('audiostream', function (e) {
  if (e && e.data) app.voiceData(e.data);
});

Pebble.addEventListener('audiostreamstop', function () {
  app.voiceEnd();
});

Pebble.addEventListener('showConfiguration', function () {
  Pebble.openURL(config.page(loadSettings(), app.startChoices(), app.phrases()));
});

Pebble.addEventListener('webviewclosed', function (e) {
  if (!e || !e.response) return;
  var data;
  try {
    data = JSON.parse(decodeURIComponent(e.response));
  } catch (err) {
    console.log('Invalid settings response');
    return;
  }
  var old = loadSettings() || {};
  var settings = { url: (data.url || '').trim(), token: data.token || old.token || '' };
  if (data.start && typeof data.start === 'object' && data.start.dashboard) {
    settings.start = { dashboard: String(data.start.dashboard || ''), view: String(data.start.view || '') };
  } else if (data.start === undefined && old.start) {
    settings.start = old.start;
  }
  if (typeof data.phrases === 'string') {
    settings.phrases = data.phrases.split(/\r?\n/).map(function (l) { return l.trim(); })
      .filter(function (l) { return l; }).slice(0, 10);
  } else if (old.phrases) {
    settings.phrases = old.phrases;
  }
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  app.updateSettings(settings);
});
