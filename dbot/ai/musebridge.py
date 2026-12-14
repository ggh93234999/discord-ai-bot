"""#muse 頻道 <-> Muse 橋接（muse_bridge/server.py）的 bot 端。

MUSE_CHANNEL_ID 這個頻道裡的訊息不給 AI 回，而是轉進橋接佇列給 Muse；
Muse 回覆後（她每 3～5 分鐘才來巡一次），這裡每 3 秒去問一次，有回覆就回在原訊息底下。
"""
import asyncio
import logging
import os

import aiohttp
import discord

log = logging.getLogger("musebridge")

URL = os.environ.get("MUSE_BRIDGE_URL", "http://127.0.0.1:3108").rstrip("/")
POLL_SECONDS = 3
TIMEOUT = aiohttp.ClientTimeout(total=10)
IMG_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "data", "muse_img")   # 橋接存 Muse 圖片的地方（同一台機器）


def channel_id() -> int:
    try:
        return int(os.environ.get("MUSE_CHANNEL_ID") or 0)
    except ValueError:
        return 0


def enabled() -> bool:
    return bool(channel_id() and len(os.environ.get("MUSE_BOT_TOKEN", "")) >= 32)


def is_muse_channel(msg: discord.Message) -> bool:
    return enabled() and msg.channel.id == channel_id()


def _headers() -> dict:
    return {"Authorization": "Bearer " + os.environ.get("MUSE_BOT_TOKEN", "")}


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


async def forward(msg: discord.Message, session: aiohttp.ClientSession) -> None:
    """把 #muse 頻道的一則訊息放進橋接佇列，並加 ⏳。"""
    if msg.author.bot:
        return
    text = msg.clean_content.strip()
    kinds = [(a, (a.content_type or "")) for a in msg.attachments]
    images = [a.url for a, t in kinds if t.startswith("image/")]
    videos = [a for a, t in kinds if t.startswith("video/")]       # 影片不轉給 Muse
    others = [a.url for a, t in kinds if not t.startswith(("image/", "video/"))]
    if others:
        text = (text + "\n" + "\n".join(others)).strip()
    if videos:
        try:
            await msg.reply("影片沒辦法傳給 Muse，只能傳文字和圖片。" + ("" if (text or images) else "這則沒有送出去。"), mention_author=False)
        except discord.HTTPException:
            pass
    if not text and not images:
        return
    payload = {"author": msg.author.display_name, "author_id": msg.author.id, "text": text, "images": images[:4],
               "channel_id": msg.channel.id, "message_id": msg.id}
    try:
        async with session.post(URL + "/muse/send", json=payload, headers=_headers(), timeout=TIMEOUT) as r:
            if r.status == 429:
                await msg.reply("你已經有幾則在等 Muse 了，等她回完再問吧～", mention_author=False)
                return
            if r.status != 200:
                raise RuntimeError(f"bridge {r.status}")
    except Exception:
        log.exception("轉給 Muse 失敗")
        try:
            await msg.reply("橋接現在連不上，這則沒有送出去，晚點再試一次。", mention_author=False)
        except discord.HTTPException:
            pass
        return
    try:
        await msg.add_reaction("⏳")
    except discord.HTTPException:
        pass


async def _deliver(client: discord.Client, item: dict) -> bool:
    ch = client.get_channel(int(item["channel_id"]))
    if ch is None:
        try:
            ch = await client.fetch_channel(int(item["channel_id"]))
        except discord.HTTPException:
            return False
    orig = None
    try:
        orig = await ch.fetch_message(int(item["message_id"]))
    except discord.NotFound:
        pass
    except discord.HTTPException:
        return False
    text = item.get("reply") if item["status"] == "replied" else "Muse 現在沒空，晚點再問她一次。"
    files, skipped = [], []
    room = getattr(getattr(ch, "guild", None), "filesize_limit", 10 * 1024 * 1024)     # 這個伺服器對單則訊息的上傳上限
    for name in item.get("files") or item.get("images") or []:
        path = os.path.join(IMG_DIR, os.path.basename(name))
        if not os.path.isfile(path):
            continue
        size = os.path.getsize(path)
        if size > room:
            skipped.append(size)
            continue
        room -= size
        files.append(discord.File(path, filename=os.path.basename(name).split("_", 1)[-1]))
    if skipped:
        text = ((text or "") + f"\n（有 {len(skipped)} 個附件超過這個伺服器的上傳上限，沒有發出去）").strip()
    parts = list(_chunks(text or "")) or [None]
    for i, part in enumerate(parts):
        kw = {"files": files} if (i == 0 and files) else {}      # 圖附在第一段
        if orig is not None and i == 0:
            await orig.reply(part, mention_author=False, **kw)
        else:
            await ch.send(part, **kw)
    if orig is not None:
        try:
            await orig.remove_reaction("⏳", client.user)
            await orig.add_reaction("✅" if item["status"] == "replied" else "💤")
        except discord.HTTPException:
            pass
    return True


async def poll_loop(client: discord.Client, session: aiohttp.ClientSession) -> None:
    await client.wait_until_ready()
    fails = 0
    while not client.is_closed():
        await asyncio.sleep(POLL_SECONDS)
        try:
            async with session.get(URL + "/muse/poll", headers=_headers(), timeout=TIMEOUT) as r:
                if r.status != 200:
                    raise RuntimeError(f"poll {r.status}")
                items = await r.json()
            done = []
            for it in items:
                try:
                    if await _deliver(client, it):
                        done.append(it["id"])
                except discord.Forbidden:
                    log.warning("沒有權限在頻道發 Muse 的回覆，略過：%s", it.get("id"))
                    done.append(it["id"])
                except discord.HTTPException:
                    log.exception("發 Muse 的回覆失敗：%s", it.get("id"))
            if done:
                async with session.post(URL + "/muse/ack", json={"ids": done}, headers=_headers(), timeout=TIMEOUT):
                    pass
            fails = 0
        except asyncio.CancelledError:
            raise
        except Exception as e:
            fails += 1
            if fails in (1, 20) or fails % 600 == 0:     # 橋接掛掉時不要每 3 秒洗一次 log
                log.warning("問橋接失敗（第 %d 次）：%s", fails, e)
