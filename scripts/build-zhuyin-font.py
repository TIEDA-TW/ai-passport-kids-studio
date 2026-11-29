#!/usr/bin/env python3
"""把「注音粉圓 Bpmf Huninn」子集化並轉成 woff2，輸出到 public/fonts/。

用法：
  1. 下載 https://github.com/ButTaiwan/bpmfvs/releases/download/v1.500/BpmfHuninn.zip
     解壓到 .font-src/huninn/（內含 BpmfHuninn-Regular.ttf 與 LICENSE-Huninn.txt）
  2. pip install fonttools brotli
  3. python scripts/build-zhuyin-font.py

字集 = Big5 第一級常用字(5401, 對應教育部常用國字 4808 的超集) + Big5 符號區(標點/注音/數字)
       + ASCII + src/ 與 public/assets/*.json 內出現的所有 CJK 字元。
保留：GSUB/GPOS 全部特性(--layout-features='*')、cmap format 14 (IVS 異體選擇符 U+E01E0~E01E5)
      與 IVS 指到的全部破音字形 (uniXXXX.ss01..ss04)。
"""
import re, sys, pathlib
from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / '.font-src' / 'huninn' / 'BpmfHuninn-Regular.ttf'
OUT = ROOT / 'public' / 'fonts' / 'BpmfHuninn-subset.woff2'

def big5_chars(lo: int, hi: int) -> set[int]:
    out = set()
    for b1 in range(lo >> 8, (hi >> 8) + 1):
        for b2 in list(range(0x40, 0x7F)) + list(range(0xA1, 0xFF)):
            code = (b1 << 8) | b2
            if code < lo or code > hi:
                continue
            try:
                s = bytes([b1, b2]).decode('big5')
            except UnicodeDecodeError:
                continue
            if len(s) == 1:
                out.add(ord(s))
    return out

def project_chars() -> set[int]:
    out = set()
    pat = re.compile(r'[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef\u2010-\u206f\u3100-\u312f\u02c7\u02ca\u02cb\u02d9\u20ac\ufe30-\ufe4f]')
    files = [p for d in ('src',) for p in (ROOT / d).rglob('*') if p.suffix in ('.ts', '.tsx', '.css', '.json', '.html')]
    files += list((ROOT / 'public' / 'assets').rglob('*.json')) + [ROOT / 'index.html']
    for p in files:
        if not p.is_file():
            continue
        try:
            txt = p.read_text(encoding='utf-8')
        except Exception:
            continue
        for ch in pat.findall(txt):
            out.add(ord(ch))
    return out

def main() -> int:
    if not SRC.exists():
        print(f'找不到 {SRC}，請先依檔頭說明下載並解壓', file=sys.stderr)
        return 1
    uni = set(range(0x20, 0x7F))
    lvl1 = big5_chars(0xA440, 0xC67E)       # 常用字 5401
    sym = big5_chars(0xA140, 0xA3BF)         # 標點、符號、數字、注音
    proj = project_chars()
    uni |= lvl1 | sym | proj | set(range(0x3105, 0x312A)) | {0x02C7, 0x02CA, 0x02CB, 0x02D9}
    uni |= set(range(0xE01E0, 0xE01E6))      # IVS 選擇符
    print(f'level1={len(lvl1)} symbols={len(sym)} project={len(proj)} total requested={len(uni)}')

    opts = subset.Options()
    opts.layout_features = ['*']
    opts.layout_scripts = ['*']
    opts.glyph_names = True
    opts.notdef_outline = True
    opts.name_IDs = ['*']
    opts.name_legacy = True
    opts.legacy_cmap = False
    opts.hinting = False
    opts.drop_tables = [t for t in opts.drop_tables if t not in ('vhea', 'vmtx')]
    opts.flavor = 'woff2'
    font = TTFont(str(SRC))
    sub = subset.Subsetter(opts)
    sub.populate(unicodes=uni)
    sub.subset(font)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    font.flavor = 'woff2'
    font.save(str(OUT))
    print(f'wrote {OUT} {OUT.stat().st_size/1024/1024:.2f} MiB')
    return 0

if __name__ == '__main__':
    sys.exit(main())
