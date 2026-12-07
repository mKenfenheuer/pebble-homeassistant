#!/bin/bash
# Assist: entry in the dashboard list, dictation, saved phrases with answers from tools/mock_ha.py.
# The emulator has no microphone, so the dictation step only shows how the watch reacts.
set -u
P=$1
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export BROWSER="$ROOT/tests/emulator/browser.sh" OUT="$ROOT/tests/out/$P-assist"
cd "$ROOT"
rm -rf "$OUT"; mkdir -p "$OUT"

press() {
  for b in "$@"; do
    if [[ $b == long:* ]]; then pebble emu-button --emulator "$P" --duration 900 click "${b#long:}" >/dev/null 2>&1
    else pebble emu-button --emulator "$P" click "$b" >/dev/null 2>&1; fi
    sleep 0.5
  done
}
shot() { local name=$1; shift; press "$@"; sleep 1.5; pebble screenshot --emulator "$P" --no-open "$OUT/$name.png" 2>&1 | tail -1; }

pebble install --emulator "$P" build/pebble-homeassistant.pbw 2>&1 | tail -1
sleep 4
CONFIG_SHOT="$OUT/00_settings_page.png" timeout 90 pebble emu-app-config --emulator "$P" >/dev/null 2>&1
sleep 4
shot 01_dashboards back
shot 02_assist_list up up up select
shot 03_dictation select
shot 04_back_to_list back
shot 05_phrase_weather down select
sleep 2
shot 06_answer_weather
shot 07_phrase_lights back down select
