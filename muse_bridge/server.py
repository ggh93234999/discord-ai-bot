"""Muse 橋接伺服器：Discord #muse 頻道 <-> Muse（只能輪詢的外部 AI）。

流程：bot POST /muse/send 放訊息 → Muse 每幾分鐘 GET /muse/pending 取走未處理的 →
Muse POST /muse/reply 回覆 → bot 每 3 秒 GET /muse/poll 取回覆（並 POST /muse/ack）發回 Discord。

對外（經 Apache）只有 /muse/pending 和 /muse/reply，用 MUSE_TOKEN。
/muse/send、/muse/poll、/muse/ack 只給本機 bot，用另一組 MUSE_BOT_TOKEN，而且帶 X-Forwarded-For 的（走過 proxy 的）一律擋掉。
兩組 token 都從環境變數讀（systemd 的 EnvironmentFile=.env），沒設或太短就不啟動。

圖片／影片：
- 使用者貼的圖：pending 的每筆多一個 images（圖片網址陣列，Discord CDN 的網址）。使用者貼的影片不會轉給 Muse。
- Muse 回的圖／影片：reply 可以帶 images／videos（https 網址陣列，橋接會自己下載）和／或 images_b64／videos_b64
  （[{"name": "a.png", "data": "<base64>"}]），圖片＋影片合計最多 4 個。圖片每張 6MB、只收 png/jpg/gif/webp；
  影片每個 MUSE_MAX_VIDEO_MB（預設 25）MB、只收 mp4/mov/webm；都看檔頭，不看副檔名。
"""
import asyncio
import base64
import binascii
import hmac
import ipaddress
import json
import logging
import os
import secrets
import socket
import sqlite3
import time
from urllib.parse import urljoin, urlparse

import aiohttp
from aiohttp import web

HERE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(HERE, "..", "data", "muse.db")
IMG_DIR = os.path.join(HERE, "..", "data", "muse_img")
HOST = os.environ.get("MUSE_BRIDGE_HOST", "127.0.0.1")
PORT = int(os.environ.get("MUSE_BRIDGE_PORT", "3108"))
MUSE_TOKEN = os.environ.get("MUSE_TOKEN", "")
BOT_TOKEN = os.environ.get("MUSE_BOT_TOKEN", "")
EXPIRE_SECONDS = int(os.environ.get("MUSE_EXPIRE_SECONDS", str(30 * 60)))   # 這麼久沒人回就視為逾時
KEEP_SECONDS = 7 * 24 * 3600                                                # 已送達的紀錄留一週
MAX_TEXT = 2000
MAX_REPLY = 6000
MAX_NEW_TOTAL = 50          # 同時等著的訊息上限
MAX_NEW_PER_USER = 3        # 同一個人同時等著的上限
PENDING_BATCH = 20
MAX_FILES = 4                                   # 一則回覆最多幾個附件（圖片＋影片合計）
MAX_IMG_BYTES = 6 * 1024 * 1024
MAX_VIDEO_BYTES = int(os.environ.get("MUSE_MAX_VIDEO_MB", "25")) * 1024 * 1024
HP_LIMIT = 30               # /muse/has-pending 每個來源 IP 每分鐘最多幾次
HP_CACHE_SECONDS = 5        # /muse/has-pending 的結果快取秒數
MAX_BODY = 48 * 1024 * 1024  # reply 可能夾 base64 影片（25MB × 4/3 ≈ 33MB）加幾張圖

log = logging.getLogger("muse_bridge")


def db() -> sqlite3.Connection:
    con = sqlite3.connect(DB_PATH)
    con.row_factory = sqlite3.Row
    return con


def init_db() -> None:
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    os.makedirs(IMG_DIR, exist_ok=True)
    os.chmod(IMG_DIR, 0o700)
    with db() as con:
        con.execute("""CREATE TABLE IF NOT EXISTS msgs (
            id TEXT PRIMARY KEY, author TEXT NOT NULL, author_id INTEGER NOT NULL DEFAULT 0, text TEXT NOT NULL,
            channel_id INTEGER NOT NULL, message_id INTEGER NOT NULL, created REAL NOT NULL,
            status TEXT NOT NULL DEFAULT 'new', reply TEXT, replied REAL)""")
        cols = {r["name"] for r in con.execute("PRAGMA table_info(msgs)")}
        for c in ("images_in", "images_out"):        # JSON 陣列：使用者的圖片網址／要發出去的圖片檔名
            if c not in cols:
                con.execute(f"ALTER TABLE msgs ADD COLUMN {c} TEXT")
        con.execute("CREATE INDEX IF NOT EXISTS idx_status ON msgs(status, created)")
    os.chmod(DB_PATH, 0o600)


def housekeeping(con: sqlite3.Connection) -> None:
    now = time.time()
    con.execute("UPDATE msgs SET status='expired' WHERE status='new' AND created < ?", (now - EXPIRE_SECONDS,))
    con.execute("DELETE FROM msgs WHERE status='delivered' AND created < ?", (now - KEEP_SECONDS,))


def _bearer(request: web.Request) -> str:
    h = request.headers.get("Authorization", "")
    return h[7:].strip() if h.lower().startswith("bearer ") else ""


def _ok(a: str, b: str) -> bool:
    return bool(a) and bool(b) and hmac.compare_digest(a.encode(), b.encode())


def need_muse(request: web.Request) -> None:
    if not _ok(_bearer(request), MUSE_TOKEN):
        raise web.HTTPUnauthorized(text="unauthorized")


def need_bot(request: web.Request) -> None:
    if request.headers.get("X-Forwarded-For") or request.headers.get("Forwarded"):
        raise web.HTTPForbidden(text="internal only")
    if not _ok(_bearer(request), BOT_TOKEN):
        raise web.HTTPUnauthorized(text="unauthorized")


def js(data, status: int = 200) -> web.Response:
    return web.json_response(data, status=status, headers={"Cache-Control": "no-store"})


async def body(request: web.Request) -> dict:
    try:
        d = await request.json()
    except Exception:
        raise web.HTTPBadRequest(text="bad json")
    if not isinstance(d, dict):
        raise web.HTTPBadRequest(text="bad json")
    return d


# ---- 圖片 ----
def sniff(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    return None


def _public_host(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError:
        return False
    return bool(infos) and all(ipaddress.ip_address(i[4][0]).is_global for i in infos)


def sniff_video(data: bytes) -> str | None:
    if data[4:8] == b"ftyp":                      # mp4 / mov
        return "mp4"
    if data.startswith(b"\x1a\x45\xdf\xa3"):       # webm / mkv
        return "webm"
    return None


async def fetch_file(session: aiohttp.ClientSession, url: str, limit: int) -> bytes:
    """下載 Muse 給的網址。只收 https、只連公開位址（擋掉連到本機或內網），轉址每一跳都重新檢查。"""
    loop = asyncio.get_running_loop()
    for _ in range(4):
        u = urlparse(url)
        if u.scheme != "https" or not u.hostname or u.port not in (None, 443):
            raise ValueError("網址只接受 https")
        if not await loop.run_in_executor(None, _public_host, u.hostname):
            raise ValueError("網址不是公開位址")
        async with session.get(url, allow_redirects=False, headers={"User-Agent": "MuseBridge/1"}) as r:
            if r.status in (301, 302, 303, 307, 308):
                url = urljoin(url, r.headers.get("Location", ""))
                continue
            if r.status != 200:
                raise ValueError(f"網址回 {r.status}")
            if (r.content_length or 0) > limit:
                raise ValueError("檔案太大")
            buf = bytearray()
            async for chunk in r.content.iter_chunked(65536):
                buf += chunk
                if len(buf) > limit:
                    raise ValueError("檔案太大")
            return bytes(buf)
    raise ValueError("網址轉址太多次")


def _rm(name: str) -> None:
    try:
        os.remove(os.path.join(IMG_DIR, os.path.basename(name)))
    except OSError:
        pass


_KINDS = (("image", "images", "images_b64", MAX_IMG_BYTES), ("video", "videos", "videos_b64", MAX_VIDEO_BYTES))


async def collect_media(d: dict, mid: str) -> list[str]:
    """處理 reply 的圖片（images／images_b64）和影片（videos／videos_b64），存成檔案，回傳檔名。
    任何一個不合格整個回覆就拒絕（400）。"""
    for _, k1, k2, _ in _KINDS:
        if not isinstance(d.get(k1) or [], list) or not isinstance(d.get(k2) or [], list):
            raise web.HTTPBadRequest(text=f"{k1} 和 {k2} 要是陣列")
    if sum(len(d.get(k1) or []) + len(d.get(k2) or []) for _, k1, k2, _ in _KINDS) > MAX_FILES:
        raise web.HTTPBadRequest(text=f"附件（圖片＋影片）最多 {MAX_FILES} 個")
    blobs: list[tuple[str, bytes]] = []
    try:
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=90)) as sess:
            for kind, k1, k2, limit in _KINDS:
                for u in d.get(k1) or []:
                    blobs.append((kind, await fetch_file(sess, str(u), limit)))
                for item in d.get(k2) or []:
                    raw = item.get("data") if isinstance(item, dict) else item
                    raw = str(raw or "")
                    if raw.startswith("data:") and "," in raw[:80]:
                        raw = raw.split(",", 1)[1]
                    if len(raw) > limit * 4 // 3 + 16:
                        raise ValueError("檔案太大")
                    blobs.append((kind, base64.b64decode(raw, validate=True)))
    except (ValueError, binascii.Error, aiohttp.ClientError, asyncio.TimeoutError) as e:
        raise web.HTTPBadRequest(text=f"附件有問題：{e}")
    names: list[str] = []
    for i, (kind, data) in enumerate(blobs):
        limit = MAX_IMG_BYTES if kind == "image" else MAX_VIDEO_BYTES
        ext = (sniff(data) if kind == "image" else sniff_video(data)) if len(data) <= limit else None
        if ext is None:
            for n in names:
                _rm(n)
            raise web.HTTPBadRequest(text=f"圖片只收 png/jpg/gif/webp（6MB 內），影片只收 mp4/mov/webm（{MAX_VIDEO_BYTES // 1048576}MB 內）")
        name = f"{mid}_{i}.{ext}"
        fd = os.open(os.path.join(IMG_DIR, name), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        names.append(name)
    return names


# ---- 不用 token 的輕量檢查點（給不能放 secret 的輕量腳本用）----
_hp_cache = [0.0, False]
_hp_hits: dict[str, list[float]] = {}


async def has_pending(request: web.Request) -> web.Response:
    """只回有沒有待回訊息的布林值：不回數量、作者、內容、id。每個來源 IP 每分鐘限 HP_LIMIT 次，結果快取幾秒。"""
    ip = request.headers.get("X-Forwarded-For", "").split(",")[-1].strip() or request.remote or "?"   # Apache 附加的是它看到的真實來源
    now = time.time()
    hits = [t for t in _hp_hits.get(ip, []) if now - t < 60]
    if len(hits) >= HP_LIMIT:
        _hp_hits[ip] = hits
        return web.json_response({"error": "rate_limited"}, status=429, headers={"Retry-After": "30", "Cache-Control": "no-store"})
    hits.append(now)
    _hp_hits[ip] = hits
    if len(_hp_hits) > 1000:                                   # 清掉一分鐘內沒出現的 IP，避免字典無限長大
        for k in [k for k, v in _hp_hits.items() if not v or now - v[-1] >= 60]:
            _hp_hits.pop(k, None)
    if now - _hp_cache[0] >= HP_CACHE_SECONDS:
        with db() as con:
            row = con.execute("SELECT 1 FROM msgs WHERE status='new' AND created >= ? LIMIT 1", (now - EXPIRE_SECONDS,)).fetchone()
        _hp_cache[0], _hp_cache[1] = now, row is not None
    return js({"has_pending": _hp_cache[1]})


# ---- Muse 用（對外） ----
async def pending(request: web.Request) -> web.Response:
    need_muse(request)
    with db() as con:
        housekeeping(con)
        rows = con.execute("SELECT id, author, text, images_in FROM msgs WHERE status='new' ORDER BY created LIMIT ?",
                           (PENDING_BATCH,)).fetchall()
    return js([{"id": r["id"], "author": r["author"], "text": r["text"], "images": json.loads(r["images_in"] or "[]")}
               for r in rows])


async def reply(request: web.Request) -> web.Response:
    need_muse(request)
    d = await body(request)
    mid, text = str(d.get("id") or ""), str(d.get("reply") or "").strip()[:MAX_REPLY]
    has_img = any(d.get(k) for k in ("images", "images_b64", "videos", "videos_b64"))
    if not mid or not (text or has_img):
        raise web.HTTPBadRequest(text="need id and reply (or images)")
    with db() as con:
        housekeeping(con)
        row = con.execute("SELECT status, reply FROM msgs WHERE id=?", (mid,)).fetchone()
    if row is None:
        raise web.HTTPNotFound(text="unknown id")
    if row["status"] not in ("new", "expired"):
        if (row["reply"] or "") == text:
            return js({"ok": True})
        raise web.HTTPConflict(text="already handled")
    names = await collect_media(d, mid) if has_img else []
    with db() as con:
        cur = con.execute("UPDATE msgs SET status='replied', reply=?, replied=?, images_out=? "
                          "WHERE id=? AND status IN ('new','expired')",
                          (text, time.time(), json.dumps(names), mid))
        if cur.rowcount == 0:
            for n in names:
                _rm(n)
            raise web.HTTPConflict(text="already handled")
    return js({"ok": True, "files": len(names)})


# ---- bot 用（只限本機） ----
async def send(request: web.Request) -> web.Response:
    need_bot(request)
    d = await body(request)
    text = str(d.get("text") or "").strip()[:MAX_TEXT]
    author = str(d.get("author") or "?").strip()[:80] or "?"
    imgs = [str(u) for u in (d.get("images") or []) if str(u).startswith("https://")][:MAX_FILES]
    try:
        author_id, channel_id, message_id = int(d.get("author_id") or 0), int(d["channel_id"]), int(d["message_id"])
    except (KeyError, ValueError, TypeError):
        raise web.HTTPBadRequest(text="bad ids")
    if not (text or imgs):
        raise web.HTTPBadRequest(text="empty text")
    with db() as con:
        housekeeping(con)
        total = con.execute("SELECT COUNT(*) FROM msgs WHERE status='new'").fetchone()[0]
        mine = con.execute("SELECT COUNT(*) FROM msgs WHERE status='new' AND author_id=?", (author_id,)).fetchone()[0]
        if total >= MAX_NEW_TOTAL or (author_id and mine >= MAX_NEW_PER_USER):
            return js({"error": "too_many", "mine": mine}, 429)
        mid = secrets.token_hex(4)
        con.execute("INSERT INTO msgs(id, author, author_id, text, channel_id, message_id, created, images_in) "
                    "VALUES (?,?,?,?,?,?,?,?)",
                    (mid, author, author_id, text, channel_id, message_id, time.time(), json.dumps(imgs)))
    return js({"id": mid})


async def poll(request: web.Request) -> web.Response:
    need_bot(request)
    with db() as con:
        housekeeping(con)
        rows = con.execute("SELECT id, channel_id, message_id, status, reply, images_out FROM msgs "
                           "WHERE status IN ('replied','expired') ORDER BY created LIMIT 20").fetchall()
    out = []
    for r in rows:
        x = dict(r)
        x["files"] = json.loads(x.pop("images_out") or "[]")
        out.append(x)
    return js(out)


async def ack(request: web.Request) -> web.Response:
    need_bot(request)
    d = await body(request)
    ids = [str(i) for i in (d.get("ids") or []) if i][:50]
    with db() as con:
        for i in ids:
            row = con.execute("SELECT images_out FROM msgs WHERE id=? AND status IN ('replied','expired')", (i,)).fetchone()
            if row is None:
                continue
            for n in json.loads(row["images_out"] or "[]"):
                _rm(n)
            con.execute("UPDATE msgs SET status='delivered', images_out=NULL WHERE id=?", (i,))
    return js({"ok": True})


def make_app() -> web.Application:
    app = web.Application(client_max_size=MAX_BODY)
    app.add_routes([
        web.get("/muse/has-pending", has_pending), web.get("/muse/pending", pending), web.post("/muse/reply", reply),
        web.post("/muse/send", send), web.get("/muse/poll", poll), web.post("/muse/ack", ack),
    ])
    return app


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
    if len(MUSE_TOKEN) < 32 or len(BOT_TOKEN) < 32 or hmac.compare_digest(MUSE_TOKEN.encode(), BOT_TOKEN.encode()):
        raise SystemExit("MUSE_TOKEN 和 MUSE_BOT_TOKEN 都要設成各自不同、至少 32 字元的亂數")
    init_db()
    web.run_app(make_app(), host=HOST, port=PORT, access_log=None, print=None)
