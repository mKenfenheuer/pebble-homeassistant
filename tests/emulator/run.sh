#!/bin/bash
# UI walk-through in the Pebble emulator with screenshots. Home Assistant comes from the plugin
# double (tests/plugin-double), installed as a plugin pbw with the UUID of the Home Assistant WS
# plugin, so the app talks to it through the emulator's real Pebble.subscribeToSource and
# Pebble.invokeAction. The double logs every action as "HA-DOUBLE" in the pkjs log.
#   pebble build && tests/emulator/run.sh emery
# Screenshots go to tests/out/<platform>/, the log to tests/out/<platform>/pkjs.log.
set -u
P=$1
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export BROWSER="$ROOT/tests/emulator/browser.sh" OUT="$ROOT/tests/out/$P"
cd "$ROOT"
rm -rf "$OUT"; mkdir -p "$OUT"

press() {
  for b in "$@"; do
    if [[ $b == long:* ]]; then pebble emu-button --emulator "$P" --duration 900 click "${b#long:}" >/dev/null 2>&1
    else pebble emu-button --emulator "$P" click "$b" >/dev/null 2>&1; fi
    sleep 0.5
  done
}
shot() { local name=$1; shift; press "$@"; sleep ${WAIT:-1.3}; pebble screenshot --emulator "$P" --no-open "$OUT/$name.png" 2>&1 | tail -1; }
pin() { for d in "$@"; do for ((i = 0; i < d; i++)); do press up; done; press select; done; }
config() {
  START_LABEL="$1" CONFIG_SHOT="$OUT/$2" timeout 90 pebble emu-app-config --emulator "$P" >/dev/null 2>&1
  sleep 3
}
launch() { pebble install --emulator "$P" build/pebble-homeassistant.pbw 2>&1 | tail -1; sleep 6; }

# The double starts from the fixtures: a fresh install drops what earlier runs switched.
node tests/plugin-double/make.js >/dev/null
(cd tests/out/plugin-double && pebble build >/dev/null 2>&1) || { echo "plugin double build failed"; exit 1; }
pebble install --emulator "$P" tests/out/plugin-double/build/plugin-double.pbw 2>&1 | tail -1
pebble logs --emulator "$P" > "$OUT/pkjs.log" 2>&1 &
LOGS=$!
trap 'kill $LOGS 2>/dev/null' EXIT

# Start: the rooms, then the overview. The settings page needs the app running.
launch
config "Räume (oben)" 00_settings_default.png
launch
shot 01_rooms
shot 02_rooms_scrolled down down down down
shot 03_overview back
shot 04_all_devices down select
shot 05_all_devices_scrolled down down down
press back

# Start room "Flur": alarm panel with code (asked for once Home Assistant refuses), then the lock.
config "Flur" 06_settings_flur.png
launch
shot 07_start_flur
shot 08_alarm_options long:select
shot 09_alarm_confirm down down down select
shot 10_alarm_code up
pin 1 2 3 4
shot 11_alarm_code_entered
WAIT=2.5 shot 12_alarm_disarmed long:select
shot 13_lock_confirm down select
shot 14_lock_code up
pin 1 2 3 4
WAIT=2.5 shot 15_lock_unlocked long:select

# Start room "Wohnzimmer": blind position, thermostat, volume.
config "Wohnzimmer" 16_settings_wohnzimmer.png
launch
shot 17_start_wohnzimmer
shot 18_cover_options long:select
shot 19_cover_position down down down down select
shot 20_cover_position_up up up up
WAIT=2.5 shot 21_cover_after select
shot 22_climate_options down down down long:select
shot 23_climate_adjust select
shot 24_climate_adjust_down down down
WAIT=2.5 shot 25_climate_after select
shot 26_details long:select down down down down select
press back

# Assist: phrases through ask_assistant, then the microphone (emery, gabbro) through transcribe.
shot 27_overview back
shot 28_assist_list up up up select
WAIT=2.5 shot 29_answer_weather down select
press back
if [ "$P" != basalt ]; then
  python3 - "$ROOT/tests/out/question.wav" <<'PY'
import math, struct, sys, wave
rate = 16000
pcm = [0] * int(0.4 * rate)
pcm += [int(9000 * math.sin(2 * math.pi * 440 * n / rate)) for n in range(int(1.2 * rate))]
pcm += [0] * int(2.5 * rate)
with wave.open(sys.argv[1], "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(rate)
    w.writeframes(struct.pack("<%dh" % len(pcm), *pcm))
PY
  WAIT=0.8 shot 30_listening up up select
  pebble emu-mic --emulator "$P" --file tests/out/question.wav >/dev/null 2>&1
  WAIT=3 shot 31_voice_answer
  WAIT=0.8 shot 32_listening_again back select
  pebble emu-mic --emulator "$P" --file tests/out/question.wav >/dev/null 2>&1
  WAIT=3 shot 33_long_answer
  shot 34_long_answer_scrolled down
fi
sleep 1
grep -o 'HA-DOUBLE .*' "$OUT/pkjs.log" > "$OUT/actions.txt"
cat "$OUT/actions.txt"
