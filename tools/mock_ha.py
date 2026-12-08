"""Mock Home Assistant WebSocket API for emulator tests.

Serves the dashboard and state fixtures from tests/fixtures and records every
service call in a JSON lines log instead of touching real devices.

    python3 tools/mock_ha.py --port 8123 --log tests/out/service_calls.jsonl
"""
import argparse
import asyncio
import json
import pathlib
import struct
import time
import wave

import websockets

ROOT = pathlib.Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures"
TOKEN = "test-token"
ALARM_CODE = "1234"  # code of the mock alarm panel and locks with a code_format
# What the mock speech-to-text "hears" in spoken audio, one after the other.
STT_TEXTS = ["Wie ist das Wetter?", "Was ist heute zu Hause los?"]


def load(name):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


class MockHA:
    def __init__(self, log_path):
        self.states = {s["entity_id"]: s for s in load("states.json")}
        self.config = load("dashboard.json")
        self.log_path = pathlib.Path(log_path)
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        self.clients = set()
        self.runs = {}  # websocket -> running Assist pipeline
        self.spoken = 0

    def apply(self, domain, service, data, target):
        """Simulate the effect of a few services so the watch sees state changes."""
        ids = target.get("entity_id") or data.get("entity_id") or []
        if isinstance(ids, str):
            ids = [ids]
        changed = []
        for eid in ids:
            st = self.states.get(eid)
            if not st:
                continue
            new = json.loads(json.dumps(st))
            if service == "toggle":
                new["state"] = "off" if st["state"] == "on" else "on"
            elif service == "turn_on":
                new["state"] = "on"
                if "brightness_pct" in data:
                    new["attributes"]["brightness"] = round(data["brightness_pct"] * 2.55)
            elif service == "turn_off":
                new["state"] = "off"
            elif service == "set_temperature":
                new["attributes"]["temperature"] = data.get("temperature")
            elif service == "select_option":
                new["state"] = data.get("option")
            elif service.startswith("alarm_arm_"):
                new["state"] = "armed_" + service[len("alarm_arm_"):]
            elif service == "alarm_disarm":
                new["state"] = "disarmed"
            elif service == "open_cover":
                new["state"] = "open"
                new["attributes"]["current_position"] = 100
            elif service == "close_cover":
                new["state"] = "closed"
                new["attributes"]["current_position"] = 0
            elif service == "set_cover_position":
                new["attributes"]["current_position"] = data.get("position")
                new["state"] = "closed" if data.get("position") == 0 else "open"
            elif service == "unlock":
                new["state"] = "unlocked"
            elif service == "lock":
                new["state"] = "locked"
            elif service == "volume_set":
                new["attributes"]["volume_level"] = data.get("volume_level")
            elif service == "media_play_pause":
                new["state"] = "paused" if st["state"] == "playing" else "playing"
            elif service == "set_value" and domain == "time":
                new["state"] = data.get("time")
            else:
                continue
            self.states[eid] = new
            changed.append((eid, st, new))
        return changed

    def answer(self, question):
        """Canned Assist answers for a few questions, from the fixture states."""
        q = question.lower()
        if "wetter" in q:
            w = self.states["weather.home"]["attributes"]
            return "Draußen ist es bewölkt bei %s °C und %s %% Luftfeuchte." % (
                str(w["temperature"]).replace(".", ","), w["humidity"])
        if "zu hause" in q:
            return ("Heute ist einiges los: Die Waschmaschine ist seit 20 Minuten fertig, im Wohnzimmer "
                    "sind 22,5 °C, der Akku des Autos steht bei 64 % und lädt bis 18 Uhr. Das Aquarium "
                    "hat 25 °C. Im Garten ist der Rasensprenger für 19 Uhr geplant, und die Alarmanlage "
                    "ist unscharf. Morgen früh soll es regnen.")
        if "licht" in q:
            on = [s["attributes"].get("friendly_name", e) for e, s in self.states.items()
                  if e.startswith("light.") and s["state"] == "on"]
            return "An sind: " + ", ".join(on) + "." if on else "Alle Lichter sind aus."
        return "Das habe ich nicht verstanden: " + question

    def wrong_code(self, domain, service, entry):
        """Like Home Assistant: a panel with code_format rejects a disarm without the right code."""
        if domain not in ("alarm_control_panel", "lock"):
            return False
        ids = entry["target"].get("entity_id") or []
        ids = [ids] if isinstance(ids, str) else ids
        for eid in ids:
            attrs = self.states.get(eid, {}).get("attributes", {})
            if not attrs.get("code_format"):
                continue
            needs = domain == "lock" or service.endswith("disarm") or attrs.get("code_arm_required", True)
            if needs and entry["service_data"].get("code") != ALARM_CODE:
                return True
        return False

    async def pipeline_event(self, ws, etype, data):
        run = self.runs[ws]
        await ws.send(json.dumps({"id": run["id"], "type": "event", "event": {"type": etype, "data": data}}))

    async def audio(self, ws, raw):
        """Binary STT audio like Home Assistant's: handler id byte, then 16 kHz 16 bit mono PCM; the
        id byte alone ends the audio. A simple energy VAD ends the speech after 0.6 s of silence."""
        run = self.runs.get(ws)
        if not run or run["ended"] or raw[0] != run["handler"]:
            return
        pcm = raw[1:]
        if pcm:
            run["pcm"] += pcm
            n = len(pcm) // 2
            samples = struct.unpack("<%dh" % n, pcm[:n * 2])
            rms = (sum(x * x for x in samples) / max(n, 1)) ** 0.5
            if rms > 500:
                if not run["speech"]:
                    await self.pipeline_event(ws, "stt-vad-start", {"timestamp": 0})
                run["speech"] += n
                run["silence"] = 0
            elif run["speech"]:
                run["silence"] += n
            if run["speech"] > 16000 * 0.3 and run["silence"] > 16000 * 0.6:
                await self.pipeline_event(ws, "stt-vad-end", {"timestamp": 0})
                await self.finish_run(ws)
            return
        await self.finish_run(ws)

    async def finish_run(self, ws):
        run = self.runs[ws]
        if run["ended"]:
            return
        run["ended"] = True
        pcm = bytes(run["pcm"])
        out = self.log_path.parent / "assist_audio.wav"
        with wave.open(str(out), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(pcm)
        # Mock speech-to-text: speech becomes the configured question, silence nothing.
        text = ""
        if run["speech"]:
            text = STT_TEXTS[self.spoken % len(STT_TEXTS)]
            self.spoken += 1
        with self.log_path.open("a", encoding="utf-8") as f:
            f.write(json.dumps({"time": time.time(), "domain": "assist_pipeline", "service": "run",
                                "service_data": dict(run["msg"], audio_bytes=len(pcm), speech_samples=run["speech"],
                                                     stt_text=text, conversation_id=run["conversation_id"]),
                                "target": {}}, ensure_ascii=False) + "\n")
        if not text:
            await self.pipeline_event(ws, "error", {"code": "stt-no-text-recognized", "message": "No text recognized"})
            await self.pipeline_event(ws, "run-end", None)
            return
        await self.pipeline_event(ws, "stt-end", {"stt_output": {"text": text}})
        await self.pipeline_event(ws, "intent-start", {"engine": "conversation.home_assistant", "language": "de",
                                                       "intent_input": text})
        await self.pipeline_event(ws, "intent-end", {"processed_locally": True, "intent_output": {
            "conversation_id": "mock-conversation", "continue_conversation": False,
            "response": {"response_type": "query_answer", "language": "de",
                         "speech": {"plain": {"speech": self.answer(text), "extra_data": None}}}}})
        await self.pipeline_event(ws, "run-end", None)

    async def handler(self, ws):
        self.clients.add(ws)
        subs = {}
        try:
            await ws.send(json.dumps({"type": "auth_required", "ha_version": "2026.12.0"}))
            auth = json.loads(await ws.recv())
            if auth.get("access_token") != TOKEN:
                await ws.send(json.dumps({"type": "auth_invalid", "message": "Invalid access token"}))
                return
            await ws.send(json.dumps({"type": "auth_ok", "ha_version": "2026.12.0"}))
            async for raw in ws:
                if isinstance(raw, bytes):
                    await self.audio(ws, raw)
                    continue
                msg = json.loads(raw)
                mid = msg.get("id")
                t = msg.get("type")

                async def result(res=None, ok=True, err=None):
                    payload = {"id": mid, "type": "result", "success": ok, "result": res}
                    if err:
                        payload["error"] = err
                    await ws.send(json.dumps(payload))

                if t == "get_states":
                    await result(list(self.states.values()))
                elif t == "frontend/get_user_data":
                    await result({"value": None})
                elif t == "frontend/get_system_data":
                    await result({"value": {"default_panel": "dashboard-zuhause"}})
                elif t == "assist_pipeline/pipeline/list":
                    await result({"pipelines": [{"id": "p1", "name": "Mock", "language": "de",
                                                 "conversation_engine": "conversation.home_assistant"}],
                                  "preferred_pipeline": "p1"})
                elif t == "conversation/process":
                    question = msg.get("text", "")
                    with self.log_path.open("a", encoding="utf-8") as f:
                        f.write(json.dumps({"time": time.time(), "domain": "conversation", "service": "process",
                                            "service_data": {k: msg.get(k) for k in ("text", "language", "agent_id", "conversation_id")},
                                            "target": {}}, ensure_ascii=False) + "\n")
                    await result({"conversation_id": "mock-conversation", "continue_conversation": False,
                                  "response": {"response_type": "query_answer", "language": "de",
                                               "speech": {"plain": {"speech": self.answer(question), "extra_data": None}}}})
                elif t == "assist_pipeline/run":
                    await result()
                    self.runs[ws] = {"id": mid, "handler": 1, "pcm": bytearray(), "speech": 0, "silence": 0,
                                     "vad_end": False, "ended": False, "conversation_id": msg.get("conversation_id"),
                                     "msg": {k: msg.get(k) for k in ("start_stage", "end_stage", "input", "pipeline")}}
                    await self.pipeline_event(ws, "run-start", {"pipeline": msg.get("pipeline"), "language": "de",
                                                                "runner_data": {"stt_binary_handler_id": 1, "timeout": 300}})
                    await self.pipeline_event(ws, "stt-start", {"engine": "stt.mock", "metadata": {"sample_rate": 16000}})
                elif t == "lovelace/dashboards/list":
                    await result([
                        {"id": "dashboard_zuhause", "url_path": "dashboard-zuhause", "title": "Zuhause", "mode": "storage"},
                        {"id": "map", "url_path": "map", "title": "Karte", "mode": "storage"},
                    ])
                elif t == "lovelace/config":
                    path = msg.get("url_path")
                    if path == "dashboard-zuhause":
                        await result(self.config)
                    elif path == "map":
                        await result({"strategy": {"type": "map"}})
                    else:
                        await result(ok=False, err={"code": "config_not_found", "message": "No config found."})
                elif t == "subscribe_events":
                    subs[mid] = msg.get("event_type")
                    await result()
                elif t == "unsubscribe_events":
                    subs.pop(msg.get("subscription"), None)
                    await result()
                elif t == "render_template":
                    await result()
                    text = msg["template"]
                    if "Hauptsteckdose" in text:
                        sw = self.states["switch.gosund_sp1_03_gosund_sp1_03_relay"]["state"]
                        text = "Hauptsteckdose ist %s. Die Aquarientechnik hat möglicherweise keinen Strom." % (
                            "nicht erreichbar" if sw == "unavailable" else "aus")
                    await ws.send(json.dumps({"id": mid, "type": "event", "event": {"result": text, "listeners": {}}}))
                elif t == "call_service":
                    entry = {"time": time.time(), "domain": msg["domain"], "service": msg["service"],
                             "service_data": msg.get("service_data", {}), "target": msg.get("target", {})}
                    with self.log_path.open("a", encoding="utf-8") as f:
                        f.write(json.dumps(entry, ensure_ascii=False) + "\n")
                    if self.wrong_code(msg["domain"], msg["service"], entry):
                        await result(ok=False, err={"code": "home_assistant_error", "message": "Falscher Code"})
                        continue
                    await result({"context": {"id": "mock"}})
                    for eid, old, new in self.apply(msg["domain"], msg["service"], entry["service_data"], entry["target"]):
                        for sid, etype in subs.items():
                            if etype in (None, "state_changed"):
                                await ws.send(json.dumps({"id": sid, "type": "event", "event": {
                                    "event_type": "state_changed",
                                    "data": {"entity_id": eid, "old_state": old, "new_state": new}}}))
                else:
                    await result(ok=False, err={"code": "unknown_command", "message": "Unknown command."})
        except websockets.ConnectionClosed:
            pass
        finally:
            self.clients.discard(ws)


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8123)
    ap.add_argument("--log", default=str(ROOT / "tests" / "out" / "service_calls.jsonl"))
    args = ap.parse_args()
    ha = MockHA(args.log)
    async with websockets.serve(ha.handler, "127.0.0.1", args.port, process_request=None):
        print("mock HA listening on ws://127.0.0.1:%d/api/websocket" % args.port, flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
