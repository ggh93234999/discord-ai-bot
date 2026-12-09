"""檢查用的拼圖：python sheet.py dixit|doodle 輸出.jpg [只看未確認=1] [從第幾張開始] [張數]"""
import json, sys, os
from PIL import Image, ImageDraw, ImageFont

kind, dst = sys.argv[1], sys.argv[2]
pending = len(sys.argv) > 3 and sys.argv[3] == "1"
start = int(sys.argv[4]) if len(sys.argv) > 4 else 0
count = int(sys.argv[5]) if len(sys.argv) > 5 else 20
root = "/home/ggh93234999/discord-bot/data/records/activity/party/" + ("dixit" if kind == "dixit" else "draw")
db = json.load(open(os.path.join(root, "cards.json" if kind == "dixit" else "lib.json"), encoding="utf-8"))
items = [x for x in db if not pending or not x.get("ok")][start:start + count]
cw, ch = (240, 320) if kind == "dixit" else (240, 240)
cols = 5
rows = (len(items) + cols - 1) // cols or 1
sheet = Image.new("RGB", (cols * cw, rows * (ch + 34)), (40, 40, 40))
font = None
for f in ["/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc", "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc"]:
    if os.path.exists(f): font = ImageFont.truetype(f, 15); break
font = font or ImageFont.load_default()
d = ImageDraw.Draw(sheet)
for k, x in enumerate(items):
    im = Image.open(os.path.join(root, x["id"] + ".jpg")).convert("RGB")
    im.thumbnail((cw, ch))
    px, py = (k % cols) * cw, (k // cols) * (ch + 34)
    sheet.paste(im, (px + (cw - im.width) // 2, py))
    label = f"{start + k}:{x['id'][:4]} " + (x.get("word") or x.get("zh", ""))[:14]
    d.text((px + 4, py + ch + 6), label, fill=(240, 230, 200), font=font)
sheet.save(dst, quality=80)
print(len(items), "items")
