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
import { Sheet } from '../ui-next/ds/Dialog';
import { SelectInput, inputClass } from '../ui-next/ds/Field';
import { GameButton, IconButton } from '../ui-next/ds/GameButton';
import { NoticeBox } from '../ui-next/ds/Surface';
import { t, useLocale } from '../ui-next/i18n/locale';
import { localizeDefaultName, localizeDrawingError, localizeSlotHint } from '../ui-next/i18n/serviceMessages';
import type { StringKey } from '../ui-next/i18n/strings';
import { cx } from '../ui-next/tokens';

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

// 角色類別：名稱沿用 ui-next 的 role.* 字串
const ROLE_OPTIONS: Array<{ value: DrawingRoleCategory; key: StringKey; emoji: string }> = [
  { value: 'hero', key: 'role.hero', emoji: '🦸' },
  { value: 'enemy', key: 'role.enemy', emoji: '👾' },
  { value: 'item', key: 'role.item', emoji: '💎' },
  { value: 'effect', key: 'role.effect', emoji: '✨' },
  { value: 'background', key: 'role.background', emoji: '🌈' },
];

const TAB_ICONS = { sheet: Printer, scan: Camera, gallery: Backpack } as const;

// 魔法紙上畫作掃描：三步驟（下載畫紙 → 拍照掃描 → 畫作袋）；單格／四格 A4 ArUco 畫紙、相機／相簿透視去背與雙模式匯入
export const MagicDrawingModal: React.FC<MagicDrawingModalProps> = ({
  isOpen,
  onClose,
  llmConfig,
  savedDrawings,
  onSaveDrawings,
}) => {
  const [locale] = useLocale();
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
              name: old?.name || localizeDefaultName(slot.defaultName),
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
        setScanError(localizeDrawingError((err as Error).message, locale));
      } finally {
        setIsProcessing(false);
      }
    },
    [supportsVision, savedDrawings, locale]
  );

  // 調整去背靈敏度滑桿時即時重算目前影像
  React.useEffect(() => {
    if (!lastImageData) return;
    const timer = setTimeout(() => {
      void applyProcessedImage(lastImageData, threshold);
    }, 120);
    return () => clearTimeout(timer);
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
      setScanError(localizeDrawingError((err as Error).message, locale));
    }
  };

  const handleStartCamera = async () => {
    setScanError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanError(t('draw.errNoCam'));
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
      setScanError(t('draw.errCamDenied'));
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
      setScanError(t('draw.errPick'));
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
        name: slot.name.trim() || t('draw.defNameN', { n: idx + 1 }),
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

  const patchSlot = (slotIndex: number, patch: Partial<EditableSlotDraft>) =>
    setSlotDrafts((prev) => prev.map((p) => (p.slotIndex === slotIndex ? { ...p, ...patch } : p)));
  const includedCount = slotDrafts.filter((s) => s.include && !s.isEmpty).length;
  const tabs: Array<{ id: DrawingModalTab; n: number; label: string; testId: string }> = [
    { id: 'sheet', n: 1, label: t('draw.tab1'), testId: 'drawing-tab-sheet' },
    { id: 'scan', n: 2, label: t('draw.tab2'), testId: 'drawing-tab-scan' },
    { id: 'gallery', n: 3, label: t('draw.tab3', { n: savedDrawings.length }), testId: 'drawing-tab-gallery' },
  ];

  const layoutCard = (value: ArucoSheetLayout, testId: string, icon: React.ReactNode, title: string, desc: string) => (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={sheetLayout === value}
      onClick={() => setSheetLayout(value)}
      className={cx(
        'nx-flat flex min-h-20 items-start gap-3 rounded-2xl border-2 p-3 text-left',
        sheetLayout === value ? 'border-nx-purple bg-nx-tint' : 'border-nx-edge bg-white'
      )}
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-nx-violet text-nx-purple">{icon}</span>
      <span>
        <span className="block text-base font-black text-nx-ink">{title}</span>
        <span className="block text-sm font-bold leading-snug text-nx-muted">{desc}</span>
      </span>
    </button>
  );

  return (
    <div className="nx-root" style={{ display: 'contents' }}>
      <Sheet open={isOpen} title={t('draw.title')} onClose={onClose} wide>
        {/* 三步驟切換 */}
        <div role="tablist" aria-label={t('draw.tabsLabel')} className="grid shrink-0 grid-cols-3 gap-1 rounded-3xl bg-nx-panel p-1.5">
          {tabs.map((tab) => {
            const Icon = TAB_ICONS[tab.id];
            const on = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={on}
                data-testid={tab.testId}
                onClick={() => setActiveTab(tab.id)}
                className={cx(
                  'nx-flat flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-[20px] px-1 py-1 text-[15px] font-black leading-tight sm:flex-row sm:gap-2',
                  on ? 'bg-nx-purple text-white shadow-nx-soft' : 'bg-transparent text-nx-ink'
                )}
              >
                <Icon size={20} strokeWidth={2.5} aria-hidden="true" />
                <span className="text-center">
                  {tab.n}. {tab.label}
                </span>
              </button>
            );
          })}
        </div>

        {activeTab === 'sheet' && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {layoutCard('single', 'sheet-layout-single', <Square size={24} strokeWidth={2.5} aria-hidden="true" />, t('draw.layoutSingle'), t('draw.layoutSingleDesc'))}
              {layoutCard('quad', 'sheet-layout-quad', <Grid2x2 size={24} strokeWidth={2.5} aria-hidden="true" />, t('draw.layoutQuad'), t('draw.layoutQuadDesc'))}
            </div>

            <div className="flex flex-wrap gap-2.5">
              <GameButton
                tone="purple"
                size="md"
                className="flex-1"
                data-testid="download-aruco-sheet-btn"
                onClick={handleDownloadSheetPng}
              >
                <Download size={22} strokeWidth={2.5} aria-hidden="true" />
                {t('draw.dlPng')}
              </GameButton>
              <GameButton tone="white" size="md" className="flex-1" onClick={() => printArucoSheet(sheetLayout)}>
                <Printer size={22} strokeWidth={2.5} className="text-nx-purple" aria-hidden="true" />
                {t('draw.print')}
              </GameButton>
            </div>

            {sheetPreviewUrl && (
              <div className="flex justify-center rounded-2xl border-2 border-nx-edge bg-nx-tint p-3">
                <img
                  src={sheetPreviewUrl}
                  alt={t('draw.previewAlt')}
                  className="max-h-[420px] max-w-full rounded-xl border-2 border-nx-edge bg-white object-contain"
                />
              </div>
            )}
          </div>
        )}

        {activeTab === 'scan' && (
          <div className="flex flex-col gap-3">
            {/* 上傳與相機控制列（主要動作放最上面） */}
            <div className="flex flex-wrap gap-2.5">
              <GameButton tone="grad" size="md" className="flex-1" onClick={() => void handleStartCamera()}>
                <Camera size={22} strokeWidth={2.5} aria-hidden="true" />
                {t('draw.camera')}
              </GameButton>
              <GameButton tone="white" size="md" className="flex-1" onClick={() => fileInputRef.current?.click()}>
                <Upload size={22} strokeWidth={2.5} className="text-nx-blue" aria-hidden="true" />
                {t('draw.photo')}
              </GameButton>
              <input
                ref={fileInputRef}
                data-testid="drawing-file-input"
                type="file"
                accept="image/*"
                onChange={(e) => void handleFilePicked(e)}
                className="hidden"
              />
            </div>

            <p className="text-[15px] font-bold leading-snug text-nx-muted">
              {supportsVision ? t('draw.visionOn', { model: llmConfig.model }) : t('draw.visionOff')}
            </p>

            {/* 即時相機取景器 */}
            {cameraActive && (
              <div className="space-y-2.5 rounded-2xl border-2 border-nx-purple bg-nx-screen p-3 text-center">
                <video ref={videoRef} playsInline muted className="mx-auto max-h-72 max-w-full rounded-xl bg-black" />
                <div className="flex justify-center gap-2">
                  <GameButton tone="grad" size="md" onClick={handleCapturePhoto}>
                    <Camera size={22} strokeWidth={2.5} aria-hidden="true" />
                    {t('draw.capture')}
                  </GameButton>
                  <GameButton tone="white" size="md" onClick={stopCamera}>
                    {t('draw.cancel')}
                  </GameButton>
                </div>
              </div>
            )}

            {scanError && <NoticeBox tone="error">{scanError}</NoticeBox>}

            {isProcessing && (
              <NoticeBox tone="info" icon={<Sparkles size={22} className="shrink-0 text-nx-purple" aria-hidden="true" />}>
                {t('draw.processing')}
              </NoticeBox>
            )}

            {scanResult && (
              <div className="flex flex-col gap-3">
                {/* 偵測狀態 + 去背靈敏度滑桿 */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-nx-edge bg-nx-tint px-3.5 py-2.5">
                  <div data-testid="aruco-detection-badge" className="text-[15px] font-black leading-snug">
                    {scanResult.detected ? (
                      <span className="text-nx-green">
                        {t(scanResult.layout === 'quad' ? 'draw.detQuad' : 'draw.detSingle', { n: scanResult.matchedIds.length })}
                      </span>
                    ) : (
                      <span className="text-nx-ink">{t('draw.detNone')}</span>
                    )}
                  </div>
                  <label className="flex min-h-12 items-center gap-2 text-[15px] font-bold text-nx-ink">
                    <span>{t('draw.sens', { n: threshold })}</span>
                    <input
                      type="range"
                      min={16}
                      max={75}
                      value={threshold}
                      onChange={(e) => setThreshold(Number(e.target.value))}
                      className="h-6 w-28 accent-nx-purple"
                    />
                  </label>
                </div>

                {/* 各槽位辨識結果與角色標記表單 */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {slotDrafts.map((slot) => (
                    <div
                      key={slot.slotIndex}
                      data-testid={`scanned-slot-${slot.slotIndex}`}
                      className={cx(
                        'rounded-[20px] border-2 p-3',
                        slot.isEmpty
                          ? 'border-nx-edge bg-nx-tint opacity-70'
                          : slot.include
                            ? 'border-nx-purple bg-white'
                            : 'border-nx-edge bg-white'
                      )}
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="flex flex-wrap items-center gap-1.5 text-base font-black text-nx-ink">
                          <span>{localizeSlotHint(slot.hintLabel)}</span>
                          {slot.isDuplicate && (
                            <span className="rounded-full bg-nx-yellow px-2.5 py-0.5 text-sm font-black text-nx-ink">
                              <Check size={14} strokeWidth={3} className="mr-0.5 inline" aria-hidden="true" />
                              {t('draw.dup')}
                            </span>
                          )}
                        </span>
                        {slot.isEmpty ? (
                          <span className="rounded-full bg-nx-panel px-2.5 py-1 text-sm font-bold text-nx-muted">
                            {t('draw.slotEmpty')}
                          </span>
                        ) : (
                          <label className="flex min-h-12 cursor-pointer items-center gap-2 rounded-full bg-nx-violet px-3 text-[15px] font-black text-nx-purple-deep">
                            <input
                              type="checkbox"
                              checked={slot.include}
                              onChange={(e) => patchSlot(slot.slotIndex, { include: e.target.checked })}
                              className="h-6 w-6 accent-nx-purple"
                            />
                            <span>{t('draw.include')}</span>
                          </label>
                        )}
                      </div>

                      {!slot.isEmpty && (
                        <div className="space-y-2.5">
                          {/* 原畫去背 vs 32x32 掌機實機並排預覽 */}
                          <div className="grid grid-cols-2 gap-2">
                            <div className="nx-checker flex flex-col items-center rounded-xl border-2 border-nx-edge p-1.5">
                              {slot.previewDataUrl ? (
                                <img src={slot.previewDataUrl} alt={slot.name} className="h-20 w-20 object-contain" />
                              ) : (
                                <FileImage className="h-16 w-16 text-nx-muted" />
                              )}
                              <span className="mt-1 text-sm font-bold text-nx-ink">{t('draw.origLabel')}</span>
                            </div>
                            <div className="flex flex-col items-center justify-center rounded-xl border-2 border-nx-edge bg-nx-screen p-1.5">
                              <img
                                src={`data:image/svg+xml;utf8,${encodeURIComponent(slot.pixelSvg)}`}
                                alt={t('draw.pixelAlt', { name: slot.name })}
                                className="passport-pixelated h-20 w-20 object-contain"
                              />
                              <span className="mt-1 text-sm font-bold text-nx-mint">{t('draw.pixelLabel')}</span>
                            </div>
                          </div>

                          {/* 基本資料標記 */}
                          <input
                            aria-label={t('draw.nameLabel')}
                            value={slot.name}
                            onChange={(e) => patchSlot(slot.slotIndex, { name: e.target.value })}
                            placeholder={t('draw.namePh')}
                            className={inputClass}
                          />
                          <SelectInput
                            aria-label={t('draw.catLabel')}
                            value={slot.category}
                            onChange={(e) => patchSlot(slot.slotIndex, { category: e.target.value as DrawingRoleCategory })}
                          >
                            {ROLE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.emoji} {t(opt.key)}
                              </option>
                            ))}
                          </SelectInput>
                          <input
                            aria-label={t('draw.descLabel')}
                            value={slot.description}
                            onChange={(e) => patchSlot(slot.slotIndex, { description: e.target.value })}
                            placeholder={t('draw.descPh')}
                            className={inputClass}
                          />

                          {/* 雙模式切換：100% 真跡 vs AI 臨摹重繪 */}
                          <div role="radiogroup" aria-label={t('draw.modeLabel')} className="grid grid-cols-2 gap-1 rounded-full bg-nx-panel p-1">
                            {(
                              [
                                ['trace', 'draw.modeTrace'],
                                ['ai-imitate', 'draw.modeAi'],
                              ] as const
                            ).map(([mode, key]) => (
                              <button
                                key={mode}
                                type="button"
                                role="radio"
                                aria-checked={slot.useMode === mode}
                                onClick={() => patchSlot(slot.slotIndex, { useMode: mode })}
                                className={cx(
                                  'nx-flat min-h-12 rounded-full px-1 text-[15px] font-black',
                                  slot.useMode === mode ? 'bg-nx-purple text-white shadow-nx-soft' : 'bg-transparent text-nx-ink'
                                )}
                              >
                                {t(key)}
                              </button>
                            ))}
                          </div>
                          {slot.useMode === 'trace' && (
                            <p className="text-sm font-bold leading-snug text-nx-muted">{t('draw.traceNote')}</p>
                          )}
                          {slot.useMode === 'ai-imitate' && supportsVision && (
                            <p className="text-sm font-bold leading-snug text-nx-purple-deep">
                              {t('draw.aiNote', { provider: llmConfig.provider })}
                            </p>
                          )}
                          {slot.useMode === 'ai-imitate' && !supportsVision && (
                            <p className="text-sm font-bold leading-snug text-nx-ember">
                              {t('draw.aiNoVision', { model: llmConfig.model })}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* 匯入按鈕固定在底部：卡片再多也看得到 */}
                <div className="sticky bottom-0 z-10 -mx-4 border-t-2 border-nx-edge bg-white px-4 py-3">
                  <GameButton
                    tone="grad"
                    size="lg"
                    fullWidth
                    data-testid="confirm-import-drawings-btn"
                    onClick={handleConfirmImport}
                  >
                    <Check size={22} strokeWidth={3} aria-hidden="true" />
                    {t('draw.import', { n: includedCount })}
                  </GameButton>
                </div>
              </div>
            )}

            {!scanResult && !cameraActive && (
              <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-nx-edge bg-nx-tint p-5 text-center">
                <Sparkles size={36} className="text-nx-purple" aria-hidden="true" />
                <p className="text-base font-bold leading-relaxed text-nx-ink">{t('draw.emptyHint')}</p>
                <GameButton tone="white" size="sm" onClick={() => setActiveTab('sheet')}>
                  <Printer size={18} strokeWidth={2.5} className="text-nx-purple" aria-hidden="true" />
                  {t('draw.goSheet')}
                </GameButton>
              </div>
            )}
          </div>
        )}

        {activeTab === 'gallery' && (
          <div className="flex flex-col gap-3">
            {savedDrawings.length === 0 ? (
              <div className="rounded-2xl border-2 border-dashed border-nx-edge bg-nx-tint p-6 text-center text-base font-bold text-nx-muted">
                {t('draw.galEmpty')}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="min-w-0 flex-1 text-[15px] font-bold leading-snug text-nx-muted">{t('draw.galHint')}</span>
                  <GameButton tone="white" size="sm" raised={false} onClick={() => onSaveDrawings([])}>
                    <RotateCcw size={18} strokeWidth={2.5} className="text-nx-rose" aria-hidden="true" />
                    {t('draw.clear')}
                  </GameButton>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {savedDrawings.map((item) => {
                    const roleInfo = ROLE_OPTIONS.find((r) => r.value === item.category) || ROLE_OPTIONS[0];
                    return (
                      <div
                        key={item.id}
                        className={cx(
                          'flex items-start gap-3 rounded-[20px] border-2 p-2.5',
                          item.selected ? 'border-nx-purple bg-nx-tint' : 'border-nx-edge bg-white'
                        )}
                      >
                        <img
                          src={`data:image/svg+xml;utf8,${encodeURIComponent(item.pixelSvg)}`}
                          alt={item.name}
                          className="passport-pixelated h-16 w-16 shrink-0 rounded-xl border-2 border-nx-edge bg-nx-screen p-1 object-contain"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate text-base font-black text-nx-ink">{item.name}</span>
                            <span className="rounded-full bg-nx-violet px-2 py-0.5 text-sm font-black text-nx-purple-deep">
                              {roleInfo.emoji} {t(roleInfo.key)}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate font-mono text-sm text-nx-muted">key: {item.assetKey}</div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <GameButton
                              tone={item.selected ? 'purple' : 'white'}
                              size="sm"
                              raised={false}
                              aria-pressed={item.selected}
                              onClick={() =>
                                onSaveDrawings(
                                  savedDrawings.map((d) => (d.id === item.id ? { ...d, selected: !d.selected } : d))
                                )
                              }
                            >
                              {item.selected ? (
                                <>
                                  <Check size={18} strokeWidth={3} aria-hidden="true" />
                                  {t('draw.useOn')}
                                </>
                              ) : (
                                t('draw.useOff')
                              )}
                            </GameButton>
                            <GameButton
                              tone="white"
                              size="sm"
                              raised={false}
                              onClick={() =>
                                onSaveDrawings(
                                  savedDrawings.map((d) =>
                                    d.id === item.id
                                      ? { ...d, useMode: d.useMode === 'trace' ? 'ai-imitate' : 'trace' }
                                      : d
                                  )
                                )
                              }
                            >
                              {item.useMode === 'trace' ? t('draw.modeTraceShort') : t('draw.modeAiShort')}
                            </GameButton>
                            <IconButton
                              tone="white"
                              className="ml-auto"
                              aria-label={t('draw.delete', { name: item.name })}
                              title={t('draw.delete', { name: item.name })}
                              onClick={() => onSaveDrawings(savedDrawings.filter((d) => d.id !== item.id))}
                            >
                              <Trash2 size={20} strokeWidth={2.5} className="text-nx-rose" aria-hidden="true" />
                            </IconButton>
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
      </Sheet>
    </div>
  );
};
