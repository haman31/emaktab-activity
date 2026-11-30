import json
import os
import sys

# GitHub Actions: /api/status javobini niqoblangan (token bilan emas) holda
# status/history.json ga qo'shadi.

raw = json.load(open(sys.argv[1], encoding="utf-8"))
path = "status/history.json"

hist = []
if os.path.exists(path):
    try:
        hist = json.load(open(path, encoding="utf-8"))
    except Exception:
        hist = []
if not isinstance(hist, list):
    hist = []

entry = {
    "startedAt": raw.get("startedAt"),
    "finishedAt": raw.get("finishedAt"),
    "trigger": raw.get("trigger"),
    "total": raw.get("total"),
    "ok": raw.get("lastOk"),
    "fail": raw.get("lastFail"),
    "results": [
        {
            k: r.get(k)
            for k in (
                "login",
                "ok",
                "userId",
                "loginAt",
                "logoutAt",
                "error",
                "errorDetail",
                "attempts",
            )
        }
        for r in raw.get("results", [])
    ],
}

hist.append(entry)
hist = hist[-20:]

os.makedirs("status", exist_ok=True)
with open(path, "w", encoding="utf-8") as f:
    json.dump(hist, f, ensure_ascii=False, indent=2)

print("saved", path, "entries:", len(hist))
