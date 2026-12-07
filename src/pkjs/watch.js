// Sequential AppMessage queue to the watch with retries.
var queue = [];
var sending = false;
var MAX_RETRIES = 3;

function pump() {
  if (sending || !queue.length) return;
  sending = true;
  var entry = queue[0];
  Pebble.sendAppMessage(entry.msg, function () {
    queue.shift();
    sending = false;
    pump();
  }, function () {
    sending = false;
    entry.tries = (entry.tries || 0) + 1;
    if (entry.tries >= MAX_RETRIES) {
      console.log('Dropping message after retries: ' + JSON.stringify(entry.msg));
      queue.shift();
    }
    setTimeout(pump, 150);
  });
}

function send(msg, level) {
  queue.push({ msg: msg, level: level });
  pump();
}

// Drop queued (not yet sent) messages of a list level, e.g. when the user leaves the view.
function dropLevel(level) {
  queue = queue.filter(function (e, i) { return i === 0 && sending ? true : e.level !== level; });
}

module.exports = { send: send, dropLevel: dropLevel };
