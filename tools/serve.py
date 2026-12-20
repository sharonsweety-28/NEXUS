"""Static file server for the simulator, plus a tiny crash relay.

- Tells the browser not to cache, so edits show up on reload.
- Listens on the whole local network so a phone on the same Wi-Fi can open the user app.
- /api/incidents lets the control room and the phone app share crash reports:
    POST {lat, lon, road, source, client}  -> stores it with a new id
    GET  ?since=N                          -> incidents with id > N
- /api/community is the real community between phones (team members on the same Wi-Fi):
    POST /api/community/sync  {me: {id, name, skills, vehicle, lat, lon, road, status}, since}
         -> {members: [people seen in the last 45 s], events: [new events for me]}
    POST /api/community/event {type, from, to, request, text, problem, lat, lon, road}
         type: help | coming | cantcome | msg | resolved | cancel
         A help event carries the sender's "my people" (circle). Each phone shows a help request
         only if it is near the person (2 km) or the two have added each other (see js/people.js).
         A msg with "to" is private to the two people; everything else goes to every member.
"""
import http.server
import json
import os
import socket
import sys
import threading
import time
from urllib.parse import parse_qs, urlparse

os.chdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

incidents = []
lock = threading.Lock()
members = {}  # id -> latest presence
events = []  # community events, newest last
EVENT_TYPES = {"help", "coming", "cantcome", "msg", "resolved", "cancel"}


def clip(v, n):
    return str(v if v is not None else "")[:n]


def num(v):
    try:
        x = float(v)
        return x if -180 <= x <= 180 else None
    except (TypeError, ValueError):
        return None


def visible(e, who):
    return not e["to"] or e["to"] == who or e["from"] == who


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def send_json(self, data, status=200):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        length = min(int(self.headers.get("Content-Length", 0)), 10_000)
        return json.loads(self.rfile.read(length) or b"{}")

    def community(self, path):
        try:
            data = self.read_json()
        except (ValueError, TypeError):
            self.send_json({"error": "bad json"}, 400)
            return
        now = time.time()
        if path == "/api/community/sync":
            m = data.get("me") or {}
            pid = clip(m.get("id"), 40)
            if not pid:
                self.send_json({"error": "no id"}, 400)
                return
            since = int(data.get("since") or 0)
            with lock:
                members[pid] = {
                    "id": pid, "name": clip(m.get("name"), 30) or "Someone",
                    "skills": [clip(x, 20) for x in (m.get("skills") or [])][:6],
                    "vehicle": clip(m.get("vehicle"), 12), "status": clip(m.get("status"), 20),
                    "lat": num(m.get("lat")), "lon": num(m.get("lon")), "road": clip(m.get("road"), 80),
                    "circle": [clip(x, 40) for x in (m.get("circle") or [])][:30],
                    "seen": now,
                }
                for k in [k for k, v in members.items() if now - v["seen"] > 600]:
                    del members[k]
                live = [v for v in members.values() if now - v["seen"] < 45]
                new = [e for e in events if e["id"] > since and visible(e, pid)]
                last = events[-1]["id"] if events else 0
            self.send_json({"members": live, "events": new, "last": last, "now": now})
            return
        if path == "/api/community/event":
            t = clip(data.get("type"), 12)
            if t not in EVENT_TYPES or not clip(data.get("from"), 40):
                self.send_json({"error": "bad event"}, 400)
                return
            e = {
                "type": t, "from": clip(data.get("from"), 40), "fromName": clip(data.get("fromName"), 30),
                "to": clip(data.get("to"), 40), "request": clip(data.get("request"), 40),
                "text": clip(data.get("text"), 300), "problem": clip(data.get("problem"), 20),
                "lat": num(data.get("lat")), "lon": num(data.get("lon")), "road": clip(data.get("road"), 80),
                "shop": clip(data.get("shop"), 120), "time": now, "all": bool(data.get("all")),
                "circle": [clip(x, 40) for x in (data.get("circle") or [])][:30],
            }
            with lock:
                e["id"] = (events[-1]["id"] if events else 0) + 1
                events.append(e)
                del events[:-400]
            self.send_json(e, 201)
            return
        self.send_json({"error": "not found"}, 404)

    def do_GET(self):
        url = urlparse(self.path)
        if url.path in ("/", "/index.html"):  # the prototype is the user app only
            self.send_response(302); self.send_header("Location", "/user.html"); self.end_headers()
            return
        if url.path == "/api/incidents":
            since = int(parse_qs(url.query).get("since", ["0"])[0] or 0)
            with lock:
                self.send_json([i for i in incidents if i["id"] > since])
            return
        super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path.startswith("/api/community/"):
            self.community(path)
            return
        if path != "/api/incidents":
            self.send_json({"error": "not found"}, 404)
            return
        try:
            length = min(int(self.headers.get("Content-Length", 0)), 10_000)
            data = json.loads(self.rfile.read(length) or b"{}")
            item = {
                "lat": float(data["lat"]),
                "lon": float(data["lon"]),
                "road": str(data.get("road", ""))[:120],
                "source": str(data.get("source", ""))[:20],
                "client": str(data.get("client", ""))[:40],
                # crash (default), weather (value: clear/light/heavy), block / unblock (a road narrowed)
                "kind": str(data.get("kind", "crash"))[:12],
                "value": str(data.get("value", ""))[:20],
            }
        except (ValueError, KeyError, TypeError):
            self.send_json({"error": "bad incident"}, 400)
            return
        with lock:
            item["id"] = len(incidents) + 1
            item["time"] = time.time()
            incidents.append(item)
            del incidents[:-50]
        self.send_json(item, 201)

    def log_message(self, fmt, *args):
        if args and isinstance(args[0], str) and (args[0].startswith("GET /api/incidents") or args[0].startswith("POST /api/community/sync")):
            return  # keep the console quiet while pages poll
        super().log_message(fmt, *args)


def lan_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # no packet is sent; this just picks the Wi-Fi interface
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
ip = lan_ip()
print(f"User app on this PC:      http://localhost:{port}/user.html")
print(f"User app on your phone:   http://{ip}:{port}/user.html  (phone must be on the same Wi-Fi)", flush=True)
http.server.ThreadingHTTPServer(("0.0.0.0", port), Handler).serve_forever()
