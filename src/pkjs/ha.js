// Minimal Home Assistant WebSocket client (callback based, ES5 for PebbleKit JS).

function HomeAssistant(baseUrl, token) {
  this.url = baseUrl.replace(/\/+$/, '').replace(/^http/, 'ws') + '/api/websocket';
  this.token = token;
  this.ws = null;
  this.nextId = 1;
  this.pending = {};
  this.eventHandlers = {};
  this.ready = false;
  this.queue = [];
  this.onReady = null;
  this.onError = null;
  this.onClose = null;
}

HomeAssistant.prototype.connect = function () {
  var self = this;
  try {
    this.ws = new WebSocket(this.url);
  } catch (e) {
    if (self.onError) self.onError('Ungültige URL');
    return;
  }
  this.ws.onmessage = function (ev) {
    var msg;
    try {
      msg = JSON.parse(ev.data);
    } catch (e) {
      return;
    }
    self._handle(msg);
  };
  this.ws.onerror = function () {
    if (!self.ready && self.onError) self.onError('Home Assistant nicht erreichbar');
  };
  this.ws.onclose = function () {
    var wasReady = self.ready;
    self.ready = false;
    for (var id in self.pending) {
      if (self.pending.hasOwnProperty(id)) self.pending[id](new Error('Verbindung getrennt'));
    }
    self.pending = {};
    if (wasReady && self.onClose) self.onClose();
  };
};

HomeAssistant.prototype.close = function () {
  this.onClose = null;
  if (this.ws) {
    try { this.ws.close(); } catch (e) { /* ignore */ }
  }
};

HomeAssistant.prototype._handle = function (msg) {
  var self = this;
  switch (msg.type) {
    case 'auth_required':
      this.ws.send(JSON.stringify({ type: 'auth', access_token: this.token }));
      break;
    case 'auth_ok':
      this.ready = true;
      this.queue.forEach(function (fn) { fn(); });
      this.queue = [];
      if (this.onReady) this.onReady();
      break;
    case 'auth_invalid':
      if (this.onError) this.onError('Token ungültig');
      break;
    case 'result': {
      var cb = this.pending[msg.id];
      if (cb) {
        delete this.pending[msg.id];
        if (msg.success) {
          cb(null, msg.result);
        } else {
          var err = new Error((msg.error && msg.error.message) || 'Fehler');
          err.code = msg.error && msg.error.code;
          cb(err);
        }
      }
      break;
    }
    case 'event': {
      var handler = this.eventHandlers[msg.id];
      if (handler) handler(msg.event);
      break;
    }
  }
  return self;
};

// Sends a command; callback(err, result).
HomeAssistant.prototype.send = function (payload, callback) {
  var self = this;
  var doSend = function () {
    var id = self.nextId++;
    payload.id = id;
    if (callback) self.pending[id] = callback;
    self.ws.send(JSON.stringify(payload));
    return id;
  };
  if (this.ready) return doSend();
  this.queue.push(doSend);
  return null;
};

HomeAssistant.prototype.subscribe = function (payload, onEvent, callback) {
  var self = this;
  var doSend = function () {
    var id = self.nextId++;
    payload.id = id;
    self.eventHandlers[id] = onEvent;
    self.pending[id] = function (err) {
      if (err) delete self.eventHandlers[id];
      if (callback) callback(err, id);
    };
    self.ws.send(JSON.stringify(payload));
  };
  if (this.ready) doSend(); else this.queue.push(doSend);
};

HomeAssistant.prototype.unsubscribe = function (subId) {
  delete this.eventHandlers[subId];
  this.send({ type: 'unsubscribe_events', subscription: subId }, function () {});
};

HomeAssistant.prototype.getStates = function (callback) {
  this.send({ type: 'get_states' }, callback);
};

HomeAssistant.prototype.listDashboards = function (callback) {
  this.send({ type: 'lovelace/dashboards/list' }, callback);
};

HomeAssistant.prototype.getDashboardConfig = function (urlPath, callback) {
  var payload = { type: 'lovelace/config', force: false };
  if (urlPath) payload.url_path = urlPath;
  this.send(payload, callback);
};

// Default dashboard as set in Home Assistant: the user's choice wins over the system-wide one.
// callback(urlPath or null for the built-in dashboard).
HomeAssistant.prototype.getDefaultPanel = function (callback) {
  var self = this;
  this.send({ type: 'frontend/get_user_data', key: 'core' }, function (err, res) {
    var user = !err && res && res.value && res.value.default_panel;
    if (user) return callback(user === 'lovelace' ? null : user);
    self.send({ type: 'frontend/get_system_data', key: 'core' }, function (e2, sys) {
      var panel = !e2 && sys && sys.value && sys.value.default_panel;
      callback(panel && panel !== 'lovelace' ? panel : null);
    });
  });
};

// Preferred Assist pipeline: callback({ id, agent_id, language }) or null.
HomeAssistant.prototype.getPreferredPipeline = function (callback) {
  this.send({ type: 'assist_pipeline/pipeline/list' }, function (err, res) {
    if (err || !res || !res.pipelines) return callback(null);
    var p = res.pipelines.filter(function (x) { return x.id === res.preferred_pipeline; })[0] || res.pipelines[0];
    callback(p ? { id: p.id, agent_id: p.conversation_engine, language: p.language } : null);
  });
};

// Sends text to a conversation agent; callback(err, { response, conversation_id }).
HomeAssistant.prototype.converse = function (opts, callback) {
  var payload = { type: 'conversation/process', text: opts.text };
  if (opts.language) payload.language = opts.language;
  if (opts.agent_id) payload.agent_id = opts.agent_id;
  if (opts.conversation_id) payload.conversation_id = opts.conversation_id;
  this.send(payload, callback);
};

// Runs an Assist pipeline from speech-to-text to the conversation agent with audio sent by
// sendAudio(); onEvent gets every pipeline event ({ type, data }). Returns nothing: the
// stt_binary_handler_id needed for the audio arrives in the run-start event.
HomeAssistant.prototype.runPipeline = function (opts, onEvent, callback) {
  var payload = {
    type: 'assist_pipeline/run',
    start_stage: 'stt',
    end_stage: 'intent',
    input: { sample_rate: opts.sampleRate || 16000 }
  };
  if (opts.pipeline) payload.pipeline = opts.pipeline;
  if (opts.conversation_id) payload.conversation_id = opts.conversation_id;
  if (opts.timeout) payload.timeout = opts.timeout;
  var self = this;
  var handler = function (event) {
    if (event && (event.type === 'run-end' || event.type === 'error')) {
      // The run is over: stop routing events for this id.
      for (var id in self.eventHandlers) {
        if (self.eventHandlers[id] === handler) delete self.eventHandlers[id];
      }
    }
    onEvent(event);
  };
  this.subscribe(payload, handler, callback);
};

// Sends PCM audio (an ArrayBuffer or Uint8Array) to a pipeline's speech-to-text stage. Without
// audio it tells Home Assistant that the audio has ended.
HomeAssistant.prototype.sendAudio = function (handlerId, audio) {
  if (!this.ready || !this.ws) return false;
  var bytes = audio ? new Uint8Array(audio.buffer ? audio.buffer : audio,
                                     audio.byteOffset || 0, audio.byteLength) : null;
  var frame = new Uint8Array(1 + (bytes ? bytes.length : 0));
  frame[0] = handlerId;
  if (bytes) frame.set(bytes, 1);
  this.ws.send(frame.buffer);
  return true;
};

HomeAssistant.prototype.callService = function (service, data, callback) {
  var parts = service.split('.');
  var payload = { type: 'call_service', domain: parts[0], service: parts.slice(1).join('.') };
  data = data || {};
  var serviceData = {};
  var target = {};
  for (var k in data) {
    if (!data.hasOwnProperty(k)) continue;
    if (k === 'entity_id' || k === 'device_id' || k === 'area_id' || k === 'floor_id' || k === 'label_id') {
      target[k] = data[k];
    } else {
      serviceData[k] = data[k];
    }
  }
  payload.service_data = serviceData;
  if (Object.keys(target).length) payload.target = target;
  this.send(payload, callback);
};

// Renders a template once and returns the result text.
HomeAssistant.prototype.renderTemplate = function (template, callback) {
  var self = this;
  var done = false;
  var subId = null;
  var finish = function (err, result) {
    if (done) return;
    done = true;
    if (subId !== null) self.unsubscribe(subId);
    callback(err, result);
  };
  this.subscribe({ type: 'render_template', template: template, report_errors: true }, function (event) {
    if (event && event.result !== undefined) finish(null, String(event.result));
    else if (event && event.error) finish(new Error(event.error));
  }, function (err, id) {
    if (err) finish(err);
    else subId = id;
  });
  setTimeout(function () { finish(new Error('Zeitüberschreitung')); }, 5000);
};

module.exports = HomeAssistant;
