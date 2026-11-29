// @vitest-environment node
import { createHash, randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

// serialTransport：單一選擇視窗、VID 過濾、取消不再彈第二個視窗
// espFlasher：MD5、進度計算（壓縮位元組 → 未壓縮加權）、requestPort 先於打包、tracing 關閉

const transportCtor = vi.fn();
const writeFlash = vi.fn();
const loaderCtor = vi.fn();
const mainImpl = vi.fn(async () => {});
const callOrder: string[] = [];

vi.mock('esptool-js', () => {
  class WebUSBSerialPort {
    kind = 'wch';
    constructor(public device: unknown) {}
    static requestPort = vi.fn();
  }
  class Transport {
    constructor(...args: unknown[]) {
      transportCtor(...args);
    }
    async disconnect() {}
  }
  class ESPLoader {
    constructor(o: unknown) {
      loaderCtor(o);
    }
    async main() {
      return mainImpl();
    }
    async writeFlash(o: unknown) {
      return writeFlash(o);
    }
    async after() {}
  }
  return { WebUSBSerialPort, Transport, ESPLoader };
});
vi.mock('web-serial-polyfill', () => {
  class SerialPort {
    kind = 'cdc';
    constructor(public device: unknown) {}
  }
  return { SerialPort, serial: { requestPort: vi.fn() } };
});
vi.mock('../src/services/binPackager', () => ({
  VFS_OFFSET: 0x300000,
  packageAppBin: async () => {
    callOrder.push('package');
    return { baseBin: new Uint8Array(1000), vfsTrimmedBin: new Uint8Array(3000), mergedBin: new Uint8Array(0), fileName: 'x.bin' };
  },
}));

const serial = await import('../src/services/serialTransport');
const flasher = await import('../src/services/espFlasher');

function stubNavigator(nav: Record<string, unknown>) {
  vi.stubGlobal('navigator', { userAgent: 'test', ...nav });
}

afterEach(() => {
  vi.unstubAllGlobals();
  transportCtor.mockReset();
  writeFlash.mockReset();
  loaderCtor.mockReset();
  mainImpl.mockReset();
  mainImpl.mockImplementation(async () => {});
  callOrder.length = 0;
});

describe('requestCrossPlatformSerialPort', () => {
  it('Web Serial 預設帶 Espressif 0x303A 等 VID 過濾；anyDevice 不帶過濾', async () => {
    const requestPort = vi.fn().mockResolvedValue({ id: 1 });
    stubNavigator({ serial: { requestPort } });
    await serial.requestCrossPlatformSerialPort();
    const filters = requestPort.mock.calls[0][0].filters as Array<{ usbVendorId: number }>;
    expect(filters.map((f) => f.usbVendorId)).toContain(0x303a);
    await serial.requestCrossPlatformSerialPort({ anyDevice: true });
    expect(requestPort.mock.calls[1][0]).toEqual({});
  });

  it('Web Serial 使用者取消 → 友善的取消錯誤', async () => {
    const requestPort = vi.fn().mockRejectedValue(Object.assign(new Error('No port selected'), { name: 'NotFoundError' }));
    stubNavigator({ serial: { requestPort } });
    const err = await serial.requestCrossPlatformSerialPort().catch((e) => e);
    expect(err).toBeInstanceOf(serial.SerialPortSelectionCancelledError);
    expect(serial.isPortSelectionCancelled(err)).toBe(true);
  });

  it('WebUSB：只彈一次選擇視窗，取消時不再彈第二個', async () => {
    const requestDevice = vi.fn().mockRejectedValue(Object.assign(new Error('cancel'), { name: 'NotFoundError' }));
    stubNavigator({ usb: { requestDevice } });
    await expect(serial.requestCrossPlatformSerialPort()).rejects.toBeInstanceOf(serial.SerialPortSelectionCancelledError);
    expect(requestDevice).toHaveBeenCalledTimes(1);
    const filters = requestDevice.mock.calls[0][0].filters as Array<Record<string, number>>;
    expect(filters).toContainEqual({ vendorId: 0x303a });
    expect(filters).toContainEqual({ vendorId: 0x1a86 });
  });

  it('Android：即使有 navigator.serial（Android 上通常列不出 USB 序列埠）也優先走 WebUSB', async () => {
    const requestPort = vi.fn().mockResolvedValue({ id: 'serial' });
    const requestDevice = vi.fn().mockResolvedValue({ vendorId: 0x303a, productId: 0x1001 });
    stubNavigator({
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/142.0 Mobile Safari/537.36',
      serial: { requestPort },
      usb: { requestDevice },
    });
    const port = (await serial.requestCrossPlatformSerialPort()) as unknown as { kind: string };
    expect(requestPort).not.toHaveBeenCalled();
    expect(requestDevice).toHaveBeenCalledTimes(1);
    expect(port.kind).toBe('cdc');
    await serial.requestCrossPlatformSerialPort({ anyDevice: true });
    expect(requestDevice.mock.calls[1][0]).toEqual({ filters: [] });
  });

  it('桌機：同時有 Web Serial 與 WebUSB 時維持走 Web Serial', async () => {
    const requestPort = vi.fn().mockResolvedValue({ id: 'serial' });
    const requestDevice = vi.fn();
    stubNavigator({ userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/142.0', serial: { requestPort }, usb: { requestDevice } });
    await serial.requestCrossPlatformSerialPort();
    expect(requestPort).toHaveBeenCalledTimes(1);
    expect(requestDevice).not.toHaveBeenCalled();
  });

  it('WebUSB：依 VID 選擇介面卡（CH340 → esptool WebUSBSerialPort；ESP32-C3 → CDC polyfill）', async () => {
    const requestDevice = vi
      .fn()
      .mockResolvedValueOnce({ vendorId: 0x1a86, productId: 0x7523 })
      .mockResolvedValueOnce({ vendorId: 0x303a, productId: 0x1001 });
    stubNavigator({ usb: { requestDevice } });
    const a = (await serial.requestCrossPlatformSerialPort()) as unknown as { kind: string };
    const b = (await serial.requestCrossPlatformSerialPort()) as unknown as { kind: string };
    expect(a.kind).toBe('wch');
    expect(b.kind).toBe('cdc');
  });
});

describe('espFlasher', () => {
  it('md5Hex 與 RFC 1321 測試向量、node:crypto 一致', () => {
    const enc = new TextEncoder();
    expect(flasher.md5Hex(new Uint8Array(0))).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(flasher.md5Hex(enc.encode('abc'))).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(flasher.md5Hex(enc.encode('The quick brown fox jumps over the lazy dog'))).toBe('9e107d9d372bb6826bd81d3542a419d6');
    for (const len of [55, 56, 63, 64, 65, 1000, 4096 + 3]) {
      const data = new Uint8Array(randomBytes(len));
      expect(flasher.md5Hex(data)).toBe(createHash('md5').update(data).digest('hex'));
    }
  });

  it('進度以各檔案的壓縮比例 × 未壓縮大小加權，單調且到達上限', () => {
    const calc = flasher.createFlashProgressCalculator([3000, 1000]);
    // 第一個檔案壓縮後只有 300 bytes：寫完 300/300 代表 3000 未壓縮 bytes 已完成（75%）
    expect(calc(0, 0, 300)).toBe(25);
    expect(calc(0, 300, 300)).toBe(Math.round(25 + 0.75 * 72));
    expect(calc(1, 50, 100)).toBe(Math.round(25 + 0.875 * 72));
    expect(calc(1, 100, 100)).toBe(97);
  });

  it('flashFullFirmwareOverUsb：requestPort 先於打包、tracing 關閉、提供 MD5 驗證', async () => {
    const requestPort = vi.fn().mockImplementation(async () => {
      callOrder.push('requestPort');
      return {};
    });
    stubNavigator({ serial: { requestPort } });
    const progress: number[] = [];
    await flasher.flashFullFirmwareOverUsb({
      appName: 'a',
      mainPy: 'x',
      includeBaseFirmware: true,
      onProgress: (p) => progress.push(p.percent),
    });
    expect(callOrder).toEqual(['requestPort', 'package']);
    expect(transportCtor.mock.calls[0][1]).toBe(false);
    const opts = writeFlash.mock.calls[0][0] as { calculateMD5Hash?: (d: Uint8Array) => string };
    expect(opts.calculateMD5Hash?.(new TextEncoder().encode('abc'))).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(progress[progress.length - 1]).toBe(100);
  });

  it('兩段式：傳入 port 時不再呼叫 requestPort', async () => {
    const requestPort = vi.fn();
    stubNavigator({ serial: { requestPort } });
    await flasher.flashFullFirmwareOverUsb({
      appName: 'a',
      mainPy: 'x',
      includeBaseFirmware: false,
      port: {} as SerialPort,
      onProgress: () => {},
    });
    expect(requestPort).not.toHaveBeenCalled();
  });

  it('ESP32-C3 USB-Serial-JTAG（303A:1001）維持 115200，不觸發 esptool 的關閉重開；其他晶片用 460800', async () => {
    const usj = { getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }) } as unknown as SerialPort;
    await flasher.flashFullFirmwareOverUsb({ appName: 'a', mainPy: 'x', includeBaseFirmware: false, port: usj, onProgress: () => {} });
    expect((loaderCtor.mock.calls[0][0] as { baudrate: number }).baudrate).toBe(115200);
    const ch340 = { getInfo: () => ({ usbVendorId: 0x1a86, usbProductId: 0x7523 }) } as unknown as SerialPort;
    await flasher.flashFullFirmwareOverUsb({ appName: 'a', mainPy: 'x', includeBaseFirmware: false, port: ch340, onProgress: () => {} });
    expect((loaderCtor.mock.calls[1][0] as { baudrate: number }).baudrate).toBe(460800);
  });

  it('連線晶片永遠沒有回應：期限到就拋出帶診斷資訊的逾時錯誤並釋放序列埠', async () => {
    mainImpl.mockImplementation(() => new Promise(() => undefined));
    let closed = false;
    const port = {
      getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),
      close: async () => {
        closed = true;
      },
    } as unknown as SerialPort;
    const t0 = Date.now();
    const err = (await flasher
      .flashFullFirmwareOverUsb({ appName: 'a', mainPy: 'x', includeBaseFirmware: true, port, onProgress: () => {}, connectTimeoutMs: 200 })
      .catch((e) => e)) as InstanceType<typeof serial.DeviceTransportError>;
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(serial.isDeviceTransportError(err)).toBe(true);
    expect(err.kind).toBe('timeout');
    expect(err.diagnostics.step).toBe('flash-connect');
    expect(err.diagnostics.usbId).toBe('303A:1001');
    expect(closed).toBe(true);
    expect(writeFlash).not.toHaveBeenCalled();
  });

  it('寫入階段以「無進度」計時：持續回報進度就不會被看門狗中斷', async () => {
    writeFlash.mockImplementation(async (o: { reportProgress: (i: number, w: number, t: number) => void }) => {
      for (let i = 1; i <= 5; i++) {
        await new Promise((r) => setTimeout(r, 60));
        o.reportProgress(0, i, 5);
      }
    });
    await flasher.flashFullFirmwareOverUsb({
      appName: 'a',
      mainPy: 'x',
      includeBaseFirmware: false,
      port: {} as SerialPort,
      onProgress: () => {},
      stallTimeoutMs: 150,
    });
    writeFlash.mockImplementation(() => new Promise(() => undefined));
    const err = await flasher
      .flashFullFirmwareOverUsb({ appName: 'a', mainPy: 'x', includeBaseFirmware: false, port: {} as SerialPort, onProgress: () => {}, stallTimeoutMs: 150 })
      .catch((e) => e);
    expect(err.kind).toBe('timeout');
    expect(err.diagnostics.step).toBe('flash-write');
  });
});

describe('診斷資訊格式', () => {
  it('escapePreview 跳脫不可見字元、formatDiagnostics 列出 VID:PID／介面卡／平台／步驟', () => {
    const BS = String.fromCharCode(92);
    expect(serial.escapePreview('a'+String.fromCharCode(13,10,0,255))).toBe(['a'+BS+'r'+BS+'n'+BS+'x00'+BS+'xff'].join(''));
    expect(serial.escapePreview('x'.repeat(200)).length).toBe(80);
    const text = serial.formatDiagnostics({
      usbId: '303A:1001',
      adapter: 'webusb-cdc',
      platform: 'android',
      step: 'probe',
      probeBytes: 0,
      error: 'probe: no-response',
    });
    expect(text).toContain('USB: 303A:1001');
    expect(text).toContain('adapter: webusb-cdc');
    expect(text).toContain('platform: android');
    expect(text).toContain('step: probe');
    expect(text).toContain('probe bytes: 0');
  });

  it('WebUSB 包裝的 port 會記下介面卡種類與 VID:PID', async () => {
    const requestDevice = vi.fn().mockResolvedValue({ vendorId: 0x303a, productId: 0x1001 });
    stubNavigator({ usb: { requestDevice } });
    const port = await serial.requestCrossPlatformSerialPort();
    expect(serial.getSerialAdapterKind(port)).toBe('webusb-cdc');
    expect(serial.formatUsbId(serial.getPortUsbIds(port))).toBe('303A:1001');
  });
});
