import { ESPLoader, Transport, type FlashOptions, type IEspLoaderTerminal } from 'esptool-js';
import type { FlashProgress } from '../types/app';
import { VFS_OFFSET, packageAppBin } from './binPackager';
import { requestCrossPlatformSerialPort } from './serialTransport';

// 透過 esptool-js 進行完整 ESP32-C3 韌體燒錄（首次安裝底座或防變磚救援）

export async function flashFullFirmwareOverUsb(params: {
  appName: string;
  mainPy: string;
  includeBaseFirmware: boolean;
  customSvgAssets?: Record<string, string>;
  onProgress: (p: FlashProgress) => void;
  onTerminalLog?: (line: string) => void;
}): Promise<void> {
  const { appName, mainPy, includeBaseFirmware, customSvgAssets, onProgress, onTerminalLog } = params;

  onProgress({ stage: 'preparing', percent: 5, message: '正在組裝 AI Passport 專用韌體檔案...' });
  const { baseBin, vfsTrimmedBin } = await packageAppBin(appName, mainPy, customSvgAssets);

  onProgress({ stage: 'connecting', percent: 12, message: '請選擇 AI Passport 的 USB 連線埠...' });
  const port = await requestCrossPlatformSerialPort();
  const transport = new Transport(port as unknown as ConstructorParameters<typeof Transport>[0], true);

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

    const totalBytes = fileArray.reduce((acc, f) => acc + f.data.length, 0);
    const writtenBefore = new Array<number>(fileArray.length).fill(0);
    for (let i = 1; i < fileArray.length; i++) {
      writtenBefore[i] = writtenBefore[i - 1] + fileArray[i - 1].data.length;
    }

    const options: FlashOptions = {
      fileArray,
      flashMode: 'keep',
      flashFreq: 'keep',
      flashSize: '8MB',
      eraseAll: false,
      compress: true,
      reportProgress: (fileIndex: number, written: number) => {
        const done = (writtenBefore[fileIndex] || 0) + written;
        const ratio = totalBytes > 0 ? done / totalBytes : 0;
        const pct = Math.min(97, Math.max(25, Math.round(25 + ratio * 72)));
        onProgress({
          stage: 'writing',
          percent: pct,
          message: `正在把你的作品裝進 AI Passport... ${pct}%`,
        });
      },
    };

    await loader.writeFlash(options);
    onProgress({ stage: 'verifying', percent: 99, message: '燒錄完成，正在重新啟動 AI Passport...' });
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
