"""檢查用大圖：python bigsheet.py 輸出前綴 [張數=48] → 每張圖 8 張牌（4×2，每張 300×400），左上角是待確認清單的編號"""
import json, sys, os
from PIL import Image, ImageDraw, ImageFont
pre, count = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 48
root = "/home/ggh93234999/discord-bot/data/records/activity/party/dixit"
pend = [x for x in json.load(open(os.path.join(root, "cards.json"), encoding="utf-8")) if not x.get("ok")][:count]
font = ImageFont.load_default()
for f in ["/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc", "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"]:
    if os.path.exists(f): font = ImageFont.truetype(f, 22); break
w, h = 300, 400
for s in range(0, len(pend), 8):
    grp = pend[s:s + 8]
    sh = Image.new("RGB", (w * 4, h * 2), (30, 30, 30)); d = ImageDraw.Draw(sh)
    for k, x in enumerate(grp):
        im = Image.open(os.path.join(root, x["id"] + ".jpg")).convert("RGB").resize((w, h))
        X, Y = (k % 4) * w, (k // 4) * h
        sh.paste(im, (X, Y)); d.rectangle((X, Y, X + 44, Y + 30), fill=(0, 0, 0)); d.text((X + 6, Y + 2), str(s + k), fill=(255, 220, 0), font=font)
    sh.save(f"{pre}{s // 8}.jpg", quality=87)
print(len(pend), "pending shown;", [f"{i}:{x.get('style','')}:{x['zh'][:12]}" for i, x in enumerate(pend)])
