# -*- coding: utf-8 -*-
# AI Passport 底座開機腳本：負責防變磚安全模式、連續崩潰熔斷與即時串口錯誤回報
#
# 熔斷條件（與實作一致）：
#   1. 開機時按住 OK 鍵 2 秒 → 立即進入救援／傳檔模式。
#   2. /main.py 拋出 Python 例外 → 第一次就立即進入救援模式（畫面與串口都會顯示 Traceback）。
#   3. 硬當／看門狗／斷電重開等「來不及拋出例外」的重啟：每次開機先把計數 +1，
#      作品穩定執行 5 秒後由 passport.start() 歸零；若開機時計數已達 3（連續 3 次都沒撐過 5 秒）
#      就進入救援模式。
#
# 重要：MicroPython 在 boot.py 正常結束後「會再自動執行一次 /main.py」（不受本檔保護）。
# 因此本檔一旦自己執行過 /main.py（或進入過救援模式），就絕不正常返回，而是停在待機迴圈；
# 只有 USB 的 Ctrl-C（KeyboardInterrupt）可以離開，以便 PWA 透過 Raw REPL 傳檔
# （預設編譯設定下，boot.py 因例外結束時 MicroPython 不會再執行 main.py）。
#
# 注意：使用者的 main.py 與本檔共用 __main__ 命名空間（為了讓 _FONT_16 等全域可被讀取），
# 作品可能覆蓋 time、json、os 等名稱。因此 exec 之後會用到的函式，一律以「預設參數」
# 在定義時綁定所需模組與函式，不再查詢可能被覆蓋的全域名稱。

import gc
import os
import sys
import time

try:
    import ujson as json
except ImportError:
    import json

try:
    from machine import ADC, Pin
except ImportError:
    ADC = None
    Pin = None


# ---------------------------------------------------------------------------
# 開機第一件事：用底座「凍結」在韌體裡的 st7789 驅動（不需在 RAM 編譯，幾乎不佔記憶體）
# 初始化螢幕並清成單色。這樣即使之後 passport.py 載入失敗（MemoryError、ImportError、SyntaxError），
# 螢幕也不會停在未初始化的雜訊畫面，而是顯示精簡的錯誤訊息；完整 Traceback 一律從 USB 序列埠印出。
# 注意：底座 st7789 的 text() 只畫得出 A-Z、0-9、空白、- > :（其他字元會變成 -），因此訊息用英文大寫。
# ---------------------------------------------------------------------------
_EARLY_LCD = None


def _early_screen():
    try:
        from st7789 import ST7789

        lcd = ST7789()
        lcd.fill(0x0000)
        lcd.text("AI PASSPORT", 54, 136, 0xFFFF, 2)
        lcd.text("LOADING", 78, 166, 0x07E0, 2)
        return lcd
    except Exception as e:
        print("===PASSPORT_EARLY_LCD_FAIL===", repr(e))
        return None


def _lcd_error(title, exc=None, _gc=gc):
    """在螢幕上顯示精簡錯誤（例外類型與訊息前幾十個字）；本身失敗也不影響後續流程"""
    global _EARLY_LCD
    try:
        _gc.collect()
        lcd = _EARLY_LCD
        if lcd is None:
            from st7789 import ST7789

            lcd = ST7789()
            _EARLY_LCD = lcd
        lcd.fill(0x8000)
        lcd.text("ERROR", 90, 40, 0xFFFF, 2)
        lcd.text(str(title)[:19], 6, 80, 0xFFE0, 2)
        if exc is not None:
            lcd.text(type(exc).__name__[:19], 6, 120, 0xFFFF, 2)
            msg = str(exc)
            y = 160
            for i in range(0, min(len(msg), 152), 38):
                lcd.text(msg[i : i + 38], 6, y, 0xFFFF, 1)
                y += 14
        lcd.text("USB LOG HAS DETAILS", 6, 290, 0xFFFF, 1)
    except Exception as e:
        print("===PASSPORT_LCD_ERROR_FAIL===", repr(e))


_EARLY_LCD = _early_screen()


def _log_mem(tag, _gc=gc):
    """從 USB 印出目前可用堆積（給「讀取掌機開機訊息」回報實機記憶體用）"""
    try:
        _gc.collect()
        print("===PASSPORT_MEM===", tag, "free", _gc.mem_free(), "alloc", _gc.mem_alloc())
    except Exception:
        pass


_log_mem("boot")

CRASH_STATE_PATH = "/crash_state.json"
CRASH_STATE_TMP = "/crash_state.json.tmp"
MAX_CRASH_COUNT = 3
BOOT_OK_HOLD_MS = 2000


def _read_adc_mv(adc):
    """統一將 GPIO0 ADC 讀值換算為 mV（支援 read_uv 與傳統 12-bit read fallback）"""
    if hasattr(adc, "read_uv"):
        return adc.read_uv() // 1000
    return (adc.read() * 3100) // 4095


def _read_button_id(_ADC=ADC, _Pin=Pin, _mv=_read_adc_mv):
    """讀取 GPIO0 電阻分壓按鍵編號：1=UP, 2=DOWN, 3=OK, 0=無按鍵"""
    if _ADC is None or _Pin is None:
        return 0
    adc = _ADC(_Pin(0))
    adc.atten(_ADC.ATTN_11DB)
    mv = _mv(adc)
    if mv < 150:
        return 1
    if mv < 447:
        return 2
    if mv < 1900:
        return 3
    return 0


def _load_crash_state():
    """載入並驗證崩潰計數檔型別，格式不符時自動降級為安全預設值"""
    default_state = {"count": 0, "last_error": ""}
    try:
        with open(CRASH_STATE_PATH, "r") as f:
            data = json.loads(f.read())
        if not isinstance(data, dict):
            return default_state
        raw_count = data.get("count", 0)
        count = int(raw_count) if isinstance(raw_count, (int, float)) else 0
        last_err = data.get("last_error", "")
        return {"count": max(0, count), "last_error": str(last_err)[:500]}
    except Exception:
        return default_state


def _save_crash_state(count, last_error="", _json=json, _os=os, _path=CRASH_STATE_PATH, _tmp=CRASH_STATE_TMP):
    """先寫入暫存檔再替換，避免斷電造成狀態檔毀損（rename 失敗時先刪後改名）"""
    try:
        payload = _json.dumps({"count": int(count), "last_error": str(last_error)[:500]})
    except Exception:
        return
    try:
        with open(_tmp, "w") as f:
            f.write(payload)
        try:
            _os.rename(_tmp, _path)
        except OSError:
            try:
                _os.remove(_path)
            except OSError:
                pass
            _os.rename(_tmp, _path)
    except Exception:
        try:
            with open(_path, "w") as f:
                f.write(payload)
        except Exception:
            pass


def _check_force_safe_mode(_btn=_read_button_id, _time=time, _hold=BOOT_OK_HOLD_MS):
    """開機按住 OK 鍵超過 2 秒即強制進入救援／傳檔模式"""
    if _btn() != 3:
        return False
    start = _time.ticks_ms()
    while _btn() == 3:
        if _time.ticks_diff(_time.ticks_ms(), start) >= _hold:
            return True
        _time.sleep_ms(40)
    return False


def _format_exception(exc, _sys=sys):
    try:
        import io
        buf = io.StringIO()
        _sys.print_exception(exc, buf)
        return buf.getvalue()
    except Exception:
        return repr(exc)


def _idle_forever(message, show_on_screen=True, _time=time, _check=_check_force_safe_mode):
    """作品已結束或救援模式無法啟動時的待機：不返回（避免 MicroPython 再次自動執行 main.py）。
    長按 OK 2 秒可重新啟動；USB Ctrl-C 會丟出 KeyboardInterrupt 讓 Raw REPL 接手。"""
    print("===PASSPORT_IDLE===", message)
    if show_on_screen:
        try:
            from passport import display, BLACK, WHITE, YELLOW
            display.clear(BLACK)
            display.text_center(message[:14], 130, WHITE, size=1)
            display.text_center("長按OK重新開始", 170, YELLOW, size=1)
            display.show()
        except Exception:
            pass
    while True:
        try:
            if _check():
                try:
                    import machine
                    machine.reset()
                except ImportError:
                    pass
        except KeyboardInterrupt:
            raise
        except Exception:
            pass
        _time.sleep_ms(100)


def _enter_safe_mode(reason, detail=""):
    """於螢幕顯示友善救援資訊並啟動無線傳檔 Captive Portal"""
    print("===PASSPORT_SAFE_MODE===")
    print("REASON:", reason)
    if detail:
        print("===PASSPORT_TRACEBACK_BEGIN===")
        print(detail)
        print("===PASSPORT_TRACEBACK_END===")
    try:
        import captive_portal
        captive_portal.start(reason=reason, error_detail=detail)
    except Exception as portal_err:
        print("Portal error:", repr(portal_err))


def _run_user_main(
    crash_count, _sys=sys, _gc=gc, _save=_save_crash_state, _fmt=_format_exception, _safe=_enter_safe_mode, _lcd=_lcd_error,
    _mem=_log_mem,
):
    """在 __main__ 命名空間執行 /main.py（讓 _FONT_16 等全域可被讀取）並攔截任何 Python 錯誤"""
    main_mod = _sys.modules.get("__main__")
    ns = main_mod.__dict__ if main_mod is not None else {"__name__": "__main__"}
    if ns.get("_PASSPORT_BOOT_RAN"):
        return "already"
    ns["_PASSPORT_BOOT_RAN"] = True
    try:
        # 先在這裡載入 passport（作品的 import passport 會直接用快取），並印出前後的可用記憶體，
        # 讓「讀取掌機開機訊息」能回報實機數字；記憶體不足時會被下面的 MemoryError 攔下並顯示在螢幕上
        _mem("before-passport")
        try:
            import passport  # noqa: F401
        except ImportError as exc:
            print("===PASSPORT_IMPORT_FAIL===", repr(exc))
        _mem("after-passport")
        with open("/main.py", "r") as f:
            code = f.read()
        compiled = compile(code, "/main.py", "exec")
        # 釋放原始碼字串，只保留編譯後的 bytecode（ESP32-C3 無 PSRAM，RAM 很寶貴）
        del code
        _gc.collect()
        _mem("before-main")
        exec(compiled, ns, ns)
        _save(0, "")
        return "finished"
    except KeyboardInterrupt:
        # 允許 USB Raw REPL / Ctrl-C 正常中斷進入除錯
        _save(0, "")
        raise
    except SystemExit:
        # 不可讓 SystemExit 離開 boot.py：MicroPython 會因此軟重啟並無限重跑
        _save(0, "")
        return "finished"
    except MemoryError as exc:
        _gc.collect()
        tb = _fmt(exc)
        _save(crash_count + 1, tb)
        # 先用凍結驅動把錯誤畫在螢幕上：救援模式需要載入 passport，記憶體不足時它多半也起不來
        _lcd("OUT OF MEMORY", exc)
        _safe("記憶體不足，程式無法執行", tb)
        return "crashed"
    except Exception as exc:
        tb = _fmt(exc)
        _save(crash_count + 1, tb)
        _lcd("PROGRAM ERROR", exc)
        _safe("程式執行發生錯誤", tb)
        return "crashed"


def main(_os=os):
    # 於 exec 前取得函式參照：作品可能覆蓋同名全域
    idle = _idle_forever
    run_user = _run_user_main
    save = _save_crash_state
    safe = _enter_safe_mode

    state = _load_crash_state()
    if _check_force_safe_mode():
        save(0, "")
        safe("已按住 OK 鍵進入傳檔救援模式")
        idle("傳檔模式已結束")
        return

    crash_count = int(state.get("count", 0))
    if crash_count >= MAX_CRASH_COUNT:
        last_err = state.get("last_error", "")
        save(0, "")
        safe("偵測到程式連續異常，已自動啟動防變磚保護", last_err)
        idle("請用 USB 重新傳檔")
        return

    # 先遞增崩潰計數，若程式穩定執行超過 5 秒會由 passport.start() 歸零
    save(crash_count + 1, state.get("last_error", ""))

    # 檢查使用者 /main.py 是否存在；若不存在則讓官方內建邏輯處理（MicroPython 找不到 main.py 也不會執行）
    try:
        _os.stat("/main.py")
    except OSError:
        save(0, "")
        return

    result = run_user(crash_count, _save=save, _safe=safe)
    if result == "already":
        return
    # 不論作品正常結束或救援模式返回，都停在待機迴圈，避免 MicroPython 再自動執行一次未受保護的 main.py。
    # 作品正常結束時不清除畫面（保留作品最後畫出的內容），只在串口印出狀態。
    if result == "finished":
        idle("作品已結束", False)
    else:
        idle("請用 USB 重新傳檔")


def _boot_entry(_main=main, _lcd=_lcd_error, _fmt=_format_exception, _idle=_idle_forever):
    """boot.py 本身的任何例外都要看得見：USB 印出完整 Traceback、螢幕顯示精簡錯誤，然後停在待機（可用 USB Ctrl-C 接手）"""
    try:
        _main()
    except KeyboardInterrupt:
        raise
    except BaseException as exc:
        print("===PASSPORT_TRACEBACK_BEGIN===")
        print(_fmt(exc))
        print("===PASSPORT_TRACEBACK_END===")
        _lcd("BOOT ERROR", exc)
        _idle("開機程式發生錯誤", False)


if __name__ == "__main__":
    _boot_entry()
