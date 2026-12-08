// Phone-side controller: answers watch requests with dashboard data and runs actions.
var dashboard = require('./dashboard');
var format = require('./format');
var actions = require('./actions');
var text = require('./text');
var text_ = text;

var CMD = {
  GET_DASHBOARDS: 1, GET_DASHBOARD: 2, PRIMARY: 4, GET_OPTIONS: 5, OPTION: 6,
  SET_VALUE: 7, GET_DETAIL: 8, CONFIRMED: 10, VIEW_CLOSED: 11, CODE: 12,
  GET_ASSIST: 13, ASSIST_TEXT: 14, ASSIST_PHRASE: 15, ASSIST_LISTEN: 16, ASSIST_CANCEL: 17
};
var MSG = {
  LIST_BEGIN: 101, SECTION: 102, ROWS: 103, LIST_END: 104, TOAST: 105, ADJUST: 106, DETAIL: 107,
  ROW_UPDATE: 108, ERROR: 109, CONFIRM: 110, READY: 111, OPEN: 112,
  FOCUS: 113, CODE: 114, MIC_STOP: 115, ANSWER: 116
};
// Level 1 (a separate view list) is gone: a dashboard shows all its views in one list.
var LEVEL = { DASHBOARDS: 0, ITEMS: 2, OPTIONS: 3, ASSIST: 4 };
var ROW_ASSIST = -2;    // dashboard list row that opens Assist
var ROW_DICTATE = -1;   // Assist list row: speak (watch microphone or dictation)
var DEFAULT_PHRASES = ['Wie ist das Wetter?', 'Welche Lichter sind an?'];
var CONVERSATION_MS = 5 * 60 * 1000; // follow-up questions keep the conversation this long
var SECTION_VIEW = 1;   // section flag: first section of a view, sub carries the view title
var MAX_ROWS = 150;     // rows of one dashboard on the watch
var ROW_PRIMARY = 1;
var ADJUST_TIME = 1;    // adjust dialog flag: value is minutes, shown as HH:MM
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
  this.dashboard = null;   // open dashboard
  this.defaultPanel = undefined; // url_path of Home Assistant's default dashboard, null = built-in
  this.items = [];        // flat list of items of the open dashboard (all views)
  this.viewSections = []; // view key -> first section index, for the start view
  this.pendingConfirm = null;
  this.pendingOptions = null;
  this.stateSub = null;
  this.connected = false;
  this.waiting = [];      // requests that arrived before the connection was ready
  this.startPending = true; // open the configured start dashboard/view once per launch
  this.startView = null;    // view key to scroll to once the start dashboard's list has arrived
  this.pendingCode = null;
  this.pipeline = undefined;     // preferred Assist pipeline { agent_id, language } or null
  this.conversation = null;      // { id, at } of the last Assist answer
  this.pendingAssist = null;     // question that arrived before the connection was ready
  this.voice = null;             // spoken question streaming from the watch microphone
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
      if (self.pendingAssist) {
        var q = self.pendingAssist;
        self.pendingAssist = null;
        self.assist(q);
      }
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
  if (cmd === CMD.GET_ASSIST) return this.sendAssist();
  if (cmd === CMD.ASSIST_LISTEN) return this.loadPipeline(function () {});
  if (cmd === CMD.ASSIST_CANCEL) return this.voiceCancel();
  if (cmd === CMD.ASSIST_PHRASE) return this.assist(this.phrases()[idx]);
  if (cmd === CMD.ASSIST_TEXT) {
    if (!this.connected) {
      this.pendingAssist = payload.text;
      return null;
    }
    return this.assist(payload.text);
  }
  if (!this.connected && cmd !== CMD.VIEW_CLOSED) {
    return this.error('Keine Verbindung zu Home Assistant');
  }
  switch (cmd) {
    case CMD.GET_DASHBOARDS:
      if (value === 1) this.startPending = false; // quick launch into Assist
      return this.sendDashboards();
    case CMD.GET_DASHBOARD: return this.sendDashboard(idx);
    case CMD.CODE: return this.runWithCode(idx, value);
    case CMD.PRIMARY: return this.runPrimary(idx);
    case CMD.GET_OPTIONS: return this.sendOptions(idx);
    case CMD.OPTION: return this.runOption(idx, value);
    case CMD.SET_VALUE: return this.setValue(idx, value);
    case CMD.GET_DETAIL: return this.sendDetail(idx);
    case CMD.CONFIRMED: return this.runConfirmed(idx, value);
    case CMD.VIEW_CLOSED:
      this.dropLevel(LEVEL.ITEMS);
      this.dashboard = null;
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
      var msg = { cmd: MSG.SECTION, level: level, sec: i, title: text.truncate(s.title || '', 28) };
      if (s.view) {
        msg.flags = SECTION_VIEW;
        msg.sub = text.truncate(s.view, 28);
      }
      self.send(msg);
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
        } else if (!c.url_path) {
          // Built-in dashboard in auto-generated mode: list the controllable entities instead.
          c.config = dashboard.autoDashboard(self.states);
          c.auto = true;
          c.title = c.config.title;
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
    var rows = [{ idx: ROW_ASSIST, title: 'Assist', sub: 'Frage an Home Assistant' }];
    self.sendList(LEVEL.DASHBOARDS, -1, 'Home Assistant', [{
      title: '',
      rows: rows.concat(list.map(function (d, i) {
        return { idx: i, title: d.title, sub: d.auto ? 'Steuerbare Entitäten' : d.config.views.length + (d.config.views.length === 1 ? ' Ansicht' : ' Ansichten') };
      }))
    }]);
    self.openStartDashboard();
  });
};

// Start target: settings.start = { dashboard: url_path or 'lovelace', view: path or '#index' }, or
// nothing for Home Assistant's default dashboard.
function dashKey(d) {
  return d.url_path || 'lovelace';
}

App.prototype.openStartDashboard = function () {
  if (!this.startPending) return;
  this.startPending = false;
  var self = this;
  var start = (this.settings && this.settings.start) || {};
  var open = function (key) {
    var idx = -1;
    self.dashboards.forEach(function (d, i) { if (idx < 0 && dashKey(d) === key) idx = i; });
    if (idx < 0) return start.dashboard ? self.toast('Start-Dashboard nicht gefunden') : null;
    self.startView = start.dashboard ? (start.view || null) : null;
    self.send({ cmd: MSG.OPEN, level: LEVEL.DASHBOARDS, idx: idx });
    return null;
  };
  if (start.dashboard) return open(start.dashboard);
  if (this.defaultPanel !== undefined) return open(this.defaultPanel || 'lovelace');
  if (!this.ha.getDefaultPanel) return open('lovelace');
  this.ha.getDefaultPanel(function (panel) {
    self.defaultPanel = panel || null;
    open(self.defaultPanel || 'lovelace');
  });
  return null;
};

function viewKey(view, index) {
  return view.path ? String(view.path) : '#' + index;
}

function visibleViews(config) {
  var out = [];
  (config.views || []).forEach(function (v, i) { if (!v.subview) out.push({ view: v, index: i }); });
  return out;
}

// Choices for the settings page, from the dashboards the watch has loaded.
App.prototype.startChoices = function () {
  var out = [];
  this.dashboards.forEach(function (d) {
    var key = dashKey(d);
    var views = visibleViews(d.config);
    out.push({ group: d.title, label: d.title + (views.length > 1 ? ' (oben)' : ''), dashboard: key, view: '' });
    if (views.length > 1) {
      views.forEach(function (v) {
        out.push({ group: d.title, label: dashboard.viewTitle(v.view, v.index), dashboard: key, view: viewKey(v.view, v.index) });
      });
    }
  });
  return out;
};

// One list for the whole dashboard: every view's sections in order. The first section of a view
// carries the view title, which the watch draws as a coloured divider.
App.prototype.sendDashboard = function (dashIdx) {
  var d = this.dashboards[dashIdx];
  if (!d) return this.error('Dashboard nicht gefunden');
  var self = this;
  var build = function () {
    self.dashboard = d;
    var views = visibleViews(d.config);
    var showViews = views.length > 1;
    var sections = [];
    var total = 0;
    views.forEach(function (v) {
      var first = true;
      dashboard.flattenView(v.view, self.states).forEach(function (s) {
        if (total >= MAX_ROWS) return;
        var items = s.items.slice(0, MAX_ROWS - total);
        total += items.length;
        var sec = { title: s.title, items: items };
        if (first && showViews) {
          sec.view = dashboard.viewTitle(v.view, v.index);
          sec.viewKey = viewKey(v.view, v.index);
        }
        first = false;
        sections.push(sec);
      });
    });
    self.renderSections(LEVEL.ITEMS, dashIdx, d.title, sections, function () {
      var key = self.startView;
      self.startView = null;
      if (!key) return;
      if (self.viewSections[key] === undefined) return self.toast('Start-Ansicht nicht gefunden');
      self.send({ cmd: MSG.FOCUS, level: LEVEL.ITEMS, sec: self.viewSections[key] });
    });
  };
  if (d.auto) {
    d.config = dashboard.autoDashboard(this.states);
    return build();
  }
  // Reload the config so changes in Home Assistant show up without restarting the app.
  this.ha.getDashboardConfig(d.url_path, function (err, config) {
    if (!err && config && config.views) d.config = config;
    build();
  });
  return null;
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

// Renders templated markdown cards (e.g. warnings), then sends the sections as a list.
App.prototype.renderSections = function (level, parent, title, sections, done) {
  var self = this;
  var items = [];
  sections.forEach(function (s) { s.items.forEach(function (it) { items.push(it); }); });
  this.items = items;
  var templated = items.filter(function (it) { return it.markdown && /\{\{|\{%/.test(it.markdown); });
  var remaining = templated.length;
  var finish = function () {
    var idx = 0;
    var out = [];
    var pending = null; // view divider waiting for the first non-empty section of its view
    self.viewSections = {};
    sections.forEach(function (s) {
      if (s.view) pending = { title: s.view, key: s.viewKey };
      var rows = [];
      s.items.forEach(function (it) {
        var i = idx++;
        if (it.markdown && it.renderedText === '') return; // template rendered to nothing
        rows.push(self.rowFor(it, i));
      });
      if (!rows.length) return;
      var sec = { title: s.title, rows: rows };
      if (pending) {
        sec.view = pending.title;
        self.viewSections[pending.key] = out.length;
        pending = null;
      }
      out.push(sec);
    });
    if (!out.length) out = [{ title: '', rows: [] }];
    self.sendList(level, parent, title, out);
    if (done) done();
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
  if (!this.dashboard) return;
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
      vmin: Math.round(Number(a.min) * 10), vmax: Math.round(Number(a.max) * 10), vstep: Math.max(1, Math.round(Number(a.step) * 10)),
      flags: a.kind === 'time' ? ADJUST_TIME : 0
    });
  }
  if (action.code && action.codeValue === undefined) {
    this.pendingCode = { item: item, action: action };
    return this.send({ cmd: MSG.CODE, idx: this.items.indexOf(item), title: text.truncate(actions.itemName(item, this.states) + ': ' + action.code, 32) });
  }
  var data = action.data;
  if (action.codeValue !== undefined) {
    data = {};
    for (var k in action.data) data[k] = action.data[k];
    data.code = action.codeValue;
  }
  this.ha.callService(action.service, data, function (err) {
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
  var v = value / 10;
  if (p.adjust.kind === 'time') {
    var minutes = Math.round(v);
    data[p.adjust.field] = pad2(Math.floor(minutes / 60)) + ':' + pad2(minutes % 60) + ':00';
  } else {
    data[p.adjust.field] = p.adjust.scale ? Math.round(v * p.adjust.scale * 1000) / 1000 : v;
  }
  return this.execute({ label: 'Wert', service: p.adjust.service, data: data }, p.item);
};

// ------------------------------------------------------------ Assist

App.prototype.phrases = function () {
  var p = this.settings && this.settings.phrases;
  return (p || DEFAULT_PHRASES).slice(0, 10);
};

App.prototype.sendAssist = function () {
  var rows = [{ idx: ROW_DICTATE, title: 'Sprechen', sub: 'Frage stellen' }];
  this.phrases().forEach(function (p, i) { rows.push({ idx: i, title: p, sub: '' }); });
  this.sendList(LEVEL.ASSIST, -1, 'Assist', [{ title: '', rows: rows }]);
  return null;
};

// Answer large, question small above it (the watch leaves the question out when space is short).
App.prototype.answer = function (question, text) {
  this.send({ cmd: MSG.ANSWER, sub: text_.truncate(question || '', 150),
              text: text_.truncate(text, 500, true) });
};

// Asks the conversation agent of the preferred Assist pipeline and shows its answer.
App.prototype.assist = function (question) {
  var self = this;
  question = String(question || '').trim();
  if (!question) return null;
  if (!this.connected) return this.answer(question, 'Keine Verbindung zu Home Assistant.');
  var ask = function () {
    var opts = { text: question };
    if (self.pipeline) {
      opts.agent_id = self.pipeline.agent_id;
      opts.language = self.pipeline.language;
    }
    var conv = self.recentConversation();
    if (conv) opts.conversation_id = conv;
    self.ha.converse(opts, function (err, res) {
      if (err) return self.answer(question, 'Fehler: ' + (err.message || 'unbekannt'));
      if (res && res.conversation_id) self.conversation = { id: res.conversation_id, at: Date.now() };
      var r = (res && res.response) || {};
      var speech = r.speech && r.speech.plain && r.speech.plain.speech;
      if (!speech && r.response_type === 'error') speech = 'Das hat nicht geklappt.';
      self.answer(question, speech || 'Keine Antwort.');
    });
  };
  this.loadPipeline(ask);
  return null;
};

// Loads the preferred pipeline once; callback() when known.
App.prototype.loadPipeline = function (callback) {
  var self = this;
  if (this.pipeline !== undefined || !this.ha) {
    callback();
    return null;
  }
  if (this.pipelineWaiting) {
    this.pipelineWaiting.push(callback);
    return null;
  }
  this.pipelineWaiting = [callback];
  this.ha.getPreferredPipeline(function (p) {
    self.pipeline = p;
    var waiting = self.pipelineWaiting;
    self.pipelineWaiting = null;
    waiting.forEach(function (fn) { fn(); });
  });
  return null;
};

App.prototype.recentConversation = function () {
  return this.conversation && Date.now() - this.conversation.at < CONVERSATION_MS ? this.conversation.id : null;
};

// ------------------------------------------------------------ Assist by voice
// The watch streams raw microphone audio (16 kHz, 16 bit mono PCM). It goes to Home Assistant's
// Assist pipeline from speech-to-text to the conversation agent; the recognised question and the
// answer are shown on the watch. Home Assistant detects the end of speech and the watch stops.

App.prototype.voiceStart = function (sampleRate) {
  var self = this;
  if (this.voice) this.voiceCancel();
  var v = { chunks: [], handler: null, ended: false, cancelled: false, question: '', done: false };
  this.voice = v;
  if (!this.settings || !this.settings.url || !this.settings.token || !this.ha) {
    v.done = true;
    this.send({ cmd: MSG.MIC_STOP });
    return this.error('Bitte Adresse und Token in den App-Einstellungen eintragen.');
  }
  var ha = this.ha;
  this.loadPipeline(function () {
    if (v.cancelled || self.voice !== v) return;
    var opts = { sampleRate: sampleRate || 16000, timeout: 60 };
    if (self.pipeline && self.pipeline.id) opts.pipeline = self.pipeline.id;
    var conv = self.recentConversation();
    if (conv) opts.conversation_id = conv;
    ha.runPipeline(opts, function (event) { self.voiceEvent(v, ha, event); }, function (err) {
      if (err) self.voiceFail(v, 'Fehler: ' + (err.message || 'Assist nicht verfügbar'));
    });
  });
  return null;
};

App.prototype.voiceData = function (buffer) {
  var v = this.voice;
  if (!v || v.ended || v.done) return;
  if (v.handler === null) {
    v.chunks.push(buffer);
  } else {
    this.ha.sendAudio(v.handler, buffer);
  }
};

App.prototype.voiceEnd = function () {
  var v = this.voice;
  if (!v || v.ended) return;
  v.ended = true;
  if (v.handler !== null && !v.done) this.ha.sendAudio(v.handler, null);
};

App.prototype.voiceCancel = function () {
  var v = this.voice;
  if (!v) return null;
  v.cancelled = true;
  v.done = true;
  if (v.handler !== null && !v.ended && this.ha) this.ha.sendAudio(v.handler, null);
  v.ended = true;
  this.voice = null;
  return null;
};

App.prototype.voiceFail = function (v, message) {
  if (v.done) return;
  v.done = true;
  if (!v.ended) this.send({ cmd: MSG.MIC_STOP });
  if (this.voice === v) this.voice = null;
  this.answer(v.question, message);
};

App.prototype.voiceEvent = function (v, ha, event) {
  if (v.cancelled || !event) return;
  var data = event.data || {};
  switch (event.type) {
    case 'run-start': {
      var id = data.runner_data && data.runner_data.stt_binary_handler_id;
      if (typeof id !== 'number') return this.voiceFail(v, 'Spracherkennung nicht verfügbar.');
      v.handler = id;
      v.chunks.forEach(function (c) { ha.sendAudio(id, c); });
      v.chunks = [];
      if (v.ended) ha.sendAudio(id, null);
      return;
    }
    case 'stt-vad-end':
      // Home Assistant heard the end of the question: the watch can stop listening.
      if (!v.ended) this.send({ cmd: MSG.MIC_STOP });
      return;
    case 'stt-end': {
      v.question = String((data.stt_output && data.stt_output.text) || '').trim();
      if (!v.ended) this.send({ cmd: MSG.MIC_STOP });
      if (v.question) {
        this.answer(v.question, 'Denke nach \u2026');
      }
      return;
    }
    case 'intent-end': {
      var out = data.intent_output || {};
      if (out.conversation_id) this.conversation = { id: out.conversation_id, at: Date.now() };
      var r = out.response || {};
      var speech = r.speech && r.speech.plain && r.speech.plain.speech;
      if (!speech && r.response_type === 'error') speech = 'Das hat nicht geklappt.';
      v.done = true;
      if (this.voice === v) this.voice = null;
      return this.answer(v.question, speech || 'Keine Antwort.');
    }
    case 'error': {
      var msg = data.code === 'stt-no-text-recognized' ? 'Nichts verstanden.'
        : 'Fehler: ' + (data.message || data.code || 'unbekannt');
      return this.voiceFail(v, msg);
    }
    case 'run-end':
      if (!v.done) this.voiceFail(v, 'Keine Antwort.');
      return;
  }
};

function pad2(n) {
  return (n < 10 ? '0' : '') + n;
}

// The watch sends the digits with a leading 1, so codes keep their leading zeros: 10042 = "0042".
App.prototype.runWithCode = function (idx, value) {
  var p = this.pendingCode;
  this.pendingCode = null;
  if (!p || this.items.indexOf(p.item) !== idx) return this.error('Eingabe abgelaufen');
  var digits = String(value);
  if (digits.charAt(0) !== '1' || digits.length < 2) return this.error('Ungültiger Code');
  var action = {};
  for (var k in p.action) action[k] = p.action[k];
  action.codeValue = digits.substring(1);
  return this.execute(action, p.item);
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
