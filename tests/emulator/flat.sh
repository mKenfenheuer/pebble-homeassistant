#!/bin/bash
# Flat dashboard list, start view, cover position, PIN entry for lock and alarm panel, time setting.
# Needs a configured emulator (tests/emulator/run.sh <platform> config) and tools/mock_ha.py (code 1234).
set -u
P=$1
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export BROWSER="$ROOT/tests/emulator/browser.sh" OUT="$ROOT/tests/out/$P-flat"
cd "$ROOT"
rm -rf "$OUT"; mkdir -p "$OUT"

press() {
  for b in "$@"; do
    if [[ $b == long:* ]]; then pebble emu-button --emulator "$P" --duration 900 click "${b#long:}" >/dev/null 2>&1
    else pebble emu-button --emulator "$P" click "$b" >/dev/null 2>&1; fi
    sleep 0.5
  done
}
shot() { local name=$1; shift; press "$@"; sleep 1.3; pebble screenshot --emulator "$P" --no-open "$OUT/$name.png" 2>&1 | tail -1; }
pin() { for d in "$@"; do for ((i = 0; i < d; i++)); do press up; done; press select; done; }
config() {
  START_LABEL="$1" CONFIG_SHOT="$OUT/$2" timeout 90 pebble emu-app-config --emulator "$P" >/dev/null 2>&1
  sleep 4
}
launch() { pebble install --emulator "$P" build/pebble-homeassistant.pbw 2>&1 | tail -1; sleep 6; }

launch
shot 01_default_dashboard
shot 02_scrolled down down down down down down
shot 03_dashboards back
config "Technik" 04_settings_page.png
launch
shot 05_start_view_technik
shot 06_cover_options long:select
shot 07_cover_position down down down down select
shot 08_cover_position_up up up up
shot 09_after_position select
shot 10_lock_pin down down select
pin 1 2 3
shot 11_lock_pin_entered
pin 4
shot 12_lock_after_code long:select
shot 13_wecker_options down long:select
shot 14_wecker_time select
shot 15_wecker_time_up up up up up up up
shot 16_after_time select
shot 17_dashboard_top back select
shot 18_alarm_options down down down down down long:select
shot 19_alarm_pin down down down select
pin 1 2 3 4
shot 20_alarm_after_code long:select
config "Standard-Dashboard aus Home Assistant" 21_settings_reset.png
