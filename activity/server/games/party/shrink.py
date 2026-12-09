"""派對遊戲的圖：python shrink.py 原圖.png 輸出.jpg 長邊像素"""
import sys
from PIL import Image

src, dst, side = sys.argv[1], sys.argv[2], int(sys.argv[3])
im = Image.open(src)
im.load()
im = im.convert("RGB")
im.thumbnail((side, side), Image.LANCZOS)
im.save(dst, "JPEG", quality=84, optimize=True)
