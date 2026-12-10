// Turns what the Home Assistant WS plugin serves (instances of home/* sources) back into
// Home Assistant style state objects ({ entity_id, state, attributes }), so the formatting and the
// options of the watch work on them as before. Pure functions: they run in Node tests too.
//
// The plugin humanizes Home Assistant's states ("armed_away" becomes "Armed away"); unhumanize()
// undoes that for the kinds whose state is a fixed word.

// Typed sources and the properties this app reads from them.
var ITEM_PROPERTIES = {
  entity: ['name', 'room', 'state', 'on', 'domain', 'supported_features', 'last_changed'],
  light: ['on', 'brightness', 'color_modes'],
  switch: ['on', 'speed'],
  sensor: ['value', 'device_class'],
  binary_sensor: ['on', 'device_class'],
  climate: ['current_temperature', 'target_temperature', 'hvac_mode', 'hvac_action', 'target_temp_low',
    'target_temp_high', 'temperature_step', 'hvac_modes'],
  cover: ['open', 'position', 'state'],
  lock: ['locked', 'state'],
  media_player: ['state', 'title', 'artist', 'volume'],
  person: ['home', 'zone'],
  alarm: ['armed', 'state']
};

var ITEM_BY_DOMAIN = {
  light: 'light', switch: 'switch', input_boolean: 'switch', fan: 'switch', automation: 'switch',
  siren: 'switch', humidifier: 'switch', remote: 'switch', sensor: 'sensor', number: 'sensor',
  input_number: 'sensor', counter: 'sensor', binary_sensor: 'binary_sensor', climate: 'climate',
  water_heater: 'climate', cover: 'cover', valve: 'cover', lock: 'lock', media_player: 'media_player',
  person: 'person', device_tracker: 'person', alarm_control_panel: 'alarm'
};

// Kinds whose state is one of a few words, which unhumanize() turns back into Home Assistant's.
var WORD_STATES = ['vacuum', 'lawn_mower', 'timer', 'weather', 'sun', 'update', 'schedule', 'calendar',
  'cover', 'valve', 'lock', 'media_player', 'alarm_control_panel', 'climate', 'water_heater'];

function domainOf(entityId) {
  return String(entityId).split('.')[0];
}

function itemFor(entityId) {
  return ITEM_BY_DOMAIN[domainOf(entityId)] || null;
}

function unhumanize(t) {
  t = String(t || '');
  return (t.charAt(0).toLowerCase() + t.slice(1)).replace(/ /g, '_');
}

function prop(props, name) {
  return (props && props[name]) || null;
}

function textOf(p) {
  if (!p) return null;
  if (p.shortText) return p.shortText.text;
  if (p.longText) return p.longText.text;
  return null;
}

function boolOf(p) {
  return p && p.boolean ? !!p.boolean.value : null;
}

function numberOf(p) {
  return p && p.numericValue && typeof p.numericValue.value === 'number' ? p.numericValue.value : null;
}

// "Unavailable" or "Unknown" when an entity has no reading; the plugin keeps only the text then.
function special(p) {
  var t = textOf(p);
  if (t === 'Unavailable') return 'unavailable';
  if (t === 'Unknown') return 'unknown';
  return null;
}

function isoOf(p) {
  return p && p.timestamp ? new Date(p.timestamp.value * 1000).toISOString() : null;
}

// One state object from the home/entity instance and the typed instance of the same entity.
function toState(entityInstance, typedInstance) {
  var ep = (entityInstance && entityInstance.properties) || {};
  var tp = (typedInstance && typedInstance.properties) || {};
  var id = (entityInstance || typedInstance).instanceId;
  var domain = textOf(prop(ep, 'domain')) || domainOf(id);
  var attrs = {};
  var name = textOf(prop(ep, 'name')) || textOf(prop(tp, 'name'));
  if (name) attrs.friendly_name = name;
  var room = textOf(prop(ep, 'room')) || textOf(prop(tp, 'room'));
  if (room) attrs.area = room;
  var features = numberOf(prop(ep, 'supported_features'));
  if (features !== null) attrs.supported_features = features;

  var st = prop(ep, 'state');
  var state = special(st);
  var on = boolOf(prop(ep, 'on'));

  if (state === null) {
    var n = numberOf(st);
    var ts = isoOf(st);
    if (n !== null) {
      state = String(n);
      if (st.numericValue.unit) attrs.unit_of_measurement = st.numericValue.unit;
    } else if (ts && domain !== 'scene' && domain !== 'button' && domain !== 'input_button') {
      state = ts;
    } else if (domain === 'button' || domain === 'input_button') {
      state = 'unknown';
    } else if (WORD_STATES.indexOf(domain) >= 0) {
      state = unhumanize(textOf(st));
    } else if (on !== null && domain !== 'select' && domain !== 'input_select') {
      state = on ? 'on' : 'off';
    } else {
      state = textOf(st) || 'unknown';
    }
  }

  // The typed sources keep the state as a word, where home/entity may show something else
  // (the title of what a player plays, say).
  var typedState = textOf(prop(tp, 'state'));
  if (typedState && state !== 'unavailable' && state !== 'unknown' &&
      ['cover', 'lock', 'media_player', 'alarm'].indexOf(itemFor(id)) >= 0) {
    state = unhumanize(typedState);
  }

  switch (itemFor(id)) {
    case 'light': {
      var bri = numberOf(prop(tp, 'brightness'));
      if (state === 'on' && bri !== null) attrs.brightness = Math.round(bri * 2.55);
      var modes = textOf(prop(tp, 'color_modes'));
      if (modes) attrs.supported_color_modes = modes.split(',');
      break;
    }
    case 'switch': {
      var speed = numberOf(prop(tp, 'speed'));
      if (speed !== null) attrs.percentage = speed;
      break;
    }
    case 'sensor': {
      var dc = textOf(prop(tp, 'device_class'));
      if (dc) attrs.device_class = dc;
      var v = prop(tp, 'value');
      if (v && v.numericValue) {
        if (v.numericValue.unit) attrs.unit_of_measurement = v.numericValue.unit;
        if (domain !== 'sensor' && typeof v.numericValue.min === 'number') {
          attrs.min = v.numericValue.min;
          attrs.max = v.numericValue.max;
        }
      }
      if (dc === 'timestamp' && isoOf(v)) state = isoOf(v);
      break;
    }
    case 'binary_sensor': {
      var bdc = textOf(prop(tp, 'device_class'));
      if (bdc) attrs.device_class = bdc;
      break;
    }
    case 'climate': {
      var cur = numberOf(prop(tp, 'current_temperature'));
      if (cur !== null) attrs.current_temperature = cur;
      var target = prop(tp, 'target_temperature');
      if (numberOf(target) !== null) {
        attrs.temperature = numberOf(target);
        if (typeof target.numericValue.min === 'number') {
          attrs.min_temp = target.numericValue.min;
          attrs.max_temp = target.numericValue.max;
        }
        var unit = target.numericValue.unit;
        if (unit && unit !== '°') attrs.temperature_unit = unit;
      }
      ['target_temp_low', 'target_temp_high'].forEach(function (k) {
        if (numberOf(prop(tp, k)) !== null) attrs[k] = numberOf(prop(tp, k));
      });
      var step = numberOf(prop(tp, 'temperature_step'));
      if (step !== null) attrs.target_temp_step = step;
      var hvac = textOf(prop(tp, 'hvac_modes'));
      if (hvac) attrs.hvac_modes = hvac.split(',');
      var action = textOf(prop(tp, 'hvac_action'));
      if (action) attrs.hvac_action = unhumanize(action);
      var mode = textOf(prop(tp, 'hvac_mode'));
      if (mode && state !== 'unavailable') state = unhumanize(mode);
      break;
    }
    case 'cover': {
      var pos = numberOf(prop(tp, 'position'));
      if (pos !== null) attrs.current_position = pos;
      break;
    }
    case 'media_player': {
      var vol = numberOf(prop(tp, 'volume'));
      if (vol !== null) attrs.volume_level = vol / 100;
      var title = textOf(prop(tp, 'title'));
      if (title) attrs.media_title = title;
      var artist = textOf(prop(tp, 'artist'));
      if (artist) attrs.media_artist = artist;
      break;
    }
    case 'person': {
      var home = boolOf(prop(tp, 'home'));
      if (home === true) state = 'home';
      else if (home === false) {
        var zone = textOf(prop(tp, 'zone'));
        state = !zone || zone === 'Away' ? 'not_home' : zone;
      }
      break;
    }
  }
  var out = { entity_id: id, state: state, attributes: attrs };
  var changed = isoOf(prop(ep, 'last_changed'));
  if (changed) out.last_changed = changed;
  return out;
}

// All states by entity_id from the latest envelope of each source: { entity: [...], light: [...] }.
function build(instancesByItem) {
  var typed = {};
  Object.keys(instancesByItem).forEach(function (item) {
    if (item === 'entity') return;
    (instancesByItem[item] || []).forEach(function (inst) { typed[inst.instanceId] = inst; });
  });
  var out = {};
  var order = [];
  (instancesByItem.entity || []).forEach(function (inst) {
    out[inst.instanceId] = toState(inst, typed[inst.instanceId]);
    order.push(inst.instanceId);
  });
  return { states: out, order: order };
}

// The typed items worth subscribing to for these entity ids.
function itemsFor(entityIds) {
  var seen = {};
  var out = [];
  entityIds.forEach(function (id) {
    var item = itemFor(id);
    if (item && ITEM_PROPERTIES[item] && !seen[item]) {
      seen[item] = true;
      out.push(item);
    }
  });
  return out;
}

module.exports = {
  ITEM_PROPERTIES: ITEM_PROPERTIES,
  toState: toState,
  build: build,
  itemsFor: itemsFor,
  itemFor: itemFor,
  unhumanize: unhumanize
};
