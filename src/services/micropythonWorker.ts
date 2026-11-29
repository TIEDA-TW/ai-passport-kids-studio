/// <reference lib="webworker" />
// MicroPython WebAssembly 模擬器 Web Worker
// 在獨立執行緒運行真實 MicroPython 引擎，透過 _passport_host 橋接 240x320 螢幕、按鍵、音效與麥克風音量

export type DrawCmd =
  | ['clear', number]
  | ['rect', number, number, number, number, number, boolean]
  | ['round_rect', number, number, number, number, number, number, boolean, number | null]
  | ['gradient_v', number, number, number, number, number, number]
  | ['sprite', string[], number, number, Record<string, number>, number, boolean]
  | ['bitmap', string, number, number, number, boolean]
  | ['circle', number, number, number, number, boolean]
  | ['line', number, number, number, number, number]
  | ['pixel', number, number, number]
  | ['text', string, number, number, number, number, number | null];

interface MpInstance {
  registerJsModule: (name: string, mod: Record<string, unknown>) => void;
  runPython: (code: string) => unknown;
  FS: {
    writeFile: (path: string, data: string) => void;
  };
}

let mp: MpInstance | null = null;
let frameTimer: ReturnType<typeof setInterval> | null = null;
let firstFrameTimer: ReturnType<typeof setTimeout> | null = null;
let cmdQueue: DrawCmd[] = [];
let storageMap: Record<string, unknown> = {};
let isMuted = false; // 介面靜音（模擬器喇叭按鈕）
let gameMuted = false; // 遊戲程式呼叫 passport.audio.mute(True)
let currentMicLevel = 0;
let stderrBuf = '';

// 與 firmware-base/passport_sdk.py 100% 同步的模擬器端 Python SDK 墊片
export const PASSPORT_SHIM_PY = `
import json
import time
import _passport_host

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

_ICONS = {
    "heart": (".##..##.", "#o##o###", "########", "########", ".######.", "..####..", "...##...", "........"),
    "heart_empty": (".##..##.", "#..##..#", "#......#", "#......#", ".#....#.", "..#..#..", "...##...", "........"),
    "star": ("...##...", "...##...", "########", ".######.", "..####..", ".##..##.", "##....##", "........"),
    "star_empty": ("...##...", "..#..#..", "###..###", ".#....#.", "..#..#..", ".#.##.#.", "#......#", "........"),
    "coin": ("..####..", ".######.", "##o##o##", "##o##o##", "##o##o##", "##o##o##", ".######.", "..####.."),
    "trophy": ("########", "#o####o#", ".######.", "..####..", "...##...", "...##...", "..####..", ".######."),
    "battery": ("######..", "#oooo#..", "#oooo##.", "#oooo##.", "#oooo#..", "######..", "........", "........"),
    "sound": ("....#...", "..###.#.", "#####..#", "#####.#.", "#####.#.", "#####..#", "..###.#.", "....#..."),
    "mute": ("....#...", "..###...", "#####.#.", "######..", "#####.#.", "#####...", "..###...", "....#..."),
    "cloud": ("..###...", ".#####..", "#######.", "########", ".######.", "........", "........", "........"),
    "bolt": ("....###.", "...###..", "..###...", ".######.", "...###..", "..###...", ".##.....", "........"),
    "skull": ("..####..", ".######.", "#d####d#", "#d####d#", ".######.", "..####..", "..#.##.#", "........"),
    "crown": ("#..##..#", "##o##o##", "########", "########", "########", ".######.", "........", "........"),
    "mic": ("..####..", ".######.", ".######.", ".######.", "..####..", "#..##..#", ".######.", "...##..."),
}

_ICON_DEFAULT_COLORS = {
    "heart": RED, "heart_empty": GRAY, "star": GOLD, "star_empty": GRAY,
    "coin": GOLD, "trophy": GOLD, "battery": MINT, "sound": CYAN,
    "mute": CORAL, "cloud": WHITE, "bolt": YELLOW, "skull": LIGHT_GRAY,
    "crown": GOLD, "mic": CORAL,
}

def rgb(r, g, b):
    r = max(0, min(255, _to_int(r, 0)))
    g = max(0, min(255, _to_int(g, 0)))
    b = max(0, min(255, _to_int(b, 0)))
    return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)

_COLOR_NAMES = {
    "BLACK": BLACK, "WHITE": WHITE, "RED": RED, "GREEN": GREEN, "BLUE": BLUE,
    "YELLOW": YELLOW, "CYAN": CYAN, "MAGENTA": MAGENTA, "ORANGE": ORANGE,
    "PURPLE": PURPLE, "PINK": PINK, "GRAY": GRAY, "GREY": GRAY,
    "DARK_GRAY": DARK_GRAY, "DARK_GREY": DARK_GRAY, "DARK_BLUE": DARK_BLUE,
    "NAVY": NAVY, "CREAM": CREAM, "SKY": SKY, "MINT": MINT, "CORAL": CORAL,
    "GOLD": GOLD, "BROWN": BROWN, "LIGHT_GRAY": LIGHT_GRAY, "LIGHT_GREY": LIGHT_GRAY,
    "DARK_GREEN": DARK_GREEN, "INDIGO": INDIGO, "SOFT_PINK": SOFT_PINK,
    "PEACH": PEACH, "SLATE": SLATE,
}

def _to_int(val, default=0):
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
    if val is None:
        return default
    if isinstance(val, bool):
        return 1.0 if val else 0.0
    try:
        return float(val)
    except Exception:
        return default

def _to_color(val, default=WHITE):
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

class Display:
    WIDTH = 240
    HEIGHT = 320

    def __init__(self):
        self._shake_until = 0
        self._shake_amp = 0
        self._shake_dx = 0
        self._shake_dy = 0

    def _emit(self, cmd):
        _passport_host.pushJson(json.dumps(cmd))

    def _update_shake(self):
        now = time.ticks_ms()
        if self._shake_amp > 0 and time.ticks_diff(self._shake_until, now) > 0:
            a = self._shake_amp
            self._shake_dx = ((now * 7) % (a * 2 + 1)) - a
            self._shake_dy = ((now * 13) % (a * 2 + 1)) - a
        else:
            self._shake_amp = 0
            self._shake_dx = 0
            self._shake_dy = 0

    def shake(self, ms=140, intensity=4, **kw):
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
        self._update_shake()
        self._emit(["clear", _to_color(color, BLACK)])

    def pixel(self, x, y, color=WHITE, **kw):
        self._emit(["pixel", _to_int(x), _to_int(y), _to_color(color, WHITE)])

    def rect(self, x, y, w, h, color=WHITE, fill=True, **kw):
        if color is WHITE:
            if "bg" in kw:
                color = kw["bg"]
            elif "fill_color" in kw:
                color = kw["fill_color"]
        if "filled" in kw and fill is True:
            fill = kw["filled"]
        ix, iy, iw, ih = _to_int(x), _to_int(y), _to_int(w), _to_int(h)
        is_fill = bool(fill)
        self._emit(["rect", ix, iy, iw, ih, _to_color(color, WHITE), is_fill])
        border = kw.get("border", kw.get("border_color", kw.get("outline")))
        if border is not None and is_fill:
            self._emit(["rect", ix, iy, iw, ih, _to_color(border, WHITE), False])

    def round_rect(self, x, y, w, h, r=8, color=WHITE, fill=True, border=None, **kw):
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
        if not isinstance(r, bool) and isinstance(r, int) and r > 64 and color == WHITE:
            color = r
            r = 8
        b_val = None if border is None else _to_color(border, WHITE)
        self._emit(["round_rect", _to_int(x), _to_int(y), _to_int(w), _to_int(h), _to_int(r, 8), _to_color(color, WHITE), bool(fill), b_val])

    def gradient_v(self, x, y, w, h, color_top=SKY, color_bottom=CREAM, **kw):
        if "top_color" in kw and color_top == SKY:
            color_top = kw["top_color"]
        elif "c1" in kw and color_top == SKY:
            color_top = kw["c1"]
        if "bottom_color" in kw and color_bottom == CREAM:
            color_bottom = kw["bottom_color"]
        elif "c2" in kw and color_bottom == CREAM:
            color_bottom = kw["c2"]
        ix, iy, iw, ih = _to_int(x), _to_int(y), _to_int(w), _to_int(h)
        if ix <= 0 and iy <= 0 and ix + iw >= self.WIDTH and iy + ih >= self.HEIGHT:
            self._update_shake()
        self._emit(["gradient_v", ix, iy, iw, ih, _to_color(color_top, SKY), _to_color(color_bottom, CREAM)])

    def sprite(self, grid, x, y, palette=None, scale=2, flip_x=False, **kw):
        if not grid or not isinstance(palette, dict):
            return
        if "flip" in kw and not flip_x:
            flip_x = kw["flip"]
        elif "mirror" in kw and not flip_x:
            flip_x = kw["mirror"]
        pal_json = {str(k): _to_color(v, WHITE) for k, v in palette.items() if v is not None}
        self._emit(["sprite", [str(r) for r in grid], _to_int(x), _to_int(y), pal_json, max(1, _to_int(scale, 2)), bool(flip_x)])

    def bitmap(self, name, x=0, y=0, scale=1, flip_x=False, **kw):
        if "flip" in kw and not flip_x:
            flip_x = kw["flip"]
        elif "mirror" in kw and not flip_x:
            flip_x = kw["mirror"]
        elif "flipx" in kw and not flip_x:
            flip_x = kw["flipx"]
        if "size" in kw and scale == 1:
            scale = kw["size"]
        sc = max(1, min(4, _to_int(round(_to_float(scale, 1.0)), 1)))
        self._emit(["bitmap", str(name), _to_int(x) + self._shake_dx, _to_int(y) + self._shake_dy, sc, bool(flip_x)])

    def asset(self, name, x=0, y=0, scale=1, flip_x=False, **kw):
        self.bitmap(name, x, y, scale=scale, flip_x=flip_x, **kw)

    def shadow(self, cx, cy, rx=13, ry=3, color=SLATE, **kw):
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
        if "t" in kw:
            progress = kw["t"]
        elif "p" in kw:
            progress = kw["p"]
        if not isinstance(progress, bool) and isinstance(progress, int) and progress > 1 and color == GOLD:
            color = progress
            progress = 0.35
        p = max(0.0, min(1.0, _to_float(progress, 0.35)))
        if p < 0.0 or p >= 1.0:
            return
        dy = int(-24 * p)
        txt = str(text_str)
        w = self._measure_text(txt, 0)
        x = max(2, min(self.WIDTH - w - 2, _to_int(cx) - w // 2 + self._shake_dx))
        y = max(2, _to_int(cy) + dy + self._shake_dy)
        col = _to_color(color, GOLD)
        self.text(txt, x + 1, y + 1, BROWN, size=0)
        self.text(txt, x, y, col, size=0)

    def scene(self, theme="meadow", scroll=0, top_y=26, height=294, **kw):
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
            for i in range(3):
                cx = (i * 110 - (sx // 3) % 110) - 20 + dx
                self.icon("cloud", cx, ty + 18 + (i % 2) * 14, color=WHITE, scale=3)
            base_x = -((sx // 2) % 60) + dx
            for bx in range(base_x, self.WIDTH + 60, 60):
                self.rect(bx, gy - 36 + dy, 44, 36, LIGHT_GRAY, fill=True)
                self.rect(bx + 6, gy - 46 + dy, 10, 10, LIGHT_GRAY, fill=True)
                self.rect(bx + 28, gy - 46 + dy, 10, 10, LIGHT_GRAY, fill=True)
                self.rect(bx + 18, gy - 26 + dy, 8, 12, SLATE, fill=True)
            self.rect(0, gy + dy, self.WIDTH, 8, MINT, fill=True)
            self.rect(0, gy + 8 + dy, self.WIDTH, 48, BROWN, fill=True)
            for tx in range(-(sx % 32) + dx, self.WIDTH + 32, 32):
                self.line(tx, gy + 8 + dy, tx, gy + 54 + dy, SLATE)
        elif th == "space":
            self.gradient_v(0, ty, self.WIDTH, sh, BLACK, DARK_BLUE)
            for i in range(14):
                st_x = (i * 53 + 17) % self.WIDTH
                st_y = ty + ((i * 37 + sx * (1 + i % 2)) % max(40, sh - 12))
                self.rect(st_x, st_y, 2 if i % 3 == 0 else 1, 2 if i % 3 == 0 else 1, GOLD if i % 4 == 0 else LIGHT_GRAY, fill=True)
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
            self.gradient_v(0, ty, self.WIDTH, sh - 54, SKY, CREAM)
            for i in range(3):
                cx = (i * 100 - (sx // 3) % 100) - 10 + dx
                self.icon("cloud", cx, ty + 18 + (i % 2) * 16, color=WHITE, scale=3)
            for hx in range(-((sx // 2) % 90) + dx, self.WIDTH + 90, 90):
                self.round_rect(hx, gy - 26 + dy, 84, 34, 16, MINT, fill=True)
            self.rect(0, gy + dy, self.WIDTH, 9, GREEN, fill=True)
            self.line(0, gy + dy, self.WIDTH - 1, gy + dy, DARK_GREEN)
            self.rect(0, gy + 9 + dy, self.WIDTH, 47, PEACH, fill=True)
            for gx in range(-(sx % 24) + dx, self.WIDTH + 24, 24):
                self.rect(gx + 4, gy + 16 + dy, 8, 4, ORANGE, fill=True)

    def icon(self, name, x, y, color=None, scale=2, **kw):
        if "size" in kw and scale == 2:
            scale = kw["size"]
        grid = _ICONS.get(str(name))
        if not grid:
            return
        default_col = _ICON_DEFAULT_COLORS.get(str(name), WHITE)
        main_col = default_col if color is None else _to_color(color, default_col)
        self.sprite(grid, x, y, {"#": main_col, "o": WHITE, "d": DARK_GRAY}, scale=scale)

    def progress_bar(self, x, y, w, h, value=0, max_val=100, fill_color=GREEN, bg_color=DARK_GRAY, border_color=WHITE, **kw):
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
        ratio = max(0.0, min(1.0, _to_float(value, 0.0) / max(1.0, _to_float(max_val, 100.0))))
        inner_w = int((w - 4) * ratio)
        if inner_w > 0:
            self.round_rect(x + 2, y + 2, inner_w, h - 4, max(1, r - 1), _to_color(fill_color, GREEN), fill=True)

    def hud_bar(self, left_text="", right_text="", hearts=None, max_hearts=3, bg=DARK_BLUE, text_color=WHITE, show_battery=False, **kw):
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
            rw = self._measure_text(right_text, 0)
            self.text(str(right_text), max(lx + 4, rx_end - rw), 7, GOLD, size=0)

    def line(self, x0, y0, x1, y1, color=WHITE, **kw):
        self._emit(["line", _to_int(x0), _to_int(y0), _to_int(x1), _to_int(y1), _to_color(color, WHITE)])

    def circle(self, cx, cy, r, color=WHITE, fill=True, **kw):
        if "filled" in kw and fill is True:
            fill = kw["filled"]
        self._emit(["circle", _to_int(cx), _to_int(cy), _to_int(r), _to_color(color, WHITE), bool(fill)])

    def _resolve_font_px(self, size):
        s = _resolve_size(size, 1)
        if s in (0, 12):
            return 12
        if s in (1, 16):
            return 16
        if s in (2, 24):
            return 24
        return 16 * max(1, s)

    def _measure_text(self, text_str, size):
        px = self._resolve_font_px(size)
        if px == 12:
            cjk_w, asc_w = 12, 6
        elif px == 24:
            cjk_w, asc_w = 24, 12
        else:
            cjk_w = px
            asc_w = (7 * (px // 16)) if px == 16 else (6 * (px // 16) + 1)
        w = 0
        for ch in str(text_str):
            w += cjk_w if ord(ch) > 127 else asc_w
        return w

    def text(self, text_str, x=0, y=0, color=WHITE, size=1, bg=None, **kw):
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
        bg_val = None if bg is None else _to_color(bg, BLACK)
        px = self._resolve_font_px(size)
        self._emit(["text", txt, _to_int(x), _to_int(y), _to_color(color, WHITE), px, bg_val])

    def text_center(self, text_str, *args, **kw):
        # 標準寫法：text_center(text, y, color, size, bg)。
        # 防呆：LLM 常寫成 text_center(text, cx, y, color, size=2)（多給一個中心 x），
        # 若固定簽章會因 size 重複而 TypeError；這裡辨識後改以 cx 為中心置中。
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
        w = self._measure_text(text_str, size)
        mid = self.WIDTH // 2 if cx is None else _to_int(cx, self.WIDTH // 2)
        x = max(0, min(self.WIDTH - w, mid - w // 2)) if w < self.WIDTH else 0
        self.text(text_str, x, y, color, size=size, bg=bg)

    def show(self):
        _passport_host.flush()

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

_BGM_MAX_NOTES = 128
_BGM_MAX_BEATS = 16
_TAG_SFX = {"score": "coin", "start": "start", "gameover": "gameover"}

def _flatten_notes(notes):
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

def _flatten_flat(seq):
    out = []
    if not isinstance(seq, (tuple, list)):
        return out
    n = min(len(seq) // 2, _BGM_MAX_NOTES)
    for i in range(n):
        out.append(max(0, min(4000, _to_int(seq[i * 2], 0))))
        out.append(max(1, min(_BGM_MAX_BEATS, _to_int(seq[i * 2 + 1], 1))))
    return out

# 與 firmware-base/passport_sdk.py Audio 公開 API 與平台注入語意一致；
# 實際發聲由主執行緒 simulatorClient 以 Web Audio 排程（背景音樂位置也保存在主執行緒）
class Audio:
    def __init__(self):
        self._muted = False
        self._bgm = []
        self._bgm_n = 0
        self._bgm_tempo_ms = 220
        self._bgm_loop = True
        self._bgm_active = False
        self._bgm_end = 0
        self._bgm_left = 0
        self._plat_lock = False
        self._library = {}
        self._clips = {}
        self._sfx_clip = {}
        self._clip_id = None
        self._clip_t0 = 0
        self._clip_end = 0

    def mute(self, value=True):
        self._muted = bool(value)
        if self._muted:
            self.stop_clip()
        _passport_host.setMuted(self._muted)

    def beep(self, freq=880, ms=120, **kw):
        if "duration" in kw and ms == 120:
            ms = kw["duration"]
        _passport_host.beep(_to_int(freq, 880), _to_int(ms, 120))

    def sweep(self, hz_start=440, hz_end=880, ms=120, **kw):
        if "duration" in kw and ms == 120:
            ms = kw["duration"]
        _passport_host.sweep(_to_int(hz_start, 440), _to_int(hz_end, 880), _to_int(ms, 120))

    def play_melody(self, notes):
        if not isinstance(notes, (tuple, list)):
            return
        delay_acc = 0
        for item in notes:
            if isinstance(item, (tuple, list)) and len(item) >= 2:
                f, d = _to_int(item[0], 0), max(10, _to_int(item[1], 80))
                if f > 0:
                    _passport_host.beepDelayed(f, d, delay_acc)
                delay_acc += d

    def sfx(self, name):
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
        if preset[0] == "beep":
            self.beep(preset[1], preset[2])
        elif preset[0] == "sweep":
            self.sweep(preset[1], preset[2], preset[3])
        elif preset[0] == "melody":
            self.play_melody(preset[1])

    def _load_bgm(self, flat, tempo_ms, loop):
        self._bgm = list(flat)
        self._bgm_n = len(flat) // 2
        self._bgm_tempo_ms = max(90, min(600, _to_int(tempo_ms, 220)))
        self._bgm_loop = bool(loop)

    def _total_ms(self):
        beats = 0
        for i in range(self._bgm_n):
            beats += self._bgm[i * 2 + 1]
        return beats * self._bgm_tempo_ms

    def _send_bgm(self):
        pairs = [[self._bgm[i * 2], self._bgm[i * 2 + 1]] for i in range(self._bgm_n)]
        _passport_host.bgmStartJson(json.dumps(pairs), self._bgm_tempo_ms, self._bgm_loop)
        self._bgm_active = True
        self._bgm_left = self._total_ms()
        self._bgm_end = time.ticks_add(time.ticks_ms(), self._bgm_left)

    def bgm_start(self, notes, tempo_ms=220, loop=True, **kw):
        if "tempo" in kw and tempo_ms == 220:
            tempo_ms = kw["tempo"]
        if self._plat_lock:
            self.bgm_restart()
            return
        flat = _flatten_notes(notes)
        if not flat:
            return
        self._load_bgm(flat, tempo_ms, loop)
        self._send_bgm()

    def bgm_library(self, melody_id, tempo_ms=None, loop=True):
        if self._plat_lock:
            self.bgm_restart()
            return self._bgm_n > 0
        entry = self._library.get(str(melody_id))
        if not entry:
            return False
        self._load_bgm(entry[1], entry[0] if tempo_ms is None else tempo_ms, loop)
        self._send_bgm()
        return True

    def bgm_stop(self):
        if self._bgm_active and not self._bgm_loop:
            self._bgm_left = max(0, time.ticks_diff(self._bgm_end, time.ticks_ms()))
        self._bgm_active = False
        _passport_host.bgmPause()

    def bgm_pause(self):
        self.bgm_stop()

    def bgm_resume(self):
        if self._bgm_n <= 0:
            return
        if not self._bgm_loop and self._bgm_left <= 0:
            self._bgm_left = self._total_ms()
        self._bgm_end = time.ticks_add(time.ticks_ms(), self._bgm_left)
        self._bgm_active = True
        _passport_host.bgmResume()

    def bgm_restart(self):
        if self._bgm_n <= 0:
            return
        self._send_bgm()

    def bgm_playing(self):
        if self._bgm_active and not self._bgm_loop and time.ticks_diff(time.ticks_ms(), self._bgm_end) >= 0:
            self._bgm_active = False
            self._bgm_left = 0
        return bool(self._bgm_active)

    def bgm_volume(self, level=60):
        _passport_host.bgmVolume(max(0, min(100, _to_int(level, 60))))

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

    def play_clip(self, name="", **kw):
        cid = self._resolve_clip(name)
        if cid is None:
            self.beep(660, 60)
            return False
        if self._muted:
            return False
        now = time.ticks_ms()
        if self._clip_id == cid and self.clip_playing() and time.ticks_diff(now, self._clip_t0) < 250:
            return True
        dur = _to_int(self._clips[cid][1], 0) // 32
        self._clip_id = cid
        self._clip_t0 = now
        self._clip_end = time.ticks_add(now, dur)
        _passport_host.playClip(cid, dur)
        return True

    def stop_clip(self):
        if self._clip_id is not None:
            self._clip_id = None
            _passport_host.stopClip()

    def clip_playing(self):
        if self._clip_id is None:
            return False
        if time.ticks_diff(time.ticks_ms(), self._clip_end) >= 0:
            self._clip_id = None
            return False
        return True

    def clip_ids(self):
        return sorted(self._clips)

    def _platform_setup(self, bgm=None, library=None, clips=None, autostart=None):
        self.stop_clip()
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
            self._send_bgm()
        if autostart:
            self.play_clip(autostart)

class Mic:
    def __init__(self):
        self._last_post = time.ticks_add(time.ticks_ms(), -100000)

    def level(self):
        # 與實機一致：麥克風使用期間背景音樂暫停（通知主執行緒，節流 150ms 一次）
        now = time.ticks_ms()
        if time.ticks_diff(now, self._last_post) > 150:
            self._last_post = now
            _passport_host.micUsed()
        return int(_passport_host.getMicLevel())

class Storage:
    def get(self, key, default=None):
        raw = _passport_host.storageGetJson(str(key))
        if raw is None:
            return default
        return json.loads(raw)

    def set(self, key, value):
        _passport_host.storageSetJson(str(key), json.dumps(value))
        return True

class System:
    def battery_percent(self):
        return 96

    def ticks_ms(self):
        return int(time.ticks_ms())

    def sleep_ms(self, ms):
        pass

display = Display()
audio = Audio()
mic = Mic()
storage = Storage()
system = System()

_user_on_frame = None
_user_on_button = None

def start(on_frame=None, on_button=None, fps=20):
    global _user_on_frame, _user_on_button
    _user_on_frame = on_frame
    _user_on_button = on_button
    _passport_host.startLoop(max(1, min(30, _to_int(fps, 20))))

def _dispatch_frame(dt_ms):
    if _user_on_frame is not None:
        _user_on_frame(int(dt_ms))

def _dispatch_button(btn, ev):
    if _user_on_button is not None:
        _user_on_button(str(btn), str(ev))

def _platform_setup(bgm=None, library=None, clips=None, autostart=None):
    audio._platform_setup(bgm, library, clips, autostart)

try:
    import platform_media as _pm_media
    _platform_setup(
        getattr(_pm_media, "BGM", None),
        getattr(_pm_media, "LIBRARY", None),
        getattr(_pm_media, "CLIPS", None),
        getattr(_pm_media, "AUTOSTART", None),
    )
    del _pm_media
except ImportError:
    pass
`;

function stopLoop(): void {
  if (firstFrameTimer !== null) {
    clearTimeout(firstFrameTimer);
    firstFrameTimer = null;
  }
  if (frameTimer !== null) {
    clearInterval(frameTimer);
    frameTimer = null;
  }
  // 注意：這裡刻意不送 bgmStop（startLoop 也會呼叫 stopLoop，送了會取消頂層 bgm_start）
}

// ===== 訊息處理、記憶體上限與快轉（AI 管線工程師負責區塊）=====

// 模擬器記憶體上限：@micropython/micropython-webassembly-pyscript 1.29 的 loadMicroPython({ heapsize })
// 只是「初始」堆積，這個版本的 GC 會自動擴充（實測 heapsize=48K 時 gc.mem_free() 仍約 134 MB），
// 無法用 heapsize 模擬實機。因此改用「軟上限」：頂層程式跑完、每次按鍵、以及每 20 幀做一次 gc.collect()
// 後檢查 gc.mem_alloc()，超過上限就丟出 MemoryError（與實機錯誤類型一致）。
// 預設值推估（需實機確認）：ESP32-C3 無 PSRAM，MicroPython 可用 GC 堆積約 160 KB；實機 SDK（passport_sdk.py
// 編譯後）在 WASM 實測約佔 73 KB，模擬器墊片約佔 32 KB → 留給遊戲約 80 KB，模擬器上限 = 墊片 32 KB + 80 KB ≈ 112 KB。
// 注意：實機的貼圖與字型表也佔 RAM、模擬器則在主執行緒繪製不佔 Python 堆積，因此實機實際更緊。
export const DEFAULT_SIM_HEAP_LIMIT_BYTES = 112 * 1024;
const MEM_CHECK_EVERY_FRAMES = 20;
let heapLimitBytes = DEFAULT_SIM_HEAP_LIMIT_BYTES;
let memBaseBytes = 0;
let framesSinceMemCheck = 0;
let suppressFlush = false;

/** 以「使用者程式執行前」的 gc.mem_alloc() 為基準，量測墊片 + 遊戲新增的記憶體 */
export function buildMemCheckPy(limitBytes: number, baseBytes = 0): string {
  const limit = Math.max(16 * 1024, Math.floor(limitBytes));
  return `import gc\ngc.collect()\nif gc.mem_alloc() - ${Math.floor(baseBytes)} > ${limit}:\n    raise MemoryError("memory allocation exceeds handheld limit (${Math.round(limit / 1024)} KB): " + str(gc.mem_alloc() - ${Math.floor(baseBytes)}))`;
}

function checkMemory(force = false): void {
  if (!mp || heapLimitBytes <= 0) return;
  framesSinceMemCheck++;
  if (!force && framesSinceMemCheck < MEM_CHECK_EVERY_FRAMES) return;
  framesSinceMemCheck = 0;
  mp.runPython(buildMemCheckPy(heapLimitBytes, memBaseBytes));
}

function flushCmds(): void {
  if (suppressFlush) return;
  if (cmdQueue.length > 0) {
    self.postMessage({ type: 'frame', cmds: cmdQueue });
    cmdQueue = [];
  }
}

function reportError(err: unknown): void {
  stopLoop();
  self.postMessage({ type: 'bgmStop' });
  const detail = stderrBuf.trim();
  const raw = err instanceof Error ? `${err.name}: ${err.message}\n${err.stack || ''}` : String(err);
  self.postMessage({ type: 'error', traceback: detail ? `${detail}\n${raw}` : raw });
}

async function initMicroPython(baseUrl: string): Promise<void> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const mjsUrl = `${cleanBase}/wasm/micropython.mjs`;
  const wasmUrl = `${cleanBase}/wasm/micropython.wasm`;
  const mod = (await import(/* @vite-ignore */ mjsUrl)) as {
    loadMicroPython: (opts: Record<string, unknown>) => Promise<MpInstance>;
  };

  mp = await mod.loadMicroPython({
    url: wasmUrl,
    linebuffer: true,
    stdout: (line: string) => {
      self.postMessage({ type: 'stdout', line });
    },
    stderr: (line: string) => {
      stderrBuf += line + '\n';
      self.postMessage({ type: 'stderr', line });
    },
  });

  // 確保根目錄 '/' 在 sys.path 中，並只透過純量／JSON 字串跨 WASM FFI 邊界傳值
  mp.registerJsModule('_passport_host', {
    pushJson: (jsonStr: string) => {
      cmdQueue.push(JSON.parse(jsonStr) as DrawCmd);
    },
    flush: () => {
      flushCmds();
    },
    // ===== 音訊橋接（音訊工程師負責區塊）=====
    // 遊戲程式自己呼叫 passport.audio.mute() → gameMuted，並通知主執行緒暫停背景音樂（與實機一致）
    setMuted: (val: boolean) => {
      gameMuted = Boolean(val);
      self.postMessage({ type: 'gameMute', muted: gameMuted });
    },
    beep: (freq: number, ms: number) => {
      if (!isMuted && !gameMuted) {
        self.postMessage({ type: 'beep', freq, ms, delay: 0 });
      }
    },
    beepDelayed: (freq: number, ms: number, delay: number) => {
      if (!isMuted && !gameMuted) {
        self.postMessage({ type: 'beep', freq, ms, delay });
      }
    },
    sweep: (hzStart: number, hzEnd: number, ms: number) => {
      if (!isMuted && !gameMuted) {
        self.postMessage({ type: 'sweep', hzStart, hzEnd, ms, delay: 0 });
      }
    },
    // 背景音樂狀態一律轉送主執行緒（靜音由主執行緒判斷，取消靜音後才能接續播放）
    bgmStartJson: (notesJson: string, tempoMs: number, loop: boolean) => {
      self.postMessage({
        type: 'bgmStart',
        notes: JSON.parse(notesJson) as Array<[number, number]>,
        tempoMs,
        loop,
      });
    },
    bgmStop: () => {
      self.postMessage({ type: 'bgmStop' });
    },
    bgmPause: () => {
      self.postMessage({ type: 'bgmPause' });
    },
    bgmResume: () => {
      self.postMessage({ type: 'bgmResume' });
    },
    bgmVolume: (level: number) => {
      self.postMessage({ type: 'bgmVolume', level });
    },
    playClip: (id: string, durMs: number) => {
      if (!isMuted && !gameMuted) {
        self.postMessage({ type: 'clip', id: String(id), durMs });
      }
    },
    stopClip: () => {
      self.postMessage({ type: 'clipStop' });
    },
    micUsed: () => {
      self.postMessage({ type: 'micUsed' });
    },
    getMicLevel: () => currentMicLevel,
    // 記憶體軟上限的基準點（AI 管線工程師）：使用者程式執行前的 gc.mem_alloc()
    setMemBase: (n: number) => {
      memBaseBytes = Math.max(0, Number(n) || 0);
    },
    storageGetJson: (key: string): string | null => {
      if (!Object.prototype.hasOwnProperty.call(storageMap, key)) return null;
      return JSON.stringify(storageMap[key]);
    },
    storageSetJson: (key: string, jsonVal: string) => {
      storageMap[key] = JSON.parse(jsonVal);
      self.postMessage({ type: 'storageUpdate', data: storageMap });
    },
    startLoop: (fps: number) => {
      stopLoop();
      const interval = Math.max(30, Math.floor(1000 / Math.max(1, fps)));
      let last = performance.now();

      // 避免在 mp.runPython(msg.code) 執行期間同步重入 mp.runPython，改排程於下一個事件迴圈
      firstFrameTimer = setTimeout(() => {
        firstFrameTimer = null;
        if (!mp) return;
        try {
          mp.runPython(`import passport; passport._dispatch_frame(0)`);
          flushCmds();
          self.postMessage({ type: 'heartbeat' });
        } catch (e) {
          reportError(e);
        }
      }, 0);

      frameTimer = setInterval(() => {
        if (!mp) return;
        const now = performance.now();
        const dt = Math.max(1, Math.round(now - last));
        last = now;
        try {
          mp.runPython(`import passport; passport._dispatch_frame(${dt})`);
          flushCmds();
          checkMemory();
          self.postMessage({ type: 'heartbeat' });
        } catch (e) {
          reportError(e);
        }
      }, interval);
    },
  });

  mp.runPython(`import sys\nif '/' not in sys.path:\n    sys.path.insert(0, '/')`);
  lockDownWorkerSandbox();
}

// 資安沙箱：MicroPython WASM 內建 js／jsffi 模組可取得 Worker 的 globalThis，
// 使用者或 LLM 產生的程式若 import js 就能讀同源 IndexedDB（內含 API Key 密文與主金鑰）並以 fetch 外傳。
// WASM 與墊片都已載入完成，之後 Worker 不再需要任何網路或儲存能力，因此在執行使用者程式前：
// 1) 從 Worker 全域與其原型鏈移除網路／儲存 API；2) 把 js／jsffi 模組換成 None。
// 與主執行緒的溝通只剩 postMessage（主執行緒只處理已知訊息型別）。
// 參數只為了單元測試可傳入假的全域與 Node 版 MicroPython；Worker 內一律使用預設值（self 與目前的 mp），行為不變。
export function lockDownWorkerSandbox(
  scope: Record<string, unknown> = self as unknown as Record<string, unknown>,
  runner: Pick<MpInstance, 'runPython'> | null = mp
): void {
  const blocked = [
    'indexedDB',
    'fetch',
    'XMLHttpRequest',
    'WebSocket',
    'EventSource',
    'caches',
    'importScripts',
    'BroadcastChannel',
    'Worker',
    'SharedWorker',
    'WebTransport',
    'RTCPeerConnection',
  ];
  for (const name of blocked) {
    let proto: object | null = Object.getPrototypeOf(scope) as object | null;
    while (proto && proto !== Object.prototype) {
      try {
        delete (proto as Record<string, unknown>)[name];
      } catch {
        // 某些環境的原型屬性不可刪除，改以下方的自有屬性遮蔽
      }
      proto = Object.getPrototypeOf(proto) as object | null;
    }
    try {
      Object.defineProperty(scope, name, { value: undefined, writable: false, configurable: false });
    } catch {
      // 忽略無法重新定義的屬性
    }
  }
  try {
    runner?.runPython(`import sys\nsys.modules['js'] = None\nsys.modules['jsffi'] = None\nsys.modules['_jsffi'] = None`);
  } catch {
    // 模組不存在時忽略
  }
  // 加強（AI 管線工程師）：只把 sys.modules 設成 None 擋不住 `del sys.modules['js']; import js`
  // （實測可重新取得 js.globalThis，進而用 js.Function 執行任意 JS，例如動態 import() 連網）。
  // 因此再把 builtins.__import__ 換成閉包守門函式：js／jsffi／_jsffi 一律 ImportError；原本的 __import__
  // 只存在閉包內，使用者程式拿不回來（MicroPython 不提供 __closure__）。
  try {
    runner?.runPython(
      `def _pp_make_import_guard():\n    import builtins\n    orig = builtins.__import__\n    blocked = ('js', 'jsffi', '_jsffi')\n    def guard(name, *args, **kwargs):\n        if str(name).split('.')[0] in blocked:\n            raise ImportError('module ' + str(name) + ' is disabled in the sandbox')\n        return orig(name, *args, **kwargs)\n    builtins.__import__ = guard\n_pp_make_import_guard()\ndel _pp_make_import_guard`
    );
  } catch {
    // 不支援覆寫 __import__ 的建置：仍保有上方的全域 API 移除
  }
}

// 平台媒體模組（背景音樂／旋律庫／錄音清單），由 mediaInjector 產生；未提供時寫入空設定
export const DEFAULT_PLATFORM_MEDIA_PY = '# AI Passport platform media (none)\nBGM = None\nLIBRARY = {}\nCLIPS = {}\nAUTOSTART = None\n';

function installShimModules(mediaPy?: string): void {
  if (!mp) return;
  mp.FS.writeFile('/passport.py', PASSPORT_SHIM_PY);
  mp.FS.writeFile('/platform_media.py', mediaPy || DEFAULT_PLATFORM_MEDIA_PY);
  mp.runPython(
    `import sys\nif '/' not in sys.path:\n    sys.path.insert(0, '/')\nsys.modules.pop('passport', None)\nsys.modules.pop('platform_media', None)`
  );
}

interface WorkerInboundMessage {
  type: string;
  baseUrl?: string;
  code?: string;
  storage?: Record<string, unknown>;
  btn?: string;
  ev?: string;
  muted?: boolean;
  level?: number;
  mediaPy?: string;
  /** run：模擬器記憶體軟上限（位元組；0 = 不限制） */
  heapLimitBytes?: number;
  /** tick：快轉幀數與每幀 dt */
  frames?: number;
  dtMs?: number;
  /** tick：快轉途中依序送出的按鍵（frame = 第幾幀之前送出） */
  buttons?: Array<{ frame: number; btn: string; ev: string }>;
  requestId?: number;
}

// 快轉（離屏試玩用）：同步執行 N 幀並穿插按鍵，只把最後一幀的繪圖指令送回主執行緒，回報每幀最長耗時。
// 注意：快轉不會推進 time.ticks_ms()，依真實時間計時的遊戲邏輯（倒數計時等）在快轉中不會前進。
function fastForward(msg: WorkerInboundMessage): void {
  const frames = Math.max(0, Math.min(2000, Math.floor(msg.frames ?? 0)));
  const dt = Math.max(1, Math.min(200, Math.floor(msg.dtMs ?? 50)));
  const buttons = (msg.buttons || []).slice().sort((a, b) => a.frame - b.frame);
  let maxFrameMs = 0;
  let ran = 0;
  let bi = 0;
  const started = performance.now();
  if (!mp || frameTimer === null) {
    self.postMessage({ type: 'tickDone', requestId: msg.requestId, frames: 0, maxFrameMs: 0, totalMs: 0, loopActive: false });
    return;
  }
  suppressFlush = true;
  try {
    for (let i = 0; i < frames; i++) {
      while (bi < buttons.length && buttons[bi].frame <= i) {
        const b = buttons[bi++];
        mp.runPython(`import passport; passport._dispatch_button(${JSON.stringify(String(b.btn))}, ${JSON.stringify(String(b.ev))})`);
      }
      cmdQueue = [];
      const t0 = performance.now();
      mp.runPython(`import passport; passport._dispatch_frame(${dt})`);
      const cost = performance.now() - t0;
      if (cost > maxFrameMs) maxFrameMs = cost;
      ran++;
      checkMemory();
      if (frameTimer === null) break; // 遊戲程式出錯或停止
    }
  } finally {
    suppressFlush = false;
  }
  flushCmds();
  self.postMessage({
    type: 'tickDone',
    requestId: msg.requestId,
    frames: ran,
    maxFrameMs: Math.round(maxFrameMs * 10) / 10,
    totalMs: Math.round(performance.now() - started),
    loopActive: frameTimer !== null,
  });
  self.postMessage({ type: 'heartbeat' });
}

// 訊息以 promise 佇列序列化：run 還在 await 載入 WASM 時送來的 button／tick 會排隊等 run 完成，
// 不會因為 mp 還是 null 而被靜默丟棄。
let messageChain: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent) => {
  const msg = event.data as WorkerInboundMessage;
  messageChain = messageChain.then(() => handleWorkerMessage(msg)).catch(() => undefined);
};

async function handleWorkerMessage(msg: WorkerInboundMessage): Promise<void> {
  try {
    if (msg.type === 'tick') {
      fastForward(msg);
      return;
    }
    if (msg.type === 'run') {
      if (typeof msg.heapLimitBytes === 'number' && Number.isFinite(msg.heapLimitBytes)) {
        heapLimitBytes = Math.max(0, msg.heapLimitBytes);
      }
      framesSinceMemCheck = 0;
      stopLoop();
      // 只有「重新執行」才清除背景音樂；startLoop() 內部的 stopLoop 不可清除，
      // 否則頂層（passport.start 之前）呼叫的 bgm_start 與平台自動播放會被立即取消
      self.postMessage({ type: 'bgmStop' });
      cmdQueue = [];
      stderrBuf = '';
      storageMap = msg.storage ? { ...msg.storage } : {};
      isMuted = Boolean(msg.muted);
      gameMuted = false;
      if (typeof msg.level === 'number') {
        currentMicLevel = Math.max(0, Math.min(100, Math.round(msg.level)));
      }
      if (!mp && msg.baseUrl) {
        await initMicroPython(msg.baseUrl);
      }
      installShimModules(msg.mediaPy);
      mp?.runPython('import gc, _passport_host\ngc.collect()\n_passport_host.setMemBase(gc.mem_alloc())');
      self.postMessage({ type: 'ready' });
      mp?.runPython(msg.code || '');
      flushCmds();
      checkMemory(true);
      self.postMessage({ type: 'heartbeat' });
    } else if (msg.type === 'button') {
      if (mp && msg.btn && msg.ev) {
        mp.runPython(
          `import passport; passport._dispatch_button(${JSON.stringify(msg.btn)}, ${JSON.stringify(msg.ev)})`
        );
        flushCmds();
        checkMemory(true);
        self.postMessage({ type: 'heartbeat' });
      }
    } else if (msg.type === 'mute') {
      isMuted = Boolean(msg.muted);
    } else if (msg.type === 'micLevel') {
      currentMicLevel = Math.max(0, Math.min(100, Math.round(msg.level ?? 0)));
    } else if (msg.type === 'stop') {
      stopLoop();
      self.postMessage({ type: 'bgmStop' });
    }
  } catch (err) {
    reportError(err);
  }
}
