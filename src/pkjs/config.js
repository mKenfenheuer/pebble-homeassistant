// Settings page, served as a data: URL so the app needs no web server.
// choices: [{ group, label, dashboard, view }] from App.startChoices(); empty before the first connection.
function page(current, choices, phrases) {
  choices = choices || [];
  var html = '<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Home Assistant</title><style>' +
    'body{font-family:-apple-system,Roboto,sans-serif;margin:0;background:#f5f5f5;color:#212121}' +
    'header{background:#03a9f4;color:#fff;padding:16px;font-size:20px;font-weight:600}' +
    'main{padding:16px}label{display:block;font-weight:600;margin:16px 0 6px}' +
    'select,textarea{width:100%;font-family:inherit;background:#fff;box-sizing:border-box;padding:12px;border:1px solid #bdbdbd;border-radius:8px;font-size:16px}' +
    'p{font-size:14px;color:#616161}.box{background:#e1f5fe;border-radius:8px;padding:12px;font-size:14px;color:#01579b}' +
    'button{margin-top:24px;width:100%;padding:14px;border:0;border-radius:8px;' +
    'background:#03a9f4;color:#fff;font-size:17px;font-weight:600}' +
    '</style></head><body><header>Home Assistant</header><main><form id="f">' +
    '<div class="box">Die Verbindung zu Home Assistant läuft über das Plugin der App „Home Assistant WS“. ' +
    'Dort Adresse und Token eintragen und die Entitäten für andere Apps freigeben. ' +
    'Für Assist dort „Share with Apps“ einschalten, für Schlösser und Alarmanlagen „Apps Can Unlock“.</div>' +
    '<label for="start">Beim Start öffnen</label>' + startSelect(current && current.start, choices) +
    '<p>' + (choices.length ? 'Die App startet hier. Bei einem Raum springt sie direkt dorthin. Zurück zeigt die Übersicht.'
      : 'Die Räume erscheinen hier, sobald die App einmal Daten von Home Assistant WS bekommen hat.') + '</p>' +
    '<label for="phrases">Assist-Vorschläge</label>' +
    '<textarea id="phrases" name="phrases" rows="4" placeholder="Wie ist das Wetter?">' +
    escapeHtml((phrases || (current && current.phrases) || []).join('\n')) + '</textarea>' +
    '<p>Eine Frage pro Zeile, höchstens zehn. Sie stehen im Assist-Menü unter „Sprechen“.</p>' +
    '<button type="submit" id="save">Speichern</button></form></main><script>' +
    'function q(n){var m=new RegExp("[?&]"+n+"=([^&]*)").exec(location.search);return m?decodeURIComponent(m[1]):"";}' +
    'document.getElementById("f").onsubmit=function(e){e.preventDefault();' +
    'var s=document.getElementById("start").value;var r=JSON.stringify({start:s?JSON.parse(s):null,phrases:document.getElementById("phrases").value});var base=q("return_to")||"pebblejs://close#";' +
    'location.href=base+encodeURIComponent(r);};' +
    '</script></body></html>';
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

function startSelect(start, choices) {
  var cur = start ? JSON.stringify({ dashboard: start.dashboard, view: start.view }) : '';
  var html = '<select id="start" name="start"><option value="">Räume (oben)</option>';
  var found = !cur;
  var group = null;
  choices.forEach(function (c) {
    var val = JSON.stringify({ dashboard: c.dashboard, view: c.view });
    if (c.group !== group) {
      if (group !== null) html += '</optgroup>';
      group = c.group;
      html += '<optgroup label="' + escapeHtml(group) + '">';
    }
    var sel = val === cur;
    if (sel) found = true;
    html += '<option value="' + escapeHtml(val) + '"' + (sel ? ' selected' : '') + '>' + escapeHtml(c.label) + '</option>';
  });
  if (group !== null) html += '</optgroup>';
  if (!found) {
    // Keep a saved target the app has not loaded yet.
    html += '<option value="' + escapeHtml(cur) + '" selected>Gespeichert: ' + escapeHtml(start.dashboard || 'Standard') +
      (start.view ? ' / ' + escapeHtml(start.view) : '') + '</option>';
  }
  return html + '</select>';
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

module.exports = { page: page };
