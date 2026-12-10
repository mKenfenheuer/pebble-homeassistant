// Turns Home Assistant entity states into short German status lines for the watch.
var text = require('./text');

var ROW_ON = 2;
var ROW_UNAVAILABLE = 4;

var GENERIC = {
  on: 'An', off: 'Aus', open: 'Offen', closed: 'Geschlossen', opening: 'Öffnet', closing: 'Schließt',
  locked: 'Verriegelt', unlocked: 'Entriegelt', locking: 'Verriegelt …', unlocking: 'Entriegelt …',
  jammed: 'Blockiert', home: 'Zuhause', not_home: 'Unterwegs', playing: 'Spielt', paused: 'Pausiert',
  idle: 'Bereit', standby: 'Standby', buffering: 'Lädt', unknown: 'Unbekannt', unavailable: 'Nicht verfügbar',
  above_horizon: 'Über dem Horizont', below_horizon: 'Unter dem Horizont', active: 'Aktiv'
};

var ALARM = {
  disarmed: 'Unscharf', armed_away: 'Scharf (abwesend)', armed_home: 'Scharf (zuhause)',
  armed_night: 'Scharf (Nacht)', armed_vacation: 'Scharf (Urlaub)', armed_custom_bypass: 'Scharf (benutzerdef.)',
  arming: 'Wird scharf geschaltet', disarming: 'Wird entschärft', pending: 'Verzögerung', triggered: 'Ausgelöst'
};

var VACUUM = {
  cleaning: 'Reinigt', docked: 'Angedockt', returning: 'Kehrt zurück', idle: 'Bereit',
  paused: 'Pausiert', error: 'Fehler'
};

var MOWER = { mowing: 'Mäht', docked: 'Angedockt', paused: 'Pausiert', returning: 'Kehrt zurück', error: 'Fehler' };

var CLIMATE_MODE = {
  off: 'Aus', heat: 'Heizen', cool: 'Kühlen', heat_cool: 'Heizen/Kühlen', auto: 'Auto', dry: 'Entfeuchten', fan_only: 'Lüften'
};

var CLIMATE_ACTION = {
  off: 'Aus', heating: 'Heizt', cooling: 'Kühlt', idle: 'Untätig', drying: 'Entfeuchtet', fan: 'Lüftet', preheating: 'Vorheizen'
};

var WEATHER = {
  'clear-night': 'Klar', cloudy: 'Bewölkt', exceptional: 'Unwetter', fog: 'Nebel', hail: 'Hagel',
  lightning: 'Gewitter', 'lightning-rainy': 'Gewitter, Regen', partlycloudy: 'Teils bewölkt',
  pouring: 'Starkregen', rainy: 'Regen', snowy: 'Schnee', 'snowy-rainy': 'Schneeregen', sunny: 'Sonnig',
  windy: 'Windig', 'windy-variant': 'Windig, bewölkt'
};

var BINARY = {
  door: ['Offen', 'Geschlossen'], window: ['Offen', 'Geschlossen'], opening: ['Offen', 'Geschlossen'],
  garage_door: ['Offen', 'Geschlossen'], motion: ['Bewegung', 'Ruhig'], occupancy: ['Belegt', 'Frei'],
  presence: ['Anwesend', 'Abwesend'], moisture: ['Nass', 'Trocken'], battery: ['Niedrig', 'Normal'],
  battery_charging: ['Lädt', 'Lädt nicht'], problem: ['Problem', 'OK'], connectivity: ['Verbunden', 'Getrennt'],
  plug: ['Eingesteckt', 'Ausgesteckt'], power: ['An', 'Aus'], running: ['Läuft', 'Aus'],
  lock: ['Entriegelt', 'Verriegelt'], smoke: ['Rauch', 'OK'], gas: ['Gas', 'OK'], safety: ['Unsicher', 'Sicher'],
  heat: ['Heiß', 'Normal'], cold: ['Kalt', 'Normal'], light: ['Hell', 'Dunkel'], moving: ['Bewegt', 'Ruhig'],
  sound: ['Geräusch', 'Ruhig'], vibration: ['Vibration', 'Ruhig'], tamper: ['Manipuliert', 'OK'],
  update: ['Update verfügbar', 'Aktuell'], carbon_monoxide: ['CO erkannt', 'OK']
};

function domainOf(entityId) {
  return entityId.split('.')[0];
}

function friendlyName(state, entityId) {
  if (state && state.attributes && state.attributes.friendly_name) {
    return state.attributes.friendly_name;
  }
  return entityId;
}

function withUnit(value, unit) {
  var v = text.formatNumber(value);
  if (!unit) return v;
  return v + (unit === '%' ? ' %' : ' ' + unit);
}

function isTimestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value);
}

function climateLine(a, state) {
  var parts = [];
  var mode = a.hvac_action ? (CLIMATE_ACTION[a.hvac_action] || a.hvac_action) : (CLIMATE_MODE[state] || state);
  parts.push(mode);
  var unit = a.temperature_unit || '°C';
  if (a.current_temperature !== undefined && a.current_temperature !== null) {
    var t = text.formatNumber(a.current_temperature);
    if (a.temperature !== undefined && a.temperature !== null) {
      // "→" renders as a fixed-colour fallback glyph on emery and vanishes on the highlight; "»" is in all system fonts.
      t += ' » ' + text.formatNumber(a.temperature);
    }
    parts.push(t + ' °C');
  } else if (a.temperature !== undefined && a.temperature !== null) {
    parts.push('Soll ' + text.formatNumber(a.temperature) + ' ' + unit.replace(/^°?/, '°'));
  }
  return parts.join(' · ');
}

// Returns { sub: string, flags: int } for a state object.
function describe(entityId, state) {
  if (!state) {
    return { sub: 'Nicht gefunden', flags: ROW_UNAVAILABLE };
  }
  var s = state.state;
  var a = state.attributes || {};
  var domain = domainOf(entityId);
  if (s === 'unavailable') {
    return { sub: 'Nicht verfügbar', flags: ROW_UNAVAILABLE };
  }
  if (s === 'unknown' && domain !== 'scene' && domain !== 'button' && domain !== 'input_button') {
    return { sub: 'Unbekannt', flags: 0 };
  }
  var sub;
  var on = false;
  switch (domain) {
    case 'light':
      on = s === 'on';
      sub = on ? 'An' : 'Aus';
      if (on && typeof a.brightness === 'number') {
        sub += ' · ' + Math.round(a.brightness / 2.55) + ' %';
      }
      break;
    case 'switch': case 'input_boolean': case 'fan': case 'siren': case 'humidifier': case 'remote':
      on = s === 'on';
      sub = GENERIC[s] || s;
      break;
    case 'automation':
      on = s === 'on';
      sub = on ? 'Aktiv' : 'Deaktiviert';
      break;
    case 'script':
      on = s === 'on';
      sub = on ? 'Läuft' : 'Bereit';
      break;
    case 'scene':
      sub = 'Szene aktivieren';
      break;
    case 'button': case 'input_button':
      sub = (s && s !== 'unknown') ? 'Zuletzt ' + text.formatDateTime(s) : 'Drücken';
      break;
    case 'binary_sensor': {
      var pair = BINARY[a.device_class];
      on = s === 'on';
      sub = pair ? (on ? pair[0] : pair[1]) : (on ? 'An' : 'Aus');
      break;
    }
    case 'alarm_control_panel':
      on = s.indexOf('armed') === 0 || s === 'triggered';
      sub = ALARM[s] || s;
      break;
    case 'climate':
      on = s !== 'off';
      sub = climateLine(a, s);
      break;
    case 'water_heater':
      on = s !== 'off';
      sub = (a.current_temperature !== undefined ? text.formatNumber(a.current_temperature) + ' °C' : (GENERIC[s] || s));
      if (a.temperature !== undefined && a.temperature !== null) {
        sub += ' · Soll ' + text.formatNumber(a.temperature) + ' °C';
      }
      break;
    case 'vacuum':
      on = s === 'cleaning';
      sub = VACUUM[s] || s;
      if (typeof a.battery_level === 'number') {
        sub += ' · ' + a.battery_level + ' %';
      }
      break;
    case 'lawn_mower':
      on = s === 'mowing';
      sub = MOWER[s] || s;
      break;
    case 'cover': case 'valve':
      on = s === 'open' || s === 'opening';
      sub = GENERIC[s] || s;
      if (typeof a.current_position === 'number' && s === 'open') {
        sub += ' · ' + a.current_position + ' %';
      }
      break;
    case 'lock':
      on = s === 'unlocked';
      sub = GENERIC[s] || s;
      break;
    case 'media_player':
      on = s === 'playing' || s === 'on';
      sub = GENERIC[s] || s;
      if (s === 'playing' && a.media_title) {
        sub += ' · ' + a.media_title;
      }
      break;
    case 'person': case 'device_tracker':
      on = s === 'home';
      sub = GENERIC[s] || s;
      break;
    case 'weather':
      sub = WEATHER[s] || s;
      if (a.temperature !== undefined) {
        sub += ' · ' + text.formatNumber(a.temperature) + ' ' + (a.temperature_unit || '°C');
      }
      break;
    case 'timer':
      on = s === 'active';
      sub = s === 'active' ? 'Läuft' + (a.remaining ? ' · ' + a.remaining : '') : (s === 'paused' ? 'Pausiert' : 'Inaktiv');
      if (s === 'active' && a.finishes_at) {
        sub = 'Läuft bis ' + text.formatDateTime(a.finishes_at).replace('Heute ', '');
      }
      break;
    case 'update':
      on = s === 'on';
      sub = on ? 'Update verfügbar' : 'Aktuell';
      break;
    case 'input_datetime':
      if (a.has_date && a.has_time) {
        sub = text.formatDateTime(s.replace(' ', 'T'));
      } else if (a.has_date) {
        var p = s.split('-');
        sub = p.length === 3 ? p[2] + '.' + p[1] + '.' + p[0] : s;
      } else {
        sub = s.substring(0, 5);
      }
      break;
    case 'time':
      sub = /^\d{2}:\d{2}/.test(s) ? s.substring(0, 5) + ' Uhr' : (GENERIC[s] || s);
      break;
    case 'sun':
      sub = GENERIC[s] || s;
      break;
    case 'schedule':
      on = s === 'on';
      sub = on ? 'Aktiv' : 'Inaktiv';
      break;
    default:
      if (isTimestamp(s) || a.device_class === 'timestamp') {
        sub = text.formatDateTime(s);
      } else if (s !== '' && !isNaN(Number(s))) {
        sub = withUnit(s, a.unit_of_measurement);
      } else {
        sub = GENERIC[s] || s;
        if (a.unit_of_measurement) {
          sub += ' ' + a.unit_of_measurement;
        }
      }
  }
  return { sub: sub, flags: on ? ROW_ON : 0 };
}

var HIDDEN_ATTRIBUTES = [
  'friendly_name', 'icon', 'entity_picture', 'supported_features', 'supported_color_modes', 'color_mode',
  'attribution', 'editable', 'id', 'hs_color', 'rgb_color', 'xy_color', 'min_color_temp_kelvin',
  'max_color_temp_kelvin', 'min_mireds', 'max_mireds', 'effect_list', 'state_class', 'options', 'last_triggered',
  'forecast', 'entity_id', 'device_class', 'restored', 'context', 'code_arm_required', 'changed_by',
  'code_format', 'fan_speed_list', 'area', 'hvac_modes', 'preset_modes', 'target_temp_step', 'unit_of_measurement'
];

// Long text for the detail screen.
function detail(entityId, state) {
  if (!state) {
    return entityId + '\nNicht gefunden.';
  }
  var lines = [];
  lines.push(describe(entityId, state).sub);
  var a = state.attributes || {};
  if (a.area) lines.push('Raum: ' + a.area);
  if (state.last_changed) lines.push('Geändert: ' + text.formatDateTime(state.last_changed));
  var count = 0;
  for (var key in a) {
    if (!a.hasOwnProperty(key) || HIDDEN_ATTRIBUTES.indexOf(key) >= 0) continue;
    var v = a[key];
    if (v === null || typeof v === 'object') continue;
    if (count++ >= 10) break;
    if (typeof v === 'number') v = text.formatNumber(v);
    if (isTimestamp(v)) v = text.formatDateTime(v);
    lines.push(key.replace(/_/g, ' ') + ': ' + v);
  }
  lines.push(entityId);
  return lines.map(function (l) { return text.stripUnsupported(l); }).join('\n');
}

module.exports = {
  describe: describe,
  detail: detail,
  friendlyName: friendlyName,
  domainOf: domainOf,
  ALARM: ALARM,
  CLIMATE_MODE: CLIMATE_MODE,
  ROW_ON: ROW_ON,
  ROW_UNAVAILABLE: ROW_UNAVAILABLE
};
