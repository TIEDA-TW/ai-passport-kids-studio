# -*- coding: utf-8 -*-
# AI Passport 統一硬體抽象層 (passport.py / passport_sdk.py)
# 採用 32px 條帶 C 加速雙緩衝 (framebuf)、多尺寸點陣字型、像素精靈、滑音音效與麥克風偵測

import gc
import time

try:
    import ujson as json
except ImportError:
    import json

try:
    import framebuf
except ImportError:
    framebuf = None

try:
    from machine import ADC, I2C, I2S, Pin
except ImportError:
    ADC = I2C = I2S = Pin = None

try:
    from st7789 import ST7789
except ImportError:
    ST7789 = None

try:
    from es8311 import ES8311
except ImportError:
    ES8311 = None

# 常用與掌機美學 RGB565 顏色常數（與網頁模擬器 100% 一致）
BLACK = 0x0000
WHITE = 0xFFFF
RED = 0xF800
GREEN = 0x07E0
BLUE = 0x001F
YELLOW = 0xFFE0
CYAN = 0x07FF
MAGENTA = 0xF81F
ORANGE = 0xFD20
PURPLE = 0x8010
PINK = 0xFC9F
GRAY = 0x8410
DARK_GRAY = 0x2104
DARK_BLUE = 0x10A6
NAVY = 0x000F

# 擴充暖奶油像素／復古掌機色盤
CREAM = 0xFFBC
SKY = 0x867F
MINT = 0x77B5
CORAL = 0xFB4C
GOLD = 0xFEA0
BROWN = 0x6224
LIGHT_GRAY = 0xC618
DARK_GREEN = 0x0360
INDIGO = 0x4810
SOFT_PINK = 0xFDB8
PEACH = 0xFD74
SLATE = 0x39E7

_BAND_H = 32
_NUM_BANDS = 10  # 320 / 32 = 10 條帶

# 內建 8x8 像素圖示庫（# 為主色、o 為亮色點綴、d 為深色點綴）
_ICONS = {
    "heart": (
        ".##..##.",
        "#o##o###",
        "########",
        "########",
        ".######.",
        "..####..",
        "...##...",
        "........",
    ),
    "heart_empty": (
        ".##..##.",
        "#..##..#",
        "#......#",
        "#......#",
        ".#....#.",
        "..#..#..",
        "...##...",
        "........",
    ),
    "star": (
        "...##...",
        "...##...",
        "########",
        ".######.",
        "..####..",
        ".##..##.",
        "##....##",
        "........",
    ),
    "star_empty": (
        "...##...",
        "..#..#..",
        "###..###",
        ".#....#.",
        "..#..#..",
        ".#.##.#.",
        "#......#",
        "........",
    ),
    "coin": (
        "..####..",
        ".######.",
        "##o##o##",
        "##o##o##",
        "##o##o##",
        "##o##o##",
        ".######.",
        "..####..",
    ),
    "trophy": (
        "########",
        "#o####o#",
        ".######.",
        "..####..",
        "...##...",
        "...##...",
        "..####..",
        ".######.",
    ),
    "battery": (
        "######..",
        "#oooo#..",
        "#oooo##.",
        "#oooo##.",
        "#oooo#..",
        "######..",
        "........",
        "........",
    ),
    "sound": (
        "....#...",
        "..###.#.",
        "#####..#",
        "#####.#.",
        "#####.#.",
        "#####..#",
        "..###.#.",
        "....#...",
    ),
    "mute": (
        "....#...",
        "..###...",
        "#####.#.",
        "######..",
        "#####.#.",
        "#####...",
        "..###...",
        "....#...",
    ),
    "cloud": (
        "..###...",
        ".#####..",
        "#######.",
        "########",
        ".######.",
        "........",
        "........",
        "........",
    ),
    "bolt": (
        "....###.",
        "...###..",
        "..###...",
        ".######.",
        "...###..",
        "..###...",
        ".##.....",
        "........",
    ),
    "skull": (
        "..####..",
        ".######.",
        "#d####d#",
        "#d####d#",
        ".######.",
        "..####..",
        "..#.##.#",
        "........",
    ),
    "crown": (
        "#..##..#",
        "##o##o##",
        "########",
        "########",
        "########",
        ".######.",
        "........",
        "........",
    ),
    "mic": (
        "..####..",
        ".######.",
        ".######.",
        ".######.",
        "..####..",
        "#..##..#",
        ".######.",
        "...##...",
    ),
}

_ICON_DEFAULT_COLORS = {
    "heart": RED,
    "heart_empty": GRAY,
    "star": GOLD,
    "star_empty": GRAY,
    "coin": GOLD,
    "trophy": GOLD,
    "battery": MINT,
    "sound": CYAN,
    "mute": CORAL,
    "cloud": WHITE,
    "bolt": YELLOW,
    "skull": LIGHT_GRAY,
    "crown": GOLD,
    "mic": CORAL,
}


def rgb(r, g, b):
    """將 0-255 RGB 轉為 16-bit RGB565 色彩值"""
    r = max(0, min(255, _to_int(r, 0)))
    g = max(0, min(255, _to_int(g, 0)))
    b = max(0, min(255, _to_int(b, 0)))
    return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)


_COLOR_NAMES = {
    "BLACK": BLACK,
    "WHITE": WHITE,
    "RED": RED,
    "GREEN": GREEN,
    "BLUE": BLUE,
    "YELLOW": YELLOW,
    "CYAN": CYAN,
    "MAGENTA": MAGENTA,
    "ORANGE": ORANGE,
    "PURPLE": PURPLE,
    "PINK": PINK,
    "GRAY": GRAY,
    "GREY": GRAY,
    "DARK_GRAY": DARK_GRAY,
    "DARK_GREY": DARK_GRAY,
    "DARK_BLUE": DARK_BLUE,
    "NAVY": NAVY,
    "CREAM": CREAM,
    "SKY": SKY,
    "MINT": MINT,
    "CORAL": CORAL,
    "GOLD": GOLD,
    "BROWN": BROWN,
    "LIGHT_GRAY": LIGHT_GRAY,
    "LIGHT_GREY": LIGHT_GRAY,
    "DARK_GREEN": DARK_GREEN,
    "INDIGO": INDIGO,
    "SOFT_PINK": SOFT_PINK,
    "PEACH": PEACH,
    "SLATE": SLATE,
}


def _to_int(val, default=0):
    """安全轉整數，避免 LLM 傳入 None 或 float 時觸發 TypeError/ValueError"""
    if val is None:
        return default
    if isinstance(val, bool):
        return 1 if val else 0
    if isinstance(val, int):
        return val
    try:
        return int(val)
    except Exception:
        try:
            return int(float(val))
        except Exception:
            return default


def _to_float(val, default=0.0):
    """安全轉浮點數，避免 None 或異常型別導致崩潰"""
    if val is None:
        return default
    if isinstance(val, bool):
        return 1.0 if val else 0.0
    try:
        return float(val)
    except Exception:
        return default


def _to_color(val, default=WHITE):
    """安全解析 16-bit RGB565、RGB tuple、(r,g,b) 或顏色名稱/#RRGGBB 字串"""
    if val is None:
        return default
    if isinstance(val, bool):
        return WHITE if val else BLACK
    if isinstance(val, (int, float)):
        return int(val) & 0xFFFF
    if isinstance(val, (tuple, list)) and len(val) >= 3:
        return rgb(val[0], val[1], val[2])
    if isinstance(val, str):
        s = val.strip()
        if s.startswith("#") and len(s) == 7:
            try:
                return rgb(int(s[1:3], 16), int(s[3:5], 16), int(s[5:7], 16))
            except Exception:
                return default
        if s.lower().startswith("0x"):
            try:
                return int(s, 16) & 0xFFFF
            except Exception:
                return default
        up = s.upper().replace("-", "_").replace(" ", "_")
        if up in _COLOR_NAMES:
            return _COLOR_NAMES[up]
    return default


def _resolve_size(val, default=1):
    """安全解析字級數值或大小別名 (xs/sm/md/lg)"""
    if val is None:
        return default
    if isinstance(val, str):
        s = val.strip().lower()
        if s in ("xs", "sm", "small", "tiny"):
            return 0
        if s in ("md", "medium", "normal"):
            return 1
        if s in ("lg", "large", "big", "xl"):
            return 2
    return _to_int(val, default)


def _be565(color):
    """將標準 RGB565 轉為配合 Little-Endian framebuf.RGB565 輸出給 Big-Endian ST7789 之位元組序"""
    c = int(color) & 0xFFFF
    return ((c & 0xFF) << 8) | (c >> 8)


# ---------------------------------------------------------------------------
# 二進位字型／貼圖：font.bin、assets.bin（由瀏覽器打包時產生）
# 以前整份 font_cache.py／asset_cache.py 會被 import 成 dict（十六進位字串），在無 PSRAM 的 ESP32-C3 上
# 一個作品就可能吃掉 60 KB 以上的堆積。現在只在開機時讀入很小的索引，字形／貼圖用到時才從檔案讀出來。
# font.bin 格式：b"APF1" + u16 個數 + u32 資料區起點 + 每字 [u8 鍵長][UTF-8 鍵][u8 尺寸遮罩 1=12px 2=16px 4=24px][u32 位移]，
#   資料區每字依序放 12px(24 B)、16px(32 B)、24px(72 B) 中存在的尺寸。
# assets.bin 格式：b"APA1" + u16 個數 + u32 資料區起點 + 每張 [u8 鍵長][UTF-8 鍵][u32 位移][u32 長度]，資料區是 RLE 原始位元組。
# ---------------------------------------------------------------------------
_GLYPH_SIZES = ((12, 1, 24), (16, 2, 32), (24, 4, 72))
_OOM_FLAGS = {}
# 效能統計（PERF 行用）：[0] 檔案讀取次數
_PERF = [0]

# ---------------------------------------------------------------------------
# 效能設計（以 MicroPython WASM 跑實機 SDK 量測，見 tests/devicePerf.test.ts）：
# 每條 32px 條帶都要把該帶的繪圖指令重播一次。舊版貼圖是「逐個 RLE run 呼叫一次 fill_rect」，
# 一張 48px 角色約 600～1000 次 Python 迴圈，佔掉捲動遊戲 show() 時間的 75～85%。
# 現在把貼圖轉成「調色盤索引 framebuf」（GS4／GS8，每像素 0.5／1 byte）快取起來，
# 每條帶只要一次 C 原生 blit（附透明色鍵與調色盤）；字形也一樣（12/16/24px 原始點陣本來就是 MONO_HLSB）。
# 快取有總量上限，超過時先淘汰最近 _BMP_FB_IDLE 幀沒用到的，仍放不下就退回舊的 RLE 畫法（畫面完全相同）。
# ---------------------------------------------------------------------------
_BMP_FB_BUDGET = 12288  # 貼圖 framebuf 快取總量上限（bytes）
_BMP_FB_MAX_ONE = 4608  # 單張上限：48×48 GS8 = 2304、48×48×2 倍 GS4 = 4608
_BMP_FB_IDLE = 30  # 超過預算時，可淘汰「最近 30 幀沒畫過」的貼圖
_GLYPH_MAX = 200  # 字形快取上限（字數）


def _report_oom(tag):
    """記憶體不足不可靜默：從 USB 印出標記與剩餘堆積，並記下讓螢幕顯示提示"""
    _OOM_FLAGS[tag] = True
    try:
        gc.collect()
        print("===PASSPORT_%s_OOM===" % tag, "free", gc.mem_free())
    except Exception:
        print("===PASSPORT_%s_OOM===" % tag)


class _BinStore:
    def __init__(self, path, magic, font):
        self._path = path
        self._magic = magic
        self._font = font
        self._idx = None

    def _index(self):
        if self._idx is not None:
            return self._idx
        idx = {}
        try:
            with open(self._path, "rb") as f:
                head = f.read(10)
                if head[:4] == self._magic:
                    n = head[4] | (head[5] << 8)
                    end = head[6] | (head[7] << 8) | (head[8] << 16) | (head[9] << 24)
                    # 一次讀入整個索引（每字約 9 bytes）再解析，避免大量小讀取產生暫時物件
                    b = f.read(end - 10)
                    p = 0
                    for _ in range(n):
                        kl = b[p]
                        k = str(b[p + 1 : p + 1 + kl], "utf-8")
                        p += 1 + kl
                        if self._font:
                            # 遮罩與位移合成一個小整數（位移 < 16 MB），不必為每個字配置 tuple
                            idx[k] = (b[p] << 24) | b[p + 1] | (b[p + 2] << 8) | (b[p + 3] << 16)
                            p += 5
                        else:
                            off = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)
                            ln = b[p + 4] | (b[p + 5] << 8) | (b[p + 6] << 16) | (b[p + 7] << 24)
                            idx[k] = (off, ln)
                            p += 8
                    b = None
        except MemoryError:
            idx = {}
            _report_oom("FONT" if self._font else "ASSET")
        except Exception:
            idx = {}
        self._idx = idx
        return idx

    def has(self, key):
        return key in self._index()

    def _read(self, off, n):
        # 開檔只發生在「第一次用到」某個字形／貼圖（之後都在 RAM 快取），PERF 行的 io= 會統計次數
        _PERF[0] += 1
        try:
            with open(self._path, "rb") as f:
                f.seek(off)
                return f.read(n)
        except MemoryError:
            _report_oom("FONT" if self._font else "ASSET")
        except Exception:
            pass
        return None

    def glyph(self, ch, px):
        e = self._index().get(ch)
        if not e:
            return None
        m = e >> 24
        off = e & 0xFFFFFF
        for size, bit, nbytes in _GLYPH_SIZES:
            if m & bit:
                if size == px:
                    return self._read(off, nbytes)
                off += nbytes
        return None

    def blob(self, key):
        e = self._index().get(key)
        if not e:
            return None
        return self._read(e[0], e[1])


_FONT_BIN = _BinStore("/font.bin", b"APF1", True)
_ASSET_BIN = _BinStore("/assets.bin", b"APA1", False)


def _load_glyph_tables():
    """載入瀏覽器編譯的 12 / 16 / 24px 繁體中文點陣字型表"""
    g12 = {}
    g16 = {}
    g24 = {}
    try:
        import font_cache  # type: ignore[import-not-found]
        if hasattr(font_cache, "GLYPHS"):
            g16.update(font_cache.GLYPHS)
        if hasattr(font_cache, "GLYPHS_12"):
            g12.update(font_cache.GLYPHS_12)
        if hasattr(font_cache, "GLYPHS_24"):
            g24.update(font_cache.GLYPHS_24)
    except MemoryError:
        _report_oom("FONT")
    except (ImportError, Exception):
        pass
    try:
        import sys
        m = sys.modules.get("__main__")
        if m:
            if hasattr(m, "_FONT_16"):
                g16.update(m._FONT_16)
            if hasattr(m, "_FONT_12"):
                g12.update(m._FONT_12)
            if hasattr(m, "_FONT_24"):
                g24.update(m._FONT_24)
    except Exception:
        pass
    return g12, g16, g24


def _load_bitmap_table():
    """載入瀏覽器編譯的全彩 RLE 掌機貼圖快取 (asset_cache.BITMAPS / __main__._BITMAPS)"""
    bitmaps = {}
    try:
        import asset_cache  # type: ignore[import-not-found]
        if hasattr(asset_cache, "BITMAPS"):
            bitmaps.update(asset_cache.BITMAPS)
    except MemoryError:
        _report_oom("ASSET")
    except (ImportError, Exception):
        pass
    try:
        import sys
        m = sys.modules.get("__main__")
        if m and hasattr(m, "_BITMAPS"):
            bitmaps.update(m._BITMAPS)
    except Exception:
        pass
    return bitmaps


_RINSET = {}


def _round_inset(dy_idx, h, r):
    """計算圓角矩形在第 dy_idx 列的左右內縮像素數（同一半徑的結果查表，免每列開根號）"""
    if r <= 0:
        return 0
    if dy_idx < r:
        dy = (r - 1) - dy_idx
    elif dy_idx >= h - r:
        dy = dy_idx - (h - r)
    else:
        return 0
    if 0 <= dy < r:
        t = _RINSET.get(r)
        if t is None:
            t = tuple(max(0, r - int((r * r - k * k) ** 0.5)) for k in range(r))
            if len(_RINSET) >= 16:
                _RINSET.clear()
            _RINSET[r] = t
        return t[dy]
    dx = int((r * r - dy * dy) ** 0.5)
    return max(0, r - dx)


class Display:
    """240x320 ST7789 條帶雙緩衝螢幕封裝（僅佔 ~15 KiB RAM，完全零閃爍）"""

    WIDTH = 240
    HEIGHT = 320

    def __init__(self):
        self._lcd = ST7789() if ST7789 is not None else None
        self._g12, self._g16, self._g24 = _load_glyph_tables()
        self._bitmaps_hex = _load_bitmap_table()
        self._bitmap_cache = {}
        self._glyph_bytes = {}
        self._sprite_cache = {}
        self._main_font_checked = False
        self._bg = BLACK
        self._cmds = []
        self._pending_flush = False
        self._shake_until = 0
        self._shake_amp = 0
        self._shake_dx = 0
        self._shake_dy = 0
        self._bh = _BAND_H
        self._nb = _NUM_BANDS

        if framebuf is not None:
            # 先試 32 列條帶（15 KB），記憶體不足時降級成 16 列（7.5 KB）、8 列，而不是讓整個作品起不來
            self._band_buf = None
            for bh in (_BAND_H, 16, 8):
                try:
                    gc.collect()
                    self._band_buf = bytearray(self.WIDTH * bh * 2)
                    self._bh = bh
                    self._nb = self.HEIGHT // bh
                    break
                except MemoryError:
                    _report_oom("BAND")
            if self._band_buf is not None:
                self._fb = framebuf.FrameBuffer(self._band_buf, self.WIDTH, self._bh, framebuf.RGB565)
            else:
                self._fb = None
        else:
            self._band_buf = None
            self._fb = None

        self._extra_ascii = {
            ".": (0, 0x20, 0, 0, 0), ",": (0, 0x40, 0x20, 0, 0), "!": (0, 0, 0x2F, 0, 0),
            "?": (2, 1, 0x29, 6, 0), "+": (8, 8, 0x3E, 8, 8), "/": (0x20, 0x10, 8, 4, 2),
            "%": (0x23, 0x13, 8, 0x32, 0x31), "(": (0, 0x1C, 0x22, 0x22, 0),
            ")": (0, 0x22, 0x22, 0x1C, 0), "_": (0x20, 0x20, 0x20, 0x20, 0x20),
            "=": (0x14, 0x14, 0x14, 0x14, 0x14), "*": (0x14, 8, 0x3E, 8, 0x14),
            "[": (0x3F, 0x21, 0x21, 0, 0), "]": (0, 0, 0x21, 0x21, 0x3F),
            "'": (0, 7, 0, 0, 0), '"': (5, 0, 5, 0, 0), ":": (0, 0x14, 0, 0, 0),
            "-": (8, 8, 8, 8, 8),
        }
        self._last_band_sigs = [None] * self._nb
        # 加速快取（見檔案開頭「效能設計」）
        self._glyph_fb = {}
        self._ascii_fb = {}
        self._grad_cache = {}
        self._bmp_fb = {}
        self._bmp_fb_bytes = 0
        self._bmp_wh = {}
        self._fast = framebuf is not None
        self._pal2 = None
        if self._fast:
            try:
                self._pal2 = framebuf.FrameBuffer(bytearray(4), 2, 1, framebuf.RGB565)
            except Exception:
                self._fast = False
        self._frame_no = 0
        # PERF 統計：送出 bytes、blit 次數、show 微秒、其中 blit（SPI）微秒、貼圖退回 RLE 次數
        self._pf_spi = 0
        self._pf_blits = 0
        self._pf_show_us = 0
        self._pf_blit_us = 0
        self._pf_rle = 0
        self._oom_banner()

    def _oom_banner(self):
        """字型／貼圖／條帶緩衝曾記憶體不足：用底座凍結驅動的英文字在螢幕底部提示（作品仍會繼續跑）"""
        if not _OOM_FLAGS or not self._lcd:
            return
        try:
            self._lcd.text(("LOW MEM: " + " ".join(sorted(_OOM_FLAGS)))[:38], 2, 310, 0xFFE0, 1, 0x0000)
        except Exception:
            pass

    def reload_fonts(self):
        self._g12, self._g16, self._g24 = _load_glyph_tables()
        self._bitmaps_hex = _load_bitmap_table()
        self._bitmap_cache.clear()
        self._glyph_bytes.clear()
        self._glyph_fb = {}
        self._bmp_fb = {}
        self._bmp_fb_bytes = 0
        self._bmp_wh = {}
        self._main_font_checked = True

    def _ensure_main_font(self):
        if not self._main_font_checked:
            self._main_font_checked = True
            g12, g16, g24 = _load_glyph_tables()
            self._g12.update(g12)
            self._g16.update(g16)
            self._g24.update(g24)
            self._bitmaps_hex.update(_load_bitmap_table())

    def _get_decoded_bitmap(self, name):
        """解析單列 RLE 全彩貼圖為 (w, h, pal_be_tuple, rows_bytes_tuple) 並快取"""
        self._ensure_main_font()
        cached = self._bitmap_cache.get(name)
        if cached is not None:
            return cached
        hex_str = self._bitmaps_hex.get(name)
        raw = None
        if not hex_str:
            raw = _ASSET_BIN.blob(name)
            if not raw:
                return None
        try:
            if raw is None:
                raw = bytes.fromhex(hex_str)
            w = raw[0]
            h = raw[1]
            n_col = raw[2]
            pos = 3
            pal = [0]
            for _ in range(n_col):
                c565 = (raw[pos] << 8) | raw[pos + 1]
                pal.append(_be565(c565))
                pos += 2
            rows = []
            for _ in range(h):
                rlen = raw[pos]
                pos += 1
                rows.append(raw[pos:pos + rlen])
                pos += rlen
            decoded = (w, h, tuple(pal), tuple(rows))
            if len(self._bitmap_cache) >= 32:
                self._bitmap_cache.clear()
            self._bitmap_cache[name] = decoded
            return decoded
        except Exception:
            return None

    def _glyph_put(self, key, raw):
        # 舊版字形快取沒有上限（字多的作品會一直吃記憶體）；現在最多 _GLYPH_MAX 字，滿了才清空重來
        if len(self._glyph_bytes) >= _GLYPH_MAX:
            self._glyph_bytes.clear()
            self._glyph_fb = {}
        self._glyph_bytes[key] = raw

    def _load_glyph(self, ch, px, table):
        hex_data = table.get(ch)
        raw = bytes.fromhex(hex_data) if hex_data else _FONT_BIN.glyph(ch, px)
        # 存成 bytearray：framebuf.FrameBuffer 需要可寫入的緩衝區，字形可直接當 MONO_HLSB 點陣 blit
        return bytearray(raw) if raw else None

    def _get_glyph_bytes(self, ch, px):
        key = (ch, px)
        raw = self._glyph_bytes.get(key)
        if raw is not None:
            return raw, px
        if px == 12 or px == 24:
            raw = self._load_glyph(ch, px, self._g12 if px == 12 else self._g24)
            if raw:
                self._glyph_put(key, raw)
                return raw, px
        # 退回 16px 字表（確保不缺字、不崩潰）
        key16 = (ch, 16)
        raw16 = self._glyph_bytes.get(key16)
        if raw16 is None:
            raw16 = self._load_glyph(ch, 16, self._g16)
            if not raw16:
                return None, 16
            self._glyph_put(key16, raw16)
        return raw16, 16

    def _glyph_frame(self, ch, px, mul, raw):
        """把 12/16/24px 點陣（每列 MSB 在左）包成 MONO_HLSB framebuf；mul>1 時預先放大（只做一次）"""
        key = (ch, px, mul)
        gfb = self._glyph_fb.get(key)
        if gfb is not None:
            return gfb
        try:
            if mul == 1:
                gfb = framebuf.FrameBuffer(raw, px, px, framebuf.MONO_HLSB)
            else:
                sz = px * mul
                gfb = framebuf.FrameBuffer(bytearray(((sz + 7) // 8) * sz), sz, sz, framebuf.MONO_HLSB)
                self._fb_bits(gfb, 0, sz, raw, px, 0, 0, 1, mul)
        except MemoryError:
            return None
        self._glyph_fb[key] = gfb
        return gfb

    def _ascii_frame(self, cols, xs, ys):
        """5×7 ASCII 字形：原始資料是「每欄一個位元組、bit0 在上」= MONO_VLSB；放大版預先畫成 MONO_HLSB"""
        key = (cols, xs, ys)
        afb = self._ascii_fb.get(key)
        if afb is not None:
            return afb
        try:
            n = len(cols)
            if xs == 1 and ys == 1:
                # 只取 bit0～6（舊畫法只畫 7 列）
                afb = framebuf.FrameBuffer(bytearray([c & 0x7F for c in cols]), n, 8, framebuf.MONO_VLSB)
            else:
                w = n * xs
                h = 7 * ys
                afb = framebuf.FrameBuffer(bytearray(((w + 7) // 8) * h), w, h, framebuf.MONO_HLSB)
                for ci in range(n):
                    cbits = cols[ci]
                    for ri in range(7):
                        if cbits & (1 << ri):
                            afb.fill_rect(ci * xs, ri * ys, xs, ys, 1)
        except MemoryError:
            return None
        if len(self._ascii_fb) >= 128:
            self._ascii_fb = {}
        self._ascii_fb[key] = afb
        return afb

    def _bitmap_frame(self, key, dec, sc, flip_x):
        """取得（必要時建立）貼圖的調色盤索引 framebuf：(src, palette_fb, 透明色鍵)。放不下時回傳 None 走 RLE"""
        if not self._fast:
            return None
        w, h, pal_be, rows = dec
        W = w * sc
        H = h * sc
        ncol = len(pal_be)
        gs4 = ncol <= 16
        nbytes = ((W + 1) // 2) * H if gs4 else W * H
        if nbytes > _BMP_FB_MAX_ONE:
            return None
        if self._bmp_fb_bytes + nbytes > _BMP_FB_BUDGET:
            # 只淘汰最近一段時間沒畫過的（例如切換場景後的舊角色）；正在用的不丟，避免每幀互相擠掉重建
            old = self._frame_no - _BMP_FB_IDLE
            for kk in list(self._bmp_fb):
                e = self._bmp_fb[kk]
                if e[4] < old:
                    self._bmp_fb_bytes -= e[3]
                    del self._bmp_fb[kk]
            if self._bmp_fb_bytes + nbytes > _BMP_FB_BUDGET:
                return None
        try:
            src = framebuf.FrameBuffer(bytearray(nbytes), W, H, framebuf.GS4_HMSB if gs4 else framebuf.GS8)
            for ri in range(h):
                col = 0
                for b in rows[ri]:
                    run = (b >> 5) + 1
                    cidx = b & 0x1F
                    if cidx != 0:
                        x = (w - col - run) if flip_x else col
                        src.fill_rect(x * sc, ri * sc, run * sc, sc, cidx)
                    col += run
            # 調色盤固定 32 格（RLE 索引最多 31），沒用到的格子與 0 號都填透明色鍵
            used = set(pal_be[1:])
            kc = 1
            while kc in used:
                kc += 1
            pal = framebuf.FrameBuffer(bytearray(64), 32, 1, framebuf.RGB565)
            pal.fill(kc)
            for i in range(1, ncol):
                pal.pixel(i, 0, pal_be[i])
        except MemoryError:
            return None
        ent = [src, pal, kc, nbytes, self._frame_no]
        self._bmp_fb[(key, sc, flip_x)] = ent
        # 已有 framebuf 版本：丟掉 RLE 解碼結果（每張 48px 約 1.5 KB 的小 bytes 物件），只留寬高
        self._bmp_wh[key] = (w, h)
        self._bitmap_cache.pop(key, None)
        self._bmp_fb_bytes += nbytes
        return ent

    def _update_shake(self):
        now = time.ticks_ms()
        if self._shake_amp > 0 and time.ticks_diff(self._shake_until, now) > 0:
            # 確定性高速偽隨機震動偏移，避免額外 import random 開銷
            a = self._shake_amp
            self._shake_dx = ((now * 7) % (a * 2 + 1)) - a
            self._shake_dy = ((now * 13) % (a * 2 + 1)) - a
        else:
            self._shake_amp = 0
            self._shake_dx = 0
            self._shake_dy = 0

    def shake(self, ms=140, intensity=4, **kw):
        """觸發螢幕微震動特效（適合受傷、撞擊、爆炸反饋）"""
        if "duration" in kw and ms == 140:
            ms = kw["duration"]
        for k in ("amp", "power", "strength"):
            if k in kw and intensity == 4:
                intensity = kw[k]
                break
        self._shake_until = time.ticks_ms() + max(20, _to_int(ms, 140))
        self._shake_amp = max(1, min(8, _to_int(intensity, 4)))

    def clear(self, color=BLACK, **kw):
        if color is BLACK:
            if "bg" in kw:
                color = kw["bg"]
            elif "bg_color" in kw:
                color = kw["bg_color"]
        self._bg = _to_color(color, BLACK)
        self._cmds = []
        self._update_shake()
        self._pending_flush = True

    def pixel(self, x, y, color=WHITE, **kw):
        x, y = _to_int(x), _to_int(y)
        col = _to_color(color, WHITE)
        if 0 <= x < self.WIDTH and 0 <= y < self.HEIGHT:
            self._cmds.append((y, y + 1, 0, x, y, col))
            self._pending_flush = True

    def rect(self, x, y, w, h, color=WHITE, fill=True, **kw):
        if color is WHITE:
            if "bg" in kw:
                color = kw["bg"]
            elif "fill_color" in kw:
                color = kw["fill_color"]
        if "filled" in kw and fill is True:
            fill = kw["filled"]
        x, y, w, h = _to_int(x), _to_int(y), _to_int(w), _to_int(h)
        if w <= 0 or h <= 0:
            return
        if y + h <= 0 or y >= self.HEIGHT or x + w <= 0 or x >= self.WIDTH:
            return
        col = _to_color(color, WHITE)
        is_fill = bool(fill)
        if is_fill and x <= 0 and y <= 0 and x + w >= self.WIDTH and y + h >= self.HEIGHT:
            self._cmds = []
        self._cmds.append((y, y + h, 1, x, y, w, h, col, is_fill))
        self._pending_flush = True
        border = kw.get("border", kw.get("border_color", kw.get("outline")))
        if border is not None and is_fill:
            self._cmds.append((y, y + h, 1, x, y, w, h, _to_color(border, WHITE), False))

    def line(self, x0, y0, x1, y1, color=WHITE, **kw):
        x0, y0, x1, y1 = _to_int(x0), _to_int(y0), _to_int(x1), _to_int(y1)
        min_y = y0 if y0 < y1 else y1
        max_y = (y1 if y1 > y0 else y0) + 1
        if max_y <= 0 or min_y >= self.HEIGHT:
            return
        self._cmds.append((min_y, max_y, 2, x0, y0, x1, y1, _to_color(color, WHITE)))
        self._pending_flush = True

    def circle(self, cx, cy, r, color=WHITE, fill=True, **kw):
        if "filled" in kw and fill is True:
            fill = kw["filled"]
        cx, cy, r = _to_int(cx), _to_int(cy), _to_int(r)
        if r <= 0:
            return
        if cy + r + 1 <= 0 or cy - r >= self.HEIGHT:
            return
        self._cmds.append((cy - r, cy + r + 1, 3, cx, cy, r, _to_color(color, WHITE), bool(fill)))
        self._pending_flush = True

    def sprite(self, grid, x, y, palette=None, scale=2, flip_x=False, **kw):
        """繪製像素矩陣精靈（'.' 或空白為透明，支援縮放與水平翻轉，預編譯為不可變 RLE）"""
        if not grid or not isinstance(palette, dict):
            return
        if "flip" in kw and not flip_x:
            flip_x = kw["flip"]
        elif "mirror" in kw and not flip_x:
            flip_x = kw["mirror"]
        x, y = _to_int(x), _to_int(y)
        sc = max(1, _to_int(scale, 2))
        rows_count = len(grid)
        h_px = rows_count * sc
        if y + h_px <= 0 or y >= self.HEIGHT or x >= self.WIDTH:
            return
        pal_pairs = []
        for k, v in palette.items():
            if v is not None:
                pal_pairs.append((str(k), _to_color(v, WHITE)))
        pal_items = tuple(sorted(pal_pairs))
        grid_tup = tuple(str(r) for r in grid)
        cache_key = (grid_tup, pal_items, bool(flip_x))
        rle = self._sprite_cache.get(cache_key)
        if rle is None:
            pal_map = dict(pal_items)
            spans = []
            for ri, row_str in enumerate(grid_tup):
                src = row_str[::-1] if flip_x else row_str
                n = len(src)
                ci = 0
                while ci < n:
                    ch = src[ci]
                    col = pal_map.get(ch) if ch not in (".", " ") else None
                    if col is None:
                        ci += 1
                        continue
                    run = 1
                    while ci + run < n and src[ci + run] == ch:
                        run += 1
                    spans.append((ri, ci, run, col))
                    ci += run
            rle = tuple(spans)
            if len(self._sprite_cache) >= 64:
                self._sprite_cache.clear()
            self._sprite_cache[cache_key] = rle
        if rle:
            self._cmds.append((y, y + h_px, 5, x, y, sc, rle))
            self._pending_flush = True

    def icon(self, name, x, y, color=None, scale=2, **kw):
        """繪製內建 8x8 像素圖示（heart/star/coin/trophy/battery/sound/cloud/bolt/crown 等）"""
        if "size" in kw and scale == 2:
            scale = kw["size"]
        grid = _ICONS.get(str(name))
        if not grid:
            return
        default_col = _ICON_DEFAULT_COLORS.get(str(name), WHITE)
        main_col = default_col if color is None else _to_color(color, default_col)
        pal = {"#": main_col, "o": WHITE, "d": DARK_GRAY}
        self.sprite(grid, x, y, pal, scale=scale)

    def round_rect(self, x, y, w, h, r=8, color=WHITE, fill=True, border=None, **kw):
        """繪製圓角矩形卡片，支援填滿與邊框描邊"""
        if "radius" in kw and r == 8:
            r = kw["radius"]
        if color is WHITE:
            if "bg" in kw:
                color = kw["bg"]
            elif "fill_color" in kw:
                color = kw["fill_color"]
        if "filled" in kw and fill is True:
            fill = kw["filled"]
        if border is None:
            border = kw.get("border_color", kw.get("outline"))
        # 防呆：若第 5 參數誤傳成大於 64 的 RGB565 色碼且 color 為預設，自動視為 color
        if not isinstance(r, bool) and isinstance(r, int) and r > 64 and color == WHITE:
            color = r
            r = 8
        x, y, w, h = _to_int(x), _to_int(y), _to_int(w), _to_int(h)
        if w <= 0 or h <= 0:
            return
        if y + h <= 0 or y >= self.HEIGHT or x + w <= 0 or x >= self.WIDTH:
            return
        rad = max(0, min(_to_int(r, 8), w // 2, h // 2))
        border_val = None if border is None else _to_color(border, WHITE)
        self._cmds.append((y, y + h, 6, x, y, w, h, rad, _to_color(color, WHITE), bool(fill), border_val))
        self._pending_flush = True

    def gradient_v(self, x, y, w, h, color_top=SKY, color_bottom=CREAM, **kw):
        """繪製垂直雙色漸層背景（覆蓋全螢幕時自動清除先前圖層防記憶體累積）"""
        if "top_color" in kw and color_top == SKY:
            color_top = kw["top_color"]
        elif "c1" in kw and color_top == SKY:
            color_top = kw["c1"]
        if "bottom_color" in kw and color_bottom == CREAM:
            color_bottom = kw["bottom_color"]
        elif "c2" in kw and color_bottom == CREAM:
            color_bottom = kw["c2"]
        x, y, w, h = _to_int(x), _to_int(y), _to_int(w), _to_int(h)
        if w <= 0 or h <= 0:
            return
        if y + h <= 0 or y >= self.HEIGHT or x + w <= 0 or x >= self.WIDTH:
            return
        if x <= 0 and y <= 0 and x + w >= self.WIDTH and y + h >= self.HEIGHT:
            self._cmds = []
            self._update_shake()
        self._cmds.append((y, y + h, 7, x, y, w, h, _to_color(color_top, SKY), _to_color(color_bottom, CREAM)))
        self._pending_flush = True

    def bitmap(self, name, x=0, y=0, scale=1, flip_x=False, **kw):
        """繪製內建或 AI SVG 自動編譯之全彩 RLE 掌機貼圖"""
        if "flip" in kw and not flip_x:
            flip_x = kw["flip"]
        elif "mirror" in kw and not flip_x:
            flip_x = kw["mirror"]
        elif "flipx" in kw and not flip_x:
            flip_x = kw["flipx"]
        if "size" in kw and scale == 1:
            scale = kw["size"]
        key = str(name)
        sc = max(1, min(4, _to_int(round(_to_float(scale, 1.0)), 1)))
        dec = self._bmp_wh.get(key) or self._get_decoded_bitmap(key)
        bw = (dec[0] * sc) if dec else (32 * sc)
        bh = (dec[1] * sc) if dec else (32 * sc)
        px = _to_int(x) + self._shake_dx
        py = _to_int(y) + self._shake_dy
        if py + bh <= 0 or py >= self.HEIGHT or px + bw <= 0 or px >= self.WIDTH:
            return
        self._cmds.append((py, py + bh, 8, key, px, py, sc, bool(flip_x)))
        self._pending_flush = True

    def asset(self, name, x=0, y=0, scale=1, flip_x=False, **kw):
        """d.bitmap 的語意別名，統一繪製高畫質內建素材庫貼圖"""
        self.bitmap(name, x, y, scale=scale, flip_x=flip_x, **kw)

    def shadow(self, cx, cy, rx=13, ry=3, color=SLATE, **kw):
        """在角色腳下繪製柔和接地橢圓陰影"""
        if "r" in kw and rx == 13:
            rx = _to_int(kw["r"], 13)
            if "ry" not in kw and ry == 3:
                ry = max(2, rx // 4)
        elif "radius" in kw and rx == 13:
            rx = _to_int(kw["radius"], 13)
            if "ry" not in kw and ry == 3:
                ry = max(2, rx // 4)
        if "w" in kw and rx == 13:
            rx = max(4, _to_int(kw["w"], 26) // 2)
        if "h" in kw and ry == 3:
            ry = max(1, _to_int(kw["h"], 6) // 2)
        cx, cy = _to_int(cx) + self._shake_dx, _to_int(cy) + self._shake_dy
        rx, ry = max(4, _to_int(rx, 13)), max(1, _to_int(ry, 3))
        col = _to_color(color, SLATE)
        for dy in range(-ry, ry + 1):
            span = int(rx * ((1.0 - (dy * dy) / max(1, ry * ry + 0.5)) ** 0.5))
            if span > 0:
                self.line(cx - span, cy + dy, cx + span, cy + dy, col)

    def fx_burst(self, cx, cy, progress=0.45, color=GOLD, count=8, radius=24, **kw):
        """繪製隨 progress (0.0~1.0) 放射綻放的撞擊火花與星芒粒子"""
        import math
        if "t" in kw:
            progress = kw["t"]
        elif "p" in kw:
            progress = kw["p"]
        if "r" in kw and radius == 24:
            radius = kw["r"]
        elif "size" in kw and radius == 24:
            radius = kw["size"]
        if "n" in kw and count == 8:
            count = kw["n"]
        elif "particles" in kw and count == 8:
            count = kw["particles"]
        # 防呆：若將 color 誤傳在第 3 位置參數 progress (如 d.fx_burst(x, y, passport.GOLD))
        if not isinstance(progress, bool) and isinstance(progress, int) and progress > 1 and color == GOLD:
            color = progress
            progress = 0.45
        p = max(0.0, min(1.0, _to_float(progress, 0.45)))
        if p < 0.0 or p >= 1.0:
            return
        if p == 0.0:
            p = 0.05
        cx, cy = _to_int(cx) + self._shake_dx, _to_int(cy) + self._shake_dy
        n = max(4, min(12, _to_int(count, 8)))
        rad = int(max(4, _to_float(radius, 24)) * p)
        col = _to_color(color, GOLD)
        sz = 4 if p < 0.5 else 2
        for i in range(n):
            ang = (6.28318 * i) / n + p * 0.5
            px = cx + int(math.cos(ang) * rad) - sz // 2
            py = cy + int(math.sin(ang) * rad) - sz // 2
            self.rect(px, py, sz, sz, WHITE if (i % 2 == 0 and p < 0.35) else col, fill=True)

    def float_text(self, text_str, cx, cy, progress=0.35, color=GOLD, **kw):
        """繪製帶深色描邊陰影的向上飄浮得分／提示文字 (+10!, KO!)"""
        if "t" in kw:
            progress = kw["t"]
        elif "p" in kw:
            progress = kw["p"]
        # 防呆：若將 color 誤傳在第 4 位置參數 progress
        if not isinstance(progress, bool) and isinstance(progress, int) and progress > 1 and color == GOLD:
            color = progress
            progress = 0.35
        p = max(0.0, min(1.0, _to_float(progress, 0.35)))
        if p < 0.0 or p >= 1.0:
            return
        dy = int(-24 * p)
        txt = str(text_str)
        w, _ = self._text_metrics(txt, 0)
        x = max(2, min(self.WIDTH - w - 2, _to_int(cx) - w // 2 + self._shake_dx))
        y = max(2, _to_int(cy) + dy + self._shake_dy)
        col = _to_color(color, GOLD)
        self.text(txt, x + 1, y + 1, BROWN, size=0)
        self.text(txt, x, y, col, size=0)

    def scene(self, theme="meadow", scroll=0, top_y=26, height=294, **kw):
        """繪製多層視差動態商業遊戲舞台 (meadow/castle/space/dungeon/ocean/night)"""
        if scroll == 0:
            if "scroll_x" in kw:
                scroll = kw["scroll_x"]
            elif "offset" in kw:
                scroll = kw["offset"]
            elif "x" in kw:
                scroll = kw["x"]
        if top_y == 26 and "y" in kw:
            top_y = kw["y"]
        if height == 294 and "h" in kw:
            height = kw["h"]
        th = str(theme or "meadow").lower()
        ty = _to_int(top_y, 26)
        sh = max(60, _to_int(height, 294))
        sx = _to_int(scroll, 0)
        dx = self._shake_dx
        dy = self._shake_dy
        gy = ty + sh - 54

        if th == "castle":
            self.gradient_v(0, ty, self.WIDTH, sh - 54, SKY, CREAM)
            # 遠景城堡輪廓與雲朵
            for i in range(3):
                cx = (i * 110 - (sx // 3) % 110) - 20 + dx
                self.icon("cloud", cx, ty + 18 + (i % 2) * 14, color=WHITE, scale=3)
            # 遠山城垛
            base_x = -((sx // 2) % 60) + dx
            for bx in range(base_x, self.WIDTH + 60, 60):
                self.rect(bx, gy - 36 + dy, 44, 36, LIGHT_GRAY, fill=True)
                self.rect(bx + 6, gy - 46 + dy, 10, 10, LIGHT_GRAY, fill=True)
                self.rect(bx + 28, gy - 46 + dy, 10, 10, LIGHT_GRAY, fill=True)
                self.rect(bx + 18, gy - 26 + dy, 8, 12, SLATE, fill=True)
            self.rect(0, gy + dy, self.WIDTH, 8, MINT, fill=True)
            self.rect(0, gy + 8 + dy, self.WIDTH, 48, BROWN, fill=True)
            for tx in range(-((sx) % 32) + dx, self.WIDTH + 32, 32):
                self.line(tx, gy + 8 + dy, tx, gy + 54 + dy, SLATE)
        elif th == "space":
            self.gradient_v(0, ty, self.WIDTH, sh, BLACK, DARK_BLUE)
            for i in range(14):
                st_x = (i * 53 + 17) % self.WIDTH
                st_y = ty + ((i * 37 + sx * (1 + i % 2)) % max(40, sh - 12))
                self.rect(st_x, st_y, 2 if i % 3 == 0 else 1, 2 if i % 3 == 0 else 1, GOLD if i % 4 == 0 else LIGHT_GRAY, fill=True)
            # 遠景星球
            self.circle(188 + dx, ty + 48 + dy, 20, PURPLE, fill=True)
            self.circle(182 + dx, ty + 42 + dy, 6, SOFT_PINK, fill=True)
            self.line(160 + dx, ty + 54 + dy, 216 + dx, ty + 42 + dy, GOLD)
        elif th == "dungeon":
            self.gradient_v(0, ty, self.WIDTH, sh - 48, NAVY, DARK_GRAY)
            for bx in range(-((sx // 2) % 48) + dx, self.WIDTH + 48, 48):
                self.rect(bx + 12, ty + 14 + dy, 12, 18, ORANGE, fill=True)
                self.circle(bx + 18, ty + 10 + dy, 5, GOLD, fill=True)
            self.rect(0, gy + dy, self.WIDTH, 56, SLATE, fill=True)
            self.line(0, gy + dy, self.WIDTH - 1, gy + dy, LIGHT_GRAY)
            for tx in range(-(sx % 24) + dx, self.WIDTH + 24, 24):
                self.line(tx, gy + dy, tx, gy + 54 + dy, DARK_GRAY)
        elif th == "ocean":
            self.gradient_v(0, ty, self.WIDTH, sh - 60, SKY, CREAM)
            self.circle(46 + dx, ty + 34 + dy, 16, GOLD, fill=True)
            self.rect(0, gy - 12 + dy, self.WIDTH, 66, BLUE, fill=True)
            for wx in range(-(sx % 30) + dx, self.WIDTH + 30, 30):
                self.round_rect(wx, gy - 16 + dy, 26, 8, 4, CYAN, fill=True)
        elif th == "night":
            self.gradient_v(0, ty, self.WIDTH, sh - 52, DARK_BLUE, INDIGO)
            self.circle(192 + dx, ty + 36 + dy, 15, YELLOW, fill=True)
            self.circle(198 + dx, ty + 32 + dy, 12, DARK_BLUE, fill=True)
            for i in range(10):
                self.pixel((i * 41 + 11) % self.WIDTH, ty + 12 + (i * 23) % 130, WHITE)
            self.rect(0, gy + dy, self.WIDTH, 54, DARK_GREEN, fill=True)
        else:
            # 預設 meadow 草原舞台
            self.gradient_v(0, ty, self.WIDTH, sh - 54, SKY, CREAM)
            for i in range(3):
                cx = (i * 100 - (sx // 3) % 100) - 10 + dx
                self.icon("cloud", cx, ty + 18 + (i % 2) * 16, color=WHITE, scale=3)
            # 遠景圓丘
            for hx in range(-((sx // 2) % 90) + dx, self.WIDTH + 90, 90):
                self.round_rect(hx, gy - 26 + dy, 84, 34, 16, MINT, fill=True)
            self.rect(0, gy + dy, self.WIDTH, 9, GREEN, fill=True)
            self.line(0, gy + dy, self.WIDTH - 1, gy + dy, DARK_GREEN)
            self.rect(0, gy + 9 + dy, self.WIDTH, 47, PEACH, fill=True)
            for gx in range(-(sx % 24) + dx, self.WIDTH + 24, 24):
                self.rect(gx + 4, gy + 16 + dy, 8, 4, ORANGE, fill=True)

    def progress_bar(self, x, y, w, h, value=0, max_val=100, fill_color=GREEN, bg_color=DARK_GRAY, border_color=WHITE, **kw):
        """繪製圓角進度條／血條／音量條"""
        if "val" in kw and value == 0:
            value = kw["val"]
        elif "current" in kw and value == 0:
            value = kw["current"]
        if "max_value" in kw and max_val == 100:
            max_val = kw["max_value"]
        elif "max" in kw and max_val == 100:
            max_val = kw["max"]
        if fill_color == GREEN:
            if "color" in kw:
                fill_color = kw["color"]
            elif "fg_color" in kw:
                fill_color = kw["fg_color"]
            elif "bar_color" in kw:
                fill_color = kw["bar_color"]
        if "bg" in kw and bg_color == DARK_GRAY:
            bg_color = kw["bg"]
        if border_color == WHITE:
            if "border" in kw:
                border_color = kw["border"]
            elif "outline" in kw:
                border_color = kw["outline"]
        x, y, w, h = _to_int(x), _to_int(y), _to_int(w), _to_int(h)
        if w <= 4 or h <= 4:
            return
        r = min(4, h // 2)
        self.round_rect(x, y, w, h, r, _to_color(bg_color, DARK_GRAY), fill=True, border=None if border_color is None else _to_color(border_color, WHITE))
        mv = max(1.0, _to_float(max_val, 100.0))
        ratio = max(0.0, min(1.0, _to_float(value, 0.0) / mv))
        inner_w = int((w - 4) * ratio)
        if inner_w > 0:
            self.round_rect(x + 2, y + 2, inner_w, h - 4, max(1, r - 1), _to_color(fill_color, GREEN), fill=True)

    def hud_bar(self, left_text="", right_text="", hearts=None, max_hearts=3, bg=DARK_BLUE, text_color=WHITE, show_battery=False, **kw):
        """繪製頂部 26px 掌機狀態列（支援左側文字／愛心、右側文字／電量圖示）"""
        if not left_text:
            left_text = kw.get("left", kw.get("title", kw.get("score_text", "")))
        if not right_text and "right" in kw:
            right_text = kw["right"]
        if hearts is None:
            hearts = kw.get("lives", kw.get("hp"))
        if max_hearts == 3:
            if "max_lives" in kw:
                max_hearts = kw["max_lives"]
            elif "max_hp" in kw:
                max_hearts = kw["max_hp"]
        if bg == DARK_BLUE:
            if "bg_color" in kw:
                bg = kw["bg_color"]
            elif "color" in kw:
                bg = kw["color"]
        if text_color == WHITE:
            if "fg" in kw:
                text_color = kw["fg"]
            elif "fg_color" in kw:
                text_color = kw["fg_color"]
        if not show_battery and "battery" in kw:
            show_battery = bool(kw["battery"])
        self.rect(0, 0, self.WIDTH, 26, _to_color(bg, DARK_BLUE), fill=True)
        self.line(0, 26, self.WIDTH - 1, 26, LIGHT_GRAY)
        lx = 6
        if hearts is not None:
            mh = max(1, min(5, _to_int(max_hearts, 3)))
            cur_h = max(0, min(mh, _to_int(hearts, mh)))
            for i in range(mh):
                self.icon("heart" if i < cur_h else "heart_empty", lx, 5, scale=2)
                lx += 18
        if left_text:
            self.text(str(left_text), lx, 7, _to_color(text_color, WHITE), size=0)
        rx_end = self.WIDTH - 6
        if show_battery:
            self.icon("battery", rx_end - 16, 6, color=MINT, scale=2)
            rx_end -= 20
        if right_text:
            rw, _ = self._text_metrics(right_text, 0)
            self.text(str(right_text), max(lx + 4, rx_end - rw), 7, GOLD, size=0)

    def _resolve_font_mode(self, size):
        """將 size 參數統一對映至 (點陣高度px, 放大倍率)"""
        s = _resolve_size(size, 1)
        if s in (0, 12):
            return 12, 1
        if s in (1, 16):
            return 16, 1
        if s in (2, 24):
            return 24, 1
        return 16, max(1, s)

    def _text_metrics(self, text_str, size):
        """統一計算字元寬度，確保 12 / 16 / 24px 中英混排置中與模擬器完全一致"""
        px, mul = self._resolve_font_mode(size)
        txt = str(text_str)
        if px == 12:
            cjk_w, ascii_w = 12, 6
        elif px == 24:
            cjk_w, ascii_w = 24, 12
        else:
            cjk_w = 16 * mul
            ascii_w = 7 * mul if mul == 1 else 6 * mul + 1
        total_w = 0
        for ch in txt:
            total_w += cjk_w if ord(ch) > 127 else ascii_w
        return total_w, px * mul

    def text(self, text_str, x=0, y=0, color=WHITE, size=1, bg=None, **kw):
        self._ensure_main_font()
        # 防呆：相容 d.text(x, y, "文字", ...) 的參數顛倒寫法
        if isinstance(text_str, (int, float)) and isinstance(x, (int, float)) and isinstance(y, str):
            text_str, x, y = y, text_str, x
        if size == 1:
            if "scale" in kw:
                size = kw["scale"]
            elif "font_size" in kw:
                size = kw["font_size"]
        if bg is None and "bg_color" in kw:
            bg = kw["bg_color"]
        if text_str is None:
            return
        txt = str(text_str)
        if not txt:
            return
        px, mul = self._resolve_font_mode(size)
        x, y = _to_int(x), _to_int(y)
        h = px * mul
        if y + h <= 0 or y >= self.HEIGHT:
            return
        bg_val = None if bg is None else _to_color(bg, BLACK)
        self._cmds.append((y, y + h, 4, txt, x, y, _to_color(color, WHITE), px, mul, bg_val))
        self._pending_flush = True

    def text_center(self, text_str, *args, **kw):
        # 標準寫法：text_center(text, y, color, size, bg)。
        # 防呆：LLM 常寫成 text_center(text, cx, y, color, size=2)（多給一個中心 x），
        # 若固定簽章會因 size 重複而 TypeError；這裡辨識後改以 cx 為中心置中。（與模擬器墊片一致）
        a = list(args)
        cx = None
        if len(a) >= 3 and isinstance(a[2], int) and not (1 <= a[2] <= 8):
            cx = a.pop(0)
        elif len(a) == 2 and "color" in kw:
            cx = a.pop(0)
        y = a[0] if len(a) > 0 else kw.get("y", 0)
        color = a[1] if len(a) > 1 else kw.get("color", WHITE)
        size = a[2] if len(a) > 2 else kw.get("size", kw.get("scale", kw.get("font_size", 1)))
        bg = a[3] if len(a) > 3 else kw.get("bg", kw.get("bg_color", None))
        if text_str is None:
            return
        w, _ = self._text_metrics(text_str, size)
        mid = self.WIDTH // 2 if cx is None else _to_int(cx, self.WIDTH // 2)
        x = max(0, min(self.WIDTH - w, mid - w // 2)) if w < self.WIDTH else 0
        self.text(text_str, x, y, color, size=size, bg=bg)

    def _fb_bits(self, fb, y0, band_end, raw, n, cx, y, col_be, mul):
        """逐列畫 n×n 點陣（每列 (n+7)//8 bytes、MSB 在左），連續的點合併成一次 fill_rect；
        mul>1 時每點放大成 mul×mul。字形 framebuf 建立失敗（記憶體不足）時的備援畫法，也用來預先放大字形"""
        st = (n + 7) // 8
        top = 1 << (st * 8 - 1)
        for row in range(n):
            ry = y + row * mul
            if ry + mul <= y0 or ry >= band_end:
                continue
            bits = 0
            for i in range(st):
                bits = (bits << 8) | raw[row * st + i]
            if bits == 0:
                continue
            col = 0
            while col < n:
                if bits & (top >> col):
                    span = 1
                    while col + span < n and (bits & (top >> (col + span))):
                        span += 1
                    fb.fill_rect(cx + col * mul, ry - y0, span * mul, mul, col_be)
                    col += span
                else:
                    col += 1

    def _fb_draw_text(self, fb, y0, txt, x, y, col_be, px, mul, bg_be):
        has_cjk = any(ord(c) > 127 for c in txt)
        if px == 12:
            cjk_adv, ascii_adv = 12, 6
        elif px == 24:
            cjk_adv, ascii_adv = 24, 12
        else:
            cjk_adv = 16 * mul
            ascii_adv = 7 * mul if mul == 1 else 6 * mul + 1

        cx = x
        band_end = y0 + self._bh
        # 共用的 2 格調色盤：0 = 透明色鍵（與字色不同即可）、1 = 字色；字形 framebuf 經它 blit 到條帶
        pal = self._pal2 if self._fast else None
        key = col_be ^ 1
        if pal is not None:
            pal.pixel(0, 0, key)
            pal.pixel(1, 0, col_be)
        for ch in txt:
            if ord(ch) > 127:
                if bg_be is not None:
                    bg_y0 = y0 if y < y0 else y
                    bg_y1 = band_end if y + px * mul > band_end else y + px * mul
                    if bg_y1 > bg_y0:
                        fb.fill_rect(cx, bg_y0 - y0, cjk_adv, bg_y1 - bg_y0, bg_be)
                raw, actual_px = self._get_glyph_bytes(ch, px)
                gfb = None
                if raw and pal is not None and (actual_px == px or (actual_px == 16 and px != 24)):
                    gfb = self._glyph_frame(ch, actual_px, mul if actual_px == 16 else 1, raw)
                if gfb is not None:
                    fb.blit(gfb, cx, y - y0, key, pal)
                elif raw:
                    if actual_px != 16:
                        self._fb_bits(fb, y0, band_end, raw, actual_px, cx, y, col_be, 1)
                    elif px == 24:
                        # 若 24px 缺該字元，從 16px 約 1.5 倍放大
                        for row in range(16):
                            ry = y + (row * 3) // 2
                            rh = ((row + 1) * 3) // 2 - (row * 3) // 2
                            if ry + rh <= y0 or ry >= band_end:
                                continue
                            bits = (raw[row * 2] << 8) | raw[row * 2 + 1]
                            if bits == 0:
                                continue
                            sy0 = y0 if ry < y0 else ry
                            sy1 = band_end if ry + rh > band_end else ry + rh
                            for col in range(16):
                                if bits & (0x8000 >> col):
                                    px0 = cx + (col * 3) // 2
                                    pw = ((col + 1) * 3) // 2 - (col * 3) // 2
                                    fb.fill_rect(px0, sy0 - y0, pw, sy1 - sy0, col_be)
                    else:
                        self._fb_bits(fb, y0, band_end, raw, 16, cx, y, col_be, mul)
                else:
                    # 缺字方框也裁切至目前 32px 條帶範圍，防止跨條帶出現負座標
                    bx = cx + 1
                    by = y + 1
                    bw = max(6, cjk_adv - 2)
                    bh = max(6, px * mul - 2)
                    sy0 = y0 if by < y0 else by
                    sy1 = band_end if by + bh > band_end else by + bh
                    if sy1 > sy0:
                        fb.fill_rect(bx, sy0 - y0, bw, 1, col_be) if by >= y0 else None
                        if by + bh - 1 >= y0 and by + bh - 1 < band_end:
                            fb.fill_rect(bx, by + bh - 1 - y0, bw, 1, col_be)
                        fb.fill_rect(bx, sy0 - y0, 1, sy1 - sy0, col_be)
                        fb.fill_rect(bx + bw - 1, sy0 - y0, 1, sy1 - sy0, col_be)
                cx += cjk_adv
            else:
                up = ch.upper()
                cols = self._lcd._FONT.get(up) if self._lcd else None
                if cols is None:
                    cols = self._extra_ascii.get(ch)
                if px == 12:
                    xscale, yscale, y_off = 1, 1, 2
                elif px == 24:
                    xscale, yscale, y_off = 2, 3, 2
                else:
                    xscale = mul
                    yscale = (2 if has_cjk else 1) * mul
                    y_off = 1 if (has_cjk and mul == 1) else 0
                if bg_be is not None:
                    by0 = y + y_off
                    by1 = by0 + 7 * yscale
                    sy0 = y0 if by0 < y0 else by0
                    sy1 = band_end if by1 > band_end else by1
                    if sy1 > sy0:
                        fb.fill_rect(cx, sy0 - y0, ascii_adv, sy1 - sy0, bg_be)
                afb = self._ascii_frame(cols, xscale, yscale) if (cols and pal is not None) else None
                if afb is not None:
                    fb.blit(afb, cx, y + y_off - y0, key, pal)
                elif cols:
                    for ci, cbits in enumerate(cols):
                        if cbits == 0:
                            continue
                        px_x = cx + ci * xscale
                        for ri in range(7):
                            if cbits & (1 << ri):
                                ry = y + y_off + ri * yscale
                                if ry + yscale <= y0 or ry >= band_end:
                                    continue
                                if xscale == 1 and yscale == 1:
                                    fb.pixel(px_x, ry - y0, col_be)
                                else:
                                    fb.fill_rect(px_x, ry - y0, xscale, yscale, col_be)
                cx += ascii_adv

    def _fb_draw_cmd(self, fb, y0, cmd):
        op = cmd[2]
        band_end = y0 + self._bh
        if op == 0:  # pixel
            fb.pixel(cmd[3], cmd[4] - y0, _be565(cmd[5]))
        elif op == 1:  # rect
            rx, ry, rw, rh, col_be, fill = cmd[3], cmd[4], cmd[5], cmd[6], _be565(cmd[7]), cmd[8]
            if fill:
                sy0 = y0 if ry < y0 else ry
                sy1 = band_end if ry + rh > band_end else ry + rh
                sx0 = 0 if rx < 0 else rx
                sx1 = self.WIDTH if rx + rw > self.WIDTH else rx + rw
                if sy1 > sy0 and sx1 > sx0:
                    fb.fill_rect(sx0, sy0 - y0, sx1 - sx0, sy1 - sy0, col_be)
            else:
                if ry >= y0 and ry < band_end:
                    sx0 = 0 if rx < 0 else rx
                    sx1 = self.WIDTH if rx + rw > self.WIDTH else rx + rw
                    if sx1 > sx0:
                        fb.hline(sx0, ry - y0, sx1 - sx0, col_be)
                by = ry + rh - 1
                if rh > 1 and by >= y0 and by < band_end:
                    sx0 = 0 if rx < 0 else rx
                    sx1 = self.WIDTH if rx + rw > self.WIDTH else rx + rw
                    if sx1 > sx0:
                        fb.hline(sx0, by - y0, sx1 - sx0, col_be)
                sy0 = y0 if ry < y0 else ry
                sy1 = band_end if ry + rh > band_end else ry + rh
                if sy1 > sy0:
                    if 0 <= rx < self.WIDTH:
                        fb.fill_rect(rx, sy0 - y0, 1, sy1 - sy0, col_be)
                    ex = rx + rw - 1
                    if rw > 1 and 0 <= ex < self.WIDTH:
                        fb.fill_rect(ex, sy0 - y0, 1, sy1 - sy0, col_be)
        elif op == 2:  # line
            fb.line(cmd[3], cmd[4] - y0, cmd[5], cmd[6] - y0, _be565(cmd[7]))
        elif op == 3:  # circle
            cx, cy, r, col_be, fill = cmd[3], cmd[4] - y0, cmd[5], _be565(cmd[6]), cmd[7]
            if hasattr(fb, "ellipse"):
                fb.ellipse(cx, cy, r, r, col_be, fill)
            elif fill:
                for dy in range(-r, r + 1):
                    py = cy + dy
                    if 0 <= py < self._bh:
                        dx = int((r * r - dy * dy) ** 0.5)
                        fb.hline(cx - dx, py, dx * 2 + 1, col_be)
        elif op == 4:  # text
            bg_be = None if cmd[9] is None else _be565(cmd[9])
            self._fb_draw_text(fb, y0, cmd[3], cmd[4], cmd[5], _be565(cmd[6]), cmd[7], cmd[8], bg_be)
        elif op == 5:  # sprite (RLE spans)
            sx, sy, sc, rle = cmd[3], cmd[4], cmd[5], cmd[6]
            for ri, ci, run, col565 in rle:
                py = sy + ri * sc
                if py + sc <= y0 or py >= band_end:
                    continue
                px0 = sx + ci * sc
                pw = run * sc
                if px0 + pw <= 0 or px0 >= self.WIDTH:
                    continue
                clip_x = 0 if px0 < 0 else px0
                clip_w = min(self.WIDTH, px0 + pw) - clip_x
                sy0 = y0 if py < y0 else py
                sy1 = band_end if py + sc > band_end else py + sc
                col_be = _be565(col565)
                if sy1 - sy0 == 1:
                    fb.hline(clip_x, sy0 - y0, clip_w, col_be)
                else:
                    fb.fill_rect(clip_x, sy0 - y0, clip_w, sy1 - sy0, col_be)
        elif op == 6:  # round_rect
            rx, ry, rw, rh, rad, col565, fill, border = cmd[3], cmd[4], cmd[5], cmd[6], cmd[7], cmd[8], cmd[9], cmd[10]
            col_be = _be565(col565)
            b_be = None if border is None else _be565(border)
            y_start = y0 if ry < y0 else ry
            y_stop = band_end if ry + rh > band_end else ry + rh
            # 中段（圓角以外、且不是第一／最後一列）每列都一樣：整塊 fill_rect＋左右邊各一條直線，不必逐列迴圈
            m0 = ry + (rad if rad > 1 else 1)
            m1 = ry + rh - (rad if rad > 1 else 1)
            if m0 < y_start:
                m0 = y_start
            if m1 > y_stop:
                m1 = y_stop
            if m1 > m0:
                if fill:
                    fb.fill_rect(rx, m0 - y0, rw, m1 - m0, col_be)
                if not fill or b_be is not None:
                    edge_be = b_be if b_be is not None else col_be
                    fb.fill_rect(rx, m0 - y0, 1, m1 - m0, edge_be)
                    fb.fill_rect(rx + rw - 1, m0 - y0, 1, m1 - m0, edge_be)
            else:
                m0 = m1 = y_stop
            for py in range(y_start, y_stop):
                if m0 <= py < m1:
                    continue
                dy_idx = py - ry
                inset = _round_inset(dy_idx, rh, rad)
                span_x = rx + inset
                span_w = rw - 2 * inset
                if span_w <= 0:
                    continue
                if fill:
                    fb.hline(span_x, py - y0, span_w, col_be)
                if not fill or b_be is not None:
                    edge_be = b_be if b_be is not None else col_be
                    if dy_idx == 0 or dy_idx == rh - 1:
                        fb.hline(span_x, py - y0, span_w, edge_be)
                    elif dy_idx < rad or dy_idx >= rh - rad:
                        prev_i = _round_inset(dy_idx - 1, rh, rad) if dy_idx < rad else _round_inset(dy_idx + 1, rh, rad)
                        thick = max(1, abs(prev_i - inset))
                        fb.hline(span_x, py - y0, min(thick, span_w), edge_be)
                        fb.hline(span_x + span_w - min(thick, span_w), py - y0, min(thick, span_w), edge_be)
                    else:
                        fb.pixel(span_x, py - y0, edge_be)
                        fb.pixel(span_x + span_w - 1, py - y0, edge_be)
        elif op == 7:  # gradient_v
            gx, gy, gw, gh, c_top, c_bot = cmd[3], cmd[4], cmd[5], cmd[6], cmd[7], cmd[8]
            # RGB565 漸層相鄰多列顏色相同：預先算成「同色區段」(起始列, 列數, 顏色) 快取，每段一次 fill_rect
            gkey = (gh, c_top, c_bot)
            runs = self._grad_cache.get(gkey)
            if runs is None:
                r1, g1, b1 = (c_top >> 11) & 0x1F, (c_top >> 5) & 0x3F, c_top & 0x1F
                r2, g2, b2 = (c_bot >> 11) & 0x1F, (c_bot >> 5) & 0x3F, c_bot & 0x1F
                denom = max(1, gh - 1)
                runs = []
                prev = -1
                for t_num in range(gh):
                    rr = r1 + ((r2 - r1) * t_num) // denom
                    gg = g1 + ((g2 - g1) * t_num) // denom
                    bb = b1 + ((b2 - b1) * t_num) // denom
                    c = _be565((rr << 11) | (gg << 5) | bb)
                    if c == prev:
                        runs[-1][1] += 1
                    else:
                        runs.append([t_num, 1, c])
                        prev = c
                runs = tuple(tuple(r) for r in runs)
                if len(self._grad_cache) >= 8:
                    self._grad_cache = {}
                self._grad_cache[gkey] = runs
            for s, n, c in runs:
                a = gy + s
                if a >= band_end:
                    break
                b = a + n
                if a < y0:
                    a = y0
                if b > band_end:
                    b = band_end
                if b > a:
                    fb.fill_rect(gx, a - y0, gw, b - a, c)
        elif op == 8:  # bitmap / asset (RLE 全彩掌機貼圖)
            key, bx, by, sc, flip_x = cmd[3], cmd[4], cmd[5], cmd[6], cmd[7]
            ent = self._bmp_fb.get((key, sc, flip_x))
            if ent is None:
                dec = self._get_decoded_bitmap(key)
                if dec is None:
                    # 找不到貼圖時安全畫一個小菱形佔位不中斷程式
                    cy_loc = by + 16 * sc - y0
                    if 0 <= cy_loc < self._bh and 0 <= bx + 16 * sc < self.WIDTH:
                        fb.rect(max(0, bx + 8), max(0, cy_loc - 6), 12, 12, _be565(GOLD))
                    return
                ent = self._bitmap_frame(key, dec, sc, flip_x)
            if ent is not None:
                ent[4] = self._frame_no
                # 一次 C 原生 blit：索引 0 與未用到的格子都對應到色鍵 → 透明；framebuf 會自行裁切到條帶範圍
                fb.blit(ent[0], bx, by - y0, ent[2], ent[1])
                return
            self._pf_rle += 1
            w, h, pal_be, rows = dec
            for ri in range(h):
                py = by + ri * sc
                if py + sc <= y0 or py >= band_end:
                    continue
                sy0 = y0 if py < y0 else py
                sy1 = band_end if py + sc > band_end else py + sc
                row_bytes = rows[ri]
                col = 0
                for b in row_bytes:
                    run = (b >> 5) + 1
                    cidx = b & 0x1F
                    if cidx != 0:
                        col_be = pal_be[cidx]
                        px0 = (bx + (w - col - run) * sc) if flip_x else (bx + col * sc)
                        pw = run * sc
                        if px0 + pw > 0 and px0 < self.WIDTH:
                            clip_x = 0 if px0 < 0 else px0
                            clip_w = min(self.WIDTH, px0 + pw) - clip_x
                            if sy1 - sy0 == 1:
                                fb.hline(clip_x, sy0 - y0, clip_w, col_be)
                            else:
                                fb.fill_rect(clip_x, sy0 - y0, clip_w, sy1 - sy0, col_be)
                    col += run

    def show(self):
        """只重繪有變動的 32px 條帶並整塊送進 ST7789，徹底消除閃爍並大幅提升 FPS"""
        self._pending_flush = False
        if not self._lcd or self._fb is None:
            return
        t_show = time.ticks_us()
        self._frame_no += 1
        fb = self._fb
        bg_be = _be565(self._bg)
        cmds = self._cmds
        nbytes = len(self._band_buf)

        for band_idx in range(self._nb):
            buttons.sample()
            audio._pump()
            y0 = band_idx * self._bh
            y1 = y0 + self._bh
            band_cmds = [c for c in cmds if c[1] > y0 and c[0] < y1]
            # 差異更新：這條帶的背景色與指令跟上一幀完全一樣就不重畫、不送 SPI（靜態 HUD、沒變的背景）
            sig = (self._bg, tuple(band_cmds))
            if sig == self._last_band_sigs[band_idx]:
                continue
            fb.fill(bg_be)
            for cmd in band_cmds:
                self._fb_draw_cmd(fb, y0, cmd)
            t_blit = time.ticks_us()
            self._lcd.blit(self._band_buf, 0, y0, self.WIDTH, self._bh)
            self._pf_blit_us += time.ticks_diff(time.ticks_us(), t_blit)
            self._pf_spi += nbytes
            self._pf_blits += 1
            self._last_band_sigs[band_idx] = sig
            if _OOM_FLAGS and y1 >= self.HEIGHT:
                self._oom_banner()
        self._pf_show_us += time.ticks_diff(time.ticks_us(), t_show)


class Buttons:
    """GPIO0 三鍵電阻分壓高頻取樣與事件佇列（支援短按、長按與 3 秒熱點切換）"""

    def __init__(self):
        if ADC and Pin:
            self._adc = ADC(Pin(0))
            self._adc.atten(ADC.ATTN_11DB)
        else:
            self._adc = None
        self._last_key = ""
        self._press_ms = 0
        self._long_fired = False
        self._events = []

    def read_raw(self):
        if not self._adc:
            return ""
        # 連續採樣 3 次取平均 mV，降低電源雜訊造成誤判或漏鍵
        total = 0
        has_uv = hasattr(self._adc, "read_uv")
        for _ in range(3):
            total += (self._adc.read_uv() // 1000) if has_uv else ((self._adc.read() * 3100) // 4095)
        mv = total // 3
        if mv < 150:
            return "UP"
        if mv < 447:
            return "DOWN"
        if mv < 1900:
            return "OK"
        return ""

    def sample(self):
        """高頻輪詢並排入事件佇列，確保渲染中不會漏掉任何短按"""
        key = self.read_raw()
        now = time.ticks_ms()
        if key and not self._last_key:
            self._last_key = key
            self._press_ms = now
            self._long_fired = False
            self._events.append((key, "press"))
        elif key and key == self._last_key:
            held = time.ticks_diff(now, self._press_ms)
            if not self._long_fired and held >= 650:
                self._long_fired = True
                self._events.append((key, "long"))
            if key == "OK" and held >= 3000:
                import captive_portal
                captive_portal.start(reason="已長按 OK 進入無線傳檔模式")
        elif not key and self._last_key:
            self._last_key = ""
            self._long_fired = False

    def poll(self):
        self.sample()
        if self._events:
            return self._events.pop(0)
        return (None, None)


_SFX_PRESETS = {
    "click": ("beep", 880, 35),
    "jump": ("sweep", 320, 760, 120),
    "coin": ("melody", ((988, 60), (1319, 110))),
    "hit": ("sweep", 420, 140, 150),
    "gameover": ("melody", ((440, 110), (349, 110), (262, 200))),
    "win": ("melody", ((523, 80), (659, 80), (784, 80), (1046, 180))),
    "start": ("melody", ((523, 70), (784, 110))),
    "powerup": ("sweep", 440, 1180, 180),
}


# ===== 音訊引擎（音訊工程師負責區塊）=====
#
# 設計說明與取捨（I2S(0) 16 kHz / 16-bit / 單聲道，1 ms = 32 bytes）：
# 1. 舊版 BGM 每拍只寫 36 ms 方波，因為 I2S.write() 在阻塞模式下，寫入量超過 DMA 緩衝
#    (ibuf) 就會「等到喇叭播完」才返回；寫完整一個音（例如 220 ms）會讓主迴圈卡住整整一拍。
# 2. 新版改成「音訊幫浦 (_pump)」：記錄已排入 DMA 的音訊大約播到哪個時間點 (_buf_end)，
#    每次只補「已經播掉的量」，讓緩衝區維持約 _AHEAD_MS 的預存量，且單次 write 不超過
#    _CHUNK（= ibuf/4）。因為寫入量永遠小於緩衝剩餘空間，write() 幾乎是立即返回，
#    一個音可以完整持續（85% 發聲 + 15% 斷音），同時不拖慢畫面。
# 3. 幫浦在主迴圈每圈呼叫，也在 display.show() 每畫完一條 32px 條帶時呼叫，
#    避免整頁重繪 (~數十 ms) 期間緩衝見底。代價：若使用者 on_frame 本身卡超過約 60 ms，
#    音樂會出現短暫斷音（不會當機、不會阻塞）。
# 4. TX ibuf 由 2048 提高到 4096（128 ms，多佔約 2 KB 內部 RAM），預存 64 ms：
#    音效 (beep/sfx) 排進佇列、由同一個幫浦非阻塞寫入（有音效時預存到 100 ms），會排在已預存的音樂之後，
#    最多延遲約 64 ms，且播音效時音樂時間軸順延（不混音，C3 沒有多餘 CPU 做即時混音）。
#    舊版音效是阻塞寫入，長一點的音效（jump／coin／gameover）會讓主迴圈卡住 50～350 ms。
# 5. 方波以「整數個週期的快取波形」產生，修正舊版 half_period 整數除法造成高音偏高
#    （C6 舊版約 1143 Hz、新版誤差 < 0.3%），並以 LRU 快取最多 8 組波形避免 GC 抖動。
# 6. 麥克風與喇叭共用 I2S(0)：只要 mic.level() 在最近 _MIC_HOLD_MS 內被呼叫過，
#    幫浦就暫停（不搶 I2S、不來回 init/deinit），麥克風停用後音樂自動接續。
# 7. 錄音片段 (play_clip) 從 FAT 檔案以 1 KB 緩衝分塊 readinto 寫入 I2S，不會整段載入 RAM；
#    片段優先於背景音樂，播完後音樂從暫停處接續。

_SR = 16000
_BPMS = 32
_TX_IBUF = 4096
_AHEAD_MS = 64
_SFX_AHEAD_MS = 100  # 有音效排隊時預存到 100 ms（DMA 緩衝 128 ms，留 28 ms 餘裕確保 write 不阻塞）
_CHUNK = 1024
_WAVE_TARGET = 256
_WAVE_CACHE = 8
_SFX_AMP = 4800
_BGM_AMP_MAX = 4000
_BGM_GATE = 85
_MIC_HOLD_MS = 300
_BGM_MAX_NOTES = 128
_BGM_MAX_BEATS = 16
_TAG_SFX = {"score": "coin", "start": "start", "gameover": "gameover"}


def _flatten_notes(notes):
    """把 ((freq, beats), ...) 或 (freq, freq, ...) 轉成扁平 [f, b, f, b, ...]（與模擬器墊片一致）"""
    flat = []
    if not isinstance(notes, (tuple, list)):
        return flat
    for item in notes:
        if len(flat) >= _BGM_MAX_NOTES * 2:
            break
        if isinstance(item, (tuple, list)) and len(item) >= 2:
            f = max(0, min(4000, _to_int(item[0], 0)))
            b = max(1, min(_BGM_MAX_BEATS, _to_int(item[1], 1)))
        else:
            f = max(0, min(4000, _to_int(item, 0)))
            b = 1
        flat.append(f)
        flat.append(b)
    return flat


def _build_square(freq, amp):
    """產生含 k 個完整週期、長度約 256 取樣的方波（相位累加，頻率誤差 < 0.3%）"""
    f = max(80, min(4000, int(freq)))
    k = max(1, (f * _WAVE_TARGET + _SR // 2) // _SR)
    n = max(2, (k * _SR + f // 2) // f)
    buf = bytearray(n * 2)
    a = max(0, min(32000, int(amp)))
    hi0, hi1 = a & 0xFF, (a >> 8) & 0xFF
    neg = (-a) & 0xFFFF
    lo0, lo1 = neg & 0xFF, (neg >> 8) & 0xFF
    k2 = 2 * k
    for i in range(n):
        j = i * 2
        if ((i * k2) // n) & 1:
            buf[j] = lo0
            buf[j + 1] = lo1
        else:
            buf[j] = hi0
            buf[j + 1] = hi1
    return buf


class Audio:
    """ES8311 + 單例 I2S(0)：方波音效、非阻塞背景音樂幫浦、錄音片段串流播放"""

    def __init__(self):
        self._muted = False
        self._ready = False
        self._codec = None
        self._tx = None
        self._silence = b"\x00" * 256
        self._zeros = bytearray(512)
        self._waves = {}
        self._wave_keys = []
        self._buf_end = time.ticks_ms() if hasattr(time, "ticks_ms") else 0
        self._buf_rem = 0
        self._bgm_vol = 60
        # 背景音樂狀態（扁平 f,b 序列；位置在 stop 後保留，供 resume 接續）
        self._bgm = []
        self._bgm_n = 0
        self._bgm_idx = 0
        self._bgm_tempo_ms = 220
        self._bgm_loop = True
        self._bgm_active = False
        self._seg_left = 0
        self._seg_wave = None
        self._seg_pos = 0
        self._seg_tone = False
        self._seg_gap = 0
        # 平台注入（platform_media.py / 單檔匯出前置區塊）
        self._plat_lock = False
        self._library = {}
        self._clips = {}
        self._sfx_clip = {}
        # 錄音片段串流
        self._clip_f = None
        self._clip_id = None
        self._clip_t0 = 0
        self._clip_buf = None
        # 音效佇列：[(波形或 None=靜音, 剩餘 bytes), ...]，由幫浦非阻塞地寫入（見 _queue_sfx）
        self._sfx_q = []
        self._sfx_pos = 0
        self._sfx_until = self._buf_end
        self._sfx_wrote = False
        try:
            if ES8311 is not None:
                self._codec = ES8311()
                self._codec.configure_slave()
                self._ready = True
        except Exception:
            self._ready = False

    # ---------- I2S 通道 ----------
    def release(self):
        """安全釋放 TX 通道，供麥克風 RX 輪流共用 I2S(0)（已排入的音訊會被捨棄）"""
        if self._tx is not None:
            try:
                self._tx.deinit()
            except Exception:
                pass
            self._tx = None
        self._sfx_q = []
        self._mark_empty()

    def _ensure_tx(self):
        if self._tx is not None:
            return self._tx
        if not self._ready or I2S is None or Pin is None:
            return None
        mic.release()
        self._tx = I2S(
            0, sck=Pin(5), ws=Pin(3), sd=Pin(2), mck=Pin(6),
            mode=I2S.TX, bits=16, format=I2S.MONO, rate=_SR, ibuf=_TX_IBUF
        )
        self._mark_empty()
        return self._tx

    def _mark_empty(self):
        """標記 DMA 緩衝為空（下一次幫浦會以當下時間重新起算）"""
        self._buf_end = time.ticks_add(time.ticks_ms(), -1000)
        self._buf_rem = 0

    def _account(self, t0, nbytes):
        """記帳：nbytes 音訊排在目前緩衝尾端之後播放"""
        if time.ticks_diff(self._buf_end, t0) < 0:
            self._buf_end = t0
            self._buf_rem = 0
        total = self._buf_rem + nbytes
        self._buf_end = time.ticks_add(self._buf_end, total // _BPMS)
        self._buf_rem = total % _BPMS

    def _wave(self, freq, amp):
        key = (int(freq), int(amp))
        w = self._waves.get(key)
        if w is None:
            if len(self._wave_keys) >= _WAVE_CACHE:
                old = self._wave_keys.pop(0)
                self._waves.pop(old, None)
            w = _build_square(freq, amp)
            self._waves[key] = w
            self._wave_keys.append(key)
        return w

    # ---------- 音效 ----------
    def mute(self, value=True):
        self._muted = bool(value)
        if self._muted:
            self._sfx_q = []
        if self._muted:
            self._close_clip()

    def beep(self, freq=880, ms=120, **kw):
        if "duration" in kw and ms == 120:
            ms = kw["duration"]
        if self._muted or not self._ready:
            return
        self._q_tone(_to_int(freq, 880), _to_int(ms, 120))
        self._q_silence(len(self._silence))
        self._kick()

    # ---------- 非阻塞音效 ----------
    # 舊版音效直接阻塞寫入 I2S：寫入量一超過 DMA 緩衝（128 ms）就要等喇叭播完才返回，
    # 例如 sfx("jump") 約 120 ms＋已預存的 64 ms 音樂 → 主迴圈卡住約 55 ms；"coin" 約 70 ms、"gameover"／"win" 約 350 ms，
    # 剛好發生在「按下按鍵、角色跳起來」那一刻，畫面會頓一下。現在音效排進佇列，先立刻補到約 _SFX_AHEAD_MS，
    # 剩下的由幫浦（主迴圈與每條帶）陸續補上，write() 永遠小於緩衝剩餘空間、不會阻塞。聲音內容與順序不變。
    def _q_tone(self, freq, ms, amp=_SFX_AMP):
        total = max(64, int(_SR * max(15, min(500, int(ms))) // 1000)) * 2
        self._sfx_q.append((self._wave(freq, amp), total))

    def _q_silence(self, nbytes):
        if nbytes > 0:
            self._sfx_q.append((None, nbytes & ~1))

    def _kick(self):
        try:
            if self._ensure_tx() is None:
                self._sfx_q = []
                return
        except Exception:
            self._sfx_q = []
            return
        self._pump()

    def sweep(self, hz_start=440, hz_end=880, ms=120, **kw):
        """線性掃頻滑音（適合跳躍、受傷與升級音效）"""
        if "duration" in kw and ms == 120:
            ms = kw["duration"]
        if self._muted or not self._ready:
            return
        steps = 8
        seg_ms = max(15, _to_int(ms, 120) // steps)
        f0, f1 = _to_int(hz_start, 440), _to_int(hz_end, 880)
        for idx in range(steps):
            self._q_tone(f0 + ((f1 - f0) * idx) // (steps - 1), seg_ms)
        self._q_silence(len(self._silence))
        self._kick()

    def play_melody(self, notes):
        if not isinstance(notes, (tuple, list)):
            return
        if self._muted or not self._ready:
            return
        for item in notes:
            if isinstance(item, (tuple, list)) and len(item) >= 2:
                f, d = _to_int(item[0], 0), max(10, _to_int(item[1], 80))
                if f > 0:
                    self._q_tone(f, d)
                    self._q_silence(len(self._silence))
                else:
                    # 休止符：排入等長靜音（舊版 time.sleep_ms 會讓整個遊戲停住）
                    self._q_silence(min(2000, d) * _BPMS)
        self._kick()

    def _sfx_busy(self):
        return bool(self._sfx_q) or time.ticks_diff(self._sfx_until, time.ticks_ms()) > 0

    def sfx(self, name):
        """播放內建復古掌機音效 (click/jump/coin/hit/gameover/win/start/powerup)
        若作品有對應時機的錄音（得分→coin、開始→start、結束→gameover），改播該錄音"""
        if not name:
            return
        key = str(name).lower()
        cid = self._sfx_clip.get(key)
        if cid is not None:
            self.play_clip(cid)
            return
        preset = _SFX_PRESETS.get(key)
        if not preset:
            return
        kind = preset[0]
        if kind == "beep":
            self.beep(preset[1], preset[2])
        elif kind == "sweep":
            self.sweep(preset[1], preset[2], preset[3])
        elif kind == "melody":
            self.play_melody(preset[1])

    # ---------- 背景音樂 API（與模擬器墊片 100% 一致）----------
    def _load_bgm(self, flat, tempo_ms, loop):
        try:
            from array import array
            self._bgm = array("H", flat)
        except Exception:
            self._bgm = list(flat)
        self._bgm_n = len(flat) // 2
        self._bgm_idx = 0
        self._bgm_tempo_ms = max(90, min(600, _to_int(tempo_ms, 220)))
        self._bgm_loop = bool(loop)
        self._seg_left = 0
        self._seg_tone = False
        self._seg_gap = 0

    def bgm_start(self, notes, tempo_ms=220, loop=True, **kw):
        """非阻塞背景音樂：notes 為 ((freq, beats), ...) 或頻率序列，0 = 休止
        若平台已指定作品配樂，改為從頭播放平台配樂（學生在音樂工坊選的歌優先）"""
        if "tempo" in kw and tempo_ms == 220:
            tempo_ms = kw["tempo"]
        if self._plat_lock:
            self.bgm_restart()
            return
        flat = _flatten_notes(notes)
        if not flat:
            return
        self._load_bgm(flat, tempo_ms, loop)
        self._bgm_active = True

    def bgm_library(self, melody_id, tempo_ms=None, loop=True):
        """播放內建旋律庫曲目（音符由平台注入）；回傳是否成功"""
        if self._plat_lock:
            self.bgm_restart()
            return self._bgm_n > 0
        entry = self._library.get(str(melody_id))
        if not entry:
            return False
        self._load_bgm(entry[1], entry[0] if tempo_ms is None else tempo_ms, loop)
        self._bgm_active = True
        return True

    def bgm_stop(self):
        """暫停背景音樂（保留目前位置，可用 bgm_resume() 接續）"""
        self._bgm_active = False
        self._seg_left = 0
        self._seg_tone = False
        self._seg_gap = 0

    def bgm_pause(self):
        self.bgm_stop()

    def bgm_resume(self):
        """從暫停處繼續播放背景音樂"""
        if self._bgm_n <= 0:
            return
        if self._bgm_idx >= self._bgm_n:
            self._bgm_idx = 0
        self._bgm_active = True

    def bgm_restart(self):
        """從頭播放目前載入的背景音樂"""
        if self._bgm_n <= 0:
            return
        self._bgm_idx = 0
        self._seg_left = 0
        self._seg_tone = False
        self._seg_gap = 0
        self._bgm_active = True

    def bgm_playing(self):
        return bool(self._bgm_active)

    def bgm_volume(self, level=60):
        self._bgm_vol = max(0, min(100, _to_int(level, 60)))

    # ---------- 錄音片段 API ----------
    def _resolve_clip(self, name):
        s = str(name)
        if s in self._clips:
            return s
        if s.isdigit() and ("snd_" + s) in self._clips:
            return "snd_" + s
        for cid in sorted(self._clips):
            if self._clips[cid][2] == s:
                return cid
        return None

    def _close_clip(self):
        if self._clip_f is not None:
            try:
                self._clip_f.close()
            except Exception:
                pass
        self._clip_f = None
        self._clip_id = None

    def play_clip(self, name="", **kw):
        """播放學生錄音：name 可為 "snd_1"、槽號 1~6，或時機標籤 "score"/"start"/"gameover"
        找不到錄音時以短嗶聲代替並回傳 False（遊戲不會出錯）"""
        cid = self._resolve_clip(name)
        if cid is None:
            self.beep(660, 60)
            return False
        if self._muted or not self._ready:
            return False
        now = time.ticks_ms()
        if self._clip_id == cid and self._clip_f is not None and time.ticks_diff(now, self._clip_t0) < 250:
            return True
        self._close_clip()
        try:
            self._clip_f = open("/" + self._clips[cid][0], "rb")
        except Exception:
            self._clip_f = None
            self.beep(660, 60)
            return False
        if self._clip_buf is None:
            self._clip_buf = bytearray(_CHUNK)
        self._clip_id = cid
        self._clip_t0 = now
        return True

    def stop_clip(self):
        self._close_clip()

    def clip_playing(self):
        return self._clip_f is not None

    def clip_ids(self):
        return sorted(self._clips)

    # ---------- 平台注入 ----------
    def _platform_setup(self, bgm=None, library=None, clips=None, autostart=None):
        """由平台在 import 時呼叫（platform_media.py 或單檔匯出前置區塊），每次呼叫完整重設
        bgm: None = 不介入；"off" = 作品已取消音樂（靜音所有 bgm_start）；(tempo_ms, loop, (f,b,...)) = 作品配樂"""
        self._close_clip()
        self._library = dict(library) if library else {}
        self._clips = dict(clips) if clips else {}
        self._sfx_clip = {}
        for cid in sorted(self._clips):
            sfx_name = _TAG_SFX.get(self._clips[cid][2])
            if sfx_name and sfx_name not in self._sfx_clip:
                self._sfx_clip[sfx_name] = cid
        was_lock = self._plat_lock
        self._plat_lock = False
        if bgm is None:
            if was_lock:
                self._bgm = []
                self._bgm_n = 0
                self.bgm_stop()
            return
        self._plat_lock = True
        if bgm == "off":
            self._bgm = []
            self._bgm_n = 0
            self.bgm_stop()
        else:
            self._load_bgm(_flatten_flat(bgm[2]), bgm[0], bgm[1])
            self._bgm_active = True
        if autostart:
            self.play_clip(autostart)

    # ---------- 幫浦 ----------
    def _next_seg(self):
        if self._seg_tone and self._seg_gap > 0:
            self._seg_tone = False
            self._seg_wave = None
            self._seg_left = self._seg_gap
            self._seg_gap = 0
            return
        if self._bgm_idx >= self._bgm_n:
            if self._bgm_loop and self._bgm_n > 0:
                self._bgm_idx = 0
            else:
                self._bgm_active = False
                self._seg_left = 0
                return
        i = self._bgm_idx * 2
        f = self._bgm[i]
        b = self._bgm[i + 1]
        self._bgm_idx += 1
        total = self._bgm_tempo_ms * b * _BPMS
        amp = (_BGM_AMP_MAX * self._bgm_vol) // 100
        if f > 0 and amp > 0:
            tone = (total * _BGM_GATE // 100) & ~1
            self._seg_tone = True
            self._seg_gap = total - tone
            self._seg_wave = self._wave(f, amp)
            self._seg_pos = 0
            self._seg_left = tone
        else:
            self._seg_tone = False
            self._seg_gap = 0
            self._seg_wave = None
            self._seg_left = total

    def _fill(self, tx, maxb):
        """寫入至多 maxb bytes（不阻塞），回傳實際寫入量；0 = 目前沒有東西要播"""
        q = self._sfx_q
        if q:
            # 音效優先（與舊版相同：音效播放時背景音樂時間軸順延、錄音片段稍後接續）
            wave, left = q[0]
            if wave is None:
                n = min(maxb, left, len(self._zeros))
                tx.write(memoryview(self._zeros)[:n])
            else:
                size = len(wave)
                p = self._sfx_pos
                n = min(maxb, left, size - p)
                tx.write(memoryview(wave)[p:p + n])
                p += n
                self._sfx_pos = 0 if p >= size else p
            left -= n
            if left <= 0:
                q.pop(0)
                self._sfx_pos = 0
            else:
                q[0] = (wave, left)
            self._sfx_wrote = True
            return n
        if self._clip_f is not None:
            mv = memoryview(self._clip_buf)
            want = min(maxb, len(self._clip_buf)) & ~1
            try:
                n = self._clip_f.readinto(mv[:want])
            except Exception:
                n = 0
            if n:
                tx.write(mv[:n])
                return n
            self._close_clip()
        if not self._bgm_active:
            return 0
        if self._seg_left <= 0:
            self._next_seg()
            if not self._bgm_active:
                return 0
        n = min(maxb, self._seg_left)
        wave = self._seg_wave
        if wave is None:
            n = min(n, len(self._zeros))
            tx.write(memoryview(self._zeros)[:n])
        else:
            size = len(wave)
            p = self._seg_pos
            n = min(n, size - p)
            tx.write(memoryview(wave)[p:p + n])
            p += n
            self._seg_pos = 0 if p >= size else p
        self._seg_left -= n
        return n

    def _pump(self, now_ms=None):
        """補滿 I2S 緩衝至約 _AHEAD_MS（主迴圈與 display.show 條帶間呼叫，單次最多 _CHUNK bytes）"""
        if self._muted or not self._ready:
            return 0
        sfx = bool(self._sfx_q)
        if not sfx and self._clip_f is None and not self._bgm_active:
            return 0
        now = time.ticks_ms() if now_ms is None else now_ms
        # 麥克風使用中只暫停背景音樂與錄音；已排隊的音效照常播完（mic.level 在音效播放期間不會搶 I2S）
        if not sfx and time.ticks_diff(now, mic._last_use) < _MIC_HOLD_MS:
            return 0
        ahead = time.ticks_diff(self._buf_end, now)
        if ahead < 0:
            ahead = 0
            self._buf_end = now
            self._buf_rem = 0
        room = ((_SFX_AHEAD_MS if sfx else _AHEAD_MS) - ahead) * _BPMS - self._buf_rem
        if room < 256:
            return 0
        if not sfx and room > _CHUNK:
            room = _CHUNK
        room &= ~1
        try:
            tx = self._ensure_tx()
            if tx is None:
                return 0
            written = 0
            self._sfx_wrote = False
            while written < room:
                # 單次 write 不超過 _CHUNK（音效一次補較多時分成數次，每次都小於緩衝剩餘空間）
                want = room - written
                n = self._fill(tx, want if want < _CHUNK else _CHUNK)
                if n <= 0:
                    break
                written += n
            if written:
                self._account(now, written)
                if self._sfx_wrote:
                    self._sfx_until = self._buf_end
            return written
        except Exception:
            return 0

    def _tick_bgm(self, now_ms):
        """相容舊名稱：主迴圈每圈呼叫"""
        self._pump(now_ms)


def _flatten_flat(seq):
    """平台資料已是扁平 (f, b, ...)；做安全夾限與上限截斷"""
    out = []
    if not isinstance(seq, (tuple, list)):
        return out
    n = min(len(seq) // 2, _BGM_MAX_NOTES)
    for i in range(n):
        out.append(max(0, min(4000, _to_int(seq[i * 2], 0))))
        out.append(max(1, min(_BGM_MAX_BEATS, _to_int(seq[i * 2 + 1], 1))))
    return out


class Mic:
    """ES8311 + I2S(0) 麥克風即時音量偵測 (0~100)；使用期間背景音樂幫浦會暫停讓出 I2S"""

    def __init__(self):
        self._rx = None
        self._buf = bytearray(512)
        self._smooth = 0
        self._last_use = time.ticks_add(time.ticks_ms(), -100000) if hasattr(time, "ticks_add") else -100000

    def release(self):
        if self._rx is not None:
            try:
                self._rx.deinit()
            except Exception:
                pass
            self._rx = None

    def _ensure_rx(self):
        if self._rx is not None:
            return self._rx
        if I2S is None or Pin is None:
            return None
        audio.release()
        try:
            if audio._codec is not None and hasattr(audio._codec, "enable_adc"):
                audio._codec.enable_adc()
        except Exception:
            pass
        self._rx = I2S(
            0, sck=Pin(5), ws=Pin(3), sd=Pin(4), mck=Pin(6),
            mode=I2S.RX, bits=16, format=I2S.MONO, rate=16000, ibuf=1024
        )
        return self._rx

    def level(self):
        """讀取當前環境音量並映射為 0~100 整數，供吹氣／喊叫互動遊戲使用"""
        self._last_use = time.ticks_ms()
        # 音效還在播（喇叭與麥克風共用 I2S(0)）：先不切換成錄音，回傳上一次的音量，讓音效完整播完
        # （舊版在下一幀就把 TX 關掉，音效被截斷；而且喇叭聲音本來就會干擾麥克風音量）
        if audio._tx is not None and audio._sfx_busy():
            return self._smooth
        try:
            rx = self._ensure_rx()
            if rx is None:
                return 0
            nbytes = rx.readinto(self._buf)
            if not nbytes or nbytes < 4:
                return self._smooth
            import struct
            count = nbytes // 2
            samples = struct.unpack_from("<%dh" % count, self._buf, 0)
            dc = sum(samples) // count
            avg_abs = sum(abs(s - dc) for s in samples) // count
            raw_lvl = max(0, min(100, (avg_abs - 120) // 28))
            self._smooth = (self._smooth * 2 + raw_lvl * 3) // 5
            return self._smooth
        except Exception:
            return 0


class Storage:
    """簡易本機 JSON 鍵值存檔（供最高分與小寵物狀態保存）"""

    PATH = "/app_data.json"

    def _read_all(self):
        try:
            with open(self.PATH, "r") as f:
                data = json.loads(f.read())
                return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def get(self, key, default=None):
        return self._read_all().get(str(key), default)

    def set(self, key, value):
        data = self._read_all()
        data[str(key)] = value
        try:
            with open(self.PATH, "w") as f:
                f.write(json.dumps(data))
            return True
        except Exception:
            return False


class System:
    """系統電量與計時工具"""

    def battery_percent(self):
        try:
            bus = I2C(0, scl=Pin(7), sda=Pin(10), freq=400_000)
            soc_raw = int.from_bytes(bus.readfrom_mem(0x63, 0x04, 2), "big")
            return max(0, min(100, int(soc_raw / 256)))
        except Exception:
            return 100

    def ticks_ms(self):
        return time.ticks_ms()

    def sleep_ms(self, ms):
        time.sleep_ms(int(ms))


display = Display()
buttons = Buttons()
audio = Audio()
mic = Mic()
storage = Storage()
system = System()


def _clear_crash_flag():
    try:
        with open("/crash_state.json", "w") as f:
            f.write('{"count":0,"last_error":""}')
    except Exception:
        pass


_PERF_EVERY_MS = 2000


def _perf_reset(st):
    # st = [開始 ms, 幀數, 幀總微秒, 最大微秒, 落後幀數, 開始時的 io 次數, gc 次數, 是否輸出]
    st[0] = time.ticks_ms()
    st[1] = st[2] = st[3] = st[4] = st[6] = 0
    st[5] = _PERF[0]
    d = display
    d._pf_spi = d._pf_blits = d._pf_show_us = d._pf_blit_us = d._pf_rle = 0


def _perf_line(st, target):
    """每 2 秒從 USB 印一行 ===PASSPORT_PERF===（給「量測執行速度」整理成摘要）。
    成本：每幀 2 次 ticks_us 與幾個整數加法；每 2 秒一次字串格式化與 print。
    預設開啟；掌機根目錄有 /noperf 檔就關閉。若某次 print 卡超過 20 ms（例如 USB 輸出塞住）就自動停用，
    不會讓遊戲因為印統計而變慢。"""
    span = time.ticks_diff(time.ticks_ms(), st[0])
    n = st[1]
    if span < _PERF_EVERY_MS:
        return
    if st[7] and n:
        d = display
        show_ms = d._pf_show_us // n // 1000
        spi_ms = d._pf_blit_us // n // 1000
        frame_ms = st[2] // n // 1000
        line = "===PASSPORT_PERF=== fps=%d.%d target=%d frame_ms=%d max_ms=%d logic_ms=%d draw_ms=%d spi_ms=%d spi_kb=%d bands=%d.%d io=%d gc=%d late=%d rle=%d bmp_kb=%d free=%d" % (
            n * 1000 // span, (n * 10000 // span) % 10, target,
            frame_ms, st[3] // 1000, max(0, frame_ms - show_ms), max(0, show_ms - spi_ms), spi_ms,
            d._pf_spi // n // 1024, d._pf_blits // n, (d._pf_blits * 10 // n) % 10,
            _PERF[0] - st[5], st[6], st[4], d._pf_rle, d._bmp_fb_bytes // 1024, gc.mem_free())
        t = time.ticks_ms()
        print(line)
        if time.ticks_diff(time.ticks_ms(), t) > 20:
            st[7] = False
    _perf_reset(st)


def start(on_frame=None, on_button=None, fps=20):
    """統一事件迴圈：排空佇列所有按鍵、驅動雙緩衝繪圖、定期 GC 與穩定後清除崩潰計數"""
    display.reload_fonts()
    fps_v = max(1, min(30, _to_int(fps, 20)))
    interval = max(16, int(1000 / fps_v))
    boot_at = time.ticks_ms()
    last_frame = boot_at
    cleared = False
    frame_count = 0
    perf = [0, 0, 0, 0, 0, 0, 0, True]
    try:
        import os
        os.stat("/noperf")
        perf[7] = False
    except Exception:
        pass
    _perf_reset(perf)

    while True:
        now = time.ticks_ms()
        if not cleared and time.ticks_diff(now, boot_at) >= 5000:
            _clear_crash_flag()
            cleared = True

        buttons.sample()
        while buttons._events:
            btn, ev = buttons._events.pop(0)
            if on_button is not None:
                on_button(btn, ev)

        dt = time.ticks_diff(now, last_frame)
        if dt >= interval:
            last_frame = now
            t_us = time.ticks_us()
            if on_frame is not None:
                on_frame(dt)
            if display._pending_flush:
                display.show()
            frame_count += 1
            if frame_count % 40 == 0:
                gc.collect()
                perf[6] += 1
            us = time.ticks_diff(time.ticks_us(), t_us)
            perf[1] += 1
            perf[2] += us
            if us > perf[3]:
                perf[3] = us
            if dt > interval + 15:
                perf[4] += 1
            _perf_line(perf, fps_v)

        # 用最新時間補音訊緩衝（on_frame / show 可能已耗掉數十 ms）
        audio._pump()
        # 只睡到下一幀該開始的時間（最多 10 ms，好讓按鍵與音訊持續被輪詢）；
        # 舊版固定睡 10 ms，畫面已經落後時每幀還會再多等 10 ms。至少睡 1 ms 讓出 CPU 給 USB／系統工作。
        rest = interval - time.ticks_diff(time.ticks_ms(), last_frame)
        time.sleep_ms(10 if rest > 10 else (rest if rest > 1 else 1))


def _platform_setup(bgm=None, library=None, clips=None, autostart=None):
    """平台媒體注入入口（瀏覽器打包時產生 platform_media.py；單檔 .py 匯出則於檔頭直接呼叫）"""
    audio._platform_setup(bgm, library, clips, autostart)


try:
    import platform_media as _pm_media  # type: ignore[import-not-found]
    _platform_setup(
        getattr(_pm_media, "BGM", None),
        getattr(_pm_media, "LIBRARY", None),
        getattr(_pm_media, "CLIPS", None),
        getattr(_pm_media, "AUTOSTART", None),
    )
    del _pm_media
except ImportError:
    pass
except Exception as _pm_err:
    print("platform_media 載入失敗:", _pm_err)
