import type { ArucoSheetLayout } from '../types/app';

// 純 TypeScript ArUco 4x4 標記字典、單應性透視矩陣與無 OpenCV 定位偵測引擎
// 8 個 4x4 (16-bit) 編碼經數學檢驗，全部 32 個旋轉樣式彼此最小漢明距離 = 5

export interface Point2D {
  x: number;
  y: number;
}

export interface DetectedMarker {
  id: number;
  corners: [Point2D, Point2D, Point2D, Point2D]; // 順時針：對齊標記 TL, TR, BR, BL
  center: Point2D;
  hammingDist: number;
}

export interface SheetDetectionResult {
  detected: boolean;
  layout: ArucoSheetLayout;
  matchedIds: number[];
  // 對應標準 A4 畫紙四個 ArUco 標記中心的順時針四邊形：[TL, TR, BR, BL]
  sheetQuad?: [Point2D, Point2D, Point2D, Point2D];
  markers: DetectedMarker[];
}

// ID 0~3 = 單格大畫紙四角；ID 4~7 = 四格創作紙四角 (1 = 白格, 0 = 黑格)
export const ARUCO_4X4_DICT: readonly number[] = [
  0x101f, // ID 0 (single TL)
  0x10e3, // ID 1 (single TR)
  0x10fc, // ID 2 (single BR)
  0x132d, // ID 3 (single BL)
  0x1353, // ID 4 (quad TL)
  0x1394, // ID 5 (quad TR)
  0x1536, // ID 6 (quad BR)
  0x1545, // ID 7 (quad BL)
];

function decodeBitsTo4x4(bits: number): number[][] {
  const g: number[][] = [];
  for (let r = 0; r < 4; r++) {
    const row: number[] = [];
    for (let c = 0; c < 4; c++) {
      row.push((bits >> (15 - (r * 4 + c))) & 1);
    }
    g.push(row);
  }
  return g;
}

function encode4x4ToBits(grid: number[][]): number {
  let bits = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (grid[r][c]) {
        bits |= 1 << (15 - (r * 4 + c));
      }
    }
  }
  return bits;
}

function rotateGrid90CW(grid: number[][]): number[][] {
  const out: number[][] = [];
  for (let r = 0; r < 4; r++) {
    const row: number[] = [];
    for (let c = 0; c < 4; c++) {
      row.push(grid[3 - c][r]);
    }
    out.push(row);
  }
  return out;
}

// 取得含外圍 1 格黑框的 6x6 ArUco 標記矩陣 (0 = 黑, 1 = 白)
export function getMarkerGrid6x6(id: number): number[][] {
  const bits = ARUCO_4X4_DICT[id] ?? ARUCO_4X4_DICT[0];
  const inner = decodeBitsTo4x4(bits);
  const grid: number[][] = [];
  for (let r = 0; r < 6; r++) {
    const row: number[] = [];
    for (let c = 0; c < 6; c++) {
      if (r === 0 || r === 5 || c === 0 || c === 5) {
        row.push(0);
      } else {
        row.push(inner[r - 1][c - 1]);
      }
    }
    grid.push(row);
  }
  return grid;
}

interface DictRotationEntry {
  id: number;
  rot: number; // 0, 1, 2, 3 次順時針 90 度
  bits: number;
}

const DICT_ROTATIONS: DictRotationEntry[] = (() => {
  const list: DictRotationEntry[] = [];
  for (let id = 0; id < ARUCO_4X4_DICT.length; id++) {
    let g = decodeBitsTo4x4(ARUCO_4X4_DICT[id]);
    for (let rot = 0; rot < 4; rot++) {
      list.push({ id, rot, bits: encode4x4ToBits(g) });
      g = rotateGrid90CW(g);
    }
  }
  return list;
})();

function popcount16(v: number): number {
  let x = v & 0xffff;
  let cnt = 0;
  while (x) {
    x &= x - 1;
    cnt++;
  }
  return cnt;
}

export function getAllDictRotationsForTest(): ReadonlyArray<DictRotationEntry> {
  return DICT_ROTATIONS;
}

// 計算從 src (4點) 映射到 dst (4點) 的 3x3 單應性投影矩陣（8 個係數 + h8=1）
export function computeHomography(src: Point2D[], dst: Point2D[]): number[] {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;
    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);
    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  // 部分樞軸高斯消去法解 8x8 線性方程組
  const n = 8;
  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxAbs = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row++) {
      const val = Math.abs(A[row][col]);
      if (val > maxAbs) {
        maxAbs = val;
        pivotRow = row;
      }
    }
    if (maxAbs < 1e-10) {
      return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    }
    if (pivotRow !== col) {
      [A[col], A[pivotRow]] = [A[pivotRow], A[col]];
      [b[col], b[pivotRow]] = [b[pivotRow], b[col]];
    }
    const diag = A[col][col];
    for (let j = col; j < n; j++) A[col][j] /= diag;
    b[col] /= diag;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = A[row][col];
      if (factor === 0) continue;
      for (let j = col; j < n; j++) A[row][j] -= factor * A[col][j];
      b[row] -= factor * b[col];
    }
  }

  return [b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1];
}

export function applyHomography(H: number[], x: number, y: number): Point2D {
  const denom = H[6] * x + H[7] * y + H[8];
  const safeD = Math.abs(denom) < 1e-9 ? 1e-9 : denom;
  return {
    x: (H[0] * x + H[1] * y + H[2]) / safeD,
    y: (H[3] * x + H[4] * y + H[5]) / safeD,
  };
}

function quadArea(pts: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function sortQuadClockwise(pts: Point2D[]): [Point2D, Point2D, Point2D, Point2D] {
  let cx = 0;
  let cy = 0;
  for (const p of pts) {
    cx += p.x;
    cy += p.y;
  }
  cx /= pts.length;
  cy /= pts.length;

  const sorted = [...pts].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx)
  );
  // 確保第一點接近左上角（x+y 最小）以維持一致起始索引
  let tlIdx = 0;
  let bestSum = sorted[0].x + sorted[0].y;
  for (let i = 1; i < 4; i++) {
    const s = sorted[i].x + sorted[i].y;
    if (s < bestSum) {
      bestSum = s;
      tlIdx = i;
    }
  }
  return [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
}

// 互補雙方向極值四邊形頂角提取，抗 0~360 度任意角度旋轉
function extractQuadCorners(points: Point2D[]): [Point2D, Point2D, Point2D, Point2D] {
  // 組 A：對角 45° 軸極值
  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;
  let aTL = points[0];
  let aBR = points[0];
  let aTR = points[0];
  let aBL = points[0];

  // 組 B：正交 XY 軸極值
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let bL = points[0];
  let bR = points[0];
  let bT = points[0];
  let bB = points[0];

  for (const p of points) {
    const sum = p.x + p.y;
    const diff = p.x - p.y;
    if (sum < minSum) {
      minSum = sum;
      aTL = p;
    }
    if (sum > maxSum) {
      maxSum = sum;
      aBR = p;
    }
    if (diff > maxDiff) {
      maxDiff = diff;
      aTR = p;
    }
    if (diff < minDiff) {
      minDiff = diff;
      aBL = p;
    }
    if (p.x < minX) {
      minX = p.x;
      bL = p;
    }
    if (p.x > maxX) {
      maxX = p.x;
      bR = p;
    }
    if (p.y < minY) {
      minY = p.y;
      bT = p;
    }
    if (p.y > maxY) {
      maxY = p.y;
      bB = p;
    }
  }

  const quadA = sortQuadClockwise([aTL, aTR, aBR, aBL]);
  const quadB = sortQuadClockwise([bT, bR, bB, bL]);
  return quadArea(quadA) >= quadArea(quadB) ? quadA : quadB;
}

function otsuThreshold36(values: number[]): { threshold: number; contrast: number } {
  let minV = 255;
  let maxV = 0;
  for (const v of values) {
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const contrast = maxV - minV;
  if (contrast < 22) {
    return { threshold: (minV + maxV) * 0.5, contrast };
  }

  let bestT = (minV + maxV) * 0.5;
  let bestVar = -1;
  const n = values.length;
  for (let cand = Math.floor(minV) + 1; cand < Math.ceil(maxV); cand += 2) {
    let w0 = 0;
    let sum0 = 0;
    let sum1 = 0;
    for (const v of values) {
      if (v <= cand) {
        w0++;
        sum0 += v;
      } else {
        sum1 += v;
      }
    }
    const w1 = n - w0;
    if (w0 === 0 || w1 === 0) continue;
    const m0 = sum0 / w0;
    const m1 = sum1 / w1;
    const between = w0 * w1 * (m0 - m1) * (m0 - m1);
    if (between > bestVar) {
      bestVar = between;
      bestT = cand;
    }
  }
  return { threshold: bestT, contrast };
}

function sampleGrayBilinear(gray: Uint8Array, w: number, h: number, x: number, y: number): number {
  const cx = Math.max(0, Math.min(w - 1.001, x));
  const cy = Math.max(0, Math.min(h - 1.001, y));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const fx = cx - x0;
  const fy = cy - y0;
  const v00 = gray[y0 * w + x0];
  const v10 = gray[y0 * w + x0 + 1];
  const v01 = gray[(y0 + 1) * w + x0];
  const v11 = gray[(y0 + 1) * w + x0 + 1];
  return (
    v00 * (1 - fx) * (1 - fy) +
    v10 * fx * (1 - fy) +
    v01 * (1 - fx) * fy +
    v11 * fx * fy
  );
}

// 偵測圖片中所有 ArUco 4x4 定位標記，回傳於原圖座標系之位置與識別 ID
export function detectArucoMarkers(
  rgba: Uint8ClampedArray,
  origWidth: number,
  origHeight: number
): DetectedMarker[] {
  if (origWidth < 32 || origHeight < 32) return [];

  // 等比降採樣到長邊 <= 960px，兼顧速度與記憶體效率
  const maxOrig = Math.max(origWidth, origHeight);
  const invScale = maxOrig > 960 ? maxOrig / 960 : 1;
  const w = Math.max(32, Math.round(origWidth / invScale));
  const h = Math.max(32, Math.round(origHeight / invScale));

  const gray = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(origHeight - 1, Math.floor(y * invScale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(origWidth - 1, Math.floor(x * invScale));
      const idx = (sy * origWidth + sx) * 4;
      gray[y * w + x] = Math.round(
        rgba[idx] * 0.299 + rgba[idx + 1] * 0.587 + rgba[idx + 2] * 0.114
      );
    }
  }

  // 建立積分圖做局部自適應二值化（抗光影與偏暖紙色）
  const stride = w + 1;
  const integ = new Int32Array(stride * (h + 1));
  for (let y = 1; y <= h; y++) {
    let rowSum = 0;
    const gRow = (y - 1) * w;
    const iRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 1; x <= w; x++) {
      rowSum += gray[gRow + x - 1];
      integ[iRow + x] = integ[prevRow + x] + rowSum;
    }
  }

  const radius = Math.max(9, Math.round(Math.min(w, h) / 28));
  const binary = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integ[(y1 + 1) * stride + (x1 + 1)] -
        integ[y0 * stride + (x1 + 1)] -
        integ[(y1 + 1) * stride + x0] +
        integ[y0 * stride + x0];
      const localMean = sum / area;
      const g = gray[y * w + x];
      if (g < localMean - 10 && g < 180) {
        binary[y * w + x] = 1;
      }
    }
  }

  // 4-連通元件萃取候選正方形黑框
  const visited = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  const candidates: DetectedMarker[] = [];
  const minBoxDim = Math.max(14, Math.floor(Math.min(w, h) * 0.025));
  const maxBoxDim = Math.floor(Math.max(w, h) * 0.36);

  for (let startIdx = 0; startIdx < w * h; startIdx++) {
    if (!binary[startIdx] || visited[startIdx]) continue;
    let sp = 0;
    stack[sp++] = startIdx;
    visited[startIdx] = 1;

    let minX = w;
    let maxX = 0;
    let minY = h;
    let maxY = 0;
    let count = 0;
    const edgePts: Point2D[] = [];

    while (sp > 0) {
      const cur = stack[--sp];
      const cx = cur % w;
      const cy = (cur - cx) / w;
      count++;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      let isBoundary = cx === 0 || cx === w - 1 || cy === 0 || cy === h - 1;
      // 左
      if (cx > 0) {
        const n = cur - 1;
        if (binary[n]) {
          if (!visited[n]) {
            visited[n] = 1;
            stack[sp++] = n;
          }
        } else isBoundary = true;
      }
      // 右
      if (cx < w - 1) {
        const n = cur + 1;
        if (binary[n]) {
          if (!visited[n]) {
            visited[n] = 1;
            stack[sp++] = n;
          }
        } else isBoundary = true;
      }
      // 上
      if (cy > 0) {
        const n = cur - w;
        if (binary[n]) {
          if (!visited[n]) {
            visited[n] = 1;
            stack[sp++] = n;
          }
        } else isBoundary = true;
      }
      // 下
      if (cy < h - 1) {
        const n = cur + w;
        if (binary[n]) {
          if (!visited[n]) {
            visited[n] = 1;
            stack[sp++] = n;
          }
        } else isBoundary = true;
      }

      if (isBoundary) {
        edgePts.push({ x: cx, y: cy });
      }
    }

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw < minBoxDim || bh < minBoxDim || bw > maxBoxDim || bh > maxBoxDim) continue;
    const aspect = bw > bh ? bw / bh : bh / bw;
    if (aspect > 2.4 || count < minBoxDim * 4) continue;
    if (edgePts.length < 16) continue;

    const quad = extractQuadCorners(edgePts);
    const qArea = quadArea(quad);
    if (qArea < minBoxDim * minBoxDim * 0.7) continue;

    // 確認 4 邊長比例不過度扭曲
    const lens = [0, 1, 2, 3].map((i) => {
      const p1 = quad[i];
      const p2 = quad[(i + 1) % 4];
      return Math.hypot(p2.x - p1.x, p2.y - p1.y);
    });
    const minL = Math.min(...lens);
    const maxL = Math.max(...lens);
    if (minL < 10 || maxL / minL > 2.5) continue;

    // 投影採樣 6x6 格中心強度
    const H = computeHomography(
      [
        { x: 0, y: 0 },
        { x: 6, y: 0 },
        { x: 6, y: 6 },
        { x: 0, y: 6 },
      ],
      quad
    );

    const cellVals: number[] = [];
    const offsets = [
      [0, 0],
      [-0.14, 0],
      [0.14, 0],
      [0, -0.14],
      [0, 0.14],
    ];
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        let sum = 0;
        for (const [ox, oy] of offsets) {
          const pt = applyHomography(H, c + 0.5 + ox, r + 0.5 + oy);
          sum += sampleGrayBilinear(gray, w, h, pt.x, pt.y);
        }
        cellVals.push(sum / offsets.length);
      }
    }

    const { threshold, contrast } = otsuThreshold36(cellVals);
    if (contrast < 28) continue;

    // 驗證外圈 20 格黑框（容許最多 1 格雜訊誤差）
    let borderOnes = 0;
    for (let r = 0; r < 6; r++) {
      for (let c = 0; c < 6; c++) {
        const isBorder = r === 0 || r === 5 || c === 0 || c === 5;
        const bit = cellVals[r * 6 + c] > threshold ? 1 : 0;
        if (isBorder && bit === 1) {
          borderOnes++;
        }
      }
    }
    if (borderOnes > 1) continue;

    // 擷取內圈 4x4 bitcode
    let sampledBits = 0;
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const bit = cellVals[(r + 1) * 6 + (c + 1)] > threshold ? 1 : 0;
        if (bit) {
          sampledBits |= 1 << (15 - (r * 4 + c));
        }
      }
    }

    let bestMatch: DictRotationEntry | null = null;
    let bestDist = 99;
    for (const entry of DICT_ROTATIONS) {
      const dist = popcount16(sampledBits ^ entry.bits);
      if (dist < bestDist) {
        bestDist = dist;
        bestMatch = entry;
      }
    }

    if (!bestMatch || bestDist > 1) continue;

    // 還原標記朝向並映射回原圖解析度
    const rShift = (4 - bestMatch.rot) % 4;
    const alignedCorners: [Point2D, Point2D, Point2D, Point2D] = [
      { x: quad[(0 + rShift) % 4].x * invScale, y: quad[(0 + rShift) % 4].y * invScale },
      { x: quad[(1 + rShift) % 4].x * invScale, y: quad[(1 + rShift) % 4].y * invScale },
      { x: quad[(2 + rShift) % 4].x * invScale, y: quad[(2 + rShift) % 4].y * invScale },
      { x: quad[(3 + rShift) % 4].x * invScale, y: quad[(3 + rShift) % 4].y * invScale },
    ];
    const center = {
      x: (alignedCorners[0].x + alignedCorners[1].x + alignedCorners[2].x + alignedCorners[3].x) * 0.25,
      y: (alignedCorners[0].y + alignedCorners[1].y + alignedCorners[2].y + alignedCorners[3].y) * 0.25,
    };

    candidates.push({
      id: bestMatch.id,
      corners: alignedCorners,
      center,
      hammingDist: bestDist,
    });
  }

  // 同 ID 去重：保留漢明距離最小且面積較穩健的結果
  const dedup = new Map<number, DetectedMarker>();
  for (const m of candidates) {
    const prev = dedup.get(m.id);
    if (!prev || m.hammingDist < prev.hammingDist || (m.hammingDist === prev.hammingDist && quadArea(m.corners) > quadArea(prev.corners))) {
      dedup.set(m.id, m);
    }
  }
  return Array.from(dedup.values()).sort((a, b) => a.id - b.id);
}

// 依據偵測到的標記集合自動辨識「單格大畫紙 (0~3)」或「四格創作紙 (4~7)」並補齊缺角
export function detectSheetFromImageData(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): SheetDetectionResult {
  const markers = detectArucoMarkers(rgba, width, height);
  const singleIds = [0, 1, 2, 3];
  const quadIds = [4, 5, 6, 7];

  const byId = new Map<number, DetectedMarker>();
  for (const m of markers) byId.set(m.id, m);

  const singleHit = singleIds.filter((id) => byId.has(id));
  const quadHit = quadIds.filter((id) => byId.has(id));

  const layout: ArucoSheetLayout = quadHit.length >= singleHit.length && quadHit.length > 0 ? 'quad' : 'single';
  const expectedIds = layout === 'quad' ? quadIds : singleIds;
  const hitIds = layout === 'quad' ? quadHit : singleHit;

  if (hitIds.length < 3) {
    return {
      detected: false,
      layout,
      matchedIds: hitIds,
      markers,
    };
  }

  const pts: Array<Point2D | null> = expectedIds.map((id) => byId.get(id)?.center ?? null);

  // 若僅遮住 1 個角（命中 3 個），以平行四邊形法則自動推算第 4 個中心點
  if (hitIds.length === 3) {
    const missingIdx = pts.findIndex((p) => p === null);
    if (missingIdx === 0 && pts[1] && pts[2] && pts[3]) {
      pts[0] = { x: pts[1].x + pts[3].x - pts[2].x, y: pts[1].y + pts[3].y - pts[2].y };
    } else if (missingIdx === 1 && pts[0] && pts[2] && pts[3]) {
      pts[1] = { x: pts[0].x + pts[2].x - pts[3].x, y: pts[0].y + pts[2].y - pts[3].y };
    } else if (missingIdx === 2 && pts[0] && pts[1] && pts[3]) {
      pts[2] = { x: pts[1].x + pts[3].x - pts[0].x, y: pts[1].y + pts[3].y - pts[0].y };
    } else if (missingIdx === 3 && pts[0] && pts[1] && pts[2]) {
      pts[3] = { x: pts[0].x + pts[2].x - pts[1].x, y: pts[0].y + pts[2].y - pts[1].y };
    }
  }

  if (!pts[0] || !pts[1] || !pts[2] || !pts[3]) {
    return { detected: false, layout, matchedIds: hitIds, markers };
  }

  return {
    detected: true,
    layout,
    matchedIds: hitIds,
    sheetQuad: [pts[0], pts[1], pts[2], pts[3]],
    markers,
  };
}
