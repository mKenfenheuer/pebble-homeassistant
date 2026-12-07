# Home Assistant für Pebble

Watchapp für Pebble Time (`basalt`), Pebble Time 2 (`emery`) und Pebble Round 2 (`gabbro`). Sie zeigt die Lovelace-Dashboards von Home Assistant als Menüs und steuert Geräte.

## Aufbau

- `src/c/`: Watchapp in C. Generische Listenfenster (Dashboards → Ansichten → Einträge → Optionen), Bestätigungsdialog, Wert-Dialog (+/−), Detailansicht, Toast.
- `src/pkjs/`: PebbleKit JS auf dem Telefon. Verbindet sich per WebSocket mit Home Assistant, liest `lovelace/config`, formatiert Zustände auf Deutsch und ruft Dienste auf.
- `tools/mock_ha.py`: Mock-Home-Assistant für Emulator-Tests. Protokolliert Dienstaufrufe, statt Geräte zu schalten.
- `tests/`: Node-Tests (`node --test tests/unit/*.test.js`) und Emulator-Skripte.

## Bedienung

- **Klick** führt die Tap-Aktion des Dashboards aus (Umschalten, Skript, Button). Verlangt das Dashboard eine Bestätigung, fragt die Uhr nach.
- **Langer Klick** öffnet die Optionen: Ein/Aus, Helligkeit, Zieltemperatur, Alarmmodi, Saugroboter-Befehle, Auswahllisten und Details.
- Zustände aktualisieren sich live über `state_changed`-Events, solange eine Ansicht offen ist.

## Einrichtung

1. In Home Assistant unter Profil → Sicherheit einen Long-Lived Access Token erstellen.
2. In der Pebble-App auf dem Telefon die Einstellungen der Watchapp öffnen, Adresse und Token eintragen.

## Build

```sh
uv tool install pebble-tool --python 3.13
pebble sdk install latest
pebble build
pebble install --emulator basalt
```
