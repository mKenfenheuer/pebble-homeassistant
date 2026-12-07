#!/bin/bash
# UI walk-through in the Pebble emulator against tools/mock_ha.py, with screenshots.
#   python3 tools/mock_ha.py --port 8123 --log tests/out/service_calls.jsonl &
#   tests/emulator/run.sh basalt config     # "config" fills the settings page first
# Screenshots go to tests/out/<platform>/, service calls to tests/out/service_calls.jsonl.
set -u
P=$1
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export BROWSER="$ROOT/tests/emulator/browser.sh" OUT="$ROOT/tests/out/$P"
cd "$ROOT"
rm -rf "$OUT"; mkdir -p "$OUT"

shot() { # shot <name> [button ...]; button: up/down/select/back, long:<button> holds it
  local name=$1; shift
  for b in "$@"; do
    if [[ $b == long:* ]]; then pebble emu-button --emulator "$P" --duration 900 click "${b#long:}" >/dev/null 2>&1
    else pebble emu-button --emulator "$P" click "$b" >/dev/null 2>&1; fi
    sleep 0.6
  done
  sleep 1.2
  pebble screenshot --emulator "$P" --no-open "$OUT/$name.png" 2>&1 | tail -1
}

pebble install --emulator "$P" build/pebble-homeassistant.pbw 2>&1 | tail -1
if [ "${2:-}" = config ]; then
  CONFIG_SHOT="$OUT/00_settings_page.png" timeout 90 pebble emu-app-config --emulator "$P" >/dev/null 2>&1
fi
sleep 4
shot 01_dashboards
shot 02_views select
shot 03_view select
shot 04_urlaub down down down down down down
shot 05_confirm select
shot 06_toggled up
shot 07_alarm_options up long:select
shot 08_back back
shot 09_klima back down select down down down down down
shot 10_climate_options long:select
shot 11_adjust select
shot 12_adjust_up up up
shot 13_after_set select
shot 14_details long:select down down down down select
shot 15_details_scrolled down down
