import { WebUSBSerialPort } from 'esptool-js';
import { serial as webSerialPolyfill } from 'web-serial-polyfill';
import type { DeviceCapabilities } from '../types/app';

// 跨裝置硬體傳輸偵測與序列埠連線抽象層（支援 PC Web Serial 與 Android WebUSB）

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

export async function requestCrossPlatformSerialPort(): Promise<SerialPort> {
  if (typeof navigator !== 'undefined' && 'serial' in navigator && navigator.serial) {
    return navigator.serial.requestPort();
  }

  if (typeof navigator !== 'undefined' && 'usb' in navigator && navigator.usb) {
    try {
      // 優先透過 web-serial-polyfill 存取標準 USB CDC / ESP32-C3 Native USB JTAG
      const polyPort = await webSerialPolyfill.requestPort();
      return polyPort as unknown as SerialPort;
    } catch {
      // 若為 WCH CH340/CH341 橋接晶片，降級使用 esptool-js 內建 WebUSBSerialPort
      const chPort = await WebUSBSerialPort.requestPort();
      return chPort as unknown as SerialPort;
    }
  }

  throw new Error('目前瀏覽器不支援 USB 序列埠連線，請改用電腦版 Chrome / Edge 或使用 Wi-Fi 無線傳檔');
}
