# -*- coding: utf-8 -*-
# AI Passport 底座開機腳本：負責防變磚安全模式、連續崩潰熔斷與即時串口錯誤回報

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

CRASH_STATE_PATH = "/crash_state.json"
CRASH_STATE_TMP = "/crash_state.json.tmp"
MAX_CRASH_COUNT = 3
BOOT_OK_HOLD_MS = 2000


def _read_adc_mv(adc):
    """統一將 GPIO0 ADC 讀值換算為 mV（支援 read_uv 與傳統 12-bit read fallback）"""
    if hasattr(adc, "read_uv"):
        return adc.read_uv() // 1000
    return (adc.read() * 3100) // 4095


def _read_button_id():
    """讀取 GPIO0 電阻分壓按鍵編號：1=UP, 2=DOWN, 3=OK, 0=無按鍵"""
    if ADC is None or Pin is None:
        return 0
    adc = ADC(Pin(0))
    adc.atten(ADC.ATTN_11DB)
    mv = _read_adc_mv(adc)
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


def _save_crash_state(count, last_error=""):
    """先寫入暫存檔再原子替換，避免斷電造成狀態檔毀損"""
    payload = json.dumps({"count": int(count), "last_error": str(last_error)[:500]})
    try:
        with open(CRASH_STATE_TMP, "w") as f:
            f.write(payload)
        os.rename(CRASH_STATE_TMP, CRASH_STATE_PATH)
    except Exception:
        try:
            with open(CRASH_STATE_PATH, "w") as f:
                f.write(payload)
        except Exception:
            pass


def _check_force_safe_mode():
    """開機按住 OK 鍵超過 2 秒即強制進入救援／傳檔模式"""
    if _read_button_id() != 3:
        return False
    start = time.ticks_ms()
    while _read_button_id() == 3:
        if time.ticks_diff(time.ticks_ms(), start) >= BOOT_OK_HOLD_MS:
            return True
        time.sleep_ms(40)
    return False


def _format_exception(exc):
    try:
        import io
        buf = io.StringIO()
        sys.print_exception(exc, buf)
        return buf.getvalue()
    except Exception:
        return repr(exc)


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


def main():
    state = _load_crash_state()
    if _check_force_safe_mode():
        _save_crash_state(0, "")
        _enter_safe_mode("已按住 OK 鍵進入傳檔救援模式")
        return

    crash_count = int(state.get("count", 0))
    if crash_count >= MAX_CRASH_COUNT:
        last_err = state.get("last_error", "")
        _save_crash_state(0, "")
        _enter_safe_mode("偵測到程式連續異常，已自動啟動防變磚保護", last_err)
        return

    # 先遞增崩潰計數，若程式穩定執行超過 5 秒會由 passport_sdk 歸零
    _save_crash_state(crash_count + 1, state.get("last_error", ""))

    # 檢查使用者 /main.py 是否存在；若不存在則讓官方內建邏輯處理
    try:
        os.stat("/main.py")
    except OSError:
        _save_crash_state(0, "")
        return

    # 執行使用者的 /main.py（沿用 __main__ 命名空間讓 _FONT_16 可被讀取）並攔截任何 Python 錯誤
    try:
        main_mod = sys.modules.get("__main__")
        ns = main_mod.__dict__ if main_mod is not None else {"__name__": "__main__"}
        if ns.get("_PASSPORT_BOOT_RAN"):
            return
        ns["_PASSPORT_BOOT_RAN"] = True
        with open("/main.py", "r") as f:
            code = f.read()
        exec(compile(code, "/main.py", "exec"), ns, ns)
        _save_crash_state(0, "")
    except KeyboardInterrupt:
        # 允許 USB Raw REPL / Ctrl-C 正常中斷進入除錯
        _save_crash_state(0, "")
        raise
    except SystemExit:
        _save_crash_state(0, "")
    except Exception as exc:
        tb = _format_exception(exc)
        _save_crash_state(crash_count + 1, tb)
        _enter_safe_mode("程式執行發生錯誤", tb)


if __name__ == "__main__":
    main()
