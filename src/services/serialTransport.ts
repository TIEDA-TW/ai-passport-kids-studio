import { WebUSBSerialPort } from 'esptool-js';
import { SerialPort as PolyfillSerialPort } from 'web-serial-polyfill';
import type { DeviceCapabilities } from '../types/app';

// 跨裝置硬體傳輸偵測與序列埠連線抽象層（支援 PC Web Serial 與 Android WebUSB）

/** Espressif 原生 USB（ESP32-C3 USB-Serial-JTAG）VID */
export const ESPRESSIF_USB_VID = 0x303a;
/** WCH CH340/CH341 USB 轉序列晶片 VID */
export const WCH_USB_VID = 0x1a86;
const WCH_CH343_PID = 0x55d3;
const SILABS_CP210X_VID = 0x10c4;
const FTDI_VID = 0x0403;
const USB_CLASS_CDC = 0x02;

// 專案未引入 w3c-web-usb／w3c-web-serial 型別，這裡宣告本檔用到的最小介面
interface SerialPortFilter {
  usbVendorId?: number;
  usbProductId?: number;
}
interface USBDeviceFilter {
  vendorId?: number;
  productId?: number;
  classCode?: number;
}
/** WebUSB USBDevice 的最小子集（實際物件交給 polyfill／esptool-js 使用） */
export interface UsbDeviceLike {
  vendorId: number;
  productId: number;
}
interface UsbLike {
  requestDevice(options: { filters: USBDeviceFilter[] }): Promise<UsbDeviceLike>;
}

/** Web Serial 選擇視窗的預設過濾：只列出 ESP32 常見的 USB 晶片，避免孩子選錯裝置 */
export const DEFAULT_SERIAL_FILTERS: SerialPortFilter[] = [
  { usbVendorId: ESPRESSIF_USB_VID },
  { usbVendorId: WCH_USB_VID },
  { usbVendorId: SILABS_CP210X_VID },
  { usbVendorId: FTDI_VID },
];

/** WebUSB 選擇視窗過濾：Espressif、WCH（CH340）與任何 CDC-ACM 裝置 */
const DEFAULT_USB_FILTERS: USBDeviceFilter[] = [
  { vendorId: ESPRESSIF_USB_VID },
  { vendorId: WCH_USB_VID },
  { classCode: USB_CLASS_CDC },
];

export interface SerialPortRequestOptions {
  /**
   * true：不套用 VID 過濾，列出所有序列裝置（「看不到我的裝置？」退路）。
   * 需由使用者另一次點擊觸發，不可在取消後自動再彈一次視窗。
   */
  anyDevice?: boolean;
}

/** 使用者在選擇視窗按「取消」時拋出的錯誤（name = 'NotFoundError'，可據此不顯示紅色錯誤） */
export class SerialPortSelectionCancelledError extends Error {
  constructor() {
    super('沒有選擇裝置（已取消）。若清單裡找不到 AI Passport，請確認傳輸線可傳資料，或點「顯示全部裝置」。');
    this.name = 'NotFoundError';
  }
}

export function isPortSelectionCancelled(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'NotFoundError');
}

export function detectDeviceCapabilities(): DeviceCapabilities {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const isIos =
    /iPad|iPhone|iPod/i.test(ua) ||
    (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const os: DeviceCapabilities['os'] = isIos ? 'ios' : isAndroid ? 'android' : 'desktop';

  const hasWebSerial = typeof navigator !== 'undefined' && 'serial' in navigator;
  const hasWebUsb = typeof navigator !== 'undefined' && 'usb' in navigator;
  const canUsbFlash = !isIos && (hasWebSerial || hasWebUsb);

  const recommendedMode: DeviceCapabilities['recommendedMode'] = isIos
    ? 'wifi-portal'
    : canUsbFlash
      ? 'raw-repl'
      : 'wifi-portal';

  return { os, hasWebSerial, hasWebUsb, canUsbFlash, recommendedMode };
}

/** 序列埠是用哪一種介面卡開啟的（給診斷資訊用） */
export type SerialAdapterKind = 'web-serial' | 'webusb-cdc' | 'webusb-wch';

export interface PortMeta {
  adapter: SerialAdapterKind;
  /** WebUSB 原始 USBDevice：卡住時用 device.close() 強制結束懸空的 transferIn／transferOut */
  device?: UsbDeviceLike & { close?: () => Promise<void>; opened?: boolean };
}

// 以 WeakMap 記錄每個 port 的來源，不改動 port 物件本身
const portMeta = new WeakMap<object, PortMeta>();

/** 依 USB 裝置 VID/PID 決定用哪一種 SerialPort 介面卡包裝 */
export function wrapUsbDeviceAsSerialPort(device: UsbDeviceLike): SerialPort {
  let port: SerialPort;
  let adapter: SerialAdapterKind;
  if (device.vendorId === WCH_USB_VID && device.productId !== WCH_CH343_PID) {
    // WCH CH340/CH341 使用 vendor 專屬協定，交給 esptool-js 內建介面卡
    port = new WebUSBSerialPort(device as unknown as ConstructorParameters<typeof WebUSBSerialPort>[0]) as unknown as SerialPort;
    adapter = 'webusb-wch';
  } else {
    // ESP32-C3 原生 USB 與其他 CDC-ACM 裝置
    port = new PolyfillSerialPort(device as unknown as ConstructorParameters<typeof PolyfillSerialPort>[0]) as unknown as SerialPort;
    adapter = 'webusb-cdc';
  }
  portMeta.set(port as unknown as object, { adapter, device });
  return port;
}

/** 登記 port 的來源（wrapUsbDeviceAsSerialPort 內部使用；測試可用來模擬 WebUSB 裝置） */
export function registerPortMeta(port: SerialPort, meta: PortMeta): void {
  portMeta.set(port as unknown as object, meta);
}

export function getSerialAdapterKind(port: SerialPort): SerialAdapterKind {
  return portMeta.get(port as unknown as object)?.adapter ?? 'web-serial';
}

/** 讀取 port 的 USB VID／PID（Web Serial、polyfill 都有 getInfo；拿不到時回 undefined） */
export function getPortUsbIds(port: SerialPort): { vid?: number; pid?: number } {
  try {
    const info = (port as unknown as { getInfo?: () => { usbVendorId?: number; usbProductId?: number } }).getInfo?.();
    if (info && (info.usbVendorId !== undefined || info.usbProductId !== undefined)) {
      return { vid: info.usbVendorId, pid: info.usbProductId };
    }
  } catch {
    // ignore
  }
  const dev = portMeta.get(port as unknown as object)?.device;
  return dev ? { vid: dev.vendorId, pid: dev.productId } : {};
}

export function formatUsbId(ids: { vid?: number; pid?: number }): string {
  const h = (n?: number) => (n === undefined ? '????' : n.toString(16).toUpperCase().padStart(4, '0'));
  return `${h(ids.vid)}:${h(ids.pid)}`;
}

/** 是否為 ESP32-C3 原生 USB-Serial-JTAG（303A:1001） */
export function isUsbSerialJtag(port: SerialPort): boolean {
  const { vid, pid } = getPortUsbIds(port);
  return vid === ESPRESSIF_USB_VID && pid === 0x1001;
}

export class OperationTimeoutError extends Error {
  constructor(what: string, ms: number) {
    super(`${what}逾時（${ms} ms）`);
    this.name = 'OperationTimeoutError';
  }
}

/** 讓 promise 最多等 ms 毫秒；逾時拋 OperationTimeoutError（原 promise 的錯誤會被吞掉，避免未處理的 rejection） */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new OperationTimeoutError(what, ms)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

/** 不拋錯、最多等 ms 毫秒；回傳是否在期限內完成 */
export async function settleWithin(p: Promise<unknown> | undefined | null, ms: number): Promise<boolean> {
  if (!p) return true;
  try {
    await withTimeout(p, ms, '');
    return true;
  } catch (e) {
    return !(e instanceof OperationTimeoutError);
  }
}

// ---------------------------------------------------------------------------
// 傳輸診斷資訊：失敗時給大人截圖回報
// ---------------------------------------------------------------------------

/**
 * 失敗種類：
 * - no-response：掌機完全沒有回應（寫入沒被讀取或一個位元組都沒回）→ 多半是原廠系統或尚未安裝底座
 * - factory-firmware：有回應，且看得出是 ESP-IDF 原廠系統的日誌
 * - not-micropython：有回應但沒有 MicroPython 提示字元 → 不是本平台的系統
 * - timeout：流程中途逾時（看門狗）
 * - failed：其他錯誤
 */
export type DeviceFailureKind = 'no-response' | 'factory-firmware' | 'not-micropython' | 'timeout' | 'failed';

export interface UsbDiagnostics {
  /** VID:PID，例如 303A:1001 */
  usbId: string;
  adapter: SerialAdapterKind;
  platform: 'android' | 'ios' | 'desktop';
  /** 卡在哪一步（程式內部的步驟代號） */
  step: string;
  /** 探測時收到的位元組數 */
  probeBytes?: number;
  /** 探測回應的前約 80 個字元（不可見字元已跳脫） */
  probePreview?: string;
  /** 原始錯誤訊息 */
  error?: string;
}

export class DeviceTransportError extends Error {
  constructor(
    message: string,
    public kind: DeviceFailureKind,
    public diagnostics: UsbDiagnostics
  ) {
    super(message);
    this.name = 'DeviceTransportError';
  }
}

export function isDeviceTransportError(err: unknown): err is DeviceTransportError {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'DeviceTransportError');
}

export function detectPlatform(): UsbDiagnostics['platform'] {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPad|iPhone|iPod/i.test(ua)) return 'ios';
  return 'desktop';
}

/** 把二進位字串（每字元一個 byte）轉成可閱讀的預覽：不可見字元以 \xNN、\r、\n 表示 */
export function escapePreview(bin: string, maxChars = 80): string {
  let out = '';
  for (let i = 0; i < bin.length && out.length < maxChars; i++) {
    const c = bin.charCodeAt(i);
    if (c === 0x0d) out += '\\r';
    else if (c === 0x0a) out += '\\n';
    else if (c === 0x5c) out += '\\\\';
    else if (c >= 0x20 && c < 0x7f) out += bin[i];
    else out += `\\x${c.toString(16).padStart(2, '0')}`;
  }
  return out.length > maxChars ? out.slice(0, maxChars) : out;
}

export function baseDiagnostics(port: SerialPort, step: string): UsbDiagnostics {
  return {
    usbId: formatUsbId(getPortUsbIds(port)),
    adapter: getSerialAdapterKind(port),
    platform: detectPlatform(),
    step,
  };
}

/** 把診斷資訊排成給大人截圖用的文字 */
export function formatDiagnostics(d: UsbDiagnostics): string {
  const lines = [
    `USB: ${d.usbId}`,
    `adapter: ${d.adapter}`,
    `platform: ${d.platform}`,
    `step: ${d.step}`,
  ];
  if (d.probeBytes !== undefined) lines.push(`probe bytes: ${d.probeBytes}`);
  if (d.probePreview) lines.push(`probe: ${d.probePreview}`);
  if (d.error) lines.push(`error: ${d.error}`);
  return lines.join('\n');
}

/**
 * 強制釋放序列埠（最後手段）。
 * 原因：web-serial-polyfill 的 close() 會先 await writable.abort()，而依 Streams 規格 abort 要等「進行中的 write」結束；
 * 裝置不讀 CDC 資料時 transferOut 永遠收到 NAK、永遠不結束 → close() 會一起卡死。
 * WebUSB 的 USBDevice.close() 會讓所有進行中的 transfer 立即失敗，所以這裡直接關掉原始裝置。
 * 每一步都有逾時，保證本函式一定會結束。
 */
export async function forceReleaseSerialPort(port: SerialPort, timeoutMs = 1500): Promise<void> {
  const meta = portMeta.get(port as unknown as object);
  const dev = meta?.device;
  if (dev && typeof dev.close === 'function') {
    try {
      if (dev.opened !== false) await settleWithin(dev.close(), timeoutMs);
    } catch {
      // ignore
    }
  }
  // 再嘗試正常關閉（Web Serial 原生 port、或裝置已關閉後讓介面卡清掉內部狀態）
  await settleWithin(
    (async () => {
      try {
        await port.close();
      } catch {
        // 串流仍被鎖住或已關閉
      }
    })(),
    timeoutMs
  );
}

/**
 * 跳出序列埠選擇視窗。必須在使用者點擊後「立刻」呼叫（之前不可有任何長時間 await），
 * 否則瀏覽器會因使用者手勢過期拋出 SecurityError。
 * 只會彈出一個選擇視窗；使用者取消時拋出 SerialPortSelectionCancelledError。
 */
export async function requestCrossPlatformSerialPort(options: SerialPortRequestOptions = {}): Promise<SerialPort> {
  // Android：Chrome 在 Android 上也提供 navigator.serial，但只有系統設定成「公開有線序列埠」的裝置才會列出 USB 序列埠，
  // 一般手機／平板永遠是空清單（Chromium「Intent to Ship: Web Serial API on Android」）。
  // 因此 Android 一律優先走 WebUSB（直接以 USB 主機模式連 ESP32-C3 原生 USB 或 CH340），不走 Web Serial。
  const isAndroid = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
  const hasUsb = typeof navigator !== 'undefined' && 'usb' in navigator && Boolean(navigator.usb);
  const preferWebUsb = isAndroid && hasUsb;

  if (!preferWebUsb && typeof navigator !== 'undefined' && 'serial' in navigator && navigator.serial) {
    try {
      return await navigator.serial.requestPort(options.anyDevice ? {} : { filters: DEFAULT_SERIAL_FILTERS });
    } catch (err) {
      if (isPortSelectionCancelled(err)) throw new SerialPortSelectionCancelledError();
      throw err;
    }
  }

  if (typeof navigator !== 'undefined' && 'usb' in navigator && navigator.usb) {
    const usb = navigator.usb as UsbLike;
    let device: UsbDeviceLike;
    try {
      // 單一選擇視窗同時涵蓋 ESP32-C3 原生 USB（CDC）與 CH340 橋接晶片，取消時不再彈第二個視窗
      device = await usb.requestDevice({ filters: options.anyDevice ? [] : DEFAULT_USB_FILTERS });
    } catch (err) {
      if (isPortSelectionCancelled(err)) throw new SerialPortSelectionCancelledError();
      throw err;
    }
    return wrapUsbDeviceAsSerialPort(device);
  }

  throw new Error('目前瀏覽器不支援 USB 序列埠連線，請改用電腦版 Chrome / Edge 或使用 Wi-Fi 無線傳檔');
}
