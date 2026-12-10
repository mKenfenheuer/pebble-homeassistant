// Test double of the Home Assistant WS plugin (UUID 61ae3254-ce00-49db-aad8-23143f649b90): serves
// fixture states the way the plugin documents its sources, and applies its actions to them.
// Used by the Node tests directly and, wrapped by make.js, as a plugin pbw in the emulator.
// Format: https://github.com/skylord123/pebble-home-assistant-ws/blob/plugins-poc/plugin/README.md
/* eslint-disable no-var */

var ITEM_BY_DOMAIN = {
  light: 'light', switch: 'switch', input_boolean: 'switch', fan: 'switch', automation: 'switch',
  siren: 'switch', humidifier: 'switch', remote: 'switch', sensor: 'sensor', number: 'sensor',
  input_number: 'sensor', counter: 'sensor', binary_sensor: 'binary_sensor', climate: 'climate',
  water_heater: 'climate', cover: 'cover', valve: 'cover', lock: 'lock', media_player: 'media_player',
  person: 'person', device_tracker: 'person', scene: 'scene', script: 'scene', button: 'scene',
  input_button: 'scene', alarm_control_panel: 'alarm'
};
var BINARY_TEXT = { door: ['Open', 'Closed'], window: ['Open', 'Closed'], motion: ['Detected', 'Clear'] };
var CALLABLE = {
  light: ['turn_on', 'turn_off', 'toggle'], switch: ['turn_on', 'turn_off', 'toggle'],
  input_boolean: ['turn_on', 'turn_off', 'toggle'], script: ['turn_on', 'turn_off', 'toggle'],
  automation: ['turn_on', 'turn_off', 'toggle', 'trigger'], input_button: ['press'], button: ['press'],
  input_select: ['select_option', 'select_next', 'select_previous', 'select_first', 'select_last'],
  select: ['select_option', 'select_next', 'select_previous', 'select_first', 'select_last'],
  input_datetime: ['set_datetime'], input_number: ['set_value', 'increment', 'decrement'],
  counter: ['increment', 'decrement', 'reset', 'set_value'],
  climate: ['turn_on', 'turn_off', 'toggle', 'set_temperature', 'set_hvac_mode', 'set_preset_mode'],
  cover: ['open_cover', 'close_cover', 'stop_cover', 'toggle', 'set_cover_position', 'set_cover_tilt_position'],
  media_player: ['turn_on', 'turn_off', 'toggle', 'media_play', 'media_pause', 'media_play_pause',
    'media_next_track', 'media_previous_track', 'volume_set', 'volume_up', 'volume_down'],
  vacuum: ['start', 'pause', 'stop', 'return_to_base', 'locate', 'clean_spot', 'set_fan_speed'],
  lock: ['lock'], alarm_control_panel: ['alarm_arm_home', 'alarm_arm_away', 'alarm_arm_night']
};
var CODE = '1234';
var STT_TEXTS = ['Wie ist das Wetter?', 'Erzähl mir eine lange Geschichte'];

function domainOf(id) { return id.split('.')[0]; }
function humanize(s) { s = String(s).replace(/_/g, ' '); return s.charAt(0).toUpperCase() + s.slice(1); }
function st(t) { return { text: String(t) }; }
function num(v, unit, min, max) {
  var n = { value: v };
  if (unit) n.unit = unit;
  if (typeof min === 'number' && typeof max === 'number') { n.min = min; n.max = max; }
  return n;
}
function parseNumber(t) { return /^-?(\d+\.?\d*|\.\d+)$/.test(String(t).trim()) ? Number(t) : null; }
function unavailable(e) { return e.state === 'unavailable' || e.state === 'unknown'; }

function isOn(e) {
  if (unavailable(e)) return null;
  switch (domainOf(e.entity_id)) {
    case 'cover': case 'valve': return e.state === 'open' || e.state === 'opening';
    case 'lock': return e.state === 'locked';
    case 'media_player': return e.state === 'playing';
    case 'person': return e.state === 'home';
    case 'alarm_control_panel': return e.state !== 'disarmed';
    case 'climate': case 'water_heater': return e.state !== 'off';
  }
  if (e.state === 'on') return true;
  if (e.state === 'off') return false;
  return null;
}

function stateText(e) {
  var a = e.attributes || {};
  if (e.state === 'unavailable') return 'Unavailable';
  if (e.state === 'unknown') return 'Unknown';
  switch (domainOf(e.entity_id)) {
    case 'binary_sensor': {
      var pair = BINARY_TEXT[a.device_class] || ['On', 'Off'];
      return e.state === 'on' ? pair[0] : pair[1];
    }
    case 'climate': return humanize(e.state) + (typeof a.temperature === 'number' ? ' ' + a.temperature + '°' : '');
    case 'person': return e.state === 'home' ? 'Home' : e.state === 'not_home' ? 'Away' : humanize(e.state);
    case 'light': if (e.state === 'on' && typeof a.brightness === 'number') return Math.round(a.brightness * 100 / 255) + '%'; break;
    case 'media_player': if (e.state === 'playing' && a.media_title) return String(a.media_title); break;
    case 'scene': return 'Scene';
    case 'button': case 'input_button': return 'Button';
  }
  var n = parseNumber(e.state);
  if (n !== null) return (Math.abs(n) >= 100 ? Math.round(n) : Math.round(n * 10) / 10) + (a.unit_of_measurement ? (/^[°%]/.test(a.unit_of_measurement) ? '' : ' ') + a.unit_of_measurement : '');
  return humanize(e.state);
}

function valueShapes(e) {
  var a = e.attributes || {};
  var t = stateText(e);
  var out = { shortText: st(t), longText: st(t) };
  if (a.device_class === 'timestamp') {
    var ms = Date.parse(e.state);
    if (!isNaN(ms)) out.timestamp = { value: Math.floor(ms / 1000) };
    return out;
  }
  var n = unavailable(e) ? null : parseNumber(e.state);
  if (n !== null) {
    var pct = a.unit_of_measurement === '%' || ['battery', 'humidity', 'moisture'].indexOf(a.device_class) >= 0;
    out.numericValue = num(n, a.unit_of_measurement, pct ? 0 : a.min, pct ? 100 : a.max);
  }
  return out;
}

function onProp(e, on, off) {
  var v = isOn(e);
  if (v === null) return { shortText: st(stateText(e)) };
  return { boolean: { value: v }, shortText: st(v ? (on || 'On') : (off || 'Off')) };
}
function pct(v) { v = Math.round(v); return { numericValue: num(v, '%', 0, 100), shortText: st(v + '%') }; }

function instance(item, e, room) {
  var a = e.attributes || {};
  var name = a.friendly_name || e.entity_id;
  var p = { name: { shortText: st(name), longText: st(name) } };
  if (room) p.room = { shortText: st(room) };
  var ms = Date.parse(e.last_changed || '');
  if (!isNaN(ms)) p.last_changed = { timestamp: { value: Math.floor(ms / 1000) } };
  if (typeof a.supported_features === 'number') p.supported_features = { numericValue: num(a.supported_features) };
  switch (item) {
    case 'entity': {
      p.state = valueShapes(e);
      var on = isOn(e);
      if (on !== null) p.on = { boolean: { value: on } };
      p.domain = { shortText: st(domainOf(e.entity_id)) };
      break;
    }
    case 'light':
      p.on = onProp(e);
      p.brightness = pct(e.state === 'on' && typeof a.brightness === 'number' ? a.brightness * 100 / 255 : 0);
      if (a.supported_color_modes) p.color_modes = { longText: st(a.supported_color_modes.join(',')) };
      break;
    case 'switch':
      p.on = onProp(e);
      if (typeof a.percentage === 'number') p.speed = pct(a.percentage);
      break;
    case 'sensor':
      p.value = valueShapes(e);
      if (a.device_class) p.device_class = { shortText: st(a.device_class) };
      break;
    case 'binary_sensor': {
      var pair = BINARY_TEXT[a.device_class] || ['On', 'Off'];
      p.on = onProp(e, pair[0], pair[1]);
      p.state = { shortText: st(stateText(e)), longText: st(stateText(e)) };
      if (a.device_class) p.device_class = { shortText: st(a.device_class) };
      break;
    }
    case 'climate': {
      var unit = a.temperature_unit || '°C';
      if (typeof a.current_temperature === 'number') p.current_temperature = { numericValue: num(a.current_temperature, unit), shortText: st(a.current_temperature + '°') };
      if (typeof a.temperature === 'number') p.target_temperature = { numericValue: num(a.temperature, unit, a.min_temp, a.max_temp), shortText: st(a.temperature + '°') };
      p.on = onProp(e);
      p.hvac_mode = { shortText: st(humanize(e.state)) };
      if (a.hvac_action) p.hvac_action = { shortText: st(humanize(a.hvac_action)) };
      if (typeof a.target_temp_step === 'number') p.temperature_step = { numericValue: num(a.target_temp_step, unit) };
      if (a.hvac_modes) p.hvac_modes = { longText: st(a.hvac_modes.join(',')) };
      break;
    }
    case 'cover':
      p.open = onProp(e, 'Open', 'Closed');
      p.state = { shortText: st(humanize(e.state)) };
      if (typeof a.current_position === 'number') p.position = pct(a.current_position);
      break;
    case 'lock':
      p.locked = onProp(e, 'Locked', 'Unlocked');
      p.state = { shortText: st(humanize(e.state)) };
      break;
    case 'media_player':
      p.on = onProp(e, 'Playing', 'Paused');
      p.playing = { boolean: { value: e.state === 'playing' } };
      p.state = { shortText: st(humanize(e.state)) };
      if (a.media_title) p.title = { shortText: st(a.media_title), longText: st(a.media_title) };
      if (typeof a.volume_level === 'number') p.volume = pct(a.volume_level * 100);
      break;
    case 'person':
      p.home = onProp(e, 'Home', 'Away');
      p.zone = { shortText: st(stateText(e)), longText: st(stateText(e)) };
      break;
    case 'alarm':
      p.armed = onProp(e, 'Armed', 'Disarmed');
      p.state = { shortText: st(humanize(e.state)), longText: st(humanize(e.state)) };
      break;
  }
  return { instanceId: e.entity_id, properties: p };
}

// home: { states: { id: state }, order: [ids], rooms: { id: room }, log: [], spoken: 0 }
function createHome(stateList, rooms) {
  var states = {};
  var order = [];
  stateList.forEach(function (s) { states[s.entity_id] = s; order.push(s.entity_id); });
  return { states: states, order: order, rooms: rooms || {}, log: [], spoken: 0 };
}

function source(home, item, properties) {
  var out = [];
  home.order.forEach(function (id) {
    var e = home.states[id];
    if (!e) return;
    if (item !== 'entity' && ITEM_BY_DOMAIN[domainOf(id)] !== item) return;
    var inst = instance(item, e, home.rooms[id]);
    if (Array.isArray(properties)) {
      var kept = {};
      properties.forEach(function (k) { if (inst.properties[k]) kept[k] = inst.properties[k]; });
      inst.properties = kept;
    }
    out.push(inst);
  });
  return { instances: out };
}

function fail(code, message) { return { ok: false, code: code, message: message }; }
function ok(text, extra) {
  var r = { ok: true, text: text, refreshed: ['home/entity'] };
  for (var k in extra || {}) r[k] = extra[k];
  return r;
}

function set(home, id, state, attrs) {
  var e = JSON.parse(JSON.stringify(home.states[id]));
  if (state !== null) e.state = state;
  for (var k in attrs || {}) e.attributes[k] = attrs[k];
  e.last_changed = new Date().toISOString();
  home.states[id] = e;
}

function needCode(home, e, args) {
  if (!(e.attributes || {}).code_format) return null;
  if (args.code === undefined) return fail('INVALID_ARGS', 'Home Assistant did not accept the call: a code is required');
  if (String(args.code) !== CODE) return fail('INVALID_ARGS', 'Home Assistant did not accept the call: invalid code');
  return null;
}

function answer(home, question) {
  var q = String(question).toLowerCase();
  if (q.indexOf('wetter') >= 0) return 'Draußen ist es bewölkt bei 0,2 Grad.';
  if (q.indexOf('licht') >= 0) {
    var on = home.order.filter(function (id) { return domainOf(id) === 'light' && home.states[id].state === 'on'; })
      .map(function (id) { return home.states[id].attributes.friendly_name; });
    return on.length ? 'An sind: ' + on.join(', ') + '.' : 'Alle Lichter sind aus.';
  }
  if (q.indexOf('lang') >= 0) {
    return 'Hier ist eine **lange** Antwort. Heute ist im Haus viel los: Die Waschmaschine läuft, der Saugroboter ' +
      'steht in der Station, alle Fenster sind zu und im Wohnzimmer läuft Radio. Draußen ist es bewölkt bei 0,2 Grad, ' +
      'die Heizung im Wohnzimmer heizt auf 22,5 Grad und die Alarmanlage ist unscharf.';
  }
  return 'Antwort auf: ' + question;
}

// Like the plugin, an action names the sources it changed: home/entity and the entity's own kind.
function act(home, name, args) {
  var result = run(home, name, args);
  var item = args && args.instanceId && ITEM_BY_DOMAIN[domainOf(args.instanceId)];
  if (result.ok && item) result.refreshed = ['home/entity', 'home/' + item];
  return result;
}

function run(home, name, args) {
  home.log.push({ action: name, args: JSON.parse(JSON.stringify(args || {})) });
  if (home.log.length > 50) home.log.shift();
  if (name === 'ask_assistant') {
    var reply = answer(home, args.text);
    if (args.json) return ok(JSON.stringify({ reply: reply, conversation_id: args.conversation_id || 'conv-1', response_type: 'query_answer' }));
    return ok(reply);
  }
  if (name === 'transcribe') {
    if (!args.audio || args.audio.length < 4000) return ok('');
    return ok(STT_TEXTS[home.spoken++ % STT_TEXTS.length]);
  }
  var id = args.instanceId;
  var e = home.states[id];
  if (!e) return fail('PERMISSION_DENIED', id + ' is not shared with other apps');
  var d = domainOf(id);
  var a = e.attributes || {};
  var label = a.friendly_name || id;
  var c;
  switch (name) {
    case 'toggle':
      if (d === 'lock') return fail('INVALID_ARGS', 'toggle never unlocks');
      if (d === 'media_player') { set(home, id, e.state === 'playing' ? 'paused' : 'playing'); return ok('Toggled ' + label + '.'); }
      if (d === 'cover') { set(home, id, e.state === 'open' ? 'closed' : 'open'); return ok('Toggled ' + label + '.'); }
      if (['scene', 'script', 'button', 'input_button', 'automation'].indexOf(d) >= 0 && d !== 'automation') return ok('Ran ' + label + '.');
      set(home, id, e.state === 'on' ? 'off' : 'on');
      return ok('Toggled ' + label + '.');
    case 'set_on':
      if (d === 'cover' || d === 'valve') { set(home, id, args.on ? 'open' : 'closed', args.on ? { current_position: 100 } : { current_position: 0 }); return ok('Moved ' + label + '.'); }
      if (d === 'lock' || d === 'alarm_control_panel') return fail('INVALID_ARGS', 'set_on false is refused');
      set(home, id, args.on ? 'on' : 'off');
      return ok('Turned ' + (args.on ? 'on ' : 'off ') + label + '.');
    case 'activate':
      return ok('Ran ' + label + '.');
    case 'set_brightness':
      if (!a.supported_color_modes || a.supported_color_modes.join() === 'onoff') return fail('INVALID_ARGS', label + ' cannot dim');
      set(home, id, args.percent > 0 ? 'on' : 'off', { brightness: Math.round(args.percent * 2.55) });
      return ok('Set ' + label + ' to ' + args.percent + '%.');
    case 'set_temperature':
      set(home, id, null, { temperature: Number(args.temperature) });
      return ok('Set ' + label + ' to ' + args.temperature + '°.');
    case 'set_hvac_mode':
      if ((a.hvac_modes || []).indexOf(args.hvac_mode) < 0) return fail('INVALID_ARGS', 'unknown mode');
      set(home, id, args.hvac_mode);
      return ok('Set ' + label + ' to ' + args.hvac_mode + '.');
    case 'set_position':
      set(home, id, args.position > 0 ? 'open' : 'closed', { current_position: Number(args.position) });
      return ok('Moved ' + label + ' to ' + args.position + '%.');
    case 'close': set(home, id, 'closed', { current_position: 0 }); return ok('Closed ' + label + '.');
    case 'stop': return ok('Stopped ' + label + '.');
    case 'open': return fail('PERMISSION_DENIED', 'Opening needs the Unlock permission');
    case 'lock':
      if ((c = needCode(home, e, args))) return c;
      set(home, id, 'locked');
      return ok('Locked ' + label + '.');
    case 'unlock':
      if ((c = needCode(home, e, args))) return c;
      set(home, id, 'unlocked');
      return ok('Unlocked ' + label + '.');
    case 'alarm_arm':
      if (a.code_arm_required !== false && (c = needCode(home, e, args))) return c;
      set(home, id, 'armed_' + (args.mode || 'away'));
      return ok('Armed ' + label + '.');
    case 'alarm_disarm':
      if ((c = needCode(home, e, args))) return c;
      set(home, id, 'disarmed');
      return ok('Disarmed ' + label + '.');
    case 'next_track': case 'previous_track': return ok('Skipped.');
    case 'set_playing': set(home, id, args.playing ? 'playing' : 'paused'); return ok('OK.');
    case 'set_volume':
      set(home, id, null, { volume_level: args.percent / 100 });
      return ok('Set the volume of ' + label + ' to ' + args.percent + '%.');
    case 'call_service': {
      if ((CALLABLE[d] || []).indexOf(args.service) < 0) return fail('PERMISSION_DENIED', d + '.' + args.service + ' is not allowed');
      var data = args.data || {};
      if (args.service === 'select_next' || args.service === 'select_previous') {
        var opts = a.options || [];
        var i = opts.indexOf(e.state) + (args.service === 'select_next' ? 1 : -1);
        set(home, id, opts[(i + opts.length) % opts.length]);
      } else if (args.service === 'select_option') {
        set(home, id, data.option);
      } else if (args.service === 'set_datetime' && data.time) {
        set(home, id, data.time);
      } else if (args.service === 'turn_on' || args.service === 'turn_off') {
        set(home, id, args.service === 'turn_on' ? (d === 'media_player' ? 'idle' : 'on') : 'off');
      } else if (args.service === 'start') {
        set(home, id, 'cleaning');
      } else if (args.service === 'return_to_base') {
        set(home, id, 'returning');
      }
      return ok('Called ' + d + '.' + args.service + ' on ' + label + '.');
    }
  }
  return fail('PLUGIN_UNAVAILABLE', 'no action ' + name);
}

var exported = { createHome: createHome, source: source, act: act, instance: instance, CODE: CODE };
if (typeof module !== 'undefined' && module.exports) module.exports = exported;
