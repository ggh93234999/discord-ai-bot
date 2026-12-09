"""
模型切換與用量統計。

- /模型：只有機器人擁有者（或 .env 的 ADMIN_USER_IDS）能切換，切之前會先試打一次確認模型真的能用；選擇存在 state.json，重開後還在
- /頻道模型：只有擁有者能設，讓某個頻道（含討論串）固定用另一個模型，沒設的頻道用全域模型；存在 state.json 的 channel_models。
  目前頻道靠 contextvar（set_channel）傳進 current()，所以 call_model 不用改參數
- 用量：每次呼叫模型都記一筆（次數、輸入/輸出 token），按日期存在 state.json，/狀態 會顯示今天和近 7 天
- 本機模型（LOCAL_MODELS，預設只有 .env 的 LLM_MODEL）才會送 reasoning_effort / keep_alive 這類 Ollama 專用參數，
  線上模型（例如 deepseek）不送，避免被拒絕
"""

import asyncio
import json
import logging
import os
import time
from contextvars import ContextVar
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import aiohttp
import discord
from discord import app_commands

log = logging.getLogger("discord-ai-bot.models")

state: dict = {}
_save = lambda: None
BASE = ""
KEY = ""
DEFAULT = "qwen"
LOCAL: set[str] = set()
ADMINS: set[int] = set()
TZ = ZoneInfo("Asia/Taipei")
KEEP_DAYS = 30

OVERRIDE: ContextVar[str | None] = ContextVar("model_override", default=None)   # 明確指定這次呼叫用哪個模型（圖創區的伺服器設定）
CHANNEL: ContextVar[tuple] = ContextVar("model_channel_ids", default=())   # 目前這則訊息／指令所在的頻道（討論串會連上層頻道一起放）
_client: discord.Client | None = None
_owner_ids: set[int] | None = None
_models_cache: tuple[float, list[str]] = (0.0, [])


def setup(client: discord.Client, tree: app_commands.CommandTree, st: dict, save_fn, base: str, key: str,
          default: str, tz):
    global state, _save, BASE, KEY, DEFAULT, LOCAL, ADMINS, TZ, _client
    state, _save, BASE, KEY, DEFAULT, TZ, _client = st, save_fn, base, key, default, tz, client
    LOCAL = {m.strip() for m in os.getenv("LOCAL_MODELS", default).split(",") if m.strip()}
    ADMINS = {int(x) for x in os.getenv("ADMIN_USER_IDS", "").replace(" ", "").split(",") if x.isdigit()}
    st.setdefault("usage", {})

    @tree.command(name="模型", description="看或切換機器人用的 AI 模型（只有機器人擁有者能切）")
    @app_commands.describe(模型="要切換成哪個；不填就只是看現在用哪個")
    async def cmd_model(interaction: discord.Interaction, 模型: str = None):
        if not 模型:
            here = channel_model(interaction.channel_id)
            note = f"\n這個頻道固定用：**{label(here)}**（用 `/頻道模型` 管理）" if here else ""
            await interaction.response.send_message(await describe() + note, ephemeral=True)
            return
        if not await is_admin(interaction.user.id):
            await interaction.response.send_message("只有機器人擁有者可以切換模型。", ephemeral=True)
            return
        await interaction.response.defer()
        await interaction.followup.send(await switch(模型.strip(), interaction.user.display_name))

    @tree.command(name="頻道模型", description="（機器人擁有者專用）設定這個頻道固定用哪個 AI 模型；填「預設」就改回跟全域一樣")
    @app_commands.describe(模型="要用哪個模型；填「預設」＝這個頻道跟全域設定一樣；不填就只是看這個頻道和所有有設定的頻道")
    async def cmd_channel_model(interaction: discord.Interaction, 模型: str = None):
        if not await is_admin(interaction.user.id):
            await interaction.response.send_message("只有機器人擁有者可以設定頻道的模型。", ephemeral=True)
            return
        cid = interaction.channel_id
        if not 模型:
            await interaction.response.send_message(channel_report(cid), ephemeral=True)
            return
        await interaction.response.defer()
        await interaction.followup.send(await set_channel_model(cid, 模型.strip(), interaction.user.display_name))

    @tree.command(name="餘額", description="查模型服務的餘額（走 LiteLLM，只有機器人擁有者能查，結果大家看得到）")
    async def cmd_balance(interaction: discord.Interaction):
        if not await is_admin(interaction.user.id):
            await interaction.response.send_message("只有機器人擁有者可以查餘額。", ephemeral=True)
            return
        await interaction.response.defer()  # 大家都看得到
        await interaction.followup.send(await balance_text())

    @cmd_model.autocomplete("模型")
    async def ac_model(interaction: discord.Interaction, current: str):
        names = await chat_models()
        return [app_commands.Choice(name=n + ("（本機）" if n in LOCAL else "（線上，計費）"), value=n)
                for n in names if current.lower() in n.lower()][:25]

    @cmd_channel_model.autocomplete("模型")
    async def ac_channel_model(interaction: discord.Interaction, current: str):
        names = await chat_models()
        opts = [app_commands.Choice(name="預設（跟全域一樣）", value="預設")] + [
            app_commands.Choice(name=n + ("（本機）" if n in LOCAL else "（線上，計費）"), value=n) for n in names]
        return [o for o in opts if current.lower() in o.value.lower() or current in o.name][:25]


# ---------------------------------------------------------------- 目前模型

def set_channel(channel_id: int | None, parent_id: int | None = None) -> None:
    """告訴後面的 call_model「現在是在哪個頻道」（每則訊息／每個指令開頭呼叫一次）。"""
    CHANNEL.set(tuple(i for i in (channel_id, parent_id) if i))


def channel_model(channel_id: int | None = None) -> str | None:
    """這個頻道有沒有指定模型（沒指定回 None）；不給 channel_id 就看目前上下文的頻道。"""
    table = state.get("channel_models") or {}
    for cid in ((channel_id,) if channel_id else CHANNEL.get()):
        if str(cid) in table:
            return table[str(cid)]
    return None


def current() -> str:
    return OVERRIDE.get() or channel_model() or state.get("model") or DEFAULT


CHAT_EXCLUDE = ("draw-", "edit-")       # 清單裡不是聊天用的模型（畫圖、改圖、擴寫提示詞、音效、影片）
CHAT_EXCLUDE_EXACT = {"prompt-writer", "sfx", "video"}


async def chat_models() -> list[str]:
    return [n for n in await list_models() if not n.startswith(CHAT_EXCLUDE) and n not in CHAT_EXCLUDE_EXACT]


def is_local(model: str | None = None) -> bool:
    return (model or current()) in LOCAL


def label(model: str | None = None) -> str:
    m = model or current()
    return f"{m}（{'本機' if m in LOCAL else '線上，計費'}）"


async def is_admin(user_id: int) -> bool:
    global _owner_ids
    if user_id in ADMINS:
        return True
    if _owner_ids is None:
        try:
            info = await _client.application_info()
            _owner_ids = {info.team.owner_id} if info.team else {info.owner.id}
            if info.team:
                _owner_ids |= {m.id for m in info.team.members if m.role in (discord.TeamMemberRole.admin,)}
        except discord.HTTPException as e:
            log.warning("查不到機器人擁有者：%r", e)
            return False
    return user_id in _owner_ids


async def list_models() -> list[str]:
    global _models_cache
    if time.time() - _models_cache[0] < 60 and _models_cache[1]:
        return _models_cache[1]
    try:
        async with _client.http_session.get(f"{BASE}/models", headers={"Authorization": f"Bearer {KEY}"},
                                            timeout=aiohttp.ClientTimeout(total=6)) as r:
            data = await r.json(content_type=None)
        names = sorted(m["id"] for m in data["data"])
        _models_cache = (time.time(), names)
        return names
    except Exception as e:
        log.info("取得模型清單失敗：%r", e)
        return _models_cache[1] or [current()]


async def test_model(model: str) -> tuple[bool, str]:
    body = {"model": model, "max_tokens": 8, "messages": [{"role": "user", "content": "回一個字：好"}]}
    t0 = time.time()
    try:
        async with _client.http_session.post(f"{BASE}/chat/completions", json=body,
                                             headers={"Authorization": f"Bearer {KEY}"},
                                             timeout=aiohttp.ClientTimeout(total=90)) as r:
            data = await r.json(content_type=None)
            if r.status != 200:
                return False, f"HTTP {r.status}：{str(data)[:150]}"
        record(model, data.get("usage"))
        return True, f"{int((time.time() - t0) * 1000)} ms"
    except asyncio.TimeoutError:
        return False, "90 秒沒回應"
    except Exception as e:
        return False, f"{type(e).__name__}：{e}"


async def switch(model: str, who: str) -> str:
    names = await chat_models()
    if model not in names:
        return f"沒有 `{model}` 這個模型。可選：" + "、".join(f"`{n}`" for n in names)
    if model == current():
        return f"本來就在用 {label()}。"
    ok, detail = await test_model(model)
    if not ok:
        return f"❌ 沒有切換：`{model}` 試打失敗（{detail}），還是用 {label()}。"
    old = current()
    if model == DEFAULT:
        state.pop("model", None)
    else:
        state["model"] = model
    _save()
    log.info("%s 把模型從 %s 切到 %s", who, old, model)
    note = "" if model in LOCAL else "\n⚠️ 這是線上模型，聊天內容會送到對方伺服器，而且會計費。用完記得 `/模型 " + DEFAULT + "` 切回來。"
    return f"🔁 {who} 把模型從 **{old}** 切換成 **{label(model)}**（試打 {detail}）。{note}"


# ---------------------------------------------------------------- 餘額（從 LiteLLM 的轉發路徑查）
# .env 設定：
#   LLM_BALANCE_ENDPOINTS  要查的路徑，逗號分開，每項「顯示名稱=路徑」，例如
#                          DeepSeek=/deepseek/balance,Uncensored=/uncensored/credits
#                          路徑也可以直接寫完整網址（http 開頭）
#   LLM_BALANCE_BASE       路徑的前面接哪個位址（選填，預設用 LLM_BASE_URL 去掉結尾的 /v1）
#   LLM_BALANCE_KEY        帶在 Authorization: Bearer 的金鑰（選填，預設用 LLM_API_KEY）
# 回傳格式認得兩種：DeepSeek 的 balance_infos、以及 data.total_credits / total_usage；其他格式就直接顯示 JSON。

def _balance_endpoints() -> list[tuple[str, str]]:
    base = (os.getenv("LLM_BALANCE_BASE") or os.getenv("LLM_BASE_URL") or "").strip().rstrip("/")
    if base.endswith("/v1"):
        base = base[:-3]
    out = []
    for item in os.getenv("LLM_BALANCE_ENDPOINTS", "").split(","):
        item = item.strip()
        if not item:
            continue
        name, sep, path = item.partition("=")
        if not sep:
            name, path = item.strip("/").split("/")[0], item
        name, path = name.strip(), path.strip()
        url = path if path.startswith(("http://", "https://")) else f"{base}/{path.lstrip('/')}"
        out.append((name, url))
    return out


def _fmt_balance(data) -> str:
    if isinstance(data, dict) and data.get("balance_infos") is not None:
        sym = {"CNY": "¥", "USD": "$"}
        lines = []
        for b in data.get("balance_infos") or []:
            cur = b.get("currency", "")
            lines.append(f"**{sym.get(cur, '')}{b.get('total_balance')} {cur}**"
                         f"（儲值 {b.get('topped_up_balance')}，贈送 {b.get('granted_balance')}）")
        if not lines:
            return "查不到餘額資料。"
        ok = "✅ 可正常使用" if data.get("is_available") else "⚠️ 餘額不足，API 目前不能呼叫"
        return "\n".join(lines) + "\n" + ok
    d = data.get("data") if isinstance(data, dict) else None
    if isinstance(d, dict) and "total_credits" in d:
        try:
            total, used = float(d["total_credits"]), float(d.get("total_usage") or 0)
            return f"**${total - used:.2f} USD**"
        except (TypeError, ValueError):
            pass
    return "```json\n" + json.dumps(data, ensure_ascii=False)[:600] + "\n```"


async def _balance_one(name: str, url: str, key: str) -> str:
    try:
        async with _client.http_session.get(url, headers={"Authorization": f"Bearer {key}", "Accept": "application/json"},
                                            timeout=aiohttp.ClientTimeout(total=15)) as r:
            data = await r.json(content_type=None)
            if r.status in (401, 403):
                return f"❌ {name}：金鑰沒有權限（HTTP {r.status}），檢查 `LLM_BALANCE_KEY` / `LLM_API_KEY`。"
            if r.status == 404:
                return f"❌ {name}：找不到這個路徑（404），檢查 LiteLLM 有沒有設這條轉發。"
            if r.status != 200:
                return f"❌ {name}：HTTP {r.status}　{str(data)[:200]}"
    except asyncio.TimeoutError:
        return f"❌ {name}：連線逾時，等一下再試。"
    except Exception as e:
        return f"❌ {name}：{type(e).__name__}：{e}"
    return f"💰 {name}\n{_fmt_balance(data)}"


async def balance_text() -> str:
    eps = _balance_endpoints()
    if not eps:
        return ("還沒設定要查哪裡。在 `.env` 加一行，例如 "
                "`LLM_BALANCE_ENDPOINTS=DeepSeek=/deepseek/balance,Uncensored=/uncensored/credits`，再重開機器人。")
    key = (os.getenv("LLM_BALANCE_KEY") or os.getenv("LLM_API_KEY") or "").strip()
    return "\n\n".join(await asyncio.gather(*[_balance_one(n, u, key) for n, u in eps]))


# ---------------------------------------------------------------- 用量

def record(model: str, usage: dict | None) -> None:
    day = datetime.now(TZ).strftime("%Y-%m-%d")
    days = state.setdefault("usage", {})
    e = days.setdefault(day, {}).setdefault(model, {"calls": 0, "prompt": 0, "completion": 0})
    e["calls"] += 1
    if isinstance(usage, dict):
        e["prompt"] += int(usage.get("prompt_tokens") or 0)
        e["completion"] += int(usage.get("completion_tokens") or 0)
    for d in sorted(days)[:-KEEP_DAYS]:
        del days[d]
    try:
        _save()
    except OSError as err:
        log.warning("存用量失敗：%r", err)


def _sum(days: list[str]) -> dict[str, dict]:
    tot: dict[str, dict] = {}
    for d in days:
        for m, e in state.get("usage", {}).get(d, {}).items():
            t = tot.setdefault(m, {"calls": 0, "prompt": 0, "completion": 0})
            for k in t:
                t[k] += e.get(k, 0)
    return tot


def _fmt(tot: dict[str, dict]) -> str:
    if not tot:
        return "沒有紀錄"
    lines = []
    for m, e in sorted(tot.items()):
        lines.append(f"`{m}`{'' if m in LOCAL else ' 💰'}：{e['calls']} 次，輸入 {e['prompt']:,} / 輸出 {e['completion']:,} token")
    return "\n".join(lines)


def usage_text() -> str:
    now = datetime.now(TZ)
    today = now.strftime("%Y-%m-%d")
    week = [(now - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(7)]
    return f"**今天**\n{_fmt(_sum([today]))}\n**近 7 天**\n{_fmt(_sum(week))}"


def channel_report(channel_id: int | None) -> str:
    table = state.get("channel_models") or {}
    here = table.get(str(channel_id))
    lines = ["這個頻道：" + (f"固定用 **{label(here)}**" if here else f"沒有指定，跟全域一樣（**{label(state.get('model') or DEFAULT)}**）")]
    others = [(k, v) for k, v in table.items() if k != str(channel_id)]
    if others:
        lines.append("其他有指定模型的頻道：\n" + "\n".join(f"<#{k}> → {label(v)}" for k, v in others))
    lines.append("用 `/頻道模型 模型名稱` 設定這個頻道，`/頻道模型 預設` 改回全域。")
    return "\n".join(lines)


async def set_channel_model(channel_id: int, model: str, who: str) -> str:
    table = state.setdefault("channel_models", {})
    if model in ("預設", "default", "clear", "清除"):
        if table.pop(str(channel_id), None) is None:
            return "這個頻道本來就沒有指定模型，跟全域一樣。"
        _save()
        log.info("%s 把頻道 %s 的模型改回預設", who, channel_id)
        return f"🔁 {who} 把這個頻道的模型改回跟全域一樣（**{label(state.get('model') or DEFAULT)}**）。"
    names = await chat_models()
    if model not in names:
        return f"沒有 `{model}` 這個模型。可選：" + "、".join(f"`{n}`" for n in names)
    if table.get(str(channel_id)) == model:
        return f"這個頻道本來就固定用 {label(model)}。"
    ok, detail = await test_model(model)
    if not ok:
        return f"❌ 沒有設定：`{model}` 試打失敗（{detail}）。"
    table[str(channel_id)] = model
    _save()
    log.info("%s 把頻道 %s 的模型設成 %s", who, channel_id, model)
    note = "" if model in LOCAL else "\n⚠️ 這是線上模型，這個頻道的聊天內容會送到對方伺服器，而且會計費。"
    return f"🔁 {who} 把這個頻道固定用 **{label(model)}**（試打 {detail}）。其他頻道不受影響。{note}"


async def describe() -> str:
    names = await chat_models()
    return (f"目前使用：**{label()}**\n可選：" + "、".join(f"`{n}`" + ("" if n in LOCAL else "💰") for n in names) +
            "\n（💰 = 線上模型，會計費；用 `/模型 模型名稱` 切換，只有擁有者能切）")
