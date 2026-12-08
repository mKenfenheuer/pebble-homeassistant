#!/bin/bash
# Assist by voice on watches with the microphone API (emery, gabbro): the emulator microphone plays
# tests/out/question.wav (a tone as "speech", then silence), the raw audio streams through
# PebbleKit JS to tools/mock_ha.py's Assist pipeline, whose VAD ends it and which answers.
#   python3 tools/mock_ha.py --port 8123 --log tests/out/service_calls.jsonl &
#   tests/emulator/voice.sh emery
set -u
P=$1
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
export BROWSER="$ROOT/tests/emulator/browser.sh" OUT="$ROOT/tests/out/$P-voice"
cd "$ROOT"
rm -rf "$OUT"; mkdir -p "$OUT"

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

press() {
  for b in "$@"; do pebble emu-button --emulator "$P" click "$b" >/dev/null 2>&1; sleep 0.5; done
}
shot() { local name=$1; shift; press "$@"; sleep ${WAIT:-1.5}; pebble screenshot --emulator "$P" --no-open "$OUT/$name.png" 2>&1 | tail -1; }

pebble install --emulator "$P" build/pebble-homeassistant.pbw 2>&1 | tail -1
sleep 4
CONFIG_SHOT="$OUT/00_settings_page.png" timeout 90 pebble emu-app-config --emulator "$P" >/dev/null 2>&1
sleep 4
shot 01_dashboards back
shot 02_assist_list up up up select
# "Sprechen": the microphone streams; the emulator microphone plays the question.
WAIT=0.8 shot 03_listening select
pebble emu-mic --emulator "$P" --file tests/out/question.wav >/dev/null 2>&1 &
MIC=$!
sleep 1.0
pebble screenshot --emulator "$P" --no-open "$OUT/04_listening_speech.png" 2>&1 | tail -1
wait $MIC
sleep 1.5
shot 05_answer
# Cancel with Back while listening: back in the Assist list.
WAIT=0.8 shot 06_listening_again back select
shot 07_cancelled back
# A second question with a long answer: the question is left out, the answer keeps the large font.
WAIT=0.5 shot 08_listening_long select
pebble emu-mic --emulator "$P" --file tests/out/question.wav >/dev/null 2>&1
sleep 2
shot 09_long_answer
shot 10_long_answer_scrolled down
shot 11_long_answer_end down
