// Home Assistant through the plugin of the watch app "Home Assistant WS" (Core Devices Pebble app
// 2.0 and newer). This app never sees the address or the token: it reads the entities the wearer
// shared there with Pebble.subscribeToSource and controls them with Pebble.invokeAction.
// See https://github.com/skylord123/pebble-home-assistant-ws/blob/plugins-poc/plugin/README.md
var states = require('./states');

var PLUGIN = '61ae3254-ce00-49db-aad8-23143f649b90';
var READY_WAIT_MS = 4000; // how long the first answers of the typed sources may take

// German texts for the plugin's error codes; its own messages are English.
var ERRORS = {
  AUTH_REQUIRED: 'Home Assistant WS ist nicht mit Home Assistant verbunden.',
  PERMISSION_DENIED: 'Nicht erlaubt. Freigabe in Home Assistant WS prüfen.',
  INVALID_ARGS: 'Das kann dieses Gerät nicht.',
  PLUGIN_UNAVAILABLE: 'Home Assistant nicht erreichbar.',
  TIMEOUT: 'Home Assistant antwortet nicht.',
  RATE_LIMITED: 'Zu viele Anfragen, bitte gleich noch einmal.',
  UNKNOWN: 'Home Assistant meldet einen Fehler.'
};

function errorText(code, message) {
  if (code === 'PERMISSION_DENIED' && /unlock|disarm|open/i.test(message || '')) {
    return 'Entriegeln ist in Home Assistant WS nicht erlaubt.';
  }
  if (code === 'PERMISSION_DENIED' && /not shared/i.test(message || '')) {
    return 'Nicht für andere Apps freigegeben.';
  }
  if (code === 'PERMISSION_DENIED' && /assistant/i.test(message || '')) {
    return 'Assist ist in Home Assistant WS nicht für Apps freigegeben.';
  }
  return ERRORS[code] || ERRORS.UNKNOWN;
}

function PluginClient(pebble) {
  this.pebble = pebble;
  this.subs = {};        // item -> subscription
  this.instances = {};   // item -> latest instances
  this.states = {};
  this.ready = false;
  this.onReady = null;   // function()
  this.onError = null;   // function(message)
  this.onStates = null;  // function(changed: [{ entity_id, new_state }])
}

PluginClient.PLUGIN = PLUGIN;
PluginClient.errorText = errorText;

// Whether the phone app can run plugins at all, and whether Home Assistant WS is installed.
PluginClient.prototype.available = function () {
  var p = this.pebble;
  if (!p || typeof p.subscribeToSource !== 'function' || typeof p.invokeAction !== 'function') {
    return 'Die Pebble-App unterstützt keine Plugins. Bitte die Core-Devices-App ab 2.0 nutzen.';
  }
  if (typeof p.enumeratePlugins === 'function') {
    var list = [];
    try { list = p.enumeratePlugins() || []; } catch (e) { list = []; }
    var found = list.some(function (x) { return x && String(x.uuid) === PLUGIN; });
    if (!found) return 'Bitte die App „Home Assistant WS“ installieren und einrichten.';
  }
  return null;
};

PluginClient.prototype.connect = function () {
  var self = this;
  var problem = this.available();
  if (problem) {
    if (this.onError) this.onError(problem);
    return;
  }
  this.subscribe('entity', function () {
    if (self.ready) return;
    // Now the domains are known: subscribe to the typed sources this home needs.
    var ids = (self.instances.entity || []).map(function (i) { return i.instanceId; });
    var items = states.itemsFor(ids);
    var waiting = items.length;
    var done = false;
    var finish = function () {
      if (done) return;
      done = true;
      self.rebuild(false);
      self.ready = true;
      if (self.onReady) self.onReady();
    };
    if (!waiting) return finish();
    items.forEach(function (item) {
      self.subscribe(item, function () {
        if (--waiting === 0) finish();
      });
    });
    setTimeout(finish, READY_WAIT_MS);
  });
};

PluginClient.prototype.subscribe = function (item, firstData) {
  var self = this;
  var first = true;
  var failedOnce = false;
  this.subs[item] = this.pebble.subscribeToSource({
    plugin: PLUGIN,
    category: 'home',
    item: item,
    properties: states.ITEM_PROPERTIES[item],
    limit: 200,
    onData: function (envelope) {
      self.instances[item] = (envelope && envelope.instances) || [];
      if (first) {
        first = false;
        if (firstData) firstData();
      }
      if (self.ready) self.rebuild(true);
    },
    onError: function (err) {
      var code = err && err.code;
      console.log('Plugin home/' + item + ': ' + code + ' ' + (err && err.message));
      // Errors do not end a subscription: only the first one of the main source is shown.
      if (item === 'entity' && !self.ready && !failedOnce && self.onError) {
        failedOnce = true;
        self.onError(errorText(code, err && err.message));
      }
      if (first && item !== 'entity') {
        first = false;
        if (firstData) firstData();
      }
    }
  });
};

PluginClient.prototype.rebuild = function (notify) {
  var old = this.states;
  var built = states.build(this.instances);
  this.states = built.states;
  this.order = built.order;
  if (!notify || !this.onStates) return;
  var changed = [];
  var id;
  for (id in this.states) {
    if (JSON.stringify(old[id]) !== JSON.stringify(this.states[id])) changed.push({ entity_id: id, new_state: this.states[id] });
  }
  for (id in old) {
    if (!this.states[id]) changed.push({ entity_id: id, new_state: null });
  }
  if (changed.length) this.onStates(changed);
};

PluginClient.prototype.close = function () {
  for (var item in this.subs) {
    if (this.subs[item] && this.subs[item].unsubscribe) this.subs[item].unsubscribe();
  }
  this.subs = {};
  this.ready = false;
};

PluginClient.prototype.getStates = function (callback) {
  var self = this;
  callback(null, (this.order || Object.keys(this.states)).map(function (id) { return self.states[id]; }));
};

// callback(err, result) with result { ok, text, ... }; err carries a German message.
PluginClient.prototype.invoke = function (action, args, callback) {
  var done = false;
  var finish = function (res) {
    if (done) return;
    done = true;
    if (res && res.ok) return callback(null, res);
    var err = new Error(errorText(res && res.code, res && res.message));
    err.code = res && res.code;
    err.detail = res && res.message;
    callback(err);
  };
  try {
    var p = this.pebble.invokeAction({ plugin: PLUGIN, action: action, args: args });
    if (p && typeof p.then === 'function') {
      p.then(finish, function (e) { finish({ ok: false, code: 'UNKNOWN', message: String(e) }); });
    }
  } catch (e) {
    finish({ ok: false, code: 'UNKNOWN', message: String(e) });
  }
};

// Home Assistant service -> plugin action. Services without an action of their own go through
// call_service, which the plugin limits to the entity's own domain.
function toAction(service, data) {
  var parts = service.split('.');
  var domain = parts[0];
  var name = parts[1];
  var args = { instanceId: data.entity_id };
  var rest = {};
  for (var k in data) if (k !== 'entity_id') rest[k] = data[k];
  var code = rest.code !== undefined ? { code: String(rest.code) } : {};
  var withCode = function (a) { for (var c in code) a[c] = code[c]; return a; };

  if (domain === 'homeassistant' && name === 'toggle') return { action: 'toggle', args: args };
  if (name === 'toggle' && domain !== 'cover') return { action: 'toggle', args: args };
  if (domain === 'light' && name === 'turn_on' && rest.brightness_pct !== undefined) {
    args.percent = Number(rest.brightness_pct);
    return { action: 'set_brightness', args: args };
  }
  if ((name === 'turn_on' || name === 'turn_off') && !Object.keys(rest).length &&
      ['scene', 'script', 'media_player'].indexOf(domain) < 0) {
    args.on = name === 'turn_on';
    return { action: 'set_on', args: args };
  }
  if (domain === 'scene' || (domain === 'script' && name === 'turn_on') || name === 'press') {
    return { action: 'activate', args: args };
  }
  if (domain === 'automation' && name === 'trigger') return { action: 'activate', args: args };
  if ((domain === 'climate' || domain === 'water_heater') && name === 'set_temperature') {
    for (var t in rest) args[t] = rest[t];
    return { action: 'set_temperature', args: args };
  }
  if (domain === 'climate' && name === 'set_hvac_mode') {
    args.hvac_mode = rest.hvac_mode;
    return { action: 'set_hvac_mode', args: args };
  }
  if (domain === 'cover' || domain === 'valve') {
    // Opening a blind with set_on needs no unlocking permission; "open" does.
    if (name === 'open_cover' || name === 'open_valve') { args.on = true; return { action: 'set_on', args: args }; }
    if (name === 'close_cover' || name === 'close_valve') return { action: 'close', args: args };
    if (name === 'stop_cover' || name === 'stop_valve') return { action: 'stop', args: args };
    if (name === 'set_cover_position' || name === 'set_valve_position') {
      args.position = Number(rest.position);
      return { action: 'set_position', args: args };
    }
  }
  if (domain === 'lock') {
    if (name === 'lock' || name === 'unlock' || name === 'open') return { action: name, args: withCode(args) };
  }
  if (domain === 'alarm_control_panel') {
    if (name === 'alarm_disarm') return { action: 'alarm_disarm', args: withCode(args) };
    var m = /^alarm_arm_(.+)$/.exec(name);
    if (m) {
      args.mode = m[1];
      return { action: 'alarm_arm', args: withCode(args) };
    }
  }
  if (domain === 'media_player') {
    if (name === 'media_play_pause') return { action: 'toggle', args: args };
    if (name === 'media_next_track') return { action: 'next_track', args: args };
    if (name === 'media_previous_track') return { action: 'previous_track', args: args };
    if (name === 'volume_set') {
      args.percent = Math.round(Number(rest.volume_level) * 100);
      return { action: 'set_volume', args: args };
    }
  }
  args.service = name;
  if (Object.keys(rest).length) args.data = rest;
  return { action: 'call_service', args: args };
}

PluginClient.toAction = toAction;

PluginClient.prototype.callService = function (service, data, callback) {
  var a = toAction(service, data || {});
  this.invoke(a.action, a.args, callback);
};

// Asks the assistant in its own conversation: callback(err, { reply, conversation_id }).
PluginClient.prototype.converse = function (opts, callback) {
  var args = { text: opts.text, json: true };
  if (opts.conversation_id) args.conversation_id = opts.conversation_id;
  this.invoke('ask_assistant', args, function (err, res) {
    if (err) return callback(err);
    var out;
    try { out = JSON.parse(res.text); } catch (e) { out = { reply: res.text }; }
    callback(null, out || {});
  });
};

// Speech-to-text of a whole recording (base64 IMA ADPCM, 16 kHz mono): callback(err, text).
PluginClient.prototype.transcribe = function (audioBase64, callback) {
  this.invoke('transcribe', { audio: audioBase64, format: 'ima_adpcm', sample_rate: 16000 }, function (err, res) {
    if (err) return callback(err);
    callback(null, String((res && res.text) || '').trim());
  });
};

module.exports = PluginClient;
