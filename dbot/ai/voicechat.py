"""語音對話（原型階段）：讓大笨bot 在語音頻道「聽」人說話。

Discord 語音現在有 DAVE 端對端加密；收音套件 discord-ext-voice-recv 只解了傳輸層，
這裡在它解完傳輸層之後，再用 discord.py 自帶的 DAVE session（davey）補解一層。
指令：/對話（開始）、/結束對話。
"""
import asyncio
import io
import logging
import time
import wave

import aiohttp
import discord
from discord import app_commands
from discord.ext import voice_recv

from dbot.core import models
from dbot.core.config import LLM_API_KEY, LLM_BASE_URL

log = logging.getLogger(__name__)

try:
    import davey
except Exception:       # 沒裝就當作沒有 DAVE
    davey = None


OPUS_SILENCE = b"\xf8\xff\xfe"      # Opus 的靜音幀


class DaveDecryptor:
    """包住 voice_recv 的傳輸層解密，再補一層 DAVE 解密。"""

    def __init__(self, inner, vc, stats: dict):
        self.inner, self.vc, self.stats = inner, vc, stats

    def __getattr__(self, name):
        return getattr(self.inner, name)

    def decrypt_rtp(self, packet):
        data = self.inner.decrypt_rtp(packet)
        st = self.stats
        st["pkts"] += 1
        conn = getattr(self.vc, "_connection", None)
        sess = getattr(conn, "dave_session", None)
        if davey is None or sess is None or not getattr(conn, "dave_protocol_version", 0):
            st["plain"] += 1
            return data
        uid = self.vc._ssrc_to_id.get(packet.ssrc)
        if uid is None:
            st["noid"] += 1
            return data
        try:
            out = sess.decrypt(uid, davey.MediaType.audio, bytes(data))
            st["dave_ok"] += 1
            return out
        except Exception as e:
            st["dave_fail"] += 1
            st["last_err"] = f"{type(e).__name__}: {e}"[:160]
            return OPUS_SILENCE        # 沒解開的資料丟給 Opus 會 corrupted stream、讓整個收音停掉


def _wav16k(pcm48: bytes) -> bytes:
    """48kHz 雙聲道 → 16kHz 單聲道 wav（用 ffmpeg，同步執行；只在背景執行緒呼叫）。"""
    import subprocess
    p = subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "s16le", "-ar", "48000", "-ac", "2", "-i", "pipe:0",
                        "-ar", "16000", "-ac", "1", "-f", "wav", "pipe:1"], input=pcm48, capture_output=True, timeout=30)
    return p.stdout


async def transcribe(wav: bytes, prompt: str = "", model: str = "whisper-stt") -> str:
    form = aiohttp.FormData()
    form.add_field("model", model)
    if model != "deepseek-asr":          # DeepSeek 自動偵測語言、輸出已是繁體，不用送這兩個
        form.add_field("language", "zh")
        if prompt:
            form.add_field("prompt", prompt)
    form.add_field("file", wav, filename="a.wav", content_type="audio/wav")
    headers = {"Authorization": f"Bearer {LLM_API_KEY}"} if LLM_API_KEY else {}
    async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=40)) as s:
        async with s.post(f"{LLM_BASE_URL}/audio/transcriptions", data=form, headers=headers) as r:
            j = await r.json()
            if r.status != 200:
                raise RuntimeError(str(j)[:200])
            return (j.get("text") or "").strip()


async def join_recv(channel: discord.VoiceChannel) -> voice_recv.VoiceRecvClient:
    """用能收音的 VoiceClient 進頻道；原本是一般的就先退出再重進。"""
    vc = channel.guild.voice_client
    if vc is not None and not isinstance(vc, voice_recv.VoiceRecvClient):
        try:
            await asyncio.wait_for(vc.disconnect(force=True), timeout=10)
        except Exception:
            log.exception("離開原本的語音連線失敗")
        vc = None
    if vc is None:
        vc = await channel.connect(cls=voice_recv.VoiceRecvClient, self_deaf=False)
    elif vc.channel.id != channel.id:
        await vc.move_to(channel)
    return vc


def setup(client, tree: app_commands.CommandTree, call_model=None, persona=None):
    if call_model is not None and persona is not None:
        setup_chat(client, tree, call_model, persona)

# ====================================================================== 語音對話（/對話、/結束對話）
import audioop
import os
import re
import tempfile
import threading
from collections import deque

try:
    import edge_tts
except Exception:
    edge_tts = None
try:
    import opencc
    _S2T = opencc.OpenCC("s2tw")
except Exception:
    _S2T = None

from dbot.ai.llm import clean_text
from dbot.ai.nudges import strip_meta

QWEN_TTS_MODEL = (os.getenv("QWEN_TTS_MODEL") or "tts-qwen").strip()
QWEN_TTS_VOICE = (os.getenv("QWEN_TTS_VOICE") or "vivian").strip()
QWEN_VOICES = {"台灣女聲": "tw_female", "台灣男聲": "tw_male", "Vivian": "vivian", "Serena": "serena", "Uncle Fu": "uncle_fu", "Ryan": "ryan", "Aiden": "aiden",
               "Ono Anna": "ono_anna", "Sohee": "sohee", "Eric": "eric", "Dylan": "dylan"}
QWEN_TTS_SPEED = float(os.getenv("QWEN_TTS_SPEED") or 1.0)
STT_MODELS = {"Breeze（台灣國語・預設）": "whisper-breeze", "Qwen3": "whisper-qwen3", "Whisper": "whisper-stt", "DeepSeek（雲端・計費）": "deepseek-asr"}
DEFAULT_STT = "whisper-breeze"
VOICES = {"曉臻（微軟・女・預設）": "zh-TW-HsiaoChenNeural", "曉雨（微軟・女）": "zh-TW-HsiaoYuNeural", "雲哲（微軟・男）": "zh-TW-YunJheNeural"}
# 選單裡把兩種引擎的聲音合成一份；值是「引擎:聲音」，選了哪個就自動用對應的引擎
DEEPSEEK_TTS_MODEL = "deepseek-tts"
DEEPSEEK_VOICES = {"Stella（女）": "stella", "Tide（男）": "tide"}
ALL_VOICES = {**{n: f"edge:{v}" for n, v in VOICES.items()}, **{f"{n}（Qwen）": f"qwen:{v}" for n, v in QWEN_VOICES.items()},
              **{f"{n}（DeepSeek・計費）": f"deepseek:{v}" for n, v in DEEPSEEK_VOICES.items()}}
THR = 350                 # 音量門檻（16 位元 PCM 的 rms）；Discord 端已經做過降噪，說話遠高於這個
END_SILENCE = 0.85        # 這麼久沒聲音就當作說完一句
MIN_VOICED = 0.35         # 一句話至少要有這麼久的聲音，太短當雜音
MAX_UTT = 25              # 一句最長秒數
PREROLL = 12              # 開口前多留 12 個 20ms 片段（240ms），避免第一個字被切掉
BARGE_ENABLED = False      # 是否允許「機器人說話時你開口就打斷它」（關閉：它會把話說完，你說的話照常收音、排隊）
BARGE_FRAMES = 12         # 機器人說話時連續 240ms 有聲音才打斷它（太短容易被自己的回音或雜音誤打斷）
BARGE_GRACE = 1.2         # 機器人開口後這麼久內不接受打斷，避免剛說一個字就被切掉
VOICE_MODEL = (os.getenv("VOICE_MODEL") or "deepseek").strip()    # 語音對話用的模型；.env 設 VOICE_MODEL=off 就改回跟著頻道／全域設定
if VOICE_MODEL.lower() in ("off", "none", ""):
    VOICE_MODEL = ""
HISTORY_MAX = 30          # 回答前看最近幾則對話（你說的和它回的各算一則）
MAX_PENDING = 10          # 最多排幾句（bot 說話或思考時，你講的話先排著）
STALE_SEC = 90            # 排隊超過這麼久的句子才丟掉
IDLE_END = 600            # 10 分鐘沒人說話就自動離開
STT_HINT = "以下是台灣人的日常對話，使用繁體中文。大笨bot。"
HALLU = ("字幕", "订阅", "訂閱", "謝謝收看", "謝謝觀看", "感謝觀看", "感谢观看", "Amara", "點贊", "点赞", "請不吝", "明鏡", "中文字幕")
VOICE_RULES = ("\n\n【現在是語音對話】你在跟人用說的聊天：用台灣口語，直接回答，一次只講 1～3 句、總共不要超過 80 字；"
               "不要用條列、標題、粗體、表情符號、網址或括號；數字和英文縮寫照唸得出來的方式寫。聽起來像朋友講話，不要像在寫文章。"
               "這個對話沒有工具可以用：不能播歌、查網路或畫圖，被要求時簡短說這裡不行、可以去文字頻道叫你做。")

NO_REPLY_RE = re.compile(r"[\[【(（]\s*不回\s*[\]】)）]")
WAKE_RE = re.compile(r"大[笨本奔]|笨笨|bot|機器人|機器 ?人", re.I)           # 叫它的名字（辨識有時會把「笨」聽成「本」「奔」）
FOLLOW_WINDOW = 20        # 它剛說完話這麼久以內，對方接話算「還在跟它對話」
INCOMPLETE_WAIT = 1.6     # 句子看起來沒說完時，再多等這麼久看對方有沒有接著說
INCOMPLETE_RE = re.compile(r"(那個|就是|然後|因為|但是|可是|所以|而且|或是|還有|我覺得|比如|像是|如果|的話|嗯|呃|欸)[\s，,、…⋯.﹑]*$")
AUTO_RULES_ALL = ("\n【要不要回由你決定，預設保持安靜】依下面【狀態】判斷：①「有人叫你」是「是」→ 回。②「正在跟你對話中」是「是」，而且對方像是在接你的話或回你 → 回。"
                  "③有人明確問你問題、請你幫忙 → 回。其他情況一律只輸出 [不回] 這四個字，什麼都不要多說：人和人之間的對話、笑聲、感嘆、附和、"
                  "沒說完的半句話、跟你無關的話題、像辨識錯誤的亂碼。拿不準就不回。")
AUTO_RULES_ONE = ("\n【要不要回由你決定，預設要回】對方多半是在跟你說話。只有這些情況只輸出 [不回] 這四個字、什麼都不要多說：笑聲、單純的感嘆或附和、自言自語、"
                  "明顯在跟旁邊的人說話、話只說到一半（像「就是…」「因為那個」，等他說完再回）、雜音或辨識錯誤的亂碼。拿不準的時候就回。")


def _incomplete(text: str) -> bool:
    """這句看起來沒說完（結尾是逗號、刪節號或連接詞）。"""
    t = text.strip()
    return bool(t) and (t[-1] in "，,、…⋯﹑" or bool(INCOMPLETE_RE.search(t)))


def _meaningful(text: str) -> int:
    return len(re.sub(r"[\W_]+", "", text))

sessions: dict[int, "VoiceSession"] = {}


def _patch_opus_decoder():
    """voice_recv 的封包路由只要解碼丟出例外就會整個停止收音（bot 還在頻道裡卻再也聽不到）；改成只丟掉那一包。"""
    from discord.ext.voice_recv import opus as _vr_opus
    orig = _vr_opus.PacketDecoder._decode_packet
    if getattr(orig, "_safe", False):
        return

    def safe(self, packet):
        try:
            return orig(self, packet)
        except Exception as e:
            log.warning("語音解碼失敗，略過這一包（%r）", e)
            return packet, b"\x00" * 3840      # 20ms 的靜音（48kHz、雙聲道、16 位元）
    safe._safe = True
    _vr_opus.PacketDecoder._decode_packet = safe


_patch_opus_decoder()


def _pcm_to_wav16k(pcm48: bytes) -> bytes:
    return _wav16k(pcm48)


class ConvSink(voice_recv.AudioSink):
    """在收音的執行緒裡用音量切句；切好的句子由事件迴圈那邊定時來取。"""

    def __init__(self, sess):
        super().__init__()
        self.s = sess
        self.lock = threading.Lock()
        self.cur: dict[int, dict] = {}
        self.run: dict[int, int] = {}

    def wants_opus(self) -> bool:
        return False

    def write(self, user, data):
        if user is None or not data.pcm or not self.s.allowed(user.id):
            return
        pcm = bytes(data.pcm)
        try:
            loud = audioop.rms(pcm[: len(pcm) // 2 * 2], 2) > THR
        except Exception:
            return
        now = time.monotonic()
        with self.lock:
            c = self.cur.setdefault(user.id, {"buf": None, "voiced": 0, "last": 0.0, "t0": 0.0, "pre": deque(maxlen=PREROLL), "name": ""})
            c["name"] = getattr(user, "display_name", str(user.id))
            if c["buf"] is None:
                if loud:
                    c["buf"] = bytearray(b"".join(c["pre"])); c["pre"].clear(); c["buf"].extend(pcm)
                    c["voiced"] = 1; c["last"] = c["t0"] = now
                else:
                    c["pre"].append(pcm)
            else:
                c["buf"].extend(pcm)
                if loud:
                    c["voiced"] += 1; c["last"] = now
        self.run[user.id] = self.run.get(user.id, 0) + 1 if loud else 0
        if BARGE_ENABLED and loud and self.s.speaking and self.run[user.id] >= BARGE_FRAMES and time.monotonic() - self.s.speak_t0 > BARGE_GRACE:
            self.s.loop.call_soon_threadsafe(self.s.interrupt)

    def take_ready(self):
        out, now = [], time.monotonic()
        with self.lock:
            for uid, c in self.cur.items():
                if c["buf"] is not None and (now - c["last"] > END_SILENCE or now - c["t0"] > MAX_UTT):
                    buf, voiced = bytes(c["buf"]), c["voiced"]
                    c["buf"] = None; c["voiced"] = 0
                    if voiced * 0.02 >= MIN_VOICED:
                        out.append((c["last"], uid, c["name"], buf))
        out.sort(key=lambda x: x[0])           # 照誰先說完排，不是照使用者代號
        return out

    def cleanup(self):
        pass


def _trim_sentence(t: str, n: int) -> str:
    """超過 n 字就在最後一個句號／逗號等處切，不要切在句子中間。"""
    if len(t) <= n:
        return t
    cut = max(t.rfind(c, 0, n) for c in "。！？!?；;，,、")
    return t[: cut + 1] if cut > n * 0.5 else t[:n]


def _tts_text(t: str) -> str:
    t = re.sub(r"https?://\S+", "", t)
    t = re.sub(r"[*_`#>~|]", "", t)
    t = re.sub(r"[\U00010000-\U0010ffff☀-➿️]", "", t)     # 表情符號念不出來
    t = re.sub(r"\s+", " ", t).strip()
    return _trim_sentence(t, 500)


class VoiceSession:
    def __init__(self, guild, vc, text_ch, owner_id, everyone, voice, call_model, persona, stt=DEFAULT_STT, auto=True, engine="edge", qwen_voice=""):
        self.guild, self.vc, self.text_ch, self.owner_id, self.everyone, self.voice = guild, vc, text_ch, owner_id, everyone, voice
        self.stt = stt
        self.auto = auto
        self.engine = engine
        self.last_bot_end = 0.0               # 它上一次說完話的時間（monotonic）
        self.qwen_voice = qwen_voice or QWEN_TTS_VOICE
        self.call_model, self.persona = call_model, persona
        self.loop = asyncio.get_running_loop()
        self.speaking = False
        self.speak_t0 = 0.0
        self.cut = False
        self.history: list[dict] = []
        self.pending: list = []                  # (說完的時間, 名字, 辨識工作, 收到的時間)；辨識在句子切好就立刻開始
        self.ready = asyncio.Event()
        self.sink = ConvSink(self)
        self.tasks: list[asyncio.Task] = []
        self.last_act = time.monotonic()
        self.closed = False
        self.stats = {"pkts": 0, "plain": 0, "noid": 0, "dave_ok": 0, "dave_fail": 0, "last_err": ""}

    def allowed(self, uid: int) -> bool:
        return self.everyone or uid == self.owner_id

    def _listen(self):
        self.vc.listen(self.sink)
        self.vc._reader.decryptor = DaveDecryptor(self.vc._reader.decryptor, self.vc, self.stats)

    def start(self):
        self._listen()
        self.tasks = [asyncio.create_task(self._watch()), asyncio.create_task(self._work())]

    def interrupt(self):
        if self.speaking and self.vc.is_playing():
            self.cut = True
            self.vc.stop_playing()         # 注意：voice_recv 的 vc.stop() 會連「收音」一起停掉，打斷只能停播放

    async def say_text(self, text: str):
        try:
            await self.text_ch.send(text[:1900], allowed_mentions=discord.AllowedMentions.none())
        except Exception:
            pass

    async def _watch(self):
        while not self.closed:
            await asyncio.sleep(0.1)
            for t_end, uid, name, pcm in self.sink.take_ready():
                self.last_act = time.monotonic()
                task = asyncio.create_task(self._transcribe_one(uid, name, pcm))      # 不用等輪到它，現在就辨識（bot 說話時也一樣）
                self.pending.append((t_end, name, task, time.monotonic()))
                while len(self.pending) > MAX_PENDING:
                    old = self.pending.pop(0)
                    old[2].cancel()
                    log.info("語音對話：排隊太多，丟掉最舊的一句（%s）", old[1])
                self.ready.set()
            if self.vc.is_connected() and not self.vc.is_listening():
                log.warning("語音對話：收音停了（連線還在），重新開始收音")
                try:
                    self._listen()
                except Exception:
                    log.exception("重新開始收音失敗")
                    await asyncio.sleep(3)
            humans = [m for m in getattr(self.vc.channel, "members", []) if not m.bot]
            if not humans or time.monotonic() - self.last_act > IDLE_END or not self.vc.is_connected():
                why = "頻道裡沒人了" if not humans else ("太久沒人說話" if self.vc.is_connected() else "語音斷線了")
                asyncio.create_task(self.close(f"👋 {why}，語音對話結束。"))
                return

    def _take_tasks(self) -> list:
        batch, self.pending = sorted(self.pending, key=lambda x: x[0]), []
        now, tasks = time.monotonic(), []
        for t_end, name, task, t_in in batch:
            if now - t_in > STALE_SEC:
                log.info("語音對話：%s 的一句等太久（%.0fs），略過", name, now - t_in)
                task.cancel()
                continue
            tasks.append(task)
        return tasks

    async def _work(self):
        while not self.closed:
            await self.ready.wait()
            await asyncio.sleep(0.25)                 # 稍等一下，讓差不多同時說完的幾句一起處理
            self.ready.clear()
            tasks = self._take_tasks()
            if not tasks:
                continue
            results = [r for r in await asyncio.gather(*tasks, return_exceptions=True) if isinstance(r, tuple)]   # 照說話先後
            for _ in range(2):                        # 最後一句看起來沒說完：多等一下，把他接著說的合進來
                if not results or not _incomplete(results[-1][1]):
                    break
                await asyncio.sleep(INCOMPLETE_WAIT)
                more = self._take_tasks()
                if not more:
                    break
                self.ready.clear()
                results += [r for r in await asyncio.gather(*more, return_exceptions=True) if isinstance(r, tuple)]
            if not results:
                continue
            try:
                await self._handle_batch(results)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("語音對話處理失敗")

    async def _transcribe_one(self, uid: int, name: str, pcm: bytes):
        t0 = time.time()
        wav = await asyncio.to_thread(_wav16k, pcm)
        try:
            text = await transcribe(wav, STT_HINT, self.stt)
        except Exception as e:
            log.warning("語音辨識失敗（%s）：%r", self.stt, e)
            return None
        if _S2T:
            text = _S2T.convert(text)
        text = re.sub(r"(.)\1{5,}", r"\1", text.strip())       # 辨識幻覺常出現一長串重複的字或符號
        if len(re.sub(r"[\W_]+", "", text)) < 2 or (len(text) < 25 and any(h in text for h in HALLU)):
            log.info("語音對話：忽略（%r）", text)
            return None
        log.info("語音對話：%s 說「%s」（%s 辨識 %.1fs）", name, text, self.stt, time.time() - t0)
        return name, text

    async def _handle_batch(self, res):
        """一次處理好幾個人的句子（已辨識好、照說話先後排好）：只呼叫一次模型、只回答一次。"""
        t1 = time.time()
        merged: list = []                         # 同一個人連續說的幾句併成一句
        for name, text in res:
            if merged and merged[-1][0] == name:
                merged[-1] = (name, merged[-1][1].rstrip("，,、 ") + "，" + text)
            else:
                merged.append((name, text))
        res = merged
        for name, text in res:                    # 文字頻道也照說話先後貼
            await self.say_text(f"🎙️ **{name}**：{text}")
        wake = any(WAKE_RE.search(t) for _, t in res)
        since = time.monotonic() - self.last_bot_end if self.last_bot_end else 9999
        follow = since < FOLLOW_WINDOW
        if self.auto and not wake and not follow and all(_meaningful(t) < 4 and not re.search(r"[?？嗎呢]", t) for _, t in res):
            log.info("語音對話：太短、沒叫它也不是在接話，略過（%s）", "；".join(t for _, t in res)[:60])
            return
        if len(res) == 1 and not self.everyone:
            content = res[0][1]
        else:
            content = "；".join(f"{name}說：{text}" for name, text in res)
        self.history.append({"role": "user", "content": content})
        del self.history[:-HISTORY_MAX]
        try:
            from dbot.core import models
            ch = self.text_ch
            models.set_channel(ch.id, getattr(ch, "parent_id", None))
            if VOICE_MODEL:
                models.OVERRIDE.set(VOICE_MODEL)       # 語音固定用這個模型，不管頻道或全域設定
        except Exception:
            pass
        rules = VOICE_RULES + ("\n這次有好幾個人幾乎同時在說話：用一小段話一起回應，每個人都照顧到，不要一個一個分開講。" if len(res) > 1 else "")
        if self.auto:
            rules += AUTO_RULES_ALL if self.everyone else AUTO_RULES_ONE
            rules += (f"\n【狀態】有人叫你名字：{'是' if wake else '否'}；正在跟你對話中：{'是（你 %d 秒前剛說完話）' % since if follow else '否'}。")
        messages = [{"role": "system", "content": self.persona() + rules}, *self.history]
        for attempt in range(2):
            try:
                reply = await self.call_model(messages, use_tools=False, max_tokens=400)
                break
            except (aiohttp.ClientError, asyncio.TimeoutError) as e:
                if attempt == 1:
                    raise
                log.warning("語音對話：呼叫模型連線失敗，重試（%r）", e)
        ans = strip_meta(clean_text(reply.get("content"))).strip()
        if len(ans) >= 250:
            ans = _trim_sentence(ans, 400)         # 模型講太長被截斷時，至少停在完整的一句
        t2 = time.time()
        if NO_REPLY_RE.search(ans):
            ans = NO_REPLY_RE.sub("", ans).strip()
            if len(re.sub(r"[\W_]+", "", ans)) < 3:      # 整句只有「不回」：這次不開口
                log.info("語音對話：AI 決定不回（%s）", "；".join(f"{n}：{t}" for n, t in res)[:80])
                self.last_act = time.monotonic()
                return
        if not ans:
            return
        self.history.append({"role": "assistant", "content": ans})
        await self.say_text(f"🔊 {ans}")
        log.info("語音對話：回答（%d 人，思考 %.1fs）：%s", len(res), t2 - t1, ans[:80])
        await self.speak(ans)

    async def _tts_qwen(self, text: str, path: str):
        """丟給 LiteLLM 的 tts-qwen（POST /audio/speech），回來是 mp3。"""
        headers = {"Authorization": f"Bearer {LLM_API_KEY}"} if LLM_API_KEY else {}
        if self.engine == "deepseek":
            body = {"model": DEEPSEEK_TTS_MODEL, "input": text, "voice": self.qwen_voice, "response_format": "mp3"}
        else:
            body = {"model": QWEN_TTS_MODEL, "input": text, "voice": self.qwen_voice, "response_format": "mp3", "speed": QWEN_TTS_SPEED}
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=90, connect=10)) as sess:
            async with sess.post(f"{LLM_BASE_URL}/audio/speech", json=body, headers=headers) as r:
                data = await r.read()
                if r.status != 200 or len(data) < 500:
                    raise RuntimeError(f"HTTP {r.status}：{data[:150]!r}")
        with open(path, "wb") as f:
            f.write(data)

    async def _tts(self, text: str, i: int) -> str:
        path = os.path.join(tempfile.gettempdir(), f"vc_{self.guild.id}_{int(time.time() * 1000)}_{i}.mp3")
        if self.engine in ("qwen", "deepseek"):
            label = "DeepSeek" if self.engine == "deepseek" else "Qwen"
            for attempt in range(2):
                try:
                    await self._tts_qwen(text, path)
                    return path
                except Exception as e:
                    log.warning("%s 語音合成失敗（第 %d 次）：%r", label, attempt + 1, e)
                    await asyncio.sleep(0.5)
            log.warning("%s 語音合成連續失敗，這一段改用微軟語音", label)
        for attempt in range(3):             # edge-tts 偶爾回「沒收到音訊」，重試幾次
            try:
                await edge_tts.Communicate(text, self.voice, rate="+8%").save(path)
                return path
            except Exception as e:
                if attempt == 2:
                    raise
                log.warning("語音合成失敗，重試（%r）", e)
                await asyncio.sleep(0.7)

    async def speak(self, text: str):
        text = _tts_text(text)
        if not text or edge_tts is None or self.closed or not self.vc.is_connected():
            return
        if self.vc.is_playing():          # 頻道裡正在放別的聲音（音樂），不搶
            return
        # 切成幾小段，全部同時合成；第一段好了就先播，播的時候後面的已經在合成
        parts, cur = [], ""
        for piece in re.split(r"(?<=[。！？!?；;，,、])", text):
            cur += piece
            if len(cur) >= 10:
                parts.append(cur); cur = ""
        if cur:
            if parts and len(cur) < 6:
                parts[-1] += cur
            else:
                parts.append(cur)
        if len(parts) > 5:                          # 超過 5 段就把後面的併成最後一段，不要丟掉
            parts = parts[:4] + ["".join(parts[4:])]
        tasks = [asyncio.create_task(self._tts(t, i)) for i, t in enumerate(parts)]
        paths: list[str] = []
        self.cut = False
        try:
            for t in tasks:
                path = await t
                paths.append(path)
                if self.cut or self.closed or not self.vc.is_connected():
                    break
                done = asyncio.Event()
                self.speaking = True
                self.speak_t0 = time.monotonic()
                self.vc.play(discord.FFmpegPCMAudio(path), after=lambda e: self.loop.call_soon_threadsafe(done.set))
                await done.wait()
                if self.cut:
                    break
        except Exception:
            log.exception("語音合成／播放失敗")
        finally:
            self.speaking = False
            for t in tasks:
                t.cancel()
            for pth in paths:
                try:
                    os.remove(pth)
                except OSError:
                    pass
            self.last_act = self.last_bot_end = time.monotonic()

    async def close(self, msg: str = ""):
        if self.closed:
            return
        self.closed = True
        sessions.pop(self.guild.id, None)
        for t in self.tasks:
            if t is not asyncio.current_task():
                t.cancel()
        try:
            self.vc.stop_listening()
        except Exception:
            pass
        try:
            if self.vc.is_playing():
                self.vc.stop()
            await asyncio.wait_for(self.vc.disconnect(force=True), timeout=10)
        except Exception:
            pass
        if msg:
            await self.say_text(msg)


def setup_chat(client, tree: app_commands.CommandTree, call_model, persona):
    @tree.command(name="對話", description="進你的語音頻道，直接用說的跟大笨bot 聊天（說完它會用語音回答）")
    @app_commands.describe(聲音="大笨bot 說話的聲音：微軟（雲端）或 Qwen（丟給 GOOD 轉語音），選了就自動用對應的", 全員="打開的話頻道裡每個人說的它都會回；預設只回應你",
                           辨識="用哪個語音辨識模型聽你說話（預設 Breeze，針對台灣國語）", 回應="要不要回話：交給 AI 判斷（預設），或每句都回")
    @app_commands.choices(聲音=[app_commands.Choice(name=n, value=v) for n, v in ALL_VOICES.items()],
                          辨識=[app_commands.Choice(name=n, value=v) for n, v in STT_MODELS.items()],
                          回應=[app_commands.Choice(name="AI 判斷要不要回（預設）", value="auto"), app_commands.Choice(name="每句都回", value="always")])
    async def cmd_talk(interaction: discord.Interaction, 聲音: app_commands.Choice[str] = None, 全員: bool = False, 辨識: app_commands.Choice[str] = None, 回應: app_commands.Choice[str] = None):
        m = interaction.user
        if interaction.guild is None or not isinstance(m, discord.Member) or not m.voice or not m.voice.channel:
            await interaction.response.send_message("先進一個語音頻道，我才知道要去哪裡聽你說話。", ephemeral=True)
            return
        if edge_tts is None:
            await interaction.response.send_message("語音合成套件沒裝好，這個功能暫時不能用。", ephemeral=True)
            return
        g = interaction.guild
        if g.id in sessions:
            s = sessions[g.id]
            await interaction.response.send_message(f"我已經在 {s.vc.channel.mention} 跟人對話了，要先用 `/結束對話`。", ephemeral=True)
            return
        vc0 = g.voice_client
        if vc0 is not None and (vc0.is_playing() or vc0.is_paused()):
            await interaction.response.send_message("音樂還在播，先讓它停下來（例如叫它離開語音頻道）再開始對話。", ephemeral=True)
            return
        await interaction.response.send_message("🎧 進頻道中…")
        try:
            vc = await join_recv(m.voice.channel)
        except Exception as e:
            log.exception("對話：進語音失敗")
            await interaction.edit_original_response(content=f"進不了語音頻道：{e}")
            return
        engine, _, vname = (聲音.value if 聲音 else "edge:zh-TW-HsiaoChenNeural").partition(":")
        s = VoiceSession(g, vc, interaction.channel, m.id, bool(全員), (vname if engine == "edge" else "zh-TW-HsiaoChenNeural"), call_model, persona,
                         (辨識.value if 辨識 else DEFAULT_STT), (回應.value != "always") if 回應 else True, engine, (vname if engine in ("qwen", "deepseek") else ""))
        sessions[g.id] = s
        s.start()
        await interaction.edit_original_response(
            content=f"🎙️ 開始語音對話！直接說話就好，說完停一下我就會回答。用 `/結束對話` 結束。"
                    f"{'（頻道裡每個人說的我都會回）' if 全員 else '（只回應你；要大家都能聊請用「全員」選項）'}\n文字頻道會同步顯示我聽到的和我說的。建議戴耳機，不然喇叭的聲音會被麥克風收進去。")
        await s.speak("我在聽囉，直接說話就可以了。")

    @tree.command(name="結束對話", description="結束語音對話，大笨bot 離開語音頻道")
    async def cmd_talk_end(interaction: discord.Interaction):
        s = sessions.get(interaction.guild_id) if interaction.guild_id else None
        if s is None:
            await interaction.response.send_message("現在沒有在語音對話。", ephemeral=True)
            return
        await interaction.response.send_message("👋 好，先聊到這裡。")
        await s.close()
