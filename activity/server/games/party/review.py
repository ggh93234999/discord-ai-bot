"""檢查完一批：python review.py dixit|doodle 不要的編號,逗號分隔（編號＝sheet.py 待確認清單的順序）  → 其餘待確認的全部確認"""
import json, os, subprocess, sys

kind, bad = sys.argv[1], [int(x) for x in sys.argv[2].split(",") if x.strip() != ""] if len(sys.argv) > 2 else []
root = "/home/ggh93234999/discord-bot/data/records/activity/party/" + ("dixit/cards.json" if kind == "dixit" else "draw/lib.json")
pend = [x for x in json.load(open(root, encoding="utf-8")) if not x.get("ok")]
if len(sys.argv) > 3: pend = pend[:int(sys.argv[3])]  # 只處理看過的前 N 張
rej = [pend[i]["id"] for i in bad if i < len(pend)]
ok = [x["id"] for k, x in enumerate(pend) if k not in bad]
here = os.path.dirname(os.path.abspath(__file__))
if rej: print(subprocess.run(["node", "genart.mjs", "reject", kind, *rej], cwd=here, capture_output=True, text=True).stdout.strip())
if ok: print(subprocess.run(["node", "genart.mjs", "approve", kind, *ok], cwd=here, capture_output=True, text=True).stdout.strip())
