// AI 手繪 SVG 的品質把關（純字串分析，不需要 Canvas，Node／瀏覽器皆可用）
// 檢查項目：viewBox、禁用元素、圖形數量、描邊、配色數、是否超出畫布、覆蓋率、檔案大小。
// fail = 不合格（管線會改用內建素材或組合器）；warn = 小瑕疵（可自動修正後採用）。

export interface SvgQualityIssue {
  level: 'fail' | 'warn';
  code:
    | 'no-viewbox' | 'bad-viewbox' | 'forbidden-element' | 'too-simple' | 'too-complex' | 'no-stroke' | 'thin-stroke'
    | 'mono-color' | 'too-many-colors' | 'out-of-canvas' | 'too-small' | 'too-large-source' | 'empty';
  message: string;
}

export interface SvgQualityReport {
  ok: boolean;
  issues: SvgQualityIssue[];
  /** 0~100，愈高愈好（給除錯與測試用） */
  score: number;
  stats: { shapes: number; strokes: number; colors: number; viewBox: number; bbox: [number, number, number, number] | null };
}

const SHAPE_RE = /<(path|rect|circle|ellipse|polygon|polyline|line)\b[^>]*>/gi;

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`(?:^|[\\s"'])${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return m ? (m[1] ?? m[2] ?? '') : null;
}

function num(tag: string, name: string): number {
  const v = attr(tag, name);
  const f = v === null ? NaN : parseFloat(v);
  return Number.isFinite(f) ? f : 0;
}

/** 走訪 path 指令，收集所有端點與控制點的絕對座標（足以估算外框） */
export function pathPoints(d: string): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  const tokens = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) || [];
  let i = 0;
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let cmd = '';
  const next = (): number => parseFloat(tokens[i++] ?? '0') || 0;
  const isNum = (): boolean => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  let guard = 0;
  while (i < tokens.length && guard++ < 5000) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) {
      i++;
      continue;
    }
    const rel = cmd === cmd.toLowerCase();
    const up = cmd.toUpperCase();
    const pt = (): [number, number] => {
      const x = next();
      const y = next();
      return rel ? [cx + x, cy + y] : [x, y];
    };
    if (up === 'Z') {
      cx = sx;
      cy = sy;
      continue;
    }
    if (!isNum()) continue;
    if (up === 'M' || up === 'L' || up === 'T') {
      [cx, cy] = pt();
      if (up === 'M') {
        sx = cx;
        sy = cy;
        cmd = rel ? 'l' : 'L';
      }
      pts.push([cx, cy]);
    } else if (up === 'H') {
      const x = next();
      cx = rel ? cx + x : x;
      pts.push([cx, cy]);
    } else if (up === 'V') {
      const y = next();
      cy = rel ? cy + y : y;
      pts.push([cx, cy]);
    } else if (up === 'C') {
      const a = pt();
      const b = pt();
      const e = pt();
      pts.push(a, b, e);
      [cx, cy] = e;
    } else if (up === 'S' || up === 'Q') {
      const a = pt();
      const e = pt();
      pts.push(a, e);
      [cx, cy] = e;
    } else if (up === 'A') {
      next();
      next();
      next();
      next();
      next();
      [cx, cy] = pt();
      pts.push([cx, cy]);
    } else {
      i++;
    }
  }
  return pts;
}

function shapeBounds(tag: string, kind: string): Array<[number, number]> {
  switch (kind) {
    case 'circle': {
      const r = num(tag, 'r');
      const x = num(tag, 'cx');
      const y = num(tag, 'cy');
      return [[x - r, y - r], [x + r, y + r]];
    }
    case 'ellipse': {
      const rx = num(tag, 'rx');
      const ry = num(tag, 'ry');
      const x = num(tag, 'cx');
      const y = num(tag, 'cy');
      return [[x - rx, y - ry], [x + rx, y + ry]];
    }
    case 'rect': {
      const x = num(tag, 'x');
      const y = num(tag, 'y');
      return [[x, y], [x + num(tag, 'width'), y + num(tag, 'height')]];
    }
    case 'line':
      return [[num(tag, 'x1'), num(tag, 'y1')], [num(tag, 'x2'), num(tag, 'y2')]];
    case 'polygon':
    case 'polyline': {
      const nums = (attr(tag, 'points') || '').match(/-?\d*\.?\d+/g) || [];
      const out: Array<[number, number]> = [];
      for (let i = 0; i + 1 < nums.length; i += 2) out.push([parseFloat(nums[i]), parseFloat(nums[i + 1])]);
      return out;
    }
    default:
      return pathPoints(attr(tag, 'd') || '');
  }
}

export function inspectSvgQuality(rawSvg: string): SvgQualityReport {
  const svg = String(rawSvg || '');
  const issues: SvgQualityIssue[] = [];
  const add = (level: 'fail' | 'warn', code: SvgQualityIssue['code'], message: string): void => {
    issues.push({ level, code, message });
  };

  // viewBox
  let vbSize = 32;
  let vbX = 0;
  let vbY = 0;
  const vb = svg.match(/viewBox\s*=\s*["']\s*(-?[\d.]+)[\s,]+(-?[\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*["']/i);
  if (!vb) {
    add('warn', 'no-viewbox', '沒有 viewBox（已假設為 0 0 32 32）');
  } else {
    vbX = parseFloat(vb[1]);
    vbY = parseFloat(vb[2]);
    const w = parseFloat(vb[3]);
    const h = parseFloat(vb[4]);
    vbSize = Math.max(w, h);
    if (!(w > 0 && h > 0) || Math.abs(w - h) / Math.max(w, h) > 0.15) add('fail', 'bad-viewbox', `viewBox 不是正方形（${w}×${h}）`);
    else if (vbSize < 16 || vbSize > 256) add('fail', 'bad-viewbox', `viewBox 尺寸 ${vbSize} 不在 16~256 範圍`);
  }

  if (/<(text|image|foreignObject|script|filter)\b/i.test(svg)) add('fail', 'forbidden-element', '含有文字、點陣圖或濾鏡等掌機無法呈現的元素');
  if (/<(linearGradient|radialGradient)\b/i.test(svg)) add('warn', 'too-many-colors', '使用漸層（掌機只有 31 色，會變成色帶）');
  if (svg.length > 12000) add('fail', 'too-large-source', 'SVG 原始碼過長（超過 12,000 字元）');
  else if (svg.length > 6000) add('warn', 'too-large-source', 'SVG 原始碼偏長');

  const shapes = Array.from(svg.matchAll(SHAPE_RE));
  if (shapes.length === 0) add('fail', 'empty', '沒有任何圖形');
  else if (shapes.length < 3) add('fail', 'too-simple', `只有 ${shapes.length} 個圖形，太簡陋`);
  else if (shapes.length > 80) add('fail', 'too-complex', `有 ${shapes.length} 個圖形，縮到 32px 會糊成一團`);

  // 描邊
  const rootTag = svg.match(/<svg\b[^>]*>/i)?.[0] || '';
  const inheritedStroke = /<(?:svg|g)\b[^>]*\sstroke\s*=\s*["'](?!none)[^"']+["']/i.test(svg);
  let strokes = 0;
  let maxStrokeW = 0;
  const colors = new Set<string>();
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const hasTransform = /\stransform\s*=/.test(svg);
  for (const m of shapes) {
    const tag = m[0];
    const kind = m[1].toLowerCase();
    const stroke = attr(tag, 'stroke');
    if (stroke && stroke !== 'none') {
      strokes++;
      const w = attr(tag, 'stroke-width');
      maxStrokeW = Math.max(maxStrokeW, w === null ? 1 : parseFloat(w) || 0);
      colors.add(stroke.toLowerCase());
    }
    const fill = attr(tag, 'fill');
    if (fill && fill !== 'none') colors.add(fill.toLowerCase());
    for (const [x, y] of shapeBounds(tag, kind)) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (inheritedStroke) {
    strokes = Math.max(strokes, shapes.length);
    const w = svg.match(/<(?:svg|g)\b[^>]*\sstroke-width\s*=\s*["']([\d.]+)["']/i);
    maxStrokeW = Math.max(maxStrokeW, w ? parseFloat(w[1]) : 1);
  }
  if (shapes.length >= 3) {
    if (strokes === 0) add('warn', 'no-stroke', '沒有描邊（放到背景上會糊掉）');
    else if (maxStrokeW / vbSize < 1.2 / 32) add('warn', 'thin-stroke', '描邊太細（縮到 32px 會消失）');
    if (colors.size < 2) add('fail', 'mono-color', '只用了一種顏色');
    else if (colors.size > 16) add('warn', 'too-many-colors', `用了 ${colors.size} 種顏色，建議 8 種以內`);
  }

  // 外框與覆蓋率（有 transform 時座標不可靠，只做寬鬆檢查）
  let bbox: [number, number, number, number] | null = null;
  if (Number.isFinite(minX) && !hasTransform) {
    bbox = [minX - vbX, minY - vbY, maxX - vbX, maxY - vbY];
    const over = Math.max(-bbox[0], -bbox[1], bbox[2] - vbSize, bbox[3] - vbSize);
    if (over > vbSize * 0.14) add('fail', 'out-of-canvas', `圖形超出畫布約 ${Math.round(over)} 單位，會被裁掉`);
    const bw = Math.min(bbox[2], vbSize) - Math.max(bbox[0], 0);
    const bh = Math.min(bbox[3], vbSize) - Math.max(bbox[1], 0);
    if (bw < vbSize * 0.45 && bh < vbSize * 0.45) add('fail', 'too-small', '角色只佔畫布一小角，縮小後看不清楚');
    else if (Math.max(bw, bh) < vbSize * 0.62) add('warn', 'too-small', '角色偏小，建議填滿約 80% 畫布');
  }
  void rootTag;

  const fails = issues.filter((x) => x.level === 'fail').length;
  const warns = issues.length - fails;
  return {
    ok: fails === 0,
    issues,
    score: Math.max(0, 100 - fails * 40 - warns * 10),
    stats: { shapes: shapes.length, strokes, colors: colors.size, viewBox: vbSize, bbox },
  };
}

/** 對「可接受但有小瑕疵」的 SVG 做安全的自動修正：補 viewBox、沒有描邊時在根節點加上深棕描邊 */
export function autoFixSvg(rawSvg: string, report?: SvgQualityReport): string {
  let svg = String(rawSvg || '').trim();
  const rep = report || inspectSvgQuality(svg);
  if (!/<svg[\s>]/i.test(svg)) svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${svg}</svg>`;
  if (rep.issues.some((x) => x.code === 'no-viewbox') && !/viewBox=/i.test(svg)) svg = svg.replace(/<svg/i, '<svg viewBox="0 0 32 32"');
  if (rep.issues.some((x) => x.code === 'no-stroke')) {
    const w = Math.round((rep.stats.viewBox / 32) * 1.6 * 100) / 100;
    svg = svg.replace(/<svg\b/i, `<svg stroke="#3b1d0a" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`);
  }
  return svg;
}
