// Audio of the watch microphone (16 bit little-endian mono PCM): a recorder that encodes it as
// IMA ADPCM for the plugin's transcribe action and notices when the speaker has finished.
// Pure code, no Pebble APIs: it runs in Node tests too.

var STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97,
  107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658, 724, 796,
  876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871,
  5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623,
  27086, 29794, 32767
];
var INDEX = [-1, -1, -1, -1, 2, 4, 6, 8];

var SAMPLE_RATE = 16000;
var MAX_SECONDS = 30;         // the most transcribe takes
var FRAME = 1600;             // 100 ms: loudness is judged per frame
var SILENCE_END_MS = 1200;    // quiet this long after speech ends the question
var NO_SPEECH_MS = 8000;      // nothing said this long: give up
var MIN_LEVEL = 400;          // RMS below this is always quiet

// Encoder state: predictor and step index, from silence (0, 0) as the plugin expects.
function Encoder() {
  this.predictor = 0;
  this.index = 0;
}

Encoder.prototype.nibble = function (sample) {
  var step = STEPS[this.index];
  var diff = sample - this.predictor;
  var code = 0;
  if (diff < 0) { code = 8; diff = -diff; }
  var delta = step >> 3;
  if (diff >= step) { code |= 4; diff -= step; delta += step; }
  step >>= 1;
  if (diff >= step) { code |= 2; diff -= step; delta += step; }
  step >>= 1;
  if (diff >= step) { code |= 1; delta += step; }
  this.predictor += (code & 8) ? -delta : delta;
  if (this.predictor > 32767) this.predictor = 32767;
  if (this.predictor < -32768) this.predictor = -32768;
  this.index += INDEX[code & 7];
  if (this.index < 0) this.index = 0;
  if (this.index > 88) this.index = 88;
  return code;
};

// Samples (Int16Array or array) -> bytes, two samples a byte, low nibble first.
Encoder.prototype.encode = function (samples, out) {
  for (var i = 0; i < samples.length; i += 2) {
    var lo = this.nibble(samples[i]);
    var hi = i + 1 < samples.length ? this.nibble(samples[i + 1]) : 0;
    out.push(lo | (hi << 4));
  }
};

function toSamples(data) {
  var bytes;
  if (data instanceof ArrayBuffer) bytes = new Uint8Array(data);
  else if (data && data.buffer instanceof ArrayBuffer) bytes = new Uint8Array(data.buffer, data.byteOffset || 0, data.byteLength);
  else bytes = new Uint8Array(data || []);
  var n = bytes.length >> 1;
  var samples = new Array(n);
  for (var i = 0; i < n; i++) {
    var v = bytes[2 * i] | (bytes[2 * i + 1] << 8);
    samples[i] = v >= 32768 ? v - 65536 : v;
  }
  return samples;
}

var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function base64(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i += 3) {
    var a = bytes[i];
    var b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    var c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += B64.charAt(a >> 2) + B64.charAt(((a & 3) << 4) | (b >> 4)) +
      (i + 1 < bytes.length ? B64.charAt(((b & 15) << 2) | (c >> 6)) : '=') +
      (i + 2 < bytes.length ? B64.charAt(c & 63) : '=');
  }
  return out;
}

// Records a question. push() returns 'end' once the speaker has finished (a pause after speech),
// 'silent' when nobody spoke, 'full' at the length limit, otherwise null.
function Recorder(sampleRate) {
  this.rate = sampleRate || SAMPLE_RATE;
  this.encoder = new Encoder();
  this.bytes = [];
  this.samples = 0;
  this.pending = [];
  this.frames = 0;
  this.floor = null;     // quietest frame so far: the room's noise
  this.spoke = false;
  this.quietMs = 0;
}

Recorder.prototype.push = function (data) {
  var s = toSamples(data);
  this.encoder.encode(s, this.bytes);
  this.samples += s.length;
  var verdict = null;
  for (var i = 0; i < s.length; i++) {
    this.pending.push(s[i]);
    if (this.pending.length === FRAME) {
      verdict = this.frame(this.pending) || verdict;
      this.pending = [];
    }
  }
  if (this.samples >= this.rate * MAX_SECONDS) return 'full';
  return verdict;
};

Recorder.prototype.frame = function (frame) {
  var sum = 0;
  for (var i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  var rms = Math.sqrt(sum / frame.length);
  var ms = frame.length * 1000 / this.rate;
  this.frames++;
  if (this.floor === null || rms < this.floor) this.floor = rms;
  var loud = rms > Math.max(MIN_LEVEL, this.floor * 3);
  if (loud) {
    this.spoke = true;
    this.quietMs = 0;
    return null;
  }
  this.quietMs += ms;
  if (this.spoke && this.quietMs >= SILENCE_END_MS) return 'end';
  if (!this.spoke && this.frames * ms >= NO_SPEECH_MS) return 'silent';
  return null;
};

Recorder.prototype.base64 = function () {
  return base64(this.bytes);
};

Recorder.prototype.seconds = function () {
  return this.samples / this.rate;
};

module.exports = { Recorder: Recorder, Encoder: Encoder, base64: base64, toSamples: toSamples };
