// Settings page, served as a data: URL so the app needs no web server.
function page(current) {
  var url = (current && current.url) || '';
  var hasToken = !!(current && current.token);
  var html = '<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Home Assistant</title><style>' +
    'body{font-family:-apple-system,Roboto,sans-serif;margin:0;background:#f5f5f5;color:#212121}' +
    'header{background:#03a9f4;color:#fff;padding:16px;font-size:20px;font-weight:600}' +
    'main{padding:16px}label{display:block;font-weight:600;margin:16px 0 6px}' +
    'input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #bdbdbd;border-radius:8px;font-size:16px}' +
    'p{font-size:14px;color:#616161}button{margin-top:24px;width:100%;padding:14px;border:0;border-radius:8px;' +
    'background:#03a9f4;color:#fff;font-size:17px;font-weight:600}.err{color:#c62828;display:none}' +
    '</style></head><body><header>Home Assistant</header><main><form id="f">' +
    '<label for="url">Adresse</label>' +
    '<input id="url" name="url" type="url" placeholder="https://homeassistant.local:8123" required value="' + escapeHtml(url) + '">' +
    '<p>Die Adresse muss vom Telefon aus erreichbar sein, zum Beispiel über Nabu Casa oder VPN.</p>' +
    '<label for="token">Long-Lived Access Token</label>' +
    '<input id="token" name="token" type="password" autocomplete="off" placeholder="' + (hasToken ? 'Gespeichert, leer lassen zum Behalten' : 'Token einfügen') + '">' +
    '<p>Profil → Sicherheit → Langlebige Zugangstoken → Token erstellen.</p>' +
    '<p class="err" id="err">Bitte Adresse und Token angeben.</p>' +
    '<button type="submit" id="save">Speichern</button></form></main><script>' +
    'var hasToken=' + (hasToken ? 'true' : 'false') + ';' +
    'function q(n){var m=new RegExp("[?&]"+n+"=([^&]*)").exec(location.search);return m?decodeURIComponent(m[1]):"";}' +
    'document.getElementById("f").onsubmit=function(e){e.preventDefault();' +
    'var u=document.getElementById("url").value.trim(),t=document.getElementById("token").value.trim();' +
    'if(!u||(!t&&!hasToken)){document.getElementById("err").style.display="block";return;}' +
    'var r=JSON.stringify({url:u,token:t});var base=q("return_to")||"pebblejs://close#";' +
    'location.href=base+encodeURIComponent(r);};' +
    '</script></body></html>';
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

module.exports = { page: page };
