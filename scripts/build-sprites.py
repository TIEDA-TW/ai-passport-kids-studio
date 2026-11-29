# -*- coding: utf-8 -*-
"""把 docs/asset-refs/cells/<id>.png（Codex 參考圖單格）轉成掌機貼圖包 public/assets/sprites.v1.json

【注意】這支腳本只在「重新產生素材」時手動執行，會讀取 docs/asset-refs/ 與 docs/asset-sheet/asset-ids.json
（docs/ 不進版本庫）。正式的建置與測試（npm ci → npm test → npm run build）完全不需要它，也不讀取 docs/：
它的產物 public/assets/sprites.v1.json 已經提交在版本庫裡。需要 Python 3 + Pillow + numpy。

用法（可重複執行，結果為決定性）：
    python scripts/build-sprites.py                 # 產生貼圖包 + 相似度報告 + 比對圖
    python scripts/build-sprites.py --preview ani_lion,itm_coin   # 只輸出尺寸比較圖（調參用）

輸出：
    public/assets/sprites.v1.json         每個 id 的 32×32 與 48×48 貼圖（與 bitmapCompiler 相同的 RLE 位元組格式，base64）
    docs/asset-sheet/similarity.json      每個 id 的客觀相似度（輪廓 IoU、顏色差、綜合分數）
    docs/asset-sheet/compare-<類別>.png   參考圖｜成品放大｜掌機實際尺寸 並排比對圖

轉換重點（為 32/48px、31 色、無半透明的掌機貼圖設計，不是單純縮圖）：
  1. 以 8 倍超取樣把主體縮到目標格，逐格統計「透明／外框深色／填色」三類子像素。
  2. 深色子像素比例夠高的格子整格塗成外框色（保住外框線與眼睛），其餘格子只取填色子像素的平均（不被外框染髒）。
  3. 輪廓邊緣的格子用較低門檻判成外框，確保外框連續；alpha 以 0.5 為界二值化，沒有半透明毛邊。
  4. 每張圖獨立量化到最多 31 色（RGB565），輸出與執行期 encodeRgbaToCompiledBitmap 完全相同的位元組格式，
     模擬器與實機 .bin 使用同一份位元組，不需要瀏覽器 Canvas 再取樣。
"""
import base64
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
CELLS = os.path.join(ROOT, 'docs', 'asset-refs', 'cells')
IDS_JSON = os.path.join(ROOT, 'docs', 'asset-sheet', 'asset-ids.json')
OUT_PACK = os.path.join(ROOT, 'public', 'assets', 'sprites.v1.json')
OUT_DIR = os.path.join(ROOT, 'docs', 'asset-sheet')
SS = 8  # 超取樣倍率
SIZES = (32, 48)
CENTERED_CATEGORIES = ('ui', 'emoji', 'effects_ui', 'layers')


def load_cell(asset_id):
    im = Image.open(os.path.join(CELLS, asset_id + '.png')).convert('RGBA')
    a = np.asarray(im)[:, :, 3]
    ys, xs = np.where(a > 24)
    if len(xs) == 0:
        return im
    return im.crop((int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1))


def supersample(im, n, centered):
    """把裁好的主體等比縮放進 n×n 格（超取樣 SS 倍），回傳 float RGBA (n*SS, n*SS, 4)，RGB 未預乘"""
    big = n * SS
    w, h = im.size
    scale = big / max(w, h)
    tw, th = max(1, round(w * scale)), max(1, round(h * scale))
    # 預乘 alpha 再縮放，避免透明區的顏色滲進邊緣
    arr = np.asarray(im).astype(np.float64) / 255.0
    pm = arr.copy()
    pm[:, :, :3] *= pm[:, :, 3:4]
    chans = [Image.fromarray((pm[:, :, c] * 255.0).astype(np.float32), mode='F').resize((tw, th), Image.LANCZOS) for c in range(4)]
    small = np.stack([np.asarray(c) for c in chans], axis=2) / 255.0
    small = np.clip(small, 0.0, 1.0)
    canvas = np.zeros((big, big, 4), dtype=np.float64)
    ox = (big - tw) // 2
    oy = (big - th) // 2 if centered else big - th
    canvas[oy:oy + th, ox:ox + tw] = small
    alpha = canvas[:, :, 3:4]
    rgb = np.where(alpha > 1e-4, canvas[:, :, :3] / np.maximum(alpha, 1e-4), 0.0)
    return np.concatenate([np.clip(rgb, 0, 1), alpha], axis=2)


def luminance(rgb):
    return 0.299 * rgb[..., 0] + 0.587 * rgb[..., 1] + 0.114 * rgb[..., 2]


def pixelate(sup, n):
    """超取樣圖 → n×n RGBA（alpha 只有 0/1），含外框保護"""
    blocks = sup.reshape(n, SS, n, SS, 4).transpose(0, 2, 1, 3, 4).reshape(n, n, SS * SS, 4)
    a = blocks[..., 3]
    rgb = blocks[..., :3]
    cover = a.mean(axis=2)
    opaque = cover >= 0.5
    sub_opaque = a > 0.5
    lum = luminance(rgb)
    dark = sub_opaque & (lum < 0.30)
    light = sub_opaque & ~dark
    n_op = np.maximum(sub_opaque.sum(axis=2), 1)
    dark_frac = dark.sum(axis=2) / n_op

    def mean_of(mask):
        cnt = np.maximum(mask.sum(axis=2, keepdims=True), 1)
        return (rgb * mask[..., None]).sum(axis=2) / cnt

    dark_mean = mean_of(dark)
    light_mean = mean_of(light)
    # 輪廓邊緣：上下左右有透明鄰格
    pad = np.pad(opaque, 1, constant_values=False)
    edge = opaque & ~(pad[:-2, 1:-1] & pad[2:, 1:-1] & pad[1:-1, :-2] & pad[1:-1, 2:])
    thresh = np.where(edge, 0.22, 0.46)
    is_dark = (dark_frac >= thresh) & (dark.sum(axis=2) > 0)
    has_light = light.sum(axis=2) > 0
    out_rgb = np.where((is_dark | ~has_light)[..., None], dark_mean, light_mean)
    out = np.zeros((n, n, 4), dtype=np.float64)
    out[..., :3] = out_rgb
    out[..., 3] = opaque.astype(np.float64)
    out[~opaque] = 0
    return remove_specks(out, n)


def remove_specks(px, n):
    """清掉孤立的小碎點（參考圖裁切時帶進來的鄰格殘渣、縮小後只剩 1~2 點的雜訊）"""
    opaque = px[..., 3] > 0.5
    seen = np.zeros((n, n), dtype=bool)
    limit = 2 if n <= 32 else 4
    for sy in range(n):
        for sx in range(n):
            if not opaque[sy, sx] or seen[sy, sx]:
                continue
            stack, comp = [(sy, sx)], []
            seen[sy, sx] = True
            while stack:
                y, x = stack.pop()
                comp.append((y, x))
                for dy in (-1, 0, 1):
                    for dx in (-1, 0, 1):
                        yy, xx = y + dy, x + dx
                        if 0 <= yy < n and 0 <= xx < n and opaque[yy, xx] and not seen[yy, xx]:
                            seen[yy, xx] = True
                            stack.append((yy, xx))
            if len(comp) <= limit:
                for y, x in comp:
                    px[y, x] = 0
    return px


def to565(rgb8):
    r, g, b = int(rgb8[0]), int(rgb8[1]), int(rgb8[2])
    return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)


def from565(c):
    return (round(((c >> 11) & 0x1F) * 255 / 31), round(((c >> 5) & 0x3F) * 255 / 63), round((c & 0x1F) * 255 / 31))


def quantize(px, max_colors=31):
    """n×n RGBA(0..1) → (palette565 list, index 2D array；0=透明)。決定性 k-means（以出現次數最多的顏色起始）"""
    n = px.shape[0]
    opaque = px[..., 3] > 0.5
    rgb8 = np.clip(np.round(px[..., :3] * 255), 0, 255).astype(np.int64)
    codes = np.zeros((n, n), dtype=np.int64)
    for y in range(n):
        for x in range(n):
            if opaque[y, x]:
                codes[y, x] = to565(rgb8[y, x])
    vals, counts = np.unique(codes[opaque], return_counts=True)
    order = np.argsort(-counts, kind='stable')
    vals, counts = vals[order], counts[order]
    if len(vals) <= max_colors:
        palette = [int(v) for v in vals]
    else:
        pts = np.array([from565(int(v)) for v in vals], dtype=np.float64)
        w = counts.astype(np.float64)
        # 起始中心：最遠點取樣（從最常見色開始），確保眼睛高光、腮紅等少量但重要的顏色有自己的色格
        centers = [pts[0]]
        d = ((pts - centers[0]) ** 2).sum(axis=1)
        for _ in range(max_colors - 1):
            i = int(np.argmax(d * np.sqrt(w)))
            centers.append(pts[i])
            d = np.minimum(d, ((pts - pts[i]) ** 2).sum(axis=1))
        centers = np.array(centers)
        for _ in range(12):
            dist = ((pts[:, None, :] - centers[None, :, :]) ** 2).sum(axis=2)
            lab = dist.argmin(axis=1)
            for k in range(max_colors):
                m = lab == k
                if m.any():
                    centers[k] = (pts[m] * w[m, None]).sum(axis=0) / w[m].sum()
        palette = []
        for c in centers:
            v = to565(np.clip(np.round(c), 0, 255))
            if v not in palette:
                palette.append(v)
    pal_rgb = np.array([from565(c) for c in palette], dtype=np.float64)
    idx = np.zeros((n, n), dtype=np.int64)
    for y in range(n):
        for x in range(n):
            if opaque[y, x]:
                dd = ((pal_rgb - rgb8[y, x]) ** 2).sum(axis=1)
                idx[y, x] = int(dd.argmin()) + 1
    # 依使用次數排序調色盤（與執行期編碼器一致：常用色在前）
    used, cnt = np.unique(idx[idx > 0], return_counts=True)
    order = [int(u) for u in used[np.argsort(-cnt, kind='stable')]]
    remap = {old: new + 1 for new, old in enumerate(order)}
    palette = [palette[o - 1] for o in order]
    idx2 = np.zeros_like(idx)
    for old, new in remap.items():
        idx2[idx == old] = new
    return palette, idx2


def encode(palette, idx):
    """與 src/services/bitmapCompiler.ts encodeRgbaToCompiledBitmap 相同的位元組格式"""
    h, w = idx.shape
    out = bytearray([w & 0xFF, h & 0xFF, len(palette) & 0xFF])
    for c in palette:
        out += bytes([(c >> 8) & 0xFF, c & 0xFF])
    for y in range(h):
        row = bytearray()
        x = 0
        while x < w:
            v = int(idx[y, x])
            run = 1
            while x + run < w and run < 8 and int(idx[y, x + run]) == v:
                run += 1
            row.append(((run - 1) << 5) | v)
            x += run
        out.append(len(row))
        out += row
    return bytes(out)


def render(palette, idx):
    """索引圖 → RGBA uint8（給比對圖與相似度計算用）"""
    h, w = idx.shape
    img = np.zeros((h, w, 4), dtype=np.uint8)
    for i, c in enumerate(palette):
        m = idx == i + 1
        img[m, :3] = from565(c)
        img[m, 3] = 255
    return img


def convert(asset_id, n, centered):
    sup = supersample(load_cell(asset_id), n, centered)
    px = pixelate(sup, n)
    palette, idx = quantize(px)
    return sup, palette, idx


def similarity(sup, rgba, n):
    """把成品放大回超取樣解析度後與參考圖比較：輪廓 IoU、重疊區平均顏色差、綜合分數(0~100)"""
    up = np.repeat(np.repeat(rgba, SS, axis=0), SS, axis=1).astype(np.float64) / 255.0
    ra = sup[..., 3] > 0.5
    oa = up[..., 3] > 0.5
    inter = (ra & oa).sum()
    union = max(1, (ra | oa).sum())
    iou = inter / union
    # 顏色差以 SS/2 的小視窗平均後比較（對應人眼在掌機上看到的低頻顏色），避免外框錯位 1 個子像素就被重罰
    k = SS // 2
    def pool(a):
        hh = a.shape[0] // k
        return a[:hh * k, :hh * k].reshape(hh, k, hh, k, -1).mean(axis=(1, 3))
    both = pool((ra & oa)[..., None].astype(np.float64))[..., 0] > 0.99
    diff = np.abs(pool(sup[..., :3]) - pool(up[..., :3])).mean(axis=2)
    color = float(diff[both].mean()) if both.any() else 1.0
    score = 100.0 * iou * (1.0 - min(1.0, color * 1.6))
    return {'iou': round(float(iou), 4), 'colorDiff': round(color, 4), 'score': round(float(score), 1)}


def preview(ids, sizes=(32, 40, 48, 64)):
    """尺寸比較圖：參考圖、各尺寸 ×3 放大、各尺寸 1:1（放在草地色底上）"""
    row_h = 200
    W = 200 + sum(s * 3 + 12 for s in sizes) + sum(s + 12 for s in sizes) + 20
    sheet = Image.new('RGB', (W, row_h * len(ids)), (142, 207, 122))
    for r, aid in enumerate(ids):
        ref = load_cell(aid)
        ref.thumbnail((190, 190), Image.LANCZOS)
        sheet.paste(ref, (5, r * row_h + 5), ref)
        x = 205
        outs = []
        for s in sizes:
            _, pal, idx = convert(aid, s, False)
            im = Image.fromarray(render(pal, idx), 'RGBA')
            outs.append(im)
            big = im.resize((s * 3, s * 3), Image.NEAREST)
            sheet.paste(big, (x, r * row_h + 4), big)
            x += s * 3 + 12
        for im in outs:
            sheet.paste(im, (x, r * row_h + 60), im)
            x += im.size[0] + 12
    path = os.path.join(OUT_DIR, '_preview-sizes.png')
    sheet.save(path)
    print('preview →', path)


def main():
    if len(sys.argv) > 2 and sys.argv[1] == '--preview':
        preview(sys.argv[2].split(','))
        return
    entries = json.load(open(IDS_JSON, encoding='utf-8'))
    listed = {e['id']: e for e in entries}
    files = sorted(f[:-4] for f in os.listdir(CELLS) if f.endswith('.png'))
    pack = {}
    layers = {}
    report = []
    renders = {}
    for aid in files:
        if aid in listed:
            cat = listed[aid]['category']
            centered = cat in CENTERED_CATEGORIES
            enc = []
            for n in SIZES:
                sup, pal, idx = convert(aid, n, centered)
                enc.append(base64.b64encode(encode(pal, idx)).decode('ascii'))
                rgba = render(pal, idx)
                renders[(aid, n)] = rgba
                sim = similarity(sup, rgba, n)
                report.append({'id': aid, 'category': cat, 'size': n, **sim})
            pack[aid] = enc
        else:
            # 配件層／零件：以一半尺寸存（疊在 32 與 48 的角色上）
            enc = []
            for n in (16, 24):
                _, pal, idx = convert(aid, n, True)
                enc.append(base64.b64encode(encode(pal, idx)).decode('ascii'))
            layers[aid] = enc
    missing = sorted(set(listed) - set(pack))
    os.makedirs(os.path.dirname(OUT_PACK), exist_ok=True)
    with open(OUT_PACK, 'w', encoding='utf-8') as f:
        json.dump({'version': 1, 'sizes': list(SIZES), 'layerSizes': [16, 24], 'sprites': pack, 'layers': layers}, f, separators=(',', ':'))
    report.sort(key=lambda r: r['score'])
    with open(os.path.join(OUT_DIR, 'similarity.json'), 'w', encoding='utf-8') as f:
        json.dump({'note': 'score = 100 × 輪廓IoU × (1 − 1.6×重疊區平均顏色差)；成品以最近鄰放大回參考圖解析度後比較', 'missing': missing, 'items': report}, f, ensure_ascii=False, indent=1)

    # 並排比對圖：每類別一張（參考圖 96px｜48 成品 ×2｜32 成品 ×3｜48 1:1｜32 1:1）
    cats = {}
    for aid in sorted(pack):
        cats.setdefault(listed[aid]['category'], []).append(aid)
    cell_w, cell_h, cols = 404, 112, 3
    score_of = {(r['id'], r['size']): r['score'] for r in report}
    for cat, ids in cats.items():
        rows = (len(ids) + cols - 1) // cols
        sheet = Image.new('RGB', (cell_w * cols, cell_h * rows), (142, 207, 122))
        draw = ImageDraw.Draw(sheet)
        for i, aid in enumerate(ids):
            x0, y0 = (i % cols) * cell_w, (i // cols) * cell_h
            draw.rectangle([x0, y0, x0 + cell_w - 1, y0 + cell_h - 1], outline=(60, 110, 60))
            ref = load_cell(aid)
            ref.thumbnail((96, 96), Image.LANCZOS)
            sheet.paste(ref, (x0 + 4 + (96 - ref.size[0]) // 2, y0 + 4 + (96 - ref.size[1])), ref)
            b48 = Image.fromarray(renders[(aid, 48)], 'RGBA')
            b32 = Image.fromarray(renders[(aid, 32)], 'RGBA')
            up48 = b48.resize((96, 96), Image.NEAREST)
            up32 = b32.resize((96, 96), Image.NEAREST)
            sheet.paste(up48, (x0 + 106, y0 + 4), up48)
            sheet.paste(up32, (x0 + 208, y0 + 4), up32)
            sheet.paste(b48, (x0 + 310, y0 + 52), b48)
            sheet.paste(b32, (x0 + 364, y0 + 68), b32)
            draw.text((x0 + 4, y0 + 100), '%s  48:%.0f 32:%.0f' % (aid, score_of[(aid, 48)], score_of[(aid, 32)]), fill=(20, 40, 20))
        sheet.save(os.path.join(OUT_DIR, 'compare-%s.png' % cat))

    size_kb = os.path.getsize(OUT_PACK) / 1024
    by_size = {n: [r['score'] for r in report if r['size'] == n] for n in SIZES}
    print('sprites: %d, layers: %d, missing: %d, pack: %.0f KB' % (len(pack), len(layers), len(missing), size_kb))
    for n in SIZES:
        s = by_size[n]
        print('  %dpx  平均分數 %.1f  最低 %.1f' % (n, sum(s) / len(s), min(s)))
    print('  最低 20：' + ', '.join('%s@%d=%.0f' % (r['id'], r['size'], r['score']) for r in report[:20]))


if __name__ == '__main__':
    main()
