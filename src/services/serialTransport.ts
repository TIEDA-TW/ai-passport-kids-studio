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

/** 依 USB 裝置 VID/PID 決定用哪一種 SerialPort 介面卡包裝 */
export function wrapUsbDeviceAsSerialPort(device: UsbDeviceLike): SerialPort {
  if (device.vendorId === WCH_USB_VID && device.productId !== WCH_CH343_PID) {
    // WCH CH340/CH341 使用 vendor 專屬協定，交給 esptool-js 內建介面卡
    return new WebUSBSerialPort(device as unknown as ConstructorParameters<typeof WebUSBSerialPort>[0]) as unknown as SerialPort;
  }
  // ESP32-C3 原生 USB 與其他 CDC-ACM 裝置
  return new PolyfillSerialPort(device as unknown as ConstructorParameters<typeof PolyfillSerialPort>[0]) as unknown as SerialPort;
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
