"""圖片轉 3D：呼叫 LiteLLM 的 POST /v1/images/edits，model=img-to-3d-tex（multipart，和改圖同一把 key）。

重點（對方那台的限制）：
- 回傳 data[] 都是 b64_json：glb（約 20MB）、360° 轉圈 GIF（約 1MB）、正／側／背預覽 PNG（1800x600）。
  GIF 或預覽在 Blender 渲染失敗時會缺席，所以用檔頭判斷類型（glTF＝glb、GIF89a＝gif、\\x89PNG＝png），不寫死索引。
- 一次約 2～4 分鐘，timeout 要 ≥ 900 秒；同時只能跑一個，和畫圖、影片共用同一把鎖排隊。
- 回應很大（約 29MB base64），不要整包印 log。
- Discord 不能預覽 glb：預設只貼 GIF 和預覽圖；glb 不傳。
- 風格靠換模型名切換（LiteLLM 會丟掉 seed/faces 等額外欄位）：img-to-3d-tex（高面數貼圖，2～10 分鐘）、img-to-3d-lowpoly（約 5000 面，約 3 分鐘）。
設定（.env，都可省略）：MODEL3D=on|off、MODEL3D_BASE_URL、MODEL3D_API_KEY（預設沿用 IMAGE_／LLM_）、MODEL3D_MODEL（預設 img-to-3d-tex）、
MODEL3D_MAX_QUEUE（最多排幾個，預設 2）。
"""
import asyncio
import base64
import logging
import os
import re
import tempfile
import time

import aiohttp

from dbot.ai import imagegen

log = logging.getLogger("bot")

PAUSED_REPLY = "🧊 3D 服務目前暫停中，晚點再試。"
NSFW_REPLY = "🔞 3D 生成和畫圖一樣，只能在「年齡限制（NSFW）」頻道使用，請到 NSFW 頻道再試。"

STYLES = {"tex": "img-to-3d-tex", "lowpoly": "img-to-3d-lowpoly"}
STYLE_NAMES = {"tex": "高面數貼圖", "lowpoly": "Low Poly"}
STYLE_ETA = {"tex": "2～10 分鐘", "lowpoly": "約 3 分鐘"}      # 平面卡通圖會自動轉渲染風再重試，最久約 10～15 分鐘

TOOL = {
    "type": "function",
    "function": {
        "name": "make_3d",
        "description": (
            "把使用者附的圖片（或回覆的那則訊息裡的圖）轉成有貼圖的 3D 模型。使用者說「轉成3D」「做成3D模型」「3D化」時呼叫，style 預設 tex，使用者要 low poly／低多邊形風格才填 lowpoly（圖由程式自動取得，你不用處理圖片）。"
            "單一主體、背景乾淨的圖效果最好。要等約 2～4 分鐘（和畫圖、影片共用同一張顯卡，要排隊），做好後程式會自動貼出 360° 轉圈 GIF 和三視角預覽圖，"
            "你呼叫後只要簡短回一句「在做了」就好，不要說已經做好。沒有圖、但使用者用文字描述想要的東西（「幫我做一隻戴帽子的橘貓 3D」「文字轉3D」）就填 text（英文、單一主體、不用寫背景），這會先生成圖再轉 3D，要等約 15 分鐘；既沒有圖也沒有描述就請使用者附圖或描述。"
            "【只能在年齡限制（NSFW）頻道使用，在其他頻道呼叫會被程式擋下並回覆說明，你照轉述即可】涉及未成年人的性暗示或色情內容一律拒絕、不呼叫。"
        ),
        "parameters": {"type": "object", "properties": {
            "text": {"type": "string", "description": "文字轉 3D 才填：單一主體的英文描述（不用寫背景），例如 \"a cute orange cat wearing a tiny blue hat\"。使用者有附圖就不要填，改用圖片轉 3D"},
            "style": {"type": "string", "enum": list(STYLES), "description": "tex＝高面數有貼圖（預設）；lowpoly＝low poly 低面數風格（使用者說「low poly」「低多邊形」才用）"},
        }},
    },
}

_waiting = 0
_busy_users: dict[int, int] = {}
_tasks: set[asyncio.Task] = set()


def enabled() -> bool:
    return os.getenv("MODEL3D", "on").strip().lower() not in ("off", "0", "false", "no")


def _endpoint() -> tuple[str, dict]:
    base = (os.getenv("MODEL3D_BASE_URL") or os.getenv("IMAGE_BASE_URL") or os.getenv("LLM_BASE_URL") or "http://localhost:4000/v1").strip().rstrip("/")
    key = (os.getenv("MODEL3D_API_KEY") or os.getenv("IMAGE_API_KEY") or os.getenv("LLM_API_KEY") or "").strip()
    return base + "/images/edits", ({"Authorization": f"Bearer {key}"} if key else {})


def _model() -> str:
    return (os.getenv("MODEL3D_MODEL") or "img-to-3d-tex").strip() or "img-to-3d-tex"


def _max_queue() -> int:
    return max(1, int(os.getenv("MODEL3D_MAX_QUEUE", "2") or 2))


def _kind(raw: bytes) -> str | None:
    if raw[:4] == b"glTF":
        return "glb"
    if raw[:3] == b"GIF":
        return "gif"
    if raw[:4] == b"\x89PNG":
        return "png"
    return None


TEXT_MODEL = "text-to-3d"


async def generate(session: aiohttp.ClientSession, source, style: str = "tex") -> dict[str, bytes]:
    """source 是圖片 (bytes, 檔名, content_type) 就走圖轉 3D（/images/edits）；是字串就走文字轉 3D（/images/generations，model=text-to-3d）。
    回傳 {"glb":…, "gif":…, "png":預覽圖, "src":依文字生成的原圖（只有文字轉 3D）}，gif、png 可能缺。
    連不上、逾時、5xx 丟 imagegen.Paused；4xx 丟 RuntimeError。"""
    url, headers = _endpoint()
    text_mode = isinstance(source, str)
    if text_mode:
        url = url.replace("/images/edits", "/images/generations")
        kw = {"json": {"model": TEXT_MODEL, "prompt": source}}
    else:
        form = aiohttp.FormData()
        form.add_field("model", STYLES.get(style) or _model())
        form.add_field("prompt", "3d")                      # API 要求要有，內容會被忽略
        form.add_field("image", source[0], filename=source[1], content_type=source[2])
        kw = {"data": form}
    try:
        async with session.post(url, headers=headers, timeout=aiohttp.ClientTimeout(total=2000, connect=15, sock_connect=15), **kw) as resp:
            body = await resp.json(content_type=None)
            if resp.status >= 500 or resp.status in (404, 408, 429):
                raise imagegen.Paused(f"HTTP {resp.status}：{str(body)[:200]}")
            if resp.status != 200:
                err = body.get("error") if isinstance(body, dict) else None
                msg = err.get("message") if isinstance(err, dict) else None
                raise RuntimeError(str(msg or body)[:300])
    except (aiohttp.ClientConnectionError, asyncio.TimeoutError) as e:
        raise imagegen.Paused(repr(e)) from e
    out: dict[str, bytes] = {}
    pngs: list[bytes] = []
    for item in body.get("data") or []:
        if not item.get("b64_json"):
            continue
        raw = base64.b64decode(item["b64_json"])
        k = _kind(raw)
        if k == "png":
            pngs.append(raw)
        elif k and k not in out:
            out[k] = raw
    del body
    if text_mode and pngs:
        out["src"] = pngs.pop()              # 最後一項永遠是依文字生成的原圖
    if pngs:
        out["png"] = pngs[0]
    if "glb" not in out:
        raise RuntimeError("回傳裡沒有 3D 模型")
    return out


def _tmp(raw: bytes, suffix: str) -> str:
    f = tempfile.NamedTemporaryFile(prefix="m3d_", suffix=suffix, delete=False)
    f.write(raw)
    f.close()
    return f.name


def _style(args: dict) -> str:
    return args.get("style") if args.get("style") in STYLES else "tex"


def tool_status(args: dict) -> str:
    if str(args.get("text") or "").strip():
        return "🧊 排進文字轉 3D 佇列（先生成圖再轉 3D，約 15 分鐘）"
    return f"🧊 排進 3D 佇列（{STYLE_NAMES[_style(args)]}，{STYLE_ETA[_style(args)]}）"


async def submit(session: aiohttp.ClientSession, user_id: int, say, source, style: str = "tex", source_text: str = "") -> str:
    """排一個 3D。source：圖片 (bytes, 檔名, content_type) 或英文描述（字串）。立刻回傳一句話；背景生成，好了呼叫 say(text, path) 貼出。"""
    global _waiting
    if not enabled():
        return "3D 功能目前沒開。"
    text_mode = isinstance(source, str)
    if text_mode:
        source = source.strip()[:400]
        if not source:
            return "沒有說要做什麼 3D。"
        if re.search(r"[一-鿿]", source):
            return "文字轉 3D 的描述要用英文，請先翻成英文再呼叫。"
        why = imagegen.check_prompt(source, source_text)
        if why:
            log.info("3D 被擋：%s｜%s", why, source[:80])
            return why + "（這個 3D 沒有做）"
    if _busy_users.get(user_id, 0) >= 1:
        return "你上一個 3D 還在處理，等它好了再要下一個。"
    if _waiting >= _max_queue():
        return "3D 排隊的人太多了（目前滿了），晚點再試。"
    ahead = _waiting + imagegen._waiting
    _waiting += 1
    _busy_users[user_id] = _busy_users.get(user_id, 0) + 1
    task = asyncio.create_task(_job(session, user_id, source, style, say))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
    wait = ahead * 60 + (900 if text_mode else 200)
    when = f"前面還有 {ahead} 個在排（畫圖、影片、3D 共用同一張顯卡），" if ahead else ""
    if text_mode:
        return f"🧊 排進文字轉 3D 了：{when}要先生成圖再轉 3D，預計約 {max(15, round(wait / 60))} 分鐘，好了會自動貼出生成的原圖、360° 轉圈 GIF 和三視角預覽圖。"
    return f"🧊 排進 3D 了（{STYLE_NAMES[style]}）：{when}預計約 {max(3, round(wait / 60))} 分鐘（平面卡通圖會久一點），好了會自動貼出 360° 轉圈 GIF 和三視角預覽圖。"


async def _job(session, user_id, source, style, say):
    global _waiting
    paths: list[str] = []
    try:
        async with imagegen._lock:
            t0 = time.time()
            res = await generate(session, source, style)
            took = round(time.time() - t0)
        log.info("3D 好了：%ds，%s", took, {k: len(v) for k, v in res.items()})
        if "src" in res:
            p = await asyncio.to_thread(imagegen._to_file, res["src"])
            paths.append(p)
            await say("", p)
        if "gif" in res:
            p = _tmp(res["gif"], ".gif")
            paths.append(p)
            await say("", p) if len(res["gif"]) <= imagegen.DISCORD_LIMIT else None
        if "png" in res:
            p = await asyncio.to_thread(imagegen._to_file, res["png"])      # 太大會自動轉 JPEG
            paths.append(p)
            await say("", p)
        note = f"🧊 3D 做好了（{took} 秒）"
        if "gif" not in res and "png" not in res:
            note += "，但預覽圖沒渲染出來"
        await say(note)
    except imagegen.Paused as e:
        log.warning("3D 服務暫停或連不上：%s", e)
        try:
            await say(PAUSED_REPLY)
        except Exception:
            pass
    except Exception as e:
        log.exception("做 3D 失敗")
        try:
            if "flat slab" in str(e):
                await say("🧊 這個 3D 做出來太扁平（像一塊板子），對方直接拒絕了。圖片請用「單一主體、背景乾淨」的圖；文字轉 3D 請換個描述，寫單一立體的物體。")
                return
            await say(f"🧊 這個 3D 做失敗了：{str(e)[:150]}　（換一張主體單一、背景乾淨的圖，或換個描述再試；結果太扁平會被拒絕）")
        except Exception:
            pass
    finally:
        _waiting = max(0, _waiting - 1)
        left = _busy_users.get(user_id, 1) - 1
        if left > 0:
            _busy_users[user_id] = left
        else:
            _busy_users.pop(user_id, None)
        for p in paths:
            try:
                os.unlink(p)
            except OSError:
                pass
