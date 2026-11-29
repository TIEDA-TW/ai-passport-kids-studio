import type { CompiledBitmap } from './bitmapCompiler';
import type { MultiSizeGlyphSet } from './fontCompiler';

// 掌機用的二進位字型／貼圖資料（/font.bin、/assets.bin）
// 取代以前整份 import 成 dict 的 font_cache.py／asset_cache.py：裝置端（passport.py 的 _BinStore）只在開機讀很小的索引，
// 用到某個字形或貼圖時才從檔案讀出，不必把全部十六進位字串放進 ESP32-C3 有限的堆積。
// 格式（小端序）：
//   font.bin   b"APF1" + u16 個數 + u32 資料區起點（＝索引結尾） + 每字 [u8 鍵長][UTF-8 鍵][u8 尺寸遮罩 1=12px 2=16px 4=24px][u32 位移]
//              資料區每字依序放存在的 12px(24 B)、16px(32 B)、24px(72 B)
//   assets.bin b"APA1" + u16 個數 + u32 資料區起點 + 每張 [u8 鍵長][UTF-8 鍵][u32 位移][u32 長度]，資料區為 RLE 原始位元組

const enc = new TextEncoder();
export const FONT_BIN_SIZES: Array<{ px: 12 | 16 | 24; bit: number; bytes: number; key: keyof MultiSizeGlyphSet }> = [
  { px: 12, bit: 1, bytes: 24, key: 'g12' },
  { px: 16, bit: 2, bytes: 32, key: 'g16' },
  { px: 24, bit: 4, bytes: 72, key: 'g24' },
];

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

class ByteWriter {
  private chunks: Uint8Array[] = [];
  length = 0;
  push(b: Uint8Array | number[]) {
    const u = b instanceof Uint8Array ? b : Uint8Array.from(b);
    this.chunks.push(u);
    this.length += u.length;
  }
  u8(n: number) {
    this.push([n & 0xff]);
  }
  u16(n: number) {
    this.push([n & 0xff, (n >> 8) & 0xff]);
  }
  u32(n: number) {
    this.push([n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff]);
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.length;
    }
    return out;
  }
}

function keyBytes(key: string): Uint8Array {
  const kb = enc.encode(key);
  if (kb.length > 255) throw new Error(`鍵名太長：${key.slice(0, 20)}`);
  return kb;
}

export function generateFontBin(glyphs: MultiSizeGlyphSet): Uint8Array {
  const chars = Array.from(new Set([...Object.keys(glyphs.g12), ...Object.keys(glyphs.g16), ...Object.keys(glyphs.g24)]));
  const records = chars.map((ch) => {
    let mask = 0;
    const data: Uint8Array[] = [];
    for (const s of FONT_BIN_SIZES) {
      const hex = glyphs[s.key][ch];
      if (hex && hex.length === s.bytes * 2) {
        mask |= s.bit;
        data.push(hexToBytes(hex));
      }
    }
    return { kb: keyBytes(ch), mask, data };
  });
  const headerLen = 10 + records.reduce((a, r) => a + 1 + r.kb.length + 1 + 4, 0);
  const w = new ByteWriter();
  w.push(enc.encode('APF1'));
  w.u16(records.length);
  w.u32(headerLen);
  let off = headerLen;
  for (const r of records) {
    w.u8(r.kb.length);
    w.push(r.kb);
    w.u8(r.mask);
    w.u32(off);
    off += r.data.reduce((a, d) => a + d.length, 0);
  }
  for (const r of records) for (const d of r.data) w.push(d);
  return w.bytes();
}

/** 讀回 font.bin 的索引（測試與除錯用，與裝置端 _BinStore 的解析規則相同） */
export function parseFontBin(bin: Uint8Array): Record<string, { mask: number; offset: number }> {
  const dec = new TextDecoder();
  if (dec.decode(bin.subarray(0, 4)) !== 'APF1') throw new Error('不是 font.bin');
  const n = bin[4] | (bin[5] << 8);
  const out: Record<string, { mask: number; offset: number }> = {};
  let p = 10;
  for (let i = 0; i < n; i++) {
    const kl = bin[p++];
    const k = dec.decode(bin.subarray(p, p + kl));
    p += kl;
    const mask = bin[p++];
    const offset = (bin[p] | (bin[p + 1] << 8) | (bin[p + 2] << 16) | (bin[p + 3] << 24)) >>> 0;
    p += 4;
    out[k] = { mask, offset };
  }
  return out;
}

/** 讀回 assets.bin 的索引與資料（測試與除錯用） */
export function parseAssetBin(bin: Uint8Array): Record<string, Uint8Array> {
  const dec = new TextDecoder();
  if (dec.decode(bin.subarray(0, 4)) !== 'APA1') throw new Error('不是 assets.bin');
  const n = bin[4] | (bin[5] << 8);
  const out: Record<string, Uint8Array> = {};
  let p = 10;
  const u32 = (o: number) => (bin[o] | (bin[o + 1] << 8) | (bin[o + 2] << 16) | (bin[o + 3] << 24)) >>> 0;
  for (let i = 0; i < n; i++) {
    const kl = bin[p++];
    const k = dec.decode(bin.subarray(p, p + kl));
    p += kl;
    const off = u32(p);
    const len = u32(p + 4);
    p += 8;
    out[k] = bin.subarray(off, off + len);
  }
  return out;
}

export function generateAssetBin(bitmaps: Record<string, CompiledBitmap>): Uint8Array {
  const list = Object.values(bitmaps).map((b) => ({ kb: keyBytes(b.id), data: hexToBytes(b.hex) }));
  const headerLen = 10 + list.reduce((a, r) => a + 1 + r.kb.length + 8, 0);
  const w = new ByteWriter();
  w.push(enc.encode('APA1'));
  w.u16(list.length);
  w.u32(headerLen);
  let off = headerLen;
  for (const r of list) {
    w.u8(r.kb.length);
    w.push(r.kb);
    w.u32(off);
    w.u32(r.data.length);
    off += r.data.length;
  }
  for (const r of list) w.push(r.data);
  return w.bytes();
}
