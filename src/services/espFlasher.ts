import { ESPLoader, Transport, type FlashOptions, type IEspLoaderTerminal } from 'esptool-js';
import type { FlashProgress } from '../types/app';
import { VFS_OFFSET, packageAppBin } from './binPackager';
import type { PlatformMediaBundle } from './mediaInjector';
import { requestCrossPlatformSerialPort, type SerialPortRequestOptions } from './serialTransport';

// 透過 esptool-js 進行完整 ESP32-C3 韌體燒錄（首次安裝底座或防變磚救援）

// ---------------------------------------------------------------------------
// MD5（esptool-js 的 calculateMD5Hash 必須是同步函式，WebCrypto 也沒有 MD5，故自行實作）
// 依 RFC 1321；僅用於燒錄後的完整性驗證，不作任何安全用途。
// ---------------------------------------------------------------------------

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4,
  11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

/** 計算資料的 MD5，回傳 32 字元小寫十六進位字串 */
export function md5Hex(data: Uint8Array): string {
  const len = data.length;
  const paddedLen = (((len + 8) >>> 6) + 1) << 6;
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  const bitLenLo = (len * 8) >>> 0;
  const bitLenHi = Math.floor(len / 0x20000000) >>> 0;
  view.setUint32(paddedLen - 8, bitLenLo, true);
  view.setUint32(paddedLen - 4, bitLenHi, true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const m = new Uint32Array(16);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let j = 0; j < 16; j++) m[j] = view.getUint32(off + j * 4, true);
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) & 15;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) & 15;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) & 15;
      }
      const tmp = d;
      d = c;
      c = b;
      const sum = (a + f + MD5_K[i] + m[g]) >>> 0;
      b = (b + ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i])))) >>> 0;
      a = tmp;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }

  let hex = '';
  for (const word of [a0, b0, c0, d0]) {
    for (let i = 0; i < 4; i++) hex += ((word >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
  }
  return hex;
}

// ---------------------------------------------------------------------------
// 進度計算：esptool-js 的 reportProgress(fileIndex, written, total) 在 compress=true 時
// written／total 都是「壓縮後」位元組數，因此以各檔案自身比例 × 未壓縮大小加權。
// ---------------------------------------------------------------------------

export function createFlashProgressCalculator(fileSizes: number[], range: { from: number; to: number } = { from: 25, to: 97 }) {
  const totalBytes = fileSizes.reduce((a, b) => a + b, 0);
  const before: number[] = [];
  let acc = 0;
  for (const s of fileSizes) {
    before.push(acc);
    acc += s;
  }
  return (fileIndex: number, written: number, total: number): number => {
    const fileRatio = total > 0 ? Math.min(1, Math.max(0, written / total)) : 0;
    const done = (before[fileIndex] || 0) + fileRatio * (fileSizes[fileIndex] || 0);
    const ratio = totalBytes > 0 ? done / totalBytes : 0;
    return Math.min(range.to, Math.max(range.from, Math.round(range.from + ratio * (range.to - range.from))));
  };
}

export async function flashFullFirmwareOverUsb(params: {
  appName: string;
  mainPy: string;
  includeBaseFirmware: boolean;
  customSvgAssets?: Record<string, string>;
  /** 作品背景音樂與錄音（平台注入） */
  media?: PlatformMediaBundle;
  onProgress: (p: FlashProgress) => void;
  onTerminalLog?: (line: string) => void;
  /** 已由 requestAiPassportPort／requestCrossPlatformSerialPort 取得的序列埠（兩段式 API） */
  port?: SerialPort;
  /** 選擇序列埠時的選項（例如 anyDevice 顯示全部裝置） */
  portRequest?: SerialPortRequestOptions;
  /** 寫入後讓晶片計算 MD5 並比對，預設 true */
  verifyMd5?: boolean;
}): Promise<void> {
  const { appName, mainPy, includeBaseFirmware, customSvgAssets, onProgress, onTerminalLog } = params;

  // 重要：requestPort 必須在打包 .bin（長時間 await）之前呼叫，否則使用者手勢會過期而 SecurityError
  onProgress({ stage: 'connecting', percent: 3, message: '請選擇 AI Passport 的 USB 連線埠...' });
  const port = params.port ?? (await requestCrossPlatformSerialPort(params.portRequest));

  onProgress({ stage: 'preparing', percent: 8, message: '正在組裝 AI Passport 專用韌體檔案...' });
  const { baseBin, vfsTrimmedBin } = await packageAppBin(appName, mainPy, customSvgAssets, params.media);

  // tracing 關閉：開啟時 esptool-js 會把整段燒錄流量（數 MB）累積在記憶體 traceLog 中
  const transport = new Transport(port as unknown as ConstructorParameters<typeof Transport>[0], false);

  const terminal: IEspLoaderTerminal = {
    clean: () => {},
    writeLine: (data: string) => onTerminalLog?.(data),
    write: (data: string) => onTerminalLog?.(data),
  };

  try {
    const loader = new ESPLoader({
      transport,
      baudrate: 460800,
      romBaudrate: 115200,
      terminal,
    });

    onProgress({ stage: 'connecting', percent: 22, message: '正在連線 ESP32-C3 晶片，請勿拔掉傳輸線...' });
    await loader.main();

    const fileArray = includeBaseFirmware
      ? [
          { data: baseBin, address: 0x0 },
          { data: vfsTrimmedBin, address: VFS_OFFSET },
        ]
      : [{ data: vfsTrimmedBin, address: VFS_OFFSET }];

    const calcPercent = createFlashProgressCalculator(fileArray.map((f) => f.data.length));

    const options: FlashOptions = {
      fileArray,
      flashMode: 'keep',
      flashFreq: 'keep',
      flashSize: '8MB',
      eraseAll: false,
      compress: true,
      reportProgress: (fileIndex: number, written: number, total: number) => {
        const pct = calcPercent(fileIndex, written, total);
        onProgress({
          stage: 'writing',
          percent: pct,
          message: `正在把你的作品裝進 AI Passport... ${pct}%`,
        });
      },
      // esptool-js 會在套用 flash 參數標頭後呼叫此函式，寫完再請晶片計算 MD5 比對，不符即拋錯
      calculateMD5Hash: params.verifyMd5 === false ? undefined : (image: Uint8Array) => md5Hex(image),
    };

    await loader.writeFlash(options);
    onProgress({ stage: 'verifying', percent: 99, message: '燒錄並驗證完成，正在重新啟動 AI Passport...' });
    await loader.after('hard_reset');
    onProgress({ stage: 'done', percent: 100, message: '全部完成！快拿起 AI Passport 試玩吧！' });
  } finally {
    try {
      await transport.disconnect();
    } catch {
      // ignore disconnect cleanup errors
    }
  }
}
