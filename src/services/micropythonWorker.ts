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
let isMuted = false;
let currentMicLevel = 0;
let stderrBuf = '';

// 與 firmware-base/passport_sdk.py 100% 同步的模擬器端 Python SDK 墊片
const PASSPORT_SHIM_PY = `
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

    def text_center(self, text_str, y=0, color=WHITE, size=1, bg=None, **kw):
        if size == 1:
            if "scale" in kw:
                size = kw["scale"]
            elif "font_size" in kw:
                size = kw["font_size"]
        if bg is None and "bg_color" in kw:
            bg = kw["bg_color"]
        if text_str is None:
            return
        w = self._measure_text(text_str, size)
        x = max(0, (self.WIDTH - w) // 2)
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

class Audio:
    def mute(self, value=True):
        _passport_host.setMuted(bool(value))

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
        preset = _SFX_PRESETS.get(str(name).lower())
        if not preset:
            return
        if preset[0] == "beep":
            self.beep(preset[1], preset[2])
        elif preset[0] == "sweep":
            self.sweep(preset[1], preset[2], preset[3])
        elif preset[0] == "melody":
            self.play_melody(preset[1])

    def bgm_start(self, notes, tempo_ms=220, loop=True, **kw):
        if "tempo" in kw and tempo_ms == 220:
            tempo_ms = kw["tempo"]
        if not isinstance(notes, (tuple, list)):
            return
        parsed = []
        for item in notes:
            if len(parsed) >= 64:
                break
            if isinstance(item, (tuple, list)) and len(item) >= 2:
                f = max(0, _to_int(item[0], 0))
                b = max(1, min(8, _to_int(item[1], 1)))
                parsed.append([f, b])
            else:
                f = max(0, _to_int(item, 0))
                parsed.append([f, 1])
        if not parsed:
            return
        t_ms = max(90, min(600, _to_int(tempo_ms, 220)))
        _passport_host.bgmStartJson(json.dumps(parsed), t_ms, bool(loop))

    def bgm_stop(self):
        _passport_host.bgmStop()

class Mic:
    def level(self):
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
  self.postMessage({ type: 'bgmStop' });
}

function flushCmds(): void {
  if (cmdQueue.length > 0) {
    self.postMessage({ type: 'frame', cmds: cmdQueue });
    cmdQueue = [];
  }
}

function reportError(err: unknown): void {
  stopLoop();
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
    setMuted: (val: boolean) => {
      isMuted = Boolean(val);
    },
    beep: (freq: number, ms: number) => {
      if (!isMuted) {
        self.postMessage({ type: 'beep', freq, ms, delay: 0 });
      }
    },
    beepDelayed: (freq: number, ms: number, delay: number) => {
      if (!isMuted) {
        self.postMessage({ type: 'beep', freq, ms, delay });
      }
    },
    sweep: (hzStart: number, hzEnd: number, ms: number) => {
      if (!isMuted) {
        self.postMessage({ type: 'sweep', hzStart, hzEnd, ms, delay: 0 });
      }
    },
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
    getMicLevel: () => currentMicLevel,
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
          self.postMessage({ type: 'heartbeat' });
        } catch (e) {
          reportError(e);
        }
      }, interval);
    },
  });

  mp.FS.writeFile('/passport.py', PASSPORT_SHIM_PY);
  mp.runPython(`import sys\nif '/' not in sys.path:\n    sys.path.insert(0, '/')`);
}

self.onmessage = async (event: MessageEvent) => {
  const msg = event.data as {
    type: string;
    baseUrl?: string;
    code?: string;
    storage?: Record<string, unknown>;
    btn?: string;
    ev?: string;
    muted?: boolean;
    level?: number;
  };

  try {
    if (msg.type === 'run') {
      stopLoop();
      cmdQueue = [];
      stderrBuf = '';
      storageMap = msg.storage ? { ...msg.storage } : {};
      isMuted = Boolean(msg.muted);
      if (typeof msg.level === 'number') {
        currentMicLevel = Math.max(0, Math.min(100, Math.round(msg.level)));
      }
      if (!mp && msg.baseUrl) {
        await initMicroPython(msg.baseUrl);
      } else if (mp) {
        mp.FS.writeFile('/passport.py', PASSPORT_SHIM_PY);
        mp.runPython(
          `import sys\nif '/' not in sys.path:\n    sys.path.insert(0, '/')\nsys.modules.pop('passport', None)`
        );
      }
      self.postMessage({ type: 'ready' });
      mp?.runPython(msg.code || '');
      flushCmds();
      self.postMessage({ type: 'heartbeat' });
    } else if (msg.type === 'button') {
      if (mp && msg.btn && msg.ev) {
        mp.runPython(
          `import passport; passport._dispatch_button(${JSON.stringify(msg.btn)}, ${JSON.stringify(msg.ev)})`
        );
        flushCmds();
        self.postMessage({ type: 'heartbeat' });
      }
    } else if (msg.type === 'mute') {
      isMuted = Boolean(msg.muted);
    } else if (msg.type === 'micLevel') {
      currentMicLevel = Math.max(0, Math.min(100, Math.round(msg.level ?? 0)));
    } else if (msg.type === 'stop') {
      stopLoop();
    }
  } catch (err) {
    reportError(err);
  }
};
