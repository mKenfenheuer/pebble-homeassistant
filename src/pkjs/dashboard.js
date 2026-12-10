// Flattens a Lovelace view into sections and items that fit a Pebble menu.
// Pure functions: the caller passes the current states, so this runs in Node tests too.

var MAX_SECTIONS = 16;
var MAX_ITEMS = 80;

var SKIPPED_CARDS = [
  'history-graph', 'statistics-graph', 'statistic', 'map', 'iframe', 'picture', 'picture-elements',
  'picture-glance', 'picture-entity', 'energy-date-selection', 'logbook', 'calendar', 'todo-list',
  'media-control', 'clock'
];

function entityRef(e) {
  if (!e) return null;
  if (typeof e === 'string') return { entity: e };
  if (e.entity) return e;
  return null;
}

function checkCondition(c, states) {
  if (!c) return true;
  var type = c.condition || (c.entity ? 'state' : null);
  if (type === 'or') {
    for (var i = 0; i < (c.conditions || []).length; i++) {
      if (checkCondition(c.conditions[i], states)) return true;
    }
    return false;
  }
  if (type === 'and') {
    for (var j = 0; j < (c.conditions || []).length; j++) {
      if (!checkCondition(c.conditions[j], states)) return false;
    }
    return true;
  }
  if (type === 'not') {
    return !checkConditions(c.conditions, states);
  }
  if (type === 'state') {
    var st = states[c.entity];
    var value = st ? st.state : undefined;
    if (c.state !== undefined) {
      var wanted = [].concat(c.state);
      return wanted.indexOf(value) >= 0;
    }
    if (c.state_not !== undefined) {
      return [].concat(c.state_not).indexOf(value) < 0;
    }
    return true;
  }
  if (type === 'numeric_state') {
    var s2 = states[c.entity];
    var n = s2 ? Number(s2.state) : NaN;
    if (isNaN(n)) return false;
    if (c.above !== undefined && !(n > Number(c.above))) return false;
    if (c.below !== undefined && !(n < Number(c.below))) return false;
    return true;
  }
  // screen, user, location and unknown conditions are treated as satisfied.
  return true;
}

function checkConditions(list, states) {
  list = list || [];
  for (var i = 0; i < list.length; i++) {
    if (!checkCondition(list[i], states)) return false;
  }
  return true;
}

// entity-filter supports `conditions` (new) and `state_filter` (legacy).
function filterMatches(entityId, card, states) {
  var st = states[entityId];
  var value = st ? st.state : undefined;
  if (card.conditions && card.conditions.length) {
    for (var i = 0; i < card.conditions.length; i++) {
      var c = card.conditions[i];
      if (c.state !== undefined && [].concat(c.state).indexOf(value) < 0) return false;
      if (c.state_not !== undefined && [].concat(c.state_not).indexOf(value) >= 0) return false;
      if (c.condition) {
        var copy = {};
        for (var k in c) copy[k] = c[k];
        copy.entity = entityId;
        if (!checkCondition(copy, states)) return false;
      }
    }
    return true;
  }
  if (card.state_filter && card.state_filter.length) {
    for (var j = 0; j < card.state_filter.length; j++) {
      var f = card.state_filter[j];
      if (typeof f === 'string' ? f === value : f.value === value) return true;
    }
    return false;
  }
  return true;
}

function Builder(states) {
  this.states = states;
  this.sections = [];
  this.current = null;
}

Builder.prototype.section = function (title) {
  if (this.current && this.current.items.length === 0 && !this.current.title) {
    this.current.title = title || '';
    return;
  }
  this.current = { title: title || '', items: [], seen: {} };
  this.sections.push(this.current);
};

Builder.prototype.ensure = function () {
  if (!this.current) this.section('');
};

Builder.prototype.add = function (item) {
  this.ensure();
  if (item.entity) {
    if (this.current.seen[item.entity]) return;
    this.current.seen[item.entity] = true;
  }
  this.current.items.push(item);
};

Builder.prototype.addEntity = function (ref, card) {
  ref = entityRef(ref);
  if (!ref) return;
  this.add({
    entity: ref.entity,
    name: ref.name || (card && card.name) || null,
    tap_action: ref.tap_action || (card && card.tap_action) || null,
    features: (card && card.features) || ref.features || null
  });
};

Builder.prototype.card = function (card) {
  if (!card || typeof card !== 'object') return;
  var type = card.type || '';
  if (SKIPPED_CARDS.indexOf(type) >= 0) return;
  switch (type) {
    case 'heading':
      this.section(card.heading || '');
      (card.badges || []).forEach(function (b) { this.addEntity(b, null); }, this);
      return;
    case 'vertical-stack': case 'horizontal-stack': case 'grid':
      if (card.title) this.section(card.title);
      (card.cards || []).forEach(function (c) { this.card(c); }, this);
      return;
    case 'conditional':
      if (checkConditions(card.conditions, this.states)) this.card(card.card);
      return;
    case 'entity-filter': {
      var matches = (card.entities || []).map(entityRef).filter(function (r) {
        return r && filterMatches(r.entity, card, this.states);
      }, this);
      if (!matches.length && card.show_empty === false) return;
      var title = (card.card && card.card.title) || '';
      if (title) this.section(title);
      if (!matches.length) {
        this.add({ text: 'Keine', name: 'Keine Einträge' });
      }
      matches.forEach(function (r) { this.addEntity(r, null); }, this);
      return;
    }
    case 'entities': case 'glance':
      if (card.title) this.section(card.title);
      (card.entities || []).forEach(function (e) {
        if (e && e.type === 'section') {
          this.section(e.label || '');
        } else if (e && (e.type === 'button' || e.type === 'call-service') && !e.entity) {
          this.add({ name: e.name || 'Aktion', tap_action: e.tap_action || { action: 'perform-action', perform_action: e.service || e.action, data: e.data || e.service_data } });
        } else {
          this.addEntity(e, null);
        }
      }, this);
      return;
    case 'markdown':
      if (card.content) {
        this.add({ markdown: card.content, name: card.title || 'Hinweis' });
      }
      return;
    case 'weather-forecast':
      this.addEntity(card.entity, card);
      return;
    default:
      if (card.entity) {
        this.addEntity(card.entity, card);
      } else if (card.entities) {
        (card.entities || []).forEach(function (e) { this.addEntity(e, null); }, this);
      } else if (card.card) {
        this.card(card.card);
      } else if (card.cards) {
        (card.cards || []).forEach(function (c) { this.card(c); }, this);
      }
  }
};

// Returns [{ title, items: [item] }]. An item has entity and/or markdown and an optional name.
function flattenView(view, states) {
  var b = new Builder(states || {});
  if (view.badges && view.badges.length) {
    b.section('Status');
    view.badges.forEach(function (badge) {
      if (badge && (badge.type === 'entity' || !badge.type || typeof badge === 'string')) {
        b.addEntity(badge, null);
      }
    });
  }
  if (view.sections) {
    view.sections.forEach(function (sec) {
      // Every grid section starts a new block; a heading card names it.
      b.current = null;
      if (sec.title) b.section(sec.title);
      (sec.cards || []).forEach(function (c) { b.card(c); });
    });
  }
  if (view.cards) {
    view.cards.forEach(function (c) { b.card(c); });
  }
  // Drop empty sections and apply the watch limits.
  var out = [];
  var total = 0;
  b.sections.forEach(function (s) {
    if (!s.items.length || out.length >= MAX_SECTIONS || total >= MAX_ITEMS) return;
    var items = s.items.slice(0, MAX_ITEMS - total);
    total += items.length;
    out.push({ title: s.title, items: items });
  });
  return out;
}

// Stand-in for Home Assistant's auto-generated default dashboard: controllable entities by domain.
var AUTO_DOMAINS = [
  ['alarm_control_panel', 'Alarmanlagen'], ['lock', 'Schlösser'], ['cover', 'Rollläden und Tore'],
  ['light', 'Licht'], ['switch', 'Schalter'], ['climate', 'Klima'], ['water_heater', 'Warmwasser'],
  ['fan', 'Ventilatoren'], ['humidifier', 'Luftbefeuchter'], ['valve', 'Ventile'], ['media_player', 'Medien'],
  ['vacuum', 'Saugroboter'], ['lawn_mower', 'Mähroboter'], ['scene', 'Szenen'], ['script', 'Skripte'],
  ['button', 'Tasten'], ['input_boolean', 'Helfer: Schalter'], ['input_button', 'Helfer: Tasten'],
  ['input_select', 'Helfer: Auswahl'], ['input_number', 'Helfer: Zahlen'], ['select', 'Auswahl'],
  ['number', 'Zahlen'], ['timer', 'Timer'], ['counter', 'Zähler'], ['time', 'Uhrzeiten'], ['siren', 'Sirenen']
];

function autoDashboard(states) {
  var cards = [];
  AUTO_DOMAINS.forEach(function (d) {
    var ids = Object.keys(states || {}).filter(function (id) {
      return id.split('.')[0] === d[0] && states[id].state !== 'unavailable';
    }).sort(function (a, b) {
      var na = (states[a].attributes || {}).friendly_name || a;
      var nb = (states[b].attributes || {}).friendly_name || b;
      return na.localeCompare(nb);
    });
    if (ids.length) cards.push({ type: 'entities', title: d[1], entities: ids });
  });
  return { title: 'Alle Geräte', views: [{ title: 'Alle Geräte', path: 'auto', cards: cards }] };
}

// Groups inside a room, in this order; the rest goes under "Weitere".
var ROOM_GROUPS = AUTO_DOMAINS.concat([
  ['automation', 'Automationen'], ['person', 'Personen'], ['device_tracker', 'Personen'],
  ['binary_sensor', 'Fenster, Türen, Melder'], ['sensor', 'Sensoren'], ['weather', 'Wetter'],
  ['input_datetime', 'Helfer: Datum und Zeit'], ['schedule', 'Zeitpläne']
]);
var NO_ROOM = 'Ohne Raum';

// Dashboard made of the rooms of the shared entities: one view per room (alphabetical, entities
// without a room last), inside it one section per kind, entities in the order they were shared.
function roomsDashboard(states, order) {
  var ids = order || Object.keys(states || {});
  var rooms = {};
  ids.forEach(function (id) {
    var st = states[id];
    if (!st) return;
    var room = (st.attributes && st.attributes.area) || NO_ROOM;
    (rooms[room] = rooms[room] || []).push(id);
  });
  var names = Object.keys(rooms).sort(function (a, b) {
    if (a === NO_ROOM) return 1;
    if (b === NO_ROOM) return -1;
    return a.localeCompare(b);
  });
  var views = names.map(function (room) {
    var cards = [];
    var rest = rooms[room].slice();
    var groups = {};
    ROOM_GROUPS.forEach(function (g) {
      var list = rest.filter(function (id) { return id.split('.')[0] === g[0]; });
      if (!list.length) return;
      rest = rest.filter(function (id) { return list.indexOf(id) < 0; });
      if (groups[g[1]]) {
        groups[g[1]].entities = groups[g[1]].entities.concat(list);
      } else {
        groups[g[1]] = { type: 'entities', title: g[1], entities: list };
        cards.push(groups[g[1]]);
      }
    });
    if (rest.length) cards.push({ type: 'entities', title: 'Weitere', entities: rest });
    return { title: room, path: 'room-' + slug(room), cards: cards };
  });
  return { title: 'Räume', views: views };
}

function slug(name) {
  return String(name).toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'raum';
}

function viewTitle(view, index) {
  return view.title || view.path || ('Ansicht ' + (index + 1));
}

module.exports = {
  flattenView: flattenView,
  viewTitle: viewTitle,
  autoDashboard: autoDashboard,
  roomsDashboard: roomsDashboard,
  checkConditions: checkConditions,
  MAX_ITEMS: MAX_ITEMS,
  MAX_SECTIONS: MAX_SECTIONS
};
