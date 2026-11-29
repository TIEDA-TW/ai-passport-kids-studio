// 瀏覽器端自動子集化繁體中文多尺寸點陣字型編譯器 (12x12 / 16x16 / 24x24)
// 自動掃描 main.py 中出現的非 ASCII 字元，依需要轉為 12px(24B)、16px(32B)、24px(72B) 供 ESP32-C3 清晰顯示

export type GlyphMap = Record<string, string>;

export interface MultiSizeGlyphSet {
  g16: GlyphMap;
  g12: GlyphMap;
  g24: GlyphMap;
}

// 僅移除 Python 非字串區段的 # 單行註解，避免註解裡的大量中文浪費 ESP32-C3 RAM
export function stripPythonComments(code: string): string {
  const out: string[] = [];
  let inSingle = false;
  let inDouble = false;
  let inTripleSingle = false;
  let inTripleDouble = false;
  let i = 0;

  while (i < code.length) {
    const ch = code[i];
    const next3 = code.slice(i, i + 3);
    const prev = i > 0 ? code[i - 1] : '';

    if (!inSingle && !inDouble && !inTripleSingle && !inTripleDouble) {
      if (next3 === "'''") {
        inTripleSingle = true;
        out.push(next3);
        i += 3;
        continue;
      }
      if (next3 === '"""') {
        inTripleDouble = true;
        out.push(next3);
        i += 3;
        continue;
      }
      if (ch === "'") {
        inSingle = true;
        out.push(ch);
        i++;
        continue;
      }
      if (ch === '"') {
        inDouble = true;
        out.push(ch);
        i++;
        continue;
      }
      if (ch === '#') {
        while (i < code.length && code[i] !== '\n') i++;
        continue;
      }
    } else if (inTripleSingle && next3 === "'''" && prev !== '\\') {
      inTripleSingle = false;
      out.push(next3);
      i += 3;
      continue;
    } else if (inTripleDouble && next3 === '"""' && prev !== '\\') {
      inTripleDouble = false;
      out.push(next3);
      i += 3;
      continue;
    } else if (inSingle && ((ch === "'" && prev !== '\\') || ch === '\n')) {
      inSingle = false;
    } else if (inDouble && ((ch === '"' && prev !== '\\') || ch === '\n')) {
      inDouble = false;
    }

    out.push(ch);
    i++;
  }
  return out.join('');
}

/**
 * 移除 def／class 正下方的 docstring（三引號字串）。docstring 不會畫在掌機螢幕上（底座未開啟
 * MICROPY_ENABLE_DOC_STRING），但其中的中文會讓字型子集與 font_cache.py 大幅膨脹、在無 PSRAM 的 ESP32-C3 上多佔 RAM。
 * 只處理「def/class 行之後第一個敘述就是三引號字串」的情況，一般字串（例如 HTML 模板）保持不變。
 */
export function stripPythonDocstrings(code: string): string {
  return code.replace(
    /^([ \t]*(?:async[ \t]+)?(?:def|class)[ \t][^\n]*:[ \t]*\r?\n[ \t]*)("""|''')[\s\S]*?\2/gm,
    (_m, head: string) => `${head}""`
  );
}

export function extractNonAsciiChars(code: string): string[] {
  const stripped = stripPythonComments(code);
  const seen = new Set<string>();
  for (const ch of stripped) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp > 127 && cp !== 0xfeff) {
      seen.add(ch);
    }
  }
  return Array.from(seen);
}

// 在無瀏覽器 Canvas 的測試環境使用確定性點陣 fallback（支援 12 / 16 / 24px）
function fallbackGlyphHex(ch: string, px: 12 | 16 | 24 = 16): string {
  const cp = ch.codePointAt(0) ?? 0x4e00;
  let hex = '';
  if (px === 12) {
    for (let r = 0; r < 12; r++) {
      const rowBits =
        r === 0 || r === 11
          ? 0x7fe0
          : r === 1 || r === 10
            ? 0x4020
            : (0x4020 | ((((cp >> (r % 6)) & 0x0f) << 8)) | (0x0600 >> (r % 3))) & 0xfff0;
      hex += rowBits.toString(16).padStart(4, '0');
    }
    return hex;
  }
  if (px === 24) {
    for (let r = 0; r < 24; r++) {
      const b0 = r === 0 || r === 23 ? 0x7f : 0x40 | ((cp >> (r % 8)) & 0x1f);
      const b1 = r === 0 || r === 23 ? 0xff : 0x81 | ((cp >> (r % 5)) & 0x3c);
      const b2 = r === 0 || r === 23 ? 0xfe : 0x02 | (((cp >> (r % 7)) & 0x0f) << 2);
      hex +=
        (b0 & 0xff).toString(16).padStart(2, '0') +
        (b1 & 0xff).toString(16).padStart(2, '0') +
        (b2 & 0xff).toString(16).padStart(2, '0');
    }
    return hex;
  }
  const rows: number[] = [];
  for (let r = 0; r < 16; r++) {
    if (r === 0 || r === 15) {
      rows.push(0x7ffe);
    } else if (r === 1 || r === 14) {
      rows.push(0x4002);
    } else {
      const pattern = ((cp >> (r % 8)) & 0x0f) << 6;
      rows.push(0x4002 | pattern | (0x0180 >> (r % 4)));
    }
  }
  return rows.map((v) => v.toString(16).padStart(4, '0')).join('');
}

// 將單一字元光柵化為指定尺寸之 1-bit Hex 點陣（12px=48字元, 16px=64字元, 24px=144字元）
export function rasterizeChar(ch: string, px: 12 | 16 | 24): string {
  if (
    typeof document === 'undefined' ||
    (typeof navigator !== 'undefined' && navigator.userAgent.includes('jsdom'))
  ) {
    return fallbackGlyphHex(ch, px);
  }
  const canvas = document.createElement('canvas');
  canvas.width = px;
  canvas.height = px;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return fallbackGlyphHex(ch, px);
  }

  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, px, px);
  ctx.fillStyle = '#ffffff';
  if (px === 12) {
    ctx.font = '11px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
  } else if (px === 24) {
    ctx.font = 'bold 22px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
  } else {
    ctx.font = '15px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif';
  }
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  ctx.fillText(ch, px / 2, px === 12 ? 0 : 1);

  const img = ctx.getImageData(0, 0, px, px).data;
  const threshold = px === 12 ? 105 : 110;
  let hex = '';

  if (px === 24) {
    for (let y = 0; y < 24; y++) {
      let rowBits = 0;
      for (let x = 0; x < 24; x++) {
        const idx = (y * 24 + x) * 4;
        const lum = img[idx] * 0.299 + img[idx + 1] * 0.587 + img[idx + 2] * 0.114;
        if (lum >= threshold) {
          rowBits |= 1 << (23 - x);
        }
      }
      hex += ((rowBits >>> 16) & 0xff).toString(16).padStart(2, '0');
      hex += ((rowBits >>> 8) & 0xff).toString(16).padStart(2, '0');
      hex += (rowBits & 0xff).toString(16).padStart(2, '0');
    }
    return hex;
  }

  for (let y = 0; y < px; y++) {
    let rowBits = 0;
    for (let x = 0; x < px; x++) {
      const idx = (y * px + x) * 4;
      const lum = img[idx] * 0.299 + img[idx + 1] * 0.587 + img[idx + 2] * 0.114;
      if (lum >= threshold) {
        rowBits |= 0x8000 >> x;
      }
    }
    hex += rowBits.toString(16).padStart(4, '0');
  }
  return hex;
}

export function rasterizeChar16x16(ch: string): string {
  return rasterizeChar(ch, 16);
}

export function compileFontSubset(code: string): GlyphMap {
  const chars = extractNonAsciiChars(code);
  const glyphs: GlyphMap = {};
  for (const ch of chars) {
    glyphs[ch] = rasterizeChar(ch, 16);
  }
  return glyphs;
}

// 偵測程式碼是否使用 size=0(12px) 與 size=2(24px)，按需編譯多尺寸點陣表
export function compileMultiSizeFontSubset(
  code: string,
  options?: { forceAllSizes?: boolean }
): MultiSizeGlyphSet {
  const stripped = stripPythonComments(code);
  const chars = extractNonAsciiChars(code);
  const uses12 =
    Boolean(options?.forceAllSizes) ||
    /size\s*=\s*(?:0|12)\b|hud_bar\s*\(|,\s*0\s*[,)]/.test(stripped);
  const uses24 =
    Boolean(options?.forceAllSizes) ||
    /size\s*=\s*(?:2|24)\b|,\s*2\s*[,)]/.test(stripped);

  const g16: GlyphMap = {};
  const g12: GlyphMap = {};
  const g24: GlyphMap = {};

  for (const ch of chars) {
    g16[ch] = rasterizeChar(ch, 16);
    if (uses12) g12[ch] = rasterizeChar(ch, 12);
    if (uses24) g24[ch] = rasterizeChar(ch, 24);
  }

  return { g16, g12, g24 };
}

function isMultiSizeSet(input: GlyphMap | MultiSizeGlyphSet): input is MultiSizeGlyphSet {
  return 'g16' in input && typeof input.g16 === 'object' && input.g16 !== null;
}

function formatPyDictEntries(glyphs: GlyphMap): string {
  return Object.entries(glyphs)
    .map(([ch, hex]) => `    ${JSON.stringify(ch)}: "${hex}",`)
    .join('\n');
}

export function generateFontCachePy(glyphs: GlyphMap | MultiSizeGlyphSet): string {
  if (!isMultiSizeSet(glyphs)) {
    const entries = formatPyDictEntries(glyphs);
    return `# -*- coding: utf-8 -*-\n# 自動生成的 16x16 繁體中文子集點陣字庫\nGLYPHS = {\n${entries}\n}\n`;
  }

  const parts = [
    `# -*- coding: utf-8 -*-\n# 自動生成的多尺寸繁體中文子集點陣字庫 (12 / 16 / 24px)\nGLYPHS = {\n${formatPyDictEntries(glyphs.g16)}\n}\n`,
  ];
  if (Object.keys(glyphs.g12).length > 0) {
    parts.push(`GLYPHS_12 = {\n${formatPyDictEntries(glyphs.g12)}\n}\n`);
  }
  if (Object.keys(glyphs.g24).length > 0) {
    parts.push(`GLYPHS_24 = {\n${formatPyDictEntries(glyphs.g24)}\n}\n`);
  }
  return parts.join('\n');
}

// 產出單檔可直接執行於已刷底座裝置之獨立 .py（內嵌 _FONT_16 / _FONT_12 / _FONT_24 與選用 _BITMAPS）
export function buildStandalonePy(
  mainPy: string,
  glyphs: GlyphMap | MultiSizeGlyphSet,
  bitmapsHex?: Record<string, string>
): string {
  const cleanMain = mainPy.replace(/\r\n/g, '\n');
  const blocks: string[] = [];

  if (!isMultiSizeSet(glyphs)) {
    const entries = formatPyDictEntries(glyphs);
    blocks.push(
      `# -*- coding: utf-8 -*-\n# AI Passport 單檔匯出（內含自動編譯中文點陣字型與全彩貼圖）\n_FONT_16 = {\n${entries}\n}`
    );
  } else {
    blocks.push(
      `# -*- coding: utf-8 -*-\n# AI Passport 單檔匯出（內含自動編譯多尺寸中文點陣字型與全彩貼圖）\n_FONT_16 = {\n${formatPyDictEntries(glyphs.g16)}\n}`
    );
    if (Object.keys(glyphs.g12).length > 0) {
      blocks.push(`_FONT_12 = {\n${formatPyDictEntries(glyphs.g12)}\n}`);
    }
    if (Object.keys(glyphs.g24).length > 0) {
      blocks.push(`_FONT_24 = {\n${formatPyDictEntries(glyphs.g24)}\n}`);
    }
  }

  if (bitmapsHex && Object.keys(bitmapsHex).length > 0) {
    const bmpEntries = Object.entries(bitmapsHex)
      .map(([id, hex]) => `    ${JSON.stringify(id)}: "${hex}",`)
      .join('\n');
    blocks.push(`_BITMAPS = {\n${bmpEntries}\n}`);
  }

  return `${blocks.join('\n\n')}\n\n${cleanMain}`;
}
