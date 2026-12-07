#!/bin/bash
# Start dashboard/view: picks "Klima & Energie" in the settings, relaunches the app and checks
# that it opens that view directly and that Back leads to the view list and the dashboard list.
# Needs a configured emulator (tests/emulator/run.sh <platform> config) and tools/mock_ha.py.
set -u
P=$1
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export BROWSER="$ROOT/tests/emulator/browser.sh" OUT="$ROOT/tests/out/$P-start"
cd "$ROOT"
rm -rf "$OUT"; mkdir -p "$OUT"

shot() {
  local name=$1; shift
  for b in "$@"; do pebble emu-button --emulator "$P" click "$b" >/dev/null 2>&1; sleep 0.6; done
  sleep 1.5
  pebble screenshot --emulator "$P" --no-open "$OUT/$name.png" 2>&1 | tail -1
}
config() { # config <label> <screenshot>
  START_LABEL="$1" CONFIG_SHOT="$OUT/$2" timeout 90 pebble emu-app-config --emulator "$P" >/dev/null 2>&1
  sleep 4
}

pebble install --emulator "$P" build/pebble-homeassistant.pbw 2>&1 | tail -1
sleep 4
config "Klima & Energie" 00_settings_page.png
shot 01_after_settings
pebble install --emulator "$P" build/pebble-homeassistant.pbw 2>&1 | tail -1
sleep 3
shot 02_cold_start
shot 03_back_views back
shot 04_back_dashboards back
config "Dashboard-Liste (Standard)" 05_settings_reset.png
pebble install --emulator "$P" build/pebble-homeassistant.pbw 2>&1 | tail -1
sleep 3
shot 06_default_start
