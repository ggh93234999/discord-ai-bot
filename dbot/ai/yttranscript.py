"""YouTube 逐字稿：呼叫 LiteLLM 的 POST /v1/images/generations，model=yt-transcript。

- prompt 放 YouTube 網址，結尾加 " timestamps" 就會帶時間軸（[mm:ss] 一行一句）。
- 回傳 data[0].b64_json 是 base64 的 UTF-8 純文字（開頭有 BOM）：Title／Channel／URL／Duration／Source 幾行，空一行後是逐字稿。
  有字幕就直接用字幕，沒有就在 GOOD 的 GPU 上用 Whisper 辨識（所以長影片會比較久）。
- 逐字稿是文字，不是圖，不需要內容過濾。
設定（.env，都可省略）：YT_TRANSCRIPT=on|off、YT_TRANSCRIPT_MODEL（預設 yt-transcript）、YT_TRANSCRIPT_BASE_URL／YT_TRANSCRIPT_API_KEY（預設沿用 IMAGE_／LLM_）。
"""
import asyncio
import base64
import logging
import os
import re

import aiohttp

log = logging.getLogger("bot")

PAUSED_REPLY = "逐字稿服務目前連不上，晚點再試。"
YT_RE = re.compile(r"(?:youtube\.com/(?:watch\?(?:[^\s#]*&)?v=|shorts/|live/|embed/)|youtu\.be/)([A-Za-z0-9_-]{11})")
MODEL_CHARS = 14000          # 丟給聊天模型的逐字稿最多這麼多字，超過就截斷（完整的用 /逐字稿 拿檔案）

TOOL = {
    "type": "function",
    "function": {
        "name": "youtube_transcript",
        "description": (
            "取得 YouTube 影片的逐字稿（字幕或語音辨識，含時間軸）。使用者貼了 YouTube 網址，想知道影片在講什麼、要摘要、要歌詞、問影片裡有沒有講到某件事時呼叫；"
            "拿到逐字稿後用自己的話回答，不要整份貼出來（要完整檔案請使用者用 /逐字稿 指令）。沒有字幕的影片要用語音辨識，可能要等一兩分鐘。"
            "只處理 YouTube 網址；歌詞類內容只摘要、不要逐句照抄。"
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "url": {"type": "string", "description": "YouTube 影片網址"},
                "timestamps": {"type": "boolean", "description": "要不要時間軸（預設要）"},
            },
            "required": ["url"],
        },
    },
}


def enabled() -> bool:
    return os.getenv("YT_TRANSCRIPT", "on").strip().lower() not in ("off", "0", "false", "no")


def _endpoint() -> tuple[str, dict]:
    base = (os.getenv("YT_TRANSCRIPT_BASE_URL") or os.getenv("IMAGE_BASE_URL") or os.getenv("LLM_BASE_URL") or "http://localhost:4000/v1").strip().rstrip("/")
    key = (os.getenv("YT_TRANSCRIPT_API_KEY") or os.getenv("IMAGE_API_KEY") or os.getenv("LLM_API_KEY") or "").strip()
    return base + "/images/generations", ({"Authorization": f"Bearer {key}"} if key else {})


def _model() -> str:
    return (os.getenv("YT_TRANSCRIPT_MODEL") or "yt-transcript").strip() or "yt-transcript"


def video_id(text: str) -> str | None:
    m = YT_RE.search(text or "")
    return m.group(1) if m else None


class Failed(Exception):
    """對方回的錯誤（網址不對、抓不到字幕等），訊息可以直接給使用者看。"""


async def fetch(session: aiohttp.ClientSession, url: str, timestamps: bool = True, timeout: int = 600) -> str:
    """回傳逐字稿全文（含標題那幾行）。連不上丟 ConnectionError；對方回錯誤丟 Failed。"""
    vid = video_id(url)
    if not vid:
        raise Failed("這不是 YouTube 影片網址。")
    prompt = f"https://www.youtube.com/watch?v={vid}" + (" timestamps" if timestamps else "")
    ep, headers = _endpoint()
    try:
        async with session.post(ep, json={"model": _model(), "prompt": prompt}, headers=headers,
                                timeout=aiohttp.ClientTimeout(total=timeout, connect=15, sock_connect=15)) as resp:
            body = await resp.json(content_type=None)
            if "yt2txt failed" in str(body):          # 對方跑了但影片抓不到（不存在、私人、地區限制、年齡限制…），不是服務壞掉
                raw = str(body)
                why = re.findall(r"(?:ERROR|DownloadError)[^\n|]*?:\s*(?:\[youtube\][^:]*:\s*)?([^|\\]{5,120})", raw)
                raise Failed("這支影片抓不到（可能不存在、私人影片、地區或年齡限制）" + (f"：{why[-1].strip()}" if why else "。"))
            if resp.status >= 500 or resp.status in (404, 408, 429):
                raise ConnectionError(f"HTTP {resp.status}：{str(body)[:200]}")
            if resp.status != 200:
                err = body.get("error") if isinstance(body, dict) else None
                msg = err.get("message") if isinstance(err, dict) else None
                raise Failed(str(msg or body)[:300])
    except (aiohttp.ClientConnectionError, asyncio.TimeoutError) as e:
        raise ConnectionError(repr(e)) from e
    item = (body.get("data") or [{}])[0]
    if not item.get("b64_json"):
        raise Failed("回傳裡沒有逐字稿：" + str(body)[:200])
    text = base64.b64decode(item["b64_json"]).decode("utf-8", "replace").lstrip("﻿").strip()
    if len(text) < 20:
        raise Failed("逐字稿是空的（可能是沒有人聲的影片）。")
    return text


def split_header(text: str) -> tuple[dict, str]:
    """把開頭的 Title／Channel／… 幾行和後面的逐字稿分開。"""
    head, _, body = text.partition("\n\n")
    info = {}
    for line in head.splitlines():
        k, _, v = line.partition(":")
        if v and k.strip() in ("Title", "Channel", "URL", "Duration", "Source"):
            info[k.strip()] = v.strip()
    return (info, body.strip()) if info else ({}, text)


async def run_tool(session: aiohttp.ClientSession, args: dict) -> str:
    url = str(args.get("url") or "")
    try:
        text = await fetch(session, url, args.get("timestamps", True) is not False)
    except Failed as e:
        return f"拿不到逐字稿：{e}"
    except ConnectionError as e:
        log.warning("逐字稿服務連不上：%s", e)
        return PAUSED_REPLY
    info, body = split_header(text)
    head = "\n".join(f"{k}: {v}" for k, v in info.items())
    cut = ""
    if len(body) > MODEL_CHARS:
        body, cut = body[:MODEL_CHARS], f"\n（逐字稿太長，只給前 {MODEL_CHARS} 字；完整檔案請使用者用 /逐字稿 指令拿）"
    return f"{head}\n\n{body}{cut}".strip()


def tool_status(args: dict) -> str:
    return "📝 取得影片逐字稿中（沒字幕的影片要語音辨識，可能要一兩分鐘）"
