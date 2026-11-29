# -*- coding: utf-8 -*-
"""把底座的 passport SDK 與熱點救援頁預先編譯成 MicroPython .mpy（只含 bytecode，與 CPU 架構無關）。

為什麼：ESP32-C3 沒有 PSRAM，裝置在 import 82 KB 的 passport.py 原始碼時要先在 RAM 解析成語法樹再編譯，
峰值記憶體很高；.mpy 已是編譯好的 bytecode，載入時不需解析。

用法（只有修改 firmware-base/passport_sdk.py 或 captive_portal.py 後才需要重跑；CI 不需要 mpy-cross）：
    python -m pip install mpy-cross          # 需產生 mpy v6（底座 MicroPython 1.30.0-preview 為 mpy 6.3）
    python scripts/build-firmware-mpy.py     # 或以環境變數 MPY_CROSS 指定執行檔

輸出：src/firmware-mpy/generated.ts（base64 內嵌 .mpy、原始碼 SHA-256、mpy-cross 版本）。
tests/firmwareMpy.test.ts 會檢查雜湊與 .py 原始碼一致、標頭是 mpy v6 且不含 native code。
"""

import base64
import hashlib
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# (原始碼, 裝置上的模組名)
MODULES = [
    ("firmware-base/passport_sdk.py", "passport"),
    ("firmware-base/captive_portal.py", "captive_portal"),
]
OUT = os.path.join(ROOT, "src", "firmware-mpy", "generated.ts")


def find_mpy_cross():
    env = os.environ.get("MPY_CROSS")
    if env:
        return env
    exe = shutil.which("mpy-cross")
    if exe:
        return exe
    scripts = os.path.join(os.path.dirname(sys.executable), "mpy-cross")
    for cand in (scripts, scripts + ".exe"):
        if os.path.exists(cand):
            return cand
    sys.exit("找不到 mpy-cross：請先 python -m pip install mpy-cross，或設定 MPY_CROSS")


def main():
    mpy_cross = find_mpy_cross()
    version = subprocess.check_output([mpy_cross, "--version"], text=True).strip()
    if "mpy v6" not in version:
        sys.exit("mpy-cross 必須產生 mpy v6（目前：%s）" % version)
    entries = []
    with tempfile.TemporaryDirectory() as tmp:
        for src_rel, mod in MODULES:
            with open(os.path.join(ROOT, src_rel), "rb") as f:
                # 與 binPackager 一致：一律以 LF 換行的內容為準（Windows 取出時可能是 CRLF）
                src = f.read().replace(b"\r\n", b"\n")
            src_path = os.path.join(tmp, mod + ".py")
            with open(src_path, "wb") as f:
                f.write(src)
            out_path = os.path.join(tmp, mod + ".mpy")
            # -s：Traceback 顯示的檔名；預設只產生 bytecode（不指定 -march，與架構無關）
            subprocess.check_call([mpy_cross, "-s", mod + ".py", "-o", out_path, src_path])
            with open(out_path, "rb") as f:
                mpy = f.read()
            if mpy[0:1] != b"M" or mpy[1] != 6 or (mpy[2] >> 2) != 0:
                sys.exit("%s 的 .mpy 標頭不符（需 mpy v6、無 native arch）" % mod)
            entries.append((mod, src_rel, hashlib.sha256(src).hexdigest(), base64.b64encode(mpy).decode(), len(mpy)))

    lines = [
        "// 由 scripts/build-firmware-mpy.py 自動產生，請勿手動修改。",
        "// %s" % version,
        "export const FIRMWARE_MPY_COMPILER = %s;" % repr(version).replace("'", '"'),
        "export interface FirmwareMpyEntry {",
        "  /** 裝置上的模組名（寫成 /<module>.mpy） */",
        "  module: string;",
        "  /** 來源檔（相對於專案根目錄） */",
        "  source: string;",
        "  /** LF 換行後原始碼的 SHA-256（測試用來確認 .mpy 與 .py 同步） */",
        "  sourceSha256: string;",
        "  size: number;",
        "  base64: string;",
        "}",
        "export const FIRMWARE_MPY: FirmwareMpyEntry[] = [",
    ]
    for mod, src_rel, sha, b64, size in entries:
        lines.append(
            '  { module: "%s", source: "%s", sourceSha256: "%s", size: %d, base64: "%s" },' % (mod, src_rel, sha, size, b64)
        )
    lines.append("];")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")
    for mod, _, _, _, size in entries:
        print("%s.mpy %d bytes" % (mod, size))
    print("寫入", os.path.relpath(OUT, ROOT))


if __name__ == "__main__":
    main()
