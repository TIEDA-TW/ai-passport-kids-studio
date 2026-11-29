import bootPyRaw from '../../firmware-base/boot.py?raw';
import passportSdkPyRaw from '../../firmware-base/passport_sdk.py?raw';
import captivePortalPyRaw from '../../firmware-base/captive_portal.py?raw';
import {
  compileBitmapsForApp,
  generateAssetCachePy,
  type CompiledBitmap,
} from './bitmapCompiler';
import { buildFat12Image } from './fat12Builder';
import { buildStandalonePy, compileMultiSizeFontSubset, generateFontCachePy } from './fontCompiler';
import {
  EMPTY_MEDIA_BUNDLE,
  buildDeviceMediaFiles,
  buildStandaloneMediaPreamble,
  type PlatformMediaBundle,
} from './mediaInjector';

// 瀏覽器端 .bin 固件拼裝與檔案匯出引擎（零伺服器運算，含多尺寸字型與子集化全彩貼圖）

export const FLASH_MAX_BYTES = 8 * 1024 * 1024; // 8 MiB
export const VFS_OFFSET = 0x300000; // 3 MiB (partitions-8MiB-ai-passport.csv)
export const VFS_SIZE = 0x500000; // 5 MiB

let cachedBaseFirmware: Uint8Array | null = null;

export function sanitizeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\s+/g, '_');
  return cleaned || 'ai_passport_app';
}

export async function loadBaseFirmware(customBuffer?: ArrayBuffer): Promise<Uint8Array> {
  if (customBuffer) {
    cachedBaseFirmware = new Uint8Array(customBuffer);
    return cachedBaseFirmware;
  }
  if (cachedBaseFirmware) {
    return cachedBaseFirmware;
  }
  const res = await fetch('./firmware/base_passport_mp.bin');
  if (!res.ok) {
    throw new Error(`無法載入底座韌體 (${res.status})，請確認網路或離線快取`);
  }
  const buf = await res.arrayBuffer();
  cachedBaseFirmware = new Uint8Array(buf);
  return cachedBaseFirmware;
}

export function getVfsSourceFiles(
  mainPy: string,
  compiledBitmaps?: Record<string, CompiledBitmap>,
  media?: PlatformMediaBundle
): Array<{ name: string; content: string | Uint8Array }> {
  const cleanMain = mainPy.replace(/\r\n/g, '\n');
  const cleanBoot = bootPyRaw.replace(/\r\n/g, '\n');
  const cleanPassport = passportSdkPyRaw.replace(/\r\n/g, '\n');
  const cleanPortal = captivePortalPyRaw.replace(/\r\n/g, '\n');
  // 同時掃描使用者程式與底座救援介面，確保安全模式與熱點頁中文字與多尺寸字型皆不會缺字
  const glyphs = compileMultiSizeFontSubset(`${cleanMain}\n${cleanBoot}\n${cleanPortal}`);
  const fontCachePy = generateFontCachePy(glyphs);
  const files: Array<{ name: string; content: string | Uint8Array }> = [
    { name: 'boot.py', content: cleanBoot },
    { name: 'passport.py', content: cleanPassport },
    { name: 'passport_sdk.py', content: '# 相容別名模組：統一轉發至 passport.py\nfrom passport import *\n' },
    { name: 'captive_portal.py', content: cleanPortal },
    { name: 'font_cache.py', content: fontCachePy },
    { name: 'main.py', content: cleanMain },
  ];
  if (compiledBitmaps && Object.keys(compiledBitmaps).length > 0) {
    files.push({ name: 'asset_cache.py', content: generateAssetCachePy(compiledBitmaps) });
  }
  // 音訊：平台媒體設定（永遠寫入，覆蓋裝置上舊作品留下的設定）+ 錄音 /snd_<n>.raw（16 kHz s16le）
  files.push(...buildDeviceMediaFiles(cleanMain, media ?? EMPTY_MEDIA_BUNDLE));
  return files;
}

export function buildMergedFirmwareFromBase(
  baseBin: Uint8Array,
  mainPy: string,
  compiledBitmaps?: Record<string, CompiledBitmap>,
  media?: PlatformMediaBundle
): {
  mergedBin: Uint8Array;
  vfsTrimmedBin: Uint8Array;
  baseBin: Uint8Array;
} {
  if (baseBin.length > VFS_OFFSET) {
    throw new Error(`底座韌體超過 VFS 偏移上限 (${baseBin.length} > ${VFS_OFFSET})`);
  }
  const files = getVfsSourceFiles(mainPy, compiledBitmaps, media);
  const { trimmedImage } = buildFat12Image(files);

  const totalLength = VFS_OFFSET + trimmedImage.length;
  if (totalLength > FLASH_MAX_BYTES) {
    throw new Error(`合併韌體超出 8 MiB Flash 上限 (${totalLength} bytes)`);
  }

  const mergedBin = new Uint8Array(totalLength).fill(0xff);
  mergedBin.set(baseBin, 0);
  mergedBin.set(trimmedImage, VFS_OFFSET);

  return {
    mergedBin,
    vfsTrimmedBin: trimmedImage,
    baseBin,
  };
}

export async function packageAppBin(
  appName: string,
  mainPy: string,
  customSvgAssets?: Record<string, string>,
  media?: PlatformMediaBundle
): Promise<{
  fileName: string;
  mergedBin: Uint8Array;
  vfsTrimmedBin: Uint8Array;
  baseBin: Uint8Array;
}> {
  const [base, compiledBitmaps] = await Promise.all([
    loadBaseFirmware(),
    compileBitmapsForApp(mainPy, customSvgAssets),
  ]);
  const built = buildMergedFirmwareFromBase(base, mainPy, compiledBitmaps, media);
  return {
    fileName: `${sanitizeFileName(appName)}.bin`,
    ...built,
  };
}

export function packageStandalonePy(
  appName: string,
  mainPy: string,
  compiledBitmaps?: Record<string, CompiledBitmap>,
  media?: PlatformMediaBundle
): {
  fileName: string;
  content: string;
  /** 音訊降級提示（例如錄音無法夾帶進單檔 .py） */
  warnings: string[];
} {
  const glyphs = compileMultiSizeFontSubset(mainPy);
  const bitmapsHex = compiledBitmaps
    ? Object.fromEntries(Object.values(compiledBitmaps).map((b) => [b.id, b.hex]))
    : undefined;
  // 平台媒體前置區塊放在字型表之後、使用者程式之前（單檔匯出的行號本來就因字型表而位移）
  const { preamble, warnings } = buildStandaloneMediaPreamble(mainPy, media ?? EMPTY_MEDIA_BUNDLE);
  return {
    fileName: `${sanitizeFileName(appName)}.py`,
    content: buildStandalonePy(`${preamble}
${mainPy}`, glyphs, bitmapsHex),
    warnings,
  };
}

export async function packageStandalonePyWithAssets(
  appName: string,
  mainPy: string,
  customSvgAssets?: Record<string, string>,
  media?: PlatformMediaBundle
): Promise<{
  fileName: string;
  content: string;
  warnings: string[];
}> {
  const compiledBitmaps = await compileBitmapsForApp(mainPy, customSvgAssets);
  return packageStandalonePy(appName, mainPy, compiledBitmaps, media);
}

export function triggerBrowserDownload(data: Uint8Array | string, fileName: string, mime = 'application/octet-stream'): void {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
