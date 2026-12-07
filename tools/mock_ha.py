"""Mock Home Assistant WebSocket API for emulator tests.

Serves the dashboard and state fixtures from tests/fixtures and records every
service call in a JSON lines log instead of touching real devices.

    python3 tools/mock_ha.py --port 8123 --log tests/out/service_calls.jsonl
"""
import argparse
import asyncio
import json
import pathlib
import time

import websockets

ROOT = pathlib.Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures"
TOKEN = "test-token"


def load(name):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


class MockHA:
    def __init__(self, log_path):
        self.states = {s["entity_id"]: s for s in load("states.json")}
        self.config = load("dashboard-zuhause.json")
        self.log_path = pathlib.Path(log_path)
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        self.clients = set()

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
            else:
                continue
            self.states[eid] = new
            changed.append((eid, st, new))
        return changed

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
