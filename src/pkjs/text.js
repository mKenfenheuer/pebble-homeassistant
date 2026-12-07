// Text helpers: Pebble system fonts cover Latin-1 and a few symbols, but no emoji.

// keepLines keeps line breaks, for multi-line texts such as the detail view.
function stripUnsupported(str, keepLines) {
  if (str === undefined || str === null) {
    return '';
  }
  str = String(str);
  // Remove surrogate pairs (emoji), variation selectors and other symbols outside the fonts.
  str = str.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '');
  str = str.replace(/[☀-➿️‍]/g, '');
  // Markdown: headings, quotes, emphasis and code marks. Underscores inside words
  // (entity ids such as light.wohnzimmer_decke) stay.
  str = str.replace(/^[ \t]*#+[ \t]*/gm, '').replace(/^[ \t]*>[ \t]?/gm, '');
  str = str.replace(/\*+|`/g, '');
  str = str.replace(/(^|[^\w])_+(?=\w)/g, '$1').replace(/(\w)_+(?=[^\w]|$)/g, '$1');
  if (keepLines) {
    return str.split(/\r?\n/).map(function (l) { return l.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, ''); })
      .join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
  }
  return str.replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
}

function utf8Length(ch) {
  var c = ch.charCodeAt(0);
  if (c < 0x80) return 1;
  if (c < 0x800) return 2;
  return 3;
}

// Truncate to a byte budget (including the trailing NUL on the watch) without
// splitting a multi-byte character. Adds an ellipsis when shortened.
function truncate(str, maxBytes, keepLines) {
  str = stripUnsupported(str, keepLines);
  var bytes = 0;
  for (var i = 0; i < str.length; i++) {
    bytes += utf8Length(str[i]);
    if (bytes > maxBytes - 1) {
      var out = str.substring(0, i);
      var budget = maxBytes - 1 - 3; // room for "…"
      var b = 0;
      var j = 0;
      for (; j < out.length; j++) {
        b += utf8Length(out[j]);
        if (b > budget) break;
      }
      return out.substring(0, j).replace(/\s+$/, '') + '…';
    }
  }
  return str;
}

function formatNumber(value, decimals) {
  var n = Number(value);
  if (isNaN(n)) {
    return String(value);
  }
  if (decimals === undefined) {
    if (Math.round(n) === n) {
      decimals = 0;
    } else if (Math.abs(n) < 1) {
      decimals = 2;
    } else {
      decimals = 1;
    }
  }
  var s = n.toFixed(decimals);
  if (decimals > 0) {
    s = s.replace(/0+$/, '').replace(/\.$/, '');
  }
  return s.replace('.', ',');
}

function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function formatDateTime(value, now) {
  var d = new Date(value);
  if (isNaN(d.getTime())) {
    return String(value);
  }
  now = now || new Date();
  var time = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  if (d.toDateString() === now.toDateString()) {
    return 'Heute ' + time;
  }
  var y = new Date(now.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) {
    return 'Gestern ' + time;
  }
  return pad2(d.getDate()) + '.' + pad2(d.getMonth() + 1) + '. ' + time;
}

module.exports = {
  stripUnsupported: stripUnsupported,
  truncate: truncate,
  formatNumber: formatNumber,
  formatDateTime: formatDateTime,
  pad2: pad2
};
