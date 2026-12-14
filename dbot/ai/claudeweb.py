"""Claude 頻道：CLAUDEWEB_CHANNEL_ID 這個頻道的訊息直接轉給本機的 claude-web 服務（127.0.0.1:3131，設計模式的獨立沙箱：有 Bash、檔案讀寫、WebSearch／WebFetch，工作區只屬於這個頻道）。

- 頻道裡誰說話都回（用的是你的 Claude 額度）；誰能進這個頻道由 Discord 的頻道權限控管。
- 對話延續：每個頻道一個 session，存在 data/records/claudeweb.json；頻道裡打「!重置」就開新對話。
- Claude 做出來放在 output/ 的檔案（png、jpg、webp、gif、pdf、svg）會貼回頻道；使用者附的圖會放進 input/。
- 這個頻道不跑一般 AI、不賺代幣、不記錄，斜線指令也擋掉（跟 #muse 一樣）。
"""
import asyncio
import base64
import io
import json
import logging
import os
import re

import aiohttp
import discord

log = logging.getLogger("claudeweb")

URL = os.environ.get("CLAUDEWEB_URL", "http://127.0.0.1:3131").rstrip("/")
STORE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "records", "claudeweb.json")
TIMEOUT = aiohttp.ClientTimeout(total=960, sock_read=960)     # 服務端沙箱整輪最多 15 分鐘
IMG_TYPES = ("image/jpeg", "image/png", "image/webp", "image/gif")
MAX_IMG_BYTES = 5 * 1024 * 1024
RESET_RE = re.compile(r"^\s*[!！]\s*(重置|reset)\s*$", re.I)
_locks: dict[int, asyncio.Lock] = {}
OUT_MAX = 10


def _workspace(channel_id: int) -> str:
    return f"dc_{channel_id}"
SYSTEM = ("你是在 Discord 頻道裡跟大家聊天的助理。預設使用繁體中文，口語、簡短，像朋友聊天，除非對方要求詳細或其他語言。"
          "每則訊息前面的「名字：」是發言的人，回覆時不用加自己的名字。"
          "你在一個獨立的沙箱裡工作，有 Bash、檔案讀寫、WebSearch 和 WebFetch：需要最新資訊、查資料、算東西、寫程式時就自己動手，"
          "不用先問。使用者附的圖片放在 input/ 資料夾；要交給使用者的成品（圖片、PDF、SVG）請存到 output/ 資料夾，會自動貼回頻道。"
          "最後回覆只講結果和重點，不要重複描述你做了哪些步驟；搜尋來的資訊用自己的話整理，需要時附上來源網址（用 <網址> 包起來）。")
_TOOL_JUNK = re.compile(r"<(invoke|parameter|error|function_calls|antml:[a-z_]+)\b[^>]*>.*?</\1>|</?(invoke|parameter|function_calls)\b[^>]*>", re.S)


def _clean(text: str) -> str:
    text = _TOOL_JUNK.sub("", text)
    text = re.sub(r"^(File (created|updated) successfully|File does not exist)[^\n]*$", "", text, flags=re.M)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def channel_id() -> int:
    try:
        return int(os.environ.get("CLAUDEWEB_CHANNEL_ID") or 0)
    except ValueError:
        return 0


def enabled() -> bool:
    return bool(channel_id())


def is_channel(msg_or_id) -> bool:
    cid = msg_or_id if isinstance(msg_or_id, int) else msg_or_id.channel.id
    return enabled() and cid == channel_id()


def _load() -> dict:
    try:
        with open(STORE, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def _save(d: dict) -> None:
    os.makedirs(os.path.dirname(STORE), exist_ok=True)
    tmp = STORE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(d, f)
    os.replace(tmp, STORE)


def _chunks(text: str, n: int = 1900):
    text = text.strip()
    while text:
        if len(text) <= n:
            yield text
            return
        cut = text.rfind("\n", 0, n)
        cut = cut if cut > n // 2 else n
        yield text[:cut].rstrip()
        text = text[cut:].lstrip()


async def _images(msg: discord.Message) -> tuple[list[dict], list[dict]]:
    """附圖：一份給模型看（images），一份放進沙箱 input/（files，Claude 要處理圖片時用）。"""
    imgs, files = [], []
    for a in msg.attachments:
        t = (a.content_type or "").split(";")[0]
        if t in IMG_TYPES and a.size <= MAX_IMG_BYTES and len(imgs) < 4:
            try:
                b64 = base64.b64encode(await a.read()).decode()
            except discord.HTTPException:
                continue
            imgs.append({"media_type": t, "data": b64})
            ext = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}[t]
            files.append({"name": f"m{msg.id}_{len(imgs)}.{ext}", "data": b64})
    return imgs, files


async def _ask(session: aiohttp.ClientSession, body: dict) -> tuple[str, str | None, str | None, list[dict]]:
    """回傳 (回覆文字, 新的 session, 錯誤訊息, 成品檔案)。文字只留最後一次用工具之後的部分。"""
    text, sid, err, event, outs = "", None, None, "", []
    async with session.post(URL + "/api/chat", json=body, timeout=TIMEOUT) as r:
        if r.status == 429:
            return "", None, "忙碌中，等一下再問。", []
        if r.status != 200:
            return "", None, f"服務回 {r.status}：{(await r.text())[:200]}", []
        async for raw in r.content:
            line = raw.decode("utf-8", "replace").strip()
            if line.startswith("event:"):
                event = line[6:].strip()
            elif line.startswith("data:"):
                try:
                    d = json.loads(line[5:])
                except ValueError:
                    continue
                if event == "meta":
                    sid = d.get("session") or sid
                elif event == "delta":
                    text += d.get("text", "")
                elif event == "tool":
                    text = ""
                elif event == "file":
                    outs.append(d)
                elif event == "done":
                    sid = d.get("session") or sid
                elif event == "error":
                    err = str(d.get("message") or "發生錯誤")
    return text.strip(), sid, err, outs


async def handle(msg: discord.Message, session: aiohttp.ClientSession) -> None:
    if msg.author.bot:
        return
    cid = str(msg.channel.id)
    if RESET_RE.match(msg.content or ""):
        d = _load()
        d.pop(cid, None)
        _save(d)
        try:
            await msg.reply("好，開新對話。", mention_author=False)
        except discord.HTTPException:
            pass
        return
    text = msg.clean_content.strip()
    images, in_files = await _images(msg)
    if not text and not images:
        return
    lock = _locks.setdefault(msg.channel.id, asyncio.Lock())
    async with lock:
        sid = _load().get(cid)
        note = f"（附圖已放在 input/：{', '.join(f['name'] for f in in_files)}）" if in_files else ""
        body = {"message": f"{msg.author.display_name}：{text or '（附圖）'}{note}", "backend": "claude", "images": images, "system": SYSTEM,
                "mode": "design", "workspace": _workspace(msg.channel.id), "files": in_files}
        reply, new_sid, err, outs = "", None, None, []
        try:
            async with msg.channel.typing():
                for attempt in (0, 1):
                    reply, new_sid, err, outs = await _ask(session, {**body, **({"session": sid} if sid else {})})
                    if err and sid and not reply:        # 舊對話接不起來（過期或壞掉）：丟掉重開一次
                        sid = None
                        continue
                    break
        except Exception:
            log.exception("轉給 claude-web 失敗")
            err = "連不上 claude-web 服務。"
        if new_sid and not err:
            d = _load()
            d[cid] = new_sid
            _save(d)
        reply = _clean(reply)
        if err and not reply:
            reply = "出錯了：" + err
        files, skipped = [], []
        room = getattr(getattr(msg.channel, "guild", None), "filesize_limit", 10 * 1024 * 1024)
        for o in outs[:OUT_MAX]:
            try:
                raw = base64.b64decode(o.get("data") or "")
            except Exception:
                continue
            if len(raw) > room:
                skipped.append(o.get("name", "?"))
                continue
            files.append(discord.File(io.BytesIO(raw), filename=re.sub(r"[^\w.\-]", "_", o.get("name", "file"))[:80]))
        if skipped:
            reply += "\n（太大貼不上：" + "、".join(skipped) + "）"
        if files and not reply:
            reply = "做好了："
        for i, part in enumerate(_chunks(reply or "（沒有回應）")):
            try:
                if i == 0:
                    await msg.reply(part, mention_author=False, allowed_mentions=discord.AllowedMentions.none())
                else:
                    await msg.channel.send(part, allowed_mentions=discord.AllowedMentions.none())
            except discord.HTTPException:
                log.exception("貼回覆失敗")
                break
        if files:
            try:
                await msg.channel.send(files=files)
            except discord.HTTPException:
                log.exception("貼成品失敗")
