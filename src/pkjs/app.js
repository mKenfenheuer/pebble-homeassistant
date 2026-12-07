// Phone-side controller: answers watch requests with dashboard data and runs actions.
var dashboard = require('./dashboard');
var format = require('./format');
var actions = require('./actions');
var text = require('./text');

var CMD = {
  GET_DASHBOARDS: 1, GET_VIEWS: 2, GET_VIEW: 3, PRIMARY: 4, GET_OPTIONS: 5, OPTION: 6,
  SET_VALUE: 7, GET_DETAIL: 8, CONFIRMED: 10, VIEW_CLOSED: 11
};
var MSG = {
  LIST_BEGIN: 101, SECTION: 102, ROWS: 103, LIST_END: 104, TOAST: 105, ADJUST: 106, DETAIL: 107,
  ROW_UPDATE: 108, ERROR: 109, CONFIRM: 110, READY: 111, OPEN: 112
};
var LEVEL = { DASHBOARDS: 0, VIEWS: 1, ITEMS: 2, OPTIONS: 3 };
var ROW_PRIMARY = 1;
var TITLE_BYTES = 32;
var SUB_BYTES = 36;
var ROWS_PER_MESSAGE = 6;

function App(opts) {
  this.createClient = opts.createClient; // function(url, token) -> HomeAssistant-like
  this.send = opts.send;                 // function(dict)
  this.dropLevel = opts.dropLevel || function () {};
  this.settings = opts.settings || null;
  this.ha = null;
  this.states = {};
  this.dashboards = [];   // [{ title, url_path, config }]
  this.dashboard = null;
  this.view = null;
  this.items = [];        // flat list of items of the open view
  this.pendingConfirm = null;
  this.pendingOptions = null;
  this.stateSub = null;
  this.connected = false;
  this.waiting = [];      // requests that arrived before the connection was ready
  this.startPending = true; // open the configured start dashboard/view once per launch
  this.startView = null;    // view key still to open after the start dashboard's views arrive
}

App.prototype.start = function () {
  if (!this.settings || !this.settings.url || !this.settings.token) {
    this.send({ cmd: MSG.READY });
    return;
  }
  this.connect();
};

App.prototype.updateSettings = function (settings) {
  var old = this.settings || {};
  this.settings = settings;
  // A new start target applies right away; a reconnect with the same target does not jump around.
  if (JSON.stringify(old.start || null) !== JSON.stringify(settings.start || null)) this.startPending = true;
  if (this.ha) this.ha.close();
  this.connected = false;
  this.ha = null;
  this.start();
};

App.prototype.connect = function () {
  var self = this;
  var ha = this.createClient(this.settings.url, this.settings.token);
  this.ha = ha;
  ha.onReady = function () {
    ha.getStates(function (err, states) {
      if (err) return self.error('Status konnte nicht geladen werden');
      self.states = {};
      states.forEach(function (s) { self.states[s.entity_id] = s; });
      self.connected = true;
      ha.subscribe({ type: 'subscribe_events', event_type: 'state_changed' }, function (ev) {
        self.onStateChanged(ev.data);
      });
      self.send({ cmd: MSG.READY });
    });
  };
  ha.onError = function (message) {
    self.error(message);
  };
  ha.onClose = function () {
    self.connected = false;
    setTimeout(function () { if (self.ha === ha) self.connect(); }, 3000);
  };
  ha.connect();
};

App.prototype.error = function (message) {
  this.send({ cmd: MSG.ERROR, text: text.truncate(message, 64) });
};

App.prototype.toast = function (message, vibrate) {
  this.send({ cmd: MSG.TOAST, text: text.truncate(message, 64), flags: vibrate || 0 });
};

App.prototype.onWatchMessage = function (payload) {
  var cmd = payload.cmd;
  var idx = payload.idx;
  var value = payload.value;
  if (!this.settings || !this.settings.url || !this.settings.token) {
    return this.error('Bitte Adresse und Token in den App-Einstellungen eintragen.');
  }
  if (!this.connected && cmd !== CMD.VIEW_CLOSED) {
    return this.error('Keine Verbindung zu Home Assistant');
  }
  switch (cmd) {
    case CMD.GET_DASHBOARDS: return this.sendDashboards();
    case CMD.GET_VIEWS: return this.sendViews(idx);
    case CMD.GET_VIEW: return this.sendView(idx);
    case CMD.PRIMARY: return this.runPrimary(idx);
    case CMD.GET_OPTIONS: return this.sendOptions(idx);
    case CMD.OPTION: return this.runOption(idx, value);
    case CMD.SET_VALUE: return this.setValue(idx, value);
    case CMD.GET_DETAIL: return this.sendDetail(idx);
    case CMD.CONFIRMED: return this.runConfirmed(idx, value);
    case CMD.VIEW_CLOSED:
      this.dropLevel(LEVEL.ITEMS);
      this.view = null;
      this.items = [];
      return null;
  }
  return null;
};

// ------------------------------------------------------------ lists

App.prototype.sendList = function (level, parent, title, sections) {
  var self = this;
  var count = 0;
  sections.forEach(function (s) { count += s.rows.length; });
  this.send({ cmd: MSG.LIST_BEGIN, level: level, idx: parent, title: text.truncate(title || '', TITLE_BYTES), count: count });
  var named = sections.length > 1 || (sections.length === 1 && sections[0].title);
  if (named) {
    sections.forEach(function (s, i) {
      self.send({ cmd: MSG.SECTION, level: level, sec: i, title: text.truncate(s.title || '', 28) });
    });
  }
  var batch = [];
  var flush = function () {
    if (!batch.length) return;
    var msg = { cmd: MSG.ROWS, level: level, rcount: batch.length };
    batch.forEach(function (r, i) {
      msg['ridx' + i] = r.idx;
      msg['rsec' + i] = r.sec;
      msg['rtitle' + i] = text.truncate(r.title, TITLE_BYTES);
      msg['rsub' + i] = text.truncate(r.sub || '', SUB_BYTES);
      msg['rflags' + i] = r.flags || 0;
    });
    self.send(msg);
    batch = [];
  };
  sections.forEach(function (s, si) {
    s.rows.forEach(function (r) {
      r.sec = named ? si : 0;
      batch.push(r);
      if (batch.length === ROWS_PER_MESSAGE) flush();
    });
  });
  flush();
  this.send({ cmd: MSG.LIST_END, level: level });
};

App.prototype.loadDashboards = function (callback) {
  var self = this;
  this.ha.listDashboards(function (err, list) {
    var candidates = [{ title: 'Übersicht', url_path: null }];
    if (!err && list) {
      list.forEach(function (d) {
        if (d.mode === 'yaml' || d.mode === 'storage' || !d.mode) {
          candidates.push({ title: d.title || d.url_path, url_path: d.url_path });
        }
      });
    }
    var result = [];
    var remaining = candidates.length;
    candidates.forEach(function (c, i) {
      self.ha.getDashboardConfig(c.url_path, function (e, config) {
        if (!e && config && config.views && config.views.length) {
          c.config = config;
          result[i] = c;
        }
        if (--remaining === 0) {
          callback(result.filter(function (x) { return !!x; }));
        }
      });
    });
  });
};

App.prototype.sendDashboards = function () {
  var self = this;
  this.loadDashboards(function (list) {
    self.dashboards = list;
    if (!list.length) {
      return self.error('Keine Dashboards mit Karten gefunden');
    }
    self.sendList(LEVEL.DASHBOARDS, -1, 'Home Assistant', [{
      title: '',
      rows: list.map(function (d, i) {
        return { idx: i, title: d.title, sub: d.config.views.length + (d.config.views.length === 1 ? ' Ansicht' : ' Ansichten') };
      })
    }]);
    self.openStartDashboard();
  });
};

// Start settings: { dashboard: url_path ('' = default dashboard), view: path or '#index' or '' }.
App.prototype.openStartDashboard = function () {
  var start = this.settings && this.settings.start;
  if (!this.startPending || !start || start.dashboard === undefined || start.dashboard === null) return;
  this.startPending = false;
  var want = start.dashboard || null;
  var idx = -1;
  this.dashboards.forEach(function (d, i) { if (idx < 0 && (d.url_path || null) === want) idx = i; });
  if (idx < 0) return this.toast('Start-Dashboard nicht gefunden');
  this.startView = start.view || null;
  this.send({ cmd: MSG.OPEN, level: LEVEL.DASHBOARDS, idx: idx });
};

App.prototype.openStartView = function (config) {
  var key = this.startView;
  this.startView = null;
  if (!key) return;
  var idx = findView(config.views, key);
  if (idx < 0) return this.toast('Start-Ansicht nicht gefunden');
  this.send({ cmd: MSG.OPEN, level: LEVEL.VIEWS, idx: idx });
};

function viewKey(view, index) {
  return view.path ? String(view.path) : '#' + index;
}

function findView(views, key) {
  for (var i = 0; i < views.length; i++) {
    if (!views[i].subview && viewKey(views[i], i) === key) return i;
  }
  return -1;
}

// Choices for the settings page, from the dashboards the watch has loaded.
App.prototype.startChoices = function () {
  var out = [];
  this.dashboards.forEach(function (d) {
    var dash = d.url_path || '';
    out.push({ group: d.title, label: d.title + ': Ansichtenliste', dashboard: dash, view: '' });
    d.config.views.forEach(function (v, i) {
      if (v.subview) return;
      out.push({ group: d.title, label: dashboard.viewTitle(v, i), dashboard: dash, view: viewKey(v, i) });
    });
  });
  return out;
};

App.prototype.sendViews = function (dashIdx) {
  var d = this.dashboards[dashIdx];
  if (!d) return this.error('Dashboard nicht gefunden');
  this.dashboard = d;
  var self = this;
  // Reload the config so changes in Home Assistant show up without restarting the app.
  this.ha.getDashboardConfig(d.url_path, function (err, config) {
    if (!err && config && config.views) d.config = config;
    var rows = d.config.views.map(function (v, i) {
      return { idx: i, title: dashboard.viewTitle(v, i), sub: '' };
    }).filter(function (r, i) { return !d.config.views[i].subview; });
    self.sendList(LEVEL.VIEWS, dashIdx, d.title, [{ title: '', rows: rows }]);
    self.openStartView(d.config);
  });
};

App.prototype.rowFor = function (item, idx) {
  var name = actions.itemName(item, this.states);
  var row = { idx: idx, title: name, sub: '', flags: 0 };
  if (item.entity) {
    var d = format.describe(item.entity, this.states[item.entity]);
    row.sub = d.sub;
    row.flags = d.flags;
  } else if (item.renderedText !== undefined) {
    row.title = item.renderedText;
    row.sub = item.name !== 'Hinweis' ? item.name : '';
  } else if (item.markdown) {
    row.sub = text.stripUnsupported(item.markdown);
  }
  if (actions.primary(item, this.states)) row.flags |= ROW_PRIMARY;
  return row;
};

App.prototype.sendView = function (viewIdx) {
  var self = this;
  var d = this.dashboard;
  var view = d && d.config.views[viewIdx];
  if (!view) return this.error('Ansicht nicht gefunden');
  this.view = { index: viewIdx, title: dashboard.viewTitle(view, viewIdx) };
  var sections = dashboard.flattenView(view, this.states);
  var items = [];
  sections.forEach(function (s) { s.items.forEach(function (it) { items.push(it); }); });
  this.items = items;

  // Render templated markdown cards first (e.g. warnings), then send.
  var templated = items.filter(function (it) { return it.markdown && /\{\{|\{%/.test(it.markdown); });
  var remaining = templated.length;
  var finish = function () {
    var idx = 0;
    var out = sections.map(function (s) {
      var rows = [];
      s.items.forEach(function (it) {
        var i = idx++;
        if (it.markdown && it.renderedText === '') return; // template rendered to nothing
        rows.push(self.rowFor(it, i));
      });
      return { title: s.title, rows: rows };
    }).filter(function (s) { return s.rows.length; });
    if (!out.length) {
      out = [{ title: '', rows: [] }];
    }
    self.sendList(LEVEL.ITEMS, viewIdx, self.view.title, out);
  };
  if (!remaining) return finish();
  templated.forEach(function (it) {
    self.ha.renderTemplate(it.markdown, function (err, result) {
      it.renderedText = err ? '' : text.stripUnsupported(result, true);
      if (--remaining === 0) finish();
    });
  });
  return null;
};

// ------------------------------------------------------------ live updates

App.prototype.onStateChanged = function (data) {
  if (!data || !data.entity_id) return;
  if (data.new_state) this.states[data.entity_id] = data.new_state;
  else delete this.states[data.entity_id];
  if (!this.view) return;
  var self = this;
  this.items.forEach(function (it, i) {
    if (it.entity === data.entity_id) {
      var row = self.rowFor(it, i);
      self.send({ cmd: MSG.ROW_UPDATE, idx: i, sub: text.truncate(row.sub, SUB_BYTES), flags: row.flags });
    }
  });
};

// ------------------------------------------------------------ actions

App.prototype.execute = function (action, item) {
  var self = this;
  if (action.detail) return this.sendDetail(this.items.indexOf(item));
  if (action.adjust) {
    var a = action.adjust;
    this.pendingAdjust = { item: item, adjust: a };
    return this.send({
      cmd: MSG.ADJUST, idx: this.items.indexOf(item), title: text.truncate(actions.itemName(item, this.states), 32),
      sub: text.truncate(a.unit || '', 12), value: Math.round(Number(a.value) * 10),
      vmin: Math.round(Number(a.min) * 10), vmax: Math.round(Number(a.max) * 10), vstep: Math.max(1, Math.round(Number(a.step) * 10))
    });
  }
  this.ha.callService(action.service, action.data, function (err) {
    if (err) {
      self.toast(err.message || 'Fehler', 2);
    } else {
      self.toast(action.label === 'Details' ? 'OK' : 'Erledigt', 1);
    }
    // Make sure the row shows the current state even if no event arrives.
    var i = self.items.indexOf(item);
    if (i >= 0 && item.entity) {
      setTimeout(function () {
        if (self.items[i] !== item) return;
        var row = self.rowFor(item, i);
        self.send({ cmd: MSG.ROW_UPDATE, idx: i, sub: text.truncate(row.sub, SUB_BYTES), flags: row.flags });
      }, 1500);
    }
  });
  return null;
};

App.prototype.ask = function (action, item, optionIdx) {
  var idx = this.items.indexOf(item);
  if (action.confirm) {
    this.pendingConfirm = { idx: idx, option: optionIdx, action: action };
    this.send({ cmd: MSG.CONFIRM, idx: idx, value: optionIdx, text: text.truncate(action.confirm, 160) });
    return null;
  }
  return this.execute(action, item);
};

App.prototype.runPrimary = function (idx) {
  var item = this.items[idx];
  if (!item) return this.error('Eintrag nicht gefunden');
  var action = actions.primary(item, this.states);
  if (!action) return this.sendDetail(idx);
  return this.ask(action, item, -1);
};

App.prototype.sendOptions = function (idx) {
  var item = this.items[idx];
  if (!item) return this.error('Eintrag nicht gefunden');
  var opts = actions.options(item, this.states);
  this.pendingOptions = { idx: idx, options: opts };
  this.sendList(LEVEL.OPTIONS, idx, actions.itemName(item, this.states), [{
    title: '',
    rows: opts.map(function (o, i) { return { idx: i, title: o.label, sub: '' }; })
  }]);
  return null;
};

App.prototype.runOption = function (idx, optionIdx) {
  var item = this.items[idx];
  if (!item || !this.pendingOptions || this.pendingOptions.idx !== idx) return this.error('Eintrag nicht gefunden');
  var action = this.pendingOptions.options[optionIdx];
  if (!action) return null;
  return this.ask(action, item, optionIdx);
};

App.prototype.runConfirmed = function (idx, optionIdx) {
  var p = this.pendingConfirm;
  this.pendingConfirm = null;
  if (!p || p.idx !== idx || p.option !== optionIdx) return this.error('Bestätigung abgelaufen');
  return this.execute(p.action, this.items[idx]);
};

App.prototype.setValue = function (idx, value) {
  var p = this.pendingAdjust;
  if (!p || this.items.indexOf(p.item) !== idx) return this.error('Eintrag nicht gefunden');
  this.pendingAdjust = null;
  var data = { entity_id: p.adjust.entity };
  data[p.adjust.field] = value / 10;
  return this.execute({ label: 'Wert', service: p.adjust.service, data: data }, p.item);
};

App.prototype.sendDetail = function (idx) {
  var item = this.items[idx];
  if (!item) return this.error('Eintrag nicht gefunden');
  var body;
  if (item.entity) {
    body = format.detail(item.entity, this.states[item.entity]);
  } else {
    body = item.renderedText || text.stripUnsupported(item.markdown || item.text || '', true);
  }
  this.send({ cmd: MSG.DETAIL, title: text.truncate(actions.itemName(item, this.states), 32), text: text.truncate(body, 500, true) });
  return null;
};

App.CMD = CMD;
App.MSG = MSG;
App.LEVEL = LEVEL;
module.exports = App;
