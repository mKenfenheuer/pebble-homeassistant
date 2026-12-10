# Home Assistant für Pebble

Watchapp für Pebble Time (`basalt`), Pebble Time 2 (`emery`) und Pebble Round 2 (`gabbro`). Sie zeigt die Geräte aus Home Assistant nach Räumen und steuert sie.

Die App hat keine eigene Verbindung zu Home Assistant. Sie nutzt das Plugin der Watchapp [Home Assistant WS](https://github.com/skylord123/pebble-home-assistant-ws) (Plugin-UUID `61ae3254-ce00-49db-aad8-23143f649b90`, [Entwickler-Doku](https://github.com/skylord123/pebble-home-assistant-ws/blob/plugins-poc/plugin/README.md)). Adresse und Token stehen nur dort. Diese App liest die dort freigegebenen Entitäten mit `Pebble.subscribeToSource` und schaltet sie mit `Pebble.invokeAction`.

## Aufbau

- `src/c/`: Watchapp in C. Generische Listenfenster (Übersicht → Räume → Optionen), Bestätigungsdialog, Wert-Dialog (+/−), Detailansicht, Toast.
- `src/pkjs/`: PebbleKit JS auf dem Telefon. `plugin.js` spricht mit dem Plugin, `states.js` macht aus seinen Instanzen wieder Home-Assistant-Zustände, `dashboard.js` baut daraus die Räume, `format.js` formatiert auf Deutsch, `audio.js` nimmt Sprachfragen als IMA ADPCM auf.
- `tests/plugin-double/`: Test-Double des Plugins mit derselben UUID. Es liefert die Fixtures im Format des Plugins und führt dessen Aktionen aus. Der Alarm und das Schloss verlangen den Code 1234.
- `tests/`: Node-Tests (`node --test tests/unit/*.test.js`) und Emulator-Durchlauf mit Screenshots (`tests/emulator/run.sh <plattform>`). Das Skript baut das Test-Double als Plugin-pbw, installiert es im Emulator und prüft Räume, Alarm und Schloss mit Code, Rollladen, Thermostat, Assist und auf emery und gabbro die Sprachfrage per `pebble emu-mic`. Der Emulator hostet Plugins wie die Pebble-App; die Aktionen stehen als `HA-DOUBLE` im Log.

## Bedienung

- Die App startet in „Räume“: Alle Räume stehen untereinander, jeder beginnt mit einem dunkelblauen Trenner, darunter graue Abschnitte nach Gerätetyp. Entitäten ohne Raum stehen unter „Ohne Raum“ am Ende. Zurück zeigt die Übersicht mit Assist, Räume und „Alle Geräte“ (steuerbare Entitäten nach Typ). Unter „Beim Start öffnen“ lässt sich ein Raum oder „Alle Geräte“ wählen.
- Es erscheinen nur die Entitäten, die in Home Assistant WS für andere Apps freigegeben sind, in deren Reihenfolge. Räume kommen aus den Bereichen in Home Assistant (dafür braucht der Token in Home Assistant WS Administratorrechte).
- **Assist:** Der erste Eintrag der Übersicht öffnet den Sprachassistenten. „Sprechen“ nimmt auf Pebble Time 2 und Round 2 das rohe Audio des Uhrenmikrofons auf (Microphone API, Firmware ab 4.44.3). Das Telefon erkennt die Pause nach der Frage und stoppt das Mikrofon, Select beendet die Aufnahme sofort, Zurück bricht ab. Die Aufnahme geht über die Spracherkennung des Plugins (`transcribe`), die Frage dann an den Assistenten (`ask_assistant`). Auf der Pebble Time (ohne Microphone API) läuft die Frage über das System-Diktat. Die Antwort erscheint groß, die erkannte Frage klein darüber; passt beides nicht auf einen Bildschirm, entfällt die Frage. Darunter stehen feste Fragen aus den Einstellungen („Assist-Vorschläge“, eine pro Zeile). Folgefragen innerhalb von fünf Minuten bleiben im selben Gespräch.
- **Shortcut:** In den Einstellungen der Uhr unter Quick Launch die App auf langes Drücken von Oben oder Unten legen. Dann startet die App direkt mit der Spracheingabe.
- **Klick** schaltet um, startet Skripte und Szenen oder drückt Tasten. Rollläden, Automationen und Schlösser fragen vorher nach.
- **Langer Klick** öffnet die Optionen: Ein/Aus, Helligkeit, Zieltemperatur und Modi, Alarmmodi, Rollläden (Öffnen, Schließen, Stopp, Position, Lamellen), Ventile, Schlösser, Medien (Play/Pause, Titel, Lautstärke), Ventilatoren, Luftbefeuchter, Saug- und Mähroboter, Zähler, Auswahllisten und Details.
- **Code:** Das Plugin verrät nicht, ob eine Alarmanlage oder ein Schloss einen Code will. Lehnt Home Assistant die Aktion ohne Code ab, fragt die Uhr ihn ab und danach jedes Mal vorher. Oben/Unten ändert die Ziffer, Select übernimmt sie, langes Select sendet, Zurück löscht die letzte Ziffer. Entriegeln und Unscharfschalten verlangen in Home Assistant WS den Schalter „Apps Can Unlock“.
- Zustände aktualisieren sich, wenn das Plugin neu abfragt (alle 30 bis 60 Sekunden) und sofort nach jeder Aktion.
- **Grenzen des Plugins:** Lovelace-Dashboards gibt es darüber nicht. Timer und Uhrzeit-Entitäten (z. B. Wecker) sind nur lesbar. Auswahllisten schalten mit „Nächste“ und „Vorherige Option“ weiter, weil das Plugin die Optionen nicht nennt.

## Installation auf der Uhr

1. Unter [Releases](https://github.com/mKenfenheuer/pebble-homeassistant/releases) die Datei `pebble-homeassistant.pbw` auf das Telefon laden.
2. Die Datei mit der Pebble-App öffnen (Teilen bzw. „Öffnen mit“ → Pebble). Die App installiert die Watchapp auf der verbundenen Uhr.
3. Alternativ mit dem SDK: `pebble install --phone <IP des Telefons>` bei aktivierter Entwicklerverbindung in der Pebble-App.

Jeder Push auf `main` baut die `.pbw` per GitHub Actions (Artifact). Ein Tag `v*` veröffentlicht sie als Release.

## Einrichtung

1. Core-Devices-Pebble-App ab 2.0 nutzen (davor unter Einstellungen → Plugins die Vorschau einschalten).
2. Home Assistant WS mit Plugin installieren. Das Plugin steckt bisher nur im Branch `plugins-poc` ([PR 96](https://github.com/skylord123/pebble-home-assistant-ws/pull/96)).
3. In Home Assistant WS Adresse und Token eintragen und unter „Shared with Other Apps“ die Entitäten freigeben. Für Assist „Share with Apps“ einschalten, für Schlösser und Alarmanlagen „Apps Can Unlock“.
4. Diese App installieren. Die Pebble-App fragt beim ersten Zugriff nach den Berechtigungen (Standort verlangt das Plugin von jeder App, die App bekommt keinen Standort; Aktionen; Entriegeln; Assistent; Mikrofon).
5. Optional in den Einstellungen dieser App unter „Beim Start öffnen“ einen Raum wählen.

## Build

```sh
uv tool install pebble-tool --python 3.13
pebble sdk install latest
pebble build
pebble install --emulator basalt
```
