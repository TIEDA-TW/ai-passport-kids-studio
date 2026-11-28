import React from 'react';
import {
  Backpack,
  Camera,
  Check,
  Download,
  FileImage,
  Grid2x2,
  Printer,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { triggerHaptic } from '../hooks/usePwaInstall';
import { generateArucoSheetDataUrl, printArucoSheet } from '../services/arucoSheetGenerator';
import {
  fileToImageData,
  processUploadedDrawingImage,
  type ProcessedScanResult,
} from '../services/drawingProcessor';
import { providerSupportsVision } from '../services/llmClient';
import type {
  ArucoSheetLayout,
  DrawingRoleCategory,
  DrawingUseMode,
  LlmConfig,
  ScannedDrawingAsset,
} from '../types/app';

interface MagicDrawingModalProps {
  isOpen: boolean;
  onClose: () => void;
  llmConfig: LlmConfig;
  savedDrawings: ScannedDrawingAsset[];
  onSaveDrawings: (next: ScannedDrawingAsset[]) => void;
}

type DrawingModalTab = 'sheet' | 'scan' | 'gallery';

interface EditableSlotDraft {
  slotIndex: number;
  include: boolean;
  assetKey: string;
  name: string;
  category: DrawingRoleCategory;
  description: string;
  useMode: DrawingUseMode;
  previewDataUrl: string;
  pixelSvg: string;
  inkCoverage: number;
  isEmpty: boolean;
  isDuplicate: boolean;
  hintLabel: string;
}

// 解析 32x32 RLE SVG 佔位網格，比對新掃描格與素材袋已有畫作的交集重疊率 (IoU) 防重複匯入
function extractSvgOccupancyMask(svg: string): Set<number> {
  const mask = new Set<number>();
  for (const m of svg.matchAll(/<rect\s+x="(\d+)"\s+y="(\d+)"\s+width="(\d+)"/g)) {
    const x0 = Number(m[1]);
    const y0 = Number(m[2]);
    const w = Number(m[3]);
    for (let dx = 0; dx < w; dx++) {
      mask.add(y0 * 32 + (x0 + dx));
    }
  }
  return mask;
}

function isDuplicateOfSavedSvg(candidateSvg: string, savedMasks: Set<number>[]): boolean {
  if (savedMasks.length === 0) return false;
  const cand = extractSvgOccupancyMask(candidateSvg);
  if (cand.size < 8) return false;
  for (const existing of savedMasks) {
    if (existing.size < 8) continue;
    let inter = 0;
    cand.forEach((cell) => {
      if (existing.has(cell)) inter++;
    });
    const union = cand.size + existing.size - inter;
    if (union > 0 && inter / union >= 0.85) {
      return true;
    }
  }
  return false;
}

const ROLE_OPTIONS: Array<{ value: DrawingRoleCategory; label: string; emoji: string }> = [
  { value: 'hero', label: '主角', emoji: '🦸' },
  { value: 'enemy', label: '怪物／魔王', emoji: '👾' },
  { value: 'item', label: '道具／寶物', emoji: '💎' },
  { value: 'effect', label: '特效', emoji: '✨' },
  { value: 'background', label: '背景物件', emoji: '🌈' },
];

// 魔法紙上畫作掃描抽屜：提供單格／四格 A4 ArUco 畫紙下載、相機／相簿透視去背與雙模式角色匯入
export const MagicDrawingModal: React.FC<MagicDrawingModalProps> = ({
  isOpen,
  onClose,
  llmConfig,
  savedDrawings,
  onSaveDrawings,
}) => {
  const [activeTab, setActiveTab] = React.useState<DrawingModalTab>('scan');
  const [sheetLayout, setSheetLayout] = React.useState<ArucoSheetLayout>('quad');
  const [sheetPreviewUrl, setSheetPreviewUrl] = React.useState('');

  const [lastImageData, setLastImageData] = React.useState<ImageData | null>(null);
  const [threshold, setThreshold] = React.useState(38);
  const [scanResult, setScanResult] = React.useState<ProcessedScanResult | null>(null);
  const [slotDrafts, setSlotDrafts] = React.useState<EditableSlotDraft[]>([]);
  const [isProcessing, setIsProcessing] = React.useState(false);
  const [scanError, setScanError] = React.useState('');

  // 本機鏡頭拍照狀態
  const [cameraActive, setCameraActive] = React.useState(false);
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const supportsVision = React.useMemo(
    () => providerSupportsVision(llmConfig.provider, llmConfig.model),
    [llmConfig.provider, llmConfig.model]
  );

  const stopCamera = React.useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  React.useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }
    setSheetPreviewUrl(generateArucoSheetDataUrl(sheetLayout));
  }, [isOpen, sheetLayout, stopCamera]);

  // 切換至純文字模型（如 deepseek-chat）時，自動把「AI 臨摹」切回「100% 真跡直匯」
  React.useEffect(() => {
    if (!supportsVision) {
      setSlotDrafts((prev) =>
        prev.map((slot) =>
          slot.useMode === 'ai-imitate' ? { ...slot, useMode: 'trace' } : slot
        )
      );
    }
  }, [supportsVision]);

  React.useEffect(() => () => stopCamera(), [stopCamera]);

  const applyProcessedImage = React.useCallback(
    async (imgData: ImageData, bgThreshold: number) => {
      setIsProcessing(true);
      setScanError('');
      try {
        const res = await processUploadedDrawingImage(imgData, bgThreshold);
        const savedMasks = savedDrawings.map((d) => extractSvgOccupancyMask(d.pixelSvg));
        setScanResult(res);
        setSlotDrafts((prev) =>
          res.slots.map((slot) => {
            const old = prev.find((p) => p.slotIndex === slot.slotIndex);
            const isDup = !slot.isEmpty && isDuplicateOfSavedSvg(slot.pixelSvg, savedMasks);
            return {
              slotIndex: slot.slotIndex,
              include: !slot.isEmpty && !isDup,
              assetKey: old?.assetKey || slot.defaultAssetKey,
              name: old?.name || slot.defaultName,
              category: old?.category || slot.defaultCategory,
              description: old?.description || '',
              useMode: supportsVision ? (old?.useMode || 'ai-imitate') : 'trace',
              previewDataUrl: slot.previewDataUrl,
              pixelSvg: slot.pixelSvg,
              inkCoverage: slot.inkCoverage,
              isEmpty: slot.isEmpty,
              isDuplicate: isDup,
              hintLabel: slot.hintLabel,
            };
          })
        );
      } catch (err) {
        setScanError((err as Error).message || '畫作影像解析失敗，請重試');
      } finally {
        setIsProcessing(false);
      }
    },
    [supportsVision, savedDrawings]
  );

  // 調整去背靈敏度滑桿時即時重算目前影像
  React.useEffect(() => {
    if (!lastImageData) return;
    const t = setTimeout(() => {
      void applyProcessedImage(lastImageData, threshold);
    }, 120);
    return () => clearTimeout(t);
  }, [threshold, lastImageData, applyProcessedImage]);

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    stopCamera();
    try {
      const imgData = await fileToImageData(file);
      setLastImageData(imgData);
      await applyProcessedImage(imgData, threshold);
    } catch (err) {
      setScanError((err as Error).message);
    }
  };

  const handleStartCamera = async () => {
    setScanError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError('此裝置或瀏覽器不支援即時相機預覽，請改用「選擇照片／拍照上傳」按鈕');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 1600 } },
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      setScanError('無法開啟相機權限，請改用「選擇照片／拍照上傳」挑選圖片');
    }
  };

  const handleCapturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    stopCamera();
    setLastImageData(imgData);
    void applyProcessedImage(imgData, threshold);
  };

  const handleDownloadSheetPng = () => {
    const url = sheetPreviewUrl || generateArucoSheetDataUrl(sheetLayout);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      sheetLayout === 'quad'
        ? 'AI_Passport_四格創作畫紙_ArUco.png'
        : 'AI_Passport_單格大畫紙_ArUco.png';
    a.click();
  };

  const handleConfirmImport = () => {
    const selectedSlots = slotDrafts.filter((s) => s.include && !s.isEmpty);
    if (selectedSlots.length === 0) {
      setScanError('請至少勾選 1 個有畫作的格子再匯入喔！');
      return;
    }

    const now = Date.now();
    const existingKeys = new Set(savedDrawings.map((d) => d.assetKey));
    const newlyImported: ScannedDrawingAsset[] = selectedSlots.map((slot, idx) => {
      const cleanBase = (slot.assetKey || `draw_${slot.category}`)
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, '_')
        .replace(/^_+|_+$/g, '') || `draw_${slot.category}`;
      let uniqueKey = cleanBase;
      if (existingKeys.has(uniqueKey)) {
        uniqueKey = `${cleanBase}_${String(now % 10000)}`;
      }
      existingKeys.add(uniqueKey);

      return {
        id: `draw_${now}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        assetKey: uniqueKey,
        name: slot.name.trim() || `手繪角色 ${idx + 1}`,
        category: slot.category,
        description: slot.description.trim(),
        useMode: slot.useMode,
        previewDataUrl: slot.previewDataUrl,
        pixelSvg: slot.pixelSvg,
        selected: true,
        createdAt: now + idx,
      };
    });

    onSaveDrawings([...newlyImported, ...savedDrawings]);
    triggerHaptic(20);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up pb-safe flex max-h-[92dvh] w-full max-w-3xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-center pt-2.5 sm:hidden">
          <div className="h-1.5 w-10 rounded-full bg-slate-300" />
        </div>

        {/* 標題列 */}
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
          <div>
            <h2 className="flex items-center gap-2 text-base font-black text-slate-900 sm:text-lg">
              <span>🖍️ 魔法紙上畫作掃描</span>
              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-extrabold text-indigo-700">
                {supportsVision ? `👁️ ${llmConfig.model} 支援 AI 臨摹` : '🖍️ 純文字模型：真跡直匯就緒'}
              </span>
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              在紙上用彩色筆畫出主角與怪物，拍下來立刻變成掌機遊戲素材！
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-600 hover:bg-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* 3 分段切換 */}
        <div className="shrink-0 border-b border-slate-100 bg-slate-50/80 px-5 py-2.5">
          <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-200/70 p-1">
            <button
              type="button"
              data-testid="drawing-tab-sheet"
              onClick={() => setActiveTab('sheet')}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
                activeTab === 'sheet' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Printer className="h-3.5 w-3.5" />
              <span>1. 下載 A4 畫紙</span>
            </button>
            <button
              type="button"
              data-testid="drawing-tab-scan"
              onClick={() => setActiveTab('scan')}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
                activeTab === 'scan' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Camera className="h-3.5 w-3.5" />
              <span>2. 掃描／匯入畫作</span>
            </button>
            <button
              type="button"
              data-testid="drawing-tab-gallery"
              onClick={() => setActiveTab('gallery')}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-black transition ${
                activeTab === 'gallery' ? 'bg-white text-indigo-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              <Backpack className="h-3.5 w-3.5" />
              <span>3. 素材袋 ({savedDrawings.length})</span>
            </button>
          </div>
        </div>

        {/* 內容區 */}
        <div className="app-scroll flex-1 space-y-4 p-5">
          {activeTab === 'sheet' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="sheet-layout-single"
                  onClick={() => setSheetLayout('single')}
                  className={`flex items-center gap-2.5 rounded-2xl border p-3 text-left transition ${
                    sheetLayout === 'single'
                      ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-200'
                      : 'border-slate-200 bg-white hover:border-indigo-200'
                  }`}
                >
                  <Square className="h-5 w-5 shrink-0 text-indigo-600" />
                  <div>
                    <div className="text-xs font-black text-slate-900">單格大畫紙 (ArUco 0~3)</div>
                    <div className="text-[11px] text-slate-500">整張超大畫框，適合畫精細主角或大魔王</div>
                  </div>
                </button>
                <button
                  type="button"
                  data-testid="sheet-layout-quad"
                  onClick={() => setSheetLayout('quad')}
                  className={`flex items-center gap-2.5 rounded-2xl border p-3 text-left transition ${
                    sheetLayout === 'quad'
                      ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-200'
                      : 'border-slate-200 bg-white hover:border-indigo-200'
                  }`}
                >
                  <Grid2x2 className="h-5 w-5 shrink-0 text-pink-600" />
                  <div>
                    <div className="text-xs font-black text-slate-900">四格創作紙 (ArUco 4~7)</div>
                    <div className="text-[11px] text-slate-500">一張紙一次畫完主角＋怪物＋道具＋特效</div>
                  </div>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  data-testid="download-aruco-sheet-btn"
                  onClick={handleDownloadSheetPng}
                  className="flex min-h-11 items-center gap-2 rounded-2xl bg-emerald-600 px-4 py-2 text-xs font-black text-white shadow-sm hover:bg-emerald-500"
                >
                  <Download className="h-4 w-4" />
                  <span>下載高解析 A4 畫紙 PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() => printArucoSheet(sheetLayout)}
                  className="flex min-h-11 items-center gap-2 rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-2 text-xs font-black text-indigo-700 hover:bg-indigo-100"
                >
                  <Printer className="h-4 w-4" />
                  <span>直接列印 A4 畫紙</span>
                </button>
              </div>

              {sheetPreviewUrl && (
                <div className="flex justify-center rounded-2xl border border-slate-200 bg-slate-100 p-3">
                  <img
                    src={sheetPreviewUrl}
                    alt="ArUco 魔法畫紙預覽"
                    className="max-h-[420px] rounded-xl border border-slate-300 bg-white shadow-md"
                  />
                </div>
              )}
            </div>
          )}

          {activeTab === 'scan' && (
            <div className="space-y-4">
              {/* 上傳與相機控制列 */}
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleStartCamera()}
                  className="flex min-h-11 items-center gap-2 rounded-2xl bg-indigo-600 px-4 py-2 text-xs font-black text-white shadow-sm hover:bg-indigo-500"
                >
                  <Camera className="h-4 w-4" />
                  <span>開啟相機拍攝畫紙</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex min-h-11 items-center gap-2 rounded-2xl border border-indigo-300 bg-indigo-50 px-4 py-2 text-xs font-black text-indigo-800 hover:bg-indigo-100"
                >
                  <Upload className="h-4 w-4" />
                  <span>從相簿選照片／系統拍照</span>
                </button>
                <input
                  ref={fileInputRef}
                  data-testid="drawing-file-input"
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleFilePicked(e)}
                  className="hidden"
                />
              </div>

              {/* 即時相機取景器 */}
              {cameraActive && (
                <div className="space-y-2.5 rounded-2xl border-2 border-indigo-400 bg-slate-950 p-3 text-center">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="mx-auto max-h-72 rounded-xl bg-black"
                  />
                  <div className="flex justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleCapturePhoto}
                      className="rounded-xl bg-emerald-500 px-5 py-2 text-xs font-black text-white shadow-md hover:bg-emerald-400"
                    >
                      📸 拍下並自動辨識畫框
                    </button>
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="rounded-xl bg-slate-700 px-4 py-2 text-xs font-bold text-white"
                    >
                      取消
                    </button>
                  </div>
                </div>
              )}

              {scanError && (
                <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-bold text-rose-700">
                  {scanError}
                </div>
              )}

              {isProcessing && (
                <div className="rounded-2xl border border-indigo-200 bg-indigo-50 px-4 py-3 text-xs font-bold text-indigo-700">
                  ✨ 正在偵測 ArUco 四角標記、校正透視並去除紙張底色...
                </div>
              )}

              {scanResult && (
                <div className="space-y-3">
                  {/* 偵測狀態 + 去背靈敏度滑桿 */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-4 py-2.5">
                    <div data-testid="aruco-detection-badge" className="text-xs font-black">
                      {scanResult.detected ? (
                        <span className="text-emerald-700">
                          ✅ 已精準辨識「{scanResult.layout === 'quad' ? '四格創作紙' : '單格大畫紙'}」（命中{' '}
                          {scanResult.matchedIds.length}/4 個 ArUco 定位標記）
                        </span>
                      ) : (
                        <span className="text-amber-700">
                          🪄 未偵測到完整四角 ArUco 標記，已自動啟動「智慧置中去背」
                        </span>
                      )}
                    </div>
                    <label className="flex items-center gap-2 text-[11px] font-bold text-slate-600">
                      <span>去背靈敏度：{threshold}</span>
                      <input
                        type="range"
                        min={16}
                        max={75}
                        value={threshold}
                        onChange={(e) => setThreshold(Number(e.target.value))}
                        className="h-1.5 w-28 accent-indigo-600"
                      />
                    </label>
                  </div>

                  {/* 各槽位辨識結果與角色標記表單 */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {slotDrafts.map((slot) => (
                      <div
                        key={slot.slotIndex}
                        data-testid={`scanned-slot-${slot.slotIndex}`}
                        className={`rounded-2xl border p-3 transition ${
                          slot.isEmpty
                            ? 'border-slate-200 bg-slate-50/70 opacity-65'
                            : slot.include
                              ? 'border-indigo-300 bg-white shadow-xs'
                              : 'border-slate-200 bg-white/80'
                        }`}
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5 text-xs font-black text-slate-800">
                            <span>{slot.hintLabel}</span>
                            {slot.isDuplicate && (
                              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-800">
                                ✓ 素材袋已有
                              </span>
                            )}
                          </span>
                          {slot.isEmpty ? (
                            <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                              空白格（自動略過）
                            </span>
                          ) : (
                            <label className="flex cursor-pointer items-center gap-1 text-xs font-black text-indigo-700">
                              <input
                                type="checkbox"
                                checked={slot.include}
                                onChange={(e) =>
                                  setSlotDrafts((prev) =>
                                    prev.map((p) =>
                                      p.slotIndex === slot.slotIndex ? { ...p, include: e.target.checked } : p
                                    )
                                  )
                                }
                              />
                              <span>匯入此格</span>
                            </label>
                          )}
                        </div>

                        {!slot.isEmpty && (
                          <div className="space-y-2.5">
                            {/* 原畫去背 vs 32x32 掌機實機並排預覽 */}
                            <div className="grid grid-cols-2 gap-2">
                              <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-[linear-gradient(45deg,#f1f5f9_25%,transparent_25%,transparent_75%,#f1f5f9_75%),linear-gradient(45deg,#f1f5f9_25%,#ffffff_25%,#ffffff_75%,#f1f5f9_75%)] bg-[length:12px_12px] bg-[position:0_0,6px_6px] p-1.5">
                                {slot.previewDataUrl ? (
                                  <img
                                    src={slot.previewDataUrl}
                                    alt={slot.name}
                                    className="h-20 w-20 object-contain"
                                  />
                                ) : (
                                  <FileImage className="h-16 w-16 text-slate-400" />
                                )}
                                <span className="mt-1 text-[10px] font-bold text-slate-500">
                                  去背原畫
                                </span>
                              </div>
                              <div className="flex flex-col items-center justify-center rounded-xl border border-slate-700 bg-slate-900 p-1.5">
                                <img
                                  src={`data:image/svg+xml;utf8,${encodeURIComponent(slot.pixelSvg)}`}
                                  alt={`${slot.name} 掌機像素預覽`}
                                  className="passport-pixelated h-20 w-20 object-contain"
                                />
                                <span className="mt-1 text-[10px] font-bold text-emerald-300">
                                  32×32 掌機真跡
                                </span>
                              </div>
                            </div>

                            {/* 基本資料標記 */}
                            <div className="grid grid-cols-2 gap-1.5">
                              <input
                                value={slot.name}
                                onChange={(e) =>
                                  setSlotDrafts((prev) =>
                                    prev.map((p) =>
                                      p.slotIndex === slot.slotIndex ? { ...p, name: e.target.value } : p
                                    )
                                  )
                                }
                                placeholder="角色名稱（如：奶油小金魚）"
                                className="rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-bold"
                              />
                              <select
                                value={slot.category}
                                onChange={(e) =>
                                  setSlotDrafts((prev) =>
                                    prev.map((p) =>
                                      p.slotIndex === slot.slotIndex
                                        ? { ...p, category: e.target.value as DrawingRoleCategory }
                                        : p
                                    )
                                  )
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-bold"
                              >
                                {ROLE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.emoji} {opt.label}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <input
                              value={slot.description}
                              onChange={(e) =>
                                setSlotDrafts((prev) =>
                                  prev.map((p) =>
                                    p.slotIndex === slot.slotIndex
                                      ? { ...p, description: e.target.value }
                                      : p
                                  )
                                )
                              }
                              placeholder="補充說明（如：戴橘色皇冠、會吐泡泡攻擊）"
                              className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs"
                            />

                            {/* 雙模式切換：100% 真跡 vs AI 臨摹重繪 */}
                            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setSlotDrafts((prev) =>
                                    prev.map((p) =>
                                      p.slotIndex === slot.slotIndex ? { ...p, useMode: 'trace' } : p
                                    )
                                  )
                                }
                                className={`rounded-lg py-1 text-[11px] font-black transition ${
                                  slot.useMode === 'trace'
                                    ? 'bg-emerald-600 text-white shadow-2xs'
                                    : 'text-slate-600'
                                }`}
                              >
                                🖍️ 100% 真跡直匯
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSlotDrafts((prev) =>
                                    prev.map((p) =>
                                      p.slotIndex === slot.slotIndex
                                        ? { ...p, useMode: 'ai-imitate' }
                                        : p
                                    )
                                  )
                                }
                                className={`rounded-lg py-1 text-[11px] font-black transition ${
                                  slot.useMode === 'ai-imitate'
                                    ? 'bg-indigo-600 text-white shadow-2xs'
                                    : 'text-slate-600'
                                }`}
                              >
                                ✨ AI 臨摹 85~100%
                              </button>
                            </div>
                            {slot.useMode === 'ai-imitate' && !supportsVision && (
                              <p className="text-[10px] font-bold text-amber-700">
                                ⚠️ 目前模型（{llmConfig.model}）為純文字，將自動改用「真跡直匯」；若要看圖臨摹請於設定選 Gemini 或 deepseek-flash。
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    data-testid="confirm-import-drawings-btn"
                    onClick={handleConfirmImport}
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-indigo-600 to-pink-500 px-5 py-2.5 text-sm font-black text-white shadow-lg hover:brightness-110 active:scale-99"
                  >
                    <Check className="h-4 w-4" />
                    <span>
                      ✨ 匯入選中畫作 ({slotDrafts.filter((s) => s.include && !s.isEmpty).length} 個) 並附帶給 AI 創作
                    </span>
                  </button>
                </div>
              )}

              {!scanResult && !cameraActive && (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
                  <Sparkles className="mx-auto mb-2 h-8 w-8 text-indigo-400" />
                  尚未選擇畫作照片！先到「1. 下載 A4 畫紙」印出畫紙，或直接用白紙畫完拍一張上傳試試吧！
                </div>
              )}
            </div>
          )}

          {activeTab === 'gallery' && (
            <div className="space-y-3">
              {savedDrawings.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 p-8 text-center text-xs text-slate-500">
                  目前素材袋裡還沒有手繪畫作，到「2. 掃描／匯入畫作」掃描一張吧！
                </div>
              ) : (
                <>
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span className="font-bold">勾選「使用中」的畫作會在下次 AI 創作／修改時自動帶入</span>
                    <button
                      type="button"
                      onClick={() => onSaveDrawings([])}
                      className="flex items-center gap-1 font-bold text-rose-600 hover:underline"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      全部清空
                    </button>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {savedDrawings.map((item) => {
                      const roleInfo = ROLE_OPTIONS.find((r) => r.value === item.category) || ROLE_OPTIONS[0];
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center gap-3 rounded-2xl border p-2.5 ${
                            item.selected ? 'border-indigo-400 bg-indigo-50/40' : 'border-slate-200 bg-white'
                          }`}
                        >
                          <img
                            src={`data:image/svg+xml;utf8,${encodeURIComponent(item.pixelSvg)}`}
                            alt={item.name}
                            className="passport-pixelated h-14 w-14 shrink-0 rounded-xl border border-slate-700 bg-slate-900 p-1 object-contain"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-black text-slate-900">{item.name}</span>
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-600">
                                {roleInfo.emoji} {roleInfo.label}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                              key: {item.assetKey}
                            </div>
                            <div className="mt-1.5 flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  onSaveDrawings(
                                    savedDrawings.map((d) =>
                                      d.id === item.id ? { ...d, selected: !d.selected } : d
                                    )
                                  )
                                }
                                className={`rounded-lg px-2 py-0.5 text-[10px] font-black ${
                                  item.selected
                                    ? 'bg-indigo-600 text-white'
                                    : 'border border-slate-300 bg-white text-slate-600'
                                }`}
                              >
                                {item.selected ? '✓ 創作使用中' : '點此啟用'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onSaveDrawings(
                                    savedDrawings.map((d) =>
                                      d.id === item.id
                                        ? {
                                            ...d,
                                            useMode: d.useMode === 'trace' ? 'ai-imitate' : 'trace',
                                          }
                                        : d
                                    )
                                  )
                                }
                                className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-bold text-slate-700"
                              >
                                {item.useMode === 'trace' ? '🖍️ 真跡' : '✨ AI 臨摹'}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onSaveDrawings(savedDrawings.filter((d) => d.id !== item.id))
                                }
                                className="ml-auto rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                                title="刪除"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
