// Decides what a click on the watch does for a dashboard item.
// An action is { label, service, data, confirm, adjust, detail }.
var format = require('./format');
var text = require('./text');

var TOGGLE_DOMAINS = ['light', 'switch', 'input_boolean', 'fan', 'siren', 'humidifier', 'automation', 'cover'];

function target(entityId) {
  return { entity_id: entityId };
}

function merge(a, b) {
  var out = {};
  var k;
  for (k in a || {}) out[k] = a[k];
  for (k in b || {}) out[k] = b[k];
  return out;
}

function confirmText(ta, name, fallbackVerb) {
  if (!ta || !ta.confirmation) return null;
  if (typeof ta.confirmation === 'object' && ta.confirmation.text) {
    return ta.confirmation.text;
  }
  return name + ' ' + (fallbackVerb || 'ausführen') + '?';
}

function toggleService(domain) {
  return ['light', 'switch', 'input_boolean', 'fan', 'automation', 'cover', 'siren', 'humidifier', 'media_player'].indexOf(domain) >= 0
    ? domain + '.toggle' : 'homeassistant.toggle';
}

function itemName(item, states) {
  if (item.name) return item.name;
  if (item.entity) return format.friendlyName(states[item.entity], item.entity);
  return 'Eintrag';
}

// Primary action for a single click, or null when the watch should show details.
function primary(item, states) {
  var name = itemName(item, states);
  var ta = item.tap_action;
  var entityId = item.entity;
  var state = entityId ? states[entityId] : null;
  if (state && state.state === 'unavailable') return null;

  if (ta && ta.action) {
    switch (ta.action) {
      case 'toggle':
        if (!entityId) return null;
        return { label: 'Umschalten', service: toggleService(format.domainOf(entityId)), data: target(entityId), confirm: confirmText(ta, name, 'umschalten') };
      case 'perform-action': case 'call-service': {
        var svc = ta.perform_action || ta.service;
        if (!svc) return null;
        var data = merge(ta.data || ta.service_data, ta.target);
        return { label: 'Ausführen', service: svc, data: data, confirm: confirmText(ta, name, 'ausführen') };
      }
      default:
        // more-info, none, navigate, url, assist: show details on the watch
        return null;
    }
  }
  if (!entityId) return null;
  var domain = format.domainOf(entityId);
  if (TOGGLE_DOMAINS.indexOf(domain) >= 0) {
    var conf = domain === 'automation' || domain === 'cover'
      ? name + (state && state.state === 'on' ? ' ausschalten?' : ' umschalten?') : null;
    return { label: 'Umschalten', service: toggleService(domain), data: target(entityId), confirm: conf };
  }
  if (domain === 'script') return { label: 'Ausführen', service: 'script.turn_on', data: target(entityId) };
  if (domain === 'scene') return { label: 'Aktivieren', service: 'scene.turn_on', data: target(entityId) };
  if (domain === 'button') return { label: 'Drücken', service: 'button.press', data: target(entityId) };
  if (domain === 'input_button') return { label: 'Drücken', service: 'input_button.press', data: target(entityId) };
  if (domain === 'lock') {
    var locked = state && state.state === 'locked';
    var lockAction = { label: locked ? 'Entriegeln' : 'Verriegeln', service: locked ? 'lock.unlock' : 'lock.lock', data: target(entityId), confirm: name + (locked ? ' entriegeln?' : ' verriegeln?') };
    if (needsCode('lock', lockAction.service, state && state.attributes)) {
      lockAction.code = lockAction.label;
      lockAction.confirm = null;
    }
    return lockAction;
  }
  return null;
}

// kind 'time': value in minutes since midnight, sent as "HH:MM:00". scale converts the shown value
// for the service, e.g. 0.01 for a volume in percent.
function adjustFor(label, service, field, entityId, value, min, max, step, unit, extra) {
  var adjust = { service: service, field: field, entity: entityId, value: value, min: min, max: max, step: step, unit: unit };
  for (var k in extra || {}) adjust[k] = extra[k];
  return { label: label, adjust: adjust };
}

function minutesOf(hhmm) {
  var m = /^(\d{1,2}):(\d{2})/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : 7 * 60;
}

// Alarm panels and locks with a code_format ask for the code on the watch.
function needsCode(domain, service, attrs) {
  if (!attrs || !attrs.code_format) return false;
  if (domain === 'lock') return true;
  if (domain !== 'alarm_control_panel') return false;
  return /disarm$/.test(service) || attrs.code_arm_required !== false;
}

// Options for a long click: domain specific actions plus details. Only what the Home Assistant WS
// plugin can do (its call_service allows a fixed list of services per domain; timers and time
// entities are read only there).
function options(item, states) {
  var list = [];
  var entityId = item.entity;
  var name = itemName(item, states);
  var p = primary(item, states);
  if (p) list.push(p);
  if (!entityId) {
    list.push({ label: 'Details', detail: true });
    return list;
  }
  var state = states[entityId] || { state: 'unknown', attributes: {} };
  var a = state.attributes || {};
  var domain = format.domainOf(entityId);
  var t = target(entityId);

  function svc(label, service, extra, confirm) {
    var o = { label: label, service: service, data: merge(t, extra), confirm: confirm || null };
    if (needsCode(domain, service, a)) {
      o.code = label;
      o.confirm = null; // entering the code confirms the action
    }
    list.push(o);
  }
  function position(label, service, field, attr) {
    if (typeof a[attr] !== 'number') return;
    list.push(adjustFor(label, service, field, entityId, a[attr], 0, 100, 10, '%'));
  }

  switch (domain) {
    case 'light':
      svc('Einschalten', 'light.turn_on');
      svc('Ausschalten', 'light.turn_off');
      if ((a.supported_color_modes || []).some(function (m) { return m !== 'onoff'; })) {
        var pct = typeof a.brightness === 'number' ? Math.round(a.brightness / 2.55) : 50;
        list.push(adjustFor('Helligkeit …', 'light.turn_on', 'brightness_pct', entityId, pct, 1, 100, 10, '%'));
      }
      break;
    case 'switch': case 'input_boolean': case 'siren': case 'remote':
      svc('Einschalten', domain + '.turn_on');
      svc('Ausschalten', domain + '.turn_off');
      break;
    case 'fan':
      svc('Einschalten', 'fan.turn_on');
      svc('Ausschalten', 'fan.turn_off');
      if (typeof a.percentage === 'number') {
        list.push(adjustFor('Geschwindigkeit …', 'fan.set_percentage', 'percentage', entityId, a.percentage, 0, 100,
          a.percentage_step || 10, '%'));
      }
      (a.preset_modes || []).slice(0, 8).forEach(function (m) { svc('Modus: ' + m, 'fan.set_preset_mode', { preset_mode: m }); });
      break;
    case 'humidifier':
      svc('Einschalten', 'humidifier.turn_on');
      svc('Ausschalten', 'humidifier.turn_off');
      if (typeof a.humidity === 'number') {
        list.push(adjustFor('Zielfeuchte …', 'humidifier.set_humidity', 'humidity', entityId, a.humidity,
          a.min_humidity !== undefined ? a.min_humidity : 0, a.max_humidity !== undefined ? a.max_humidity : 100, 5, '%'));
      }
      break;
    case 'automation':
      svc('Aktivieren', 'automation.turn_on');
      svc('Deaktivieren', 'automation.turn_off', null, name + ' deaktivieren?');
      svc('Jetzt auslösen', 'automation.trigger', null, name + ' jetzt auslösen?');
      break;
    case 'climate': {
      var step = a.target_temp_step || 0.5;
      if (a.temperature !== undefined && a.temperature !== null) {
        list.push(adjustFor('Zieltemperatur …', 'climate.set_temperature', 'temperature', entityId,
          a.temperature, a.min_temp !== undefined ? a.min_temp : 5, a.max_temp !== undefined ? a.max_temp : 30, step, '°C'));
      }
      (a.hvac_modes || []).forEach(function (m) {
        svc('Modus: ' + (format.CLIMATE_MODE[m] || m), 'climate.set_hvac_mode', { hvac_mode: m });
      });
      (a.preset_modes || []).slice(0, 8).forEach(function (m) {
        svc('Profil: ' + m, 'climate.set_preset_mode', { preset_mode: m });
      });
      break;
    }
    case 'water_heater':
      if (a.temperature !== undefined && a.temperature !== null) {
        list.push(adjustFor('Zieltemperatur …', 'water_heater.set_temperature', 'temperature', entityId,
          a.temperature, a.min_temp !== undefined ? a.min_temp : 30, a.max_temp !== undefined ? a.max_temp : 70, a.target_temp_step || 1, '°C'));
      }
      break;
    case 'number': case 'input_number':
      list.push(adjustFor('Wert ändern …', domain + '.set_value', 'value', entityId, Number(state.state) || 0,
        a.min !== undefined ? a.min : 0, a.max !== undefined ? a.max : 100, a.step || 1, a.unit_of_measurement || ''));
      break;
    case 'select': case 'input_select':
      if (a.options && a.options.length) {
        a.options.slice(0, 20).forEach(function (o) {
          svc((o === state.state ? '✓ ' : '') + o, domain + '.select_option', { option: o });
        });
      } else {
        // The plugin does not tell the options: step through them.
        svc('Nächste Option', domain + '.select_next');
        svc('Vorherige Option', domain + '.select_previous');
      }
      break;
    case 'alarm_control_panel': {
      var modes = ['armed_away', 'armed_home', 'armed_night', 'disarmed'];
      (item.features || []).forEach(function (f) {
        if (f.type === 'alarm-modes' && f.modes) modes = f.modes;
      });
      modes.forEach(function (m) {
        var service = m === 'disarmed' ? 'alarm_control_panel.alarm_disarm' : 'alarm_control_panel.alarm_' + m.replace('armed_', 'arm_');
        var label = format.ALARM[m] || m;
        svc(label, service, null, 'Alarmanlage: ' + label + '?');
      });
      break;
    }
    case 'vacuum':
      svc('Start', 'vacuum.start');
      svc('Pause', 'vacuum.pause');
      svc('Stopp', 'vacuum.stop');
      svc('Zur Station', 'vacuum.return_to_base');
      break;
    case 'lawn_mower':
      svc('Mähen starten', 'lawn_mower.start_mowing');
      svc('Pause', 'lawn_mower.pause');
      svc('Zur Station', 'lawn_mower.dock');
      break;
    case 'cover':
      svc('Öffnen', 'cover.open_cover');
      svc('Schließen', 'cover.close_cover');
      svc('Stopp', 'cover.stop_cover');
      position('Position …', 'cover.set_cover_position', 'position', 'current_position');
      position('Lamellen …', 'cover.set_cover_tilt_position', 'tilt_position', 'current_tilt_position');
      break;
    case 'valve':
      svc('Öffnen', 'valve.open_valve', null, name + ' öffnen?');
      svc('Schließen', 'valve.close_valve');
      position('Position …', 'valve.set_valve_position', 'position', 'current_position');
      break;
    case 'counter':
      svc('Erhöhen', 'counter.increment');
      svc('Verringern', 'counter.decrement');
      svc('Zurücksetzen', 'counter.reset', null, name + ' zurücksetzen?');
      break;
    case 'input_datetime':
      if (a.has_time && !a.has_date) {
        list.push(adjustFor('Uhrzeit …', 'input_datetime.set_datetime', 'time', entityId, minutesOf(state.state), 0, 1435, 5, '',
          { kind: 'time' }));
      }
      break;
    case 'lock':
      svc('Verriegeln', 'lock.lock');
      svc('Entriegeln', 'lock.unlock', null, name + ' entriegeln?');
      break;
    case 'media_player':
      svc('Play/Pause', 'media_player.media_play_pause');
      svc('Nächster Titel', 'media_player.media_next_track');
      svc('Vorheriger Titel', 'media_player.media_previous_track');
      if (typeof a.volume_level === 'number') {
        list.push(adjustFor('Lautstärke …', 'media_player.volume_set', 'volume_level', entityId,
          Math.round(a.volume_level * 100), 0, 100, 5, '%', { scale: 0.01 }));
      } else {
        svc('Lauter', 'media_player.volume_up');
        svc('Leiser', 'media_player.volume_down');
      }
      svc(state.state === 'off' ? 'Einschalten' : 'Ausschalten', state.state === 'off' ? 'media_player.turn_on' : 'media_player.turn_off');
      break;
  }
  // Drop duplicates of the primary action (same service and data).
  var seen = {};
  list = list.filter(function (o) {
    var key = o.service ? o.service + JSON.stringify(o.data) : o.label;
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  });
  list.push({ label: 'Details', detail: true });
  return list.map(function (o) {
    o.label = text.truncate(o.label, 32);
    return o;
  });
}

module.exports = { primary: primary, options: options, itemName: itemName, needsCode: needsCode };
