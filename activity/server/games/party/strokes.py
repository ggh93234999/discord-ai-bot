"""你畫我猜：把筆畫（stdin 的 JSON，[{c, w, p:[x,y,x,y…]}]，畫布座標 1000×750）畫成 JPEG 寫到 stdout，給會看圖的電腦玩家猜。"""
import io, json, sys
from PIL import Image, ImageDraw

S = 0.6                       # 1000×750 → 600×450
PAPER = (255, 253, 248)
strokes = json.load(sys.stdin)
im = Image.new("RGB", (int(1000 * S), int(750 * S)), PAPER)
d = ImageDraw.Draw(im)
for s in strokes:
    c = s.get("c") or "#1d1b18"
    col = PAPER if c == "eraser" else tuple(int(c[k:k + 2], 16) for k in (1, 3, 5))
    w = max(1, int(round((s.get("w") or 6) * S)))
    p = s.get("p") or []
    pts = [(p[k] * S, p[k + 1] * S) for k in range(0, len(p) - 1, 2)]
    if not pts: continue
    if len(pts) > 1: d.line(pts, fill=col, width=w, joint="curve")
    r = w / 2
    for x, y in (pts[0], pts[-1]): d.ellipse((x - r, y - r, x + r, y + r), fill=col)
buf = io.BytesIO(); im.save(buf, "JPEG", quality=85)
sys.stdout.buffer.write(buf.getvalue())
