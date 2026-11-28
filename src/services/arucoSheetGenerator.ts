import type { ArucoSheetLayout, DrawingRoleCategory } from '../types/app';
import { getMarkerGrid6x6 } from './arucoEngine';

// A4 ArUco 魔法畫紙產生器（150 DPI 1240x1754）
// 支援「單格大畫紙 (ID 0~3)」與「四格創作紙 (ID 4~7)」下載與直接列印

export const SHEET_WIDTH = 1240;
export const SHEET_HEIGHT = 1754;
export const MARKER_CENTER_MARGIN_X = 110;
export const MARKER_CENTER_MARGIN_Y = 110;
export const MARKER_DRAW_SIZE = 132; // 6x6 格，每格 22px

export interface NormalizedSheetSlot {
  slotIndex: number;
  defaultAssetKey: string;
  defaultName: string;
  defaultCategory: DrawingRoleCategory;
  hintLabel: string;
  // 相對於四個四角標記中心構成之標準矩形 [0..1] x [0..1] 的區域
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface SheetLayoutSpec {
  layout: ArucoSheetLayout;
  title: string;
  subtitle: string;
  markerIds: [number, number, number, number]; // TL, TR, BR, BL
  slots: NormalizedSheetSlot[];
}

export const SHEET_LAYOUTS: Record<ArucoSheetLayout, SheetLayoutSpec> = {
  single: {
    layout: 'single',
    title: 'AI Passport 魔法畫紙（單格大畫紙）',
    subtitle: '把主角畫在藍色虛線框裡！四個黑色方塊請保持乾淨不要塗到喔！',
    markerIds: [0, 1, 2, 3],
    slots: [
      {
        slotIndex: 0,
        defaultAssetKey: 'custom_hero_draw',
        defaultName: '手繪主角',
        defaultCategory: 'hero',
        hintLabel: '畫下你的大主角（彩色筆／粗簽字筆效果最棒！）',
        u0: 0.08,
        v0: 0.16,
        u1: 0.92,
        v1: 0.72,
      },
    ],
  },
  quad: {
    layout: 'quad',
    title: 'AI Passport 魔法畫紙（四格創作紙）',
    subtitle: '一張紙一次畫完主角＋怪物＋道具＋特效！沒畫的格子會自動跳過喔！',
    markerIds: [4, 5, 6, 7],
    slots: [
      {
        slotIndex: 0,
        defaultAssetKey: 'draw_hero',
        defaultName: '手繪主角',
        defaultCategory: 'hero',
        hintLabel: '① 主角（Hero）',
        u0: 0.05,
        v0: 0.14,
        u1: 0.47,
        v1: 0.42,
      },
      {
        slotIndex: 1,
        defaultAssetKey: 'draw_enemy',
        defaultName: '手繪怪物',
        defaultCategory: 'enemy',
        hintLabel: '② 怪物／魔王（Enemy）',
        u0: 0.53,
        v0: 0.14,
        u1: 0.95,
        v1: 0.42,
      },
      {
        slotIndex: 2,
        defaultAssetKey: 'draw_item',
        defaultName: '手繪道具',
        defaultCategory: 'item',
        hintLabel: '③ 寶物／道具（Item）',
        u0: 0.05,
        v0: 0.52,
        u1: 0.47,
        v1: 0.80,
      },
      {
        slotIndex: 3,
        defaultAssetKey: 'draw_effect',
        defaultName: '手繪特效',
        defaultCategory: 'effect',
        hintLabel: '④ 特效／背景物（FX）',
        u0: 0.53,
        v0: 0.52,
        u1: 0.95,
        v1: 0.80,
      },
    ],
  },
};

function drawMarkerOnCanvas(
  ctx: CanvasRenderingContext2D,
  markerId: number,
  cx: number,
  cy: number,
  size: number
): void {
  const grid = getMarkerGrid6x6(markerId);
  const cell = size / 6;
  const x0 = cx - size / 2;
  const y0 = cy - size / 2;

  // 標記周圍保留清晰白色靜區（Quiet Zone）
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x0 - cell, y0 - cell, size + cell * 2, size + cell * 2);

  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      ctx.fillStyle = grid[r][c] === 0 ? '#09090b' : '#ffffff';
      ctx.fillRect(
        Math.round(x0 + c * cell),
        Math.round(y0 + r * cell),
        Math.ceil(cell),
        Math.ceil(cell)
      );
    }
  }
}

export function renderArucoSheetToCanvas(
  layout: ArucoSheetLayout,
  targetCanvas?: HTMLCanvasElement
): HTMLCanvasElement {
  const canvas = targetCanvas || document.createElement('canvas');
  canvas.width = SHEET_WIDTH;
  canvas.height = SHEET_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const spec = SHEET_LAYOUTS[layout];

  // 純白 A4 畫紙底
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, SHEET_WIDTH, SHEET_HEIGHT);

  // 4 個 ArUco 定位標記中心座標
  const spanW = SHEET_WIDTH - MARKER_CENTER_MARGIN_X * 2;
  const spanH = SHEET_HEIGHT - MARKER_CENTER_MARGIN_Y * 2;
  const centers: Array<[number, number]> = [
    [MARKER_CENTER_MARGIN_X, MARKER_CENTER_MARGIN_Y],
    [SHEET_WIDTH - MARKER_CENTER_MARGIN_X, MARKER_CENTER_MARGIN_Y],
    [SHEET_WIDTH - MARKER_CENTER_MARGIN_X, SHEET_HEIGHT - MARKER_CENTER_MARGIN_Y],
    [MARKER_CENTER_MARGIN_X, SHEET_HEIGHT - MARKER_CENTER_MARGIN_Y],
  ];

  spec.markerIds.forEach((id, idx) => {
    drawMarkerOnCanvas(ctx, id, centers[idx][0], centers[idx][1], MARKER_DRAW_SIZE);
  });

  // 頂部標題（置於上方兩個 ArUco 標記中間，完全不遮擋畫區）
  ctx.textAlign = 'center';
  ctx.fillStyle = '#1e1b4b';
  ctx.font = 'bold 34px "Microsoft JhengHei", "Noto Sans TC", sans-serif';
  ctx.fillText(spec.title, SHEET_WIDTH / 2, 112);

  ctx.fillStyle = '#64748b';
  ctx.font = 'bold 20px "Microsoft JhengHei", "Noto Sans TC", sans-serif';
  ctx.fillText(spec.subtitle, SHEET_WIDTH / 2, 160);

  // 繪製各個創作畫框（淡天藍虛線，標籤放在框外上方，確保畫框內部 100% 留白給孩子）
  for (const slot of spec.slots) {
    const bx = Math.round(MARKER_CENTER_MARGIN_X + slot.u0 * spanW);
    const by = Math.round(MARKER_CENTER_MARGIN_Y + slot.v0 * spanH);
    const bw = Math.round((slot.u1 - slot.u0) * spanW);
    const bh = Math.round((slot.v1 - slot.v0) * spanH);

    // 框外上方小標籤
    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 24px "Microsoft JhengHei", "Noto Sans TC", sans-serif';
    ctx.fillText(slot.hintLabel, bx, by - 14);

    // 淡天藍虛線框
    ctx.save();
    ctx.strokeStyle = '#bae6fd';
    ctx.lineWidth = 4;
    ctx.setLineDash([14, 10]);
    ctx.strokeRect(bx, by, bw, bh);
    ctx.restore();
  }

  // 底部小提示（置於下方兩個 ArUco 標記中間）
  ctx.textAlign = 'center';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '20px "Microsoft JhengHei", "Noto Sans TC", sans-serif';
  ctx.fillText(
    '小秘訣：用深色筆描黑邊、亮色鉛筆／彩色筆塗滿，拍起來把四個黑方塊一起拍進畫面最準！',
    SHEET_WIDTH / 2,
    SHEET_HEIGHT - 102
  );

  return canvas;
}

export function generateArucoSheetDataUrl(layout: ArucoSheetLayout): string {
  const canvas = renderArucoSheetToCanvas(layout);
  return canvas.toDataURL('image/png');
}

export function printArucoSheet(layout: ArucoSheetLayout): void {
  const dataUrl = generateArucoSheetDataUrl(layout);
  const win = window.open('', '_blank', 'width=840,height=1120');
  if (!win) return;
  const spec = SHEET_LAYOUTS[layout];
  win.document.write(`<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8" />
<title>${spec.title}</title>
<style>
  @page { size: A4 portrait; margin: 6mm; }
  html, body { margin: 0; padding: 0; background: #fff; text-align: center; }
  img { width: 100%; max-width: 196mm; height: auto; display: block; margin: 0 auto; }
</style>
</head>
<body>
  <img src="${dataUrl}" alt="${spec.title}" />
  <script>window.onload = () => { setTimeout(() => window.print(), 200); };<\/script>
</body>
</html>`);
  win.document.close();
}
