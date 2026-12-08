# Home Assistant für Pebble

Watchapp für Pebble Time (`basalt`), Pebble Time 2 (`emery`) und Pebble Round 2 (`gabbro`). Sie zeigt die Lovelace-Dashboards von Home Assistant als Menüs und steuert Geräte.

## Aufbau

- `src/c/`: Watchapp in C. Generische Listenfenster (Dashboards → Ansichten → Einträge → Optionen), Bestätigungsdialog, Wert-Dialog (+/−), Detailansicht, Toast.
- `src/pkjs/`: PebbleKit JS auf dem Telefon. Verbindet sich per WebSocket mit Home Assistant, liest `lovelace/config`, formatiert Zustände auf Deutsch und ruft Dienste auf.
- `tools/mock_ha.py`: Mock-Home-Assistant für Emulator-Tests. Protokolliert Dienstaufrufe, statt Geräte zu schalten.
- `tests/`: Node-Tests (`node --test tests/unit/*.test.js`) und Emulator-Durchlauf mit Screenshots (`tests/emulator/run.sh <plattform> config`, Dashboard-Liste, Start-Ansicht, Code und Uhrzeit: `tests/emulator/flat.sh <plattform>`). Assist: `tests/emulator/assist.sh <plattform>`, per Mikrofon: `tests/emulator/voice.sh emery|gabbro` (spielt per `pebble emu-mic` einen Testton ein). Der Mock akzeptiert den Code 1234 und beantwortet Fragen zu Wetter und Licht.

## Bedienung

- Die App startet im Standard-Dashboard von Home Assistant (Benutzer- vor Systemeinstellung). In den App-Einstellungen lässt sich unter „Beim Start öffnen“ ein anderes Dashboard oder eine bestimmte Ansicht wählen.
- Ein Dashboard ist eine Liste: Alle Ansichten stehen untereinander, jede beginnt mit einem dunkelblauen Trenner, die Abschnitte darunter haben graue Überschriften. Zurück zeigt alle Dashboards.
- Ohne gespeichertes Standard-Dashboard zeigt „Alle Geräte“ die steuerbaren Entitäten nach Typ.
- **Assist:** Der erste Eintrag der Dashboard-Liste öffnet den Sprachassistenten. „Sprechen“ nimmt auf Pebble Time 2 und Round 2 das rohe Audio des Uhrenmikrofons auf (Microphone API, Firmware ab 4.44.3) und streamt es über das Telefon an die bevorzugte Assist-Pipeline von Home Assistant (`assist_pipeline/run`, Spracherkennung und Gesprächsagent). Home Assistant erkennt das Ende der Frage selbst, Select beendet die Aufnahme sofort, Zurück bricht ab. Auf der Pebble Time (ohne Microphone API) läuft die Frage über das System-Diktat. Die Antwort erscheint groß, die erkannte Frage klein darüber; passt beides nicht auf einen Bildschirm, entfällt die Frage. Beim ersten Mal fragt die Pebble-App auf dem Telefon nach der Mikrofon-Berechtigung. Darunter stehen feste Fragen aus den Einstellungen („Assist-Vorschläge“, eine pro Zeile). Folgefragen innerhalb von fünf Minuten bleiben im selben Gespräch.
- **Shortcut:** In den Einstellungen der Uhr unter Quick Launch die App auf langes Drücken von Oben oder Unten legen. Dann startet die App direkt mit der Spracheingabe.
- **Klick** führt die Tap-Aktion des Dashboards aus (Umschalten, Skript, Button). Verlangt das Dashboard eine Bestätigung, fragt die Uhr nach.
- **Langer Klick** öffnet die Optionen: Ein/Aus, Helligkeit, Zieltemperatur und Profile, Alarmmodi, Rollläden (Öffnen, Schließen, Stopp, Position, Lamellen), Ventile, Schlösser, Medien (Play/Pause, Titel, Lautstärke), Ventilatoren, Luftbefeuchter, Saug- und Mähroboter, Timer, Zähler, Uhrzeiten (z. B. Wecker), Auswahllisten und Details.
- **Code:** Alarmanlagen und Schlösser mit Code fragen ihn auf der Uhr ab. Oben/Unten ändert die Ziffer, Select übernimmt sie, langes Select sendet, Zurück löscht die letzte Ziffer.
- Zustände aktualisieren sich live über `state_changed`-Events, solange ein Dashboard offen ist.

## Installation auf der Uhr

1. Unter [Releases](https://github.com/mKenfenheuer/pebble-homeassistant/releases) die Datei `pebble-homeassistant.pbw` auf das Telefon laden.
2. Die Datei mit der Pebble-App öffnen (Teilen bzw. „Öffnen mit“ → Pebble). Die App installiert die Watchapp auf der verbundenen Uhr.
3. Alternativ mit dem SDK: `pebble install --phone <IP des Telefons>` bei aktivierter Entwicklerverbindung in der Pebble-App.

Jeder Push auf `main` baut die `.pbw` per GitHub Actions (Artifact). Ein Tag `v*` veröffentlicht sie als Release.

## Einrichtung

1. In Home Assistant unter Profil → Sicherheit einen Long-Lived Access Token erstellen.
2. In der Pebble-App auf dem Telefon die Einstellungen der Watchapp öffnen, Adresse und Token eintragen.
3. Optional unter „Beim Start öffnen“ ein anderes Dashboard oder eine Ansicht wählen. Ohne Auswahl startet die App im Standard-Dashboard von Home Assistant. Die Liste erscheint, sobald die App einmal verbunden war.

## Build

```sh
uv tool install pebble-tool --python 3.13
pebble sdk install latest
pebble build
pebble install --emulator basalt
```
