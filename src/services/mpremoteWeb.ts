import { getVfsSourceFiles } from './binPackager';
import { compileBitmapsForApp } from './bitmapCompiler';
import { requestCrossPlatformSerialPort } from './serialTransport';

// 透過 USB MicroPython Raw REPL 1 秒極速同步腳本，並支援即時捕捉實機 Traceback

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toHex(str: string): string {
  const bytes = encoder.encode(str);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

class RawReplSession {
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private buffer = '';

  constructor(private port: SerialPort) {}

  async open(): Promise<void> {
    await this.port.open({ baudRate: 115200 });
    if (!this.port.readable || !this.port.writable) {
      throw new Error('無法開啟序列埠讀寫串流');
    }
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
  }

  async writeBytes(data: Uint8Array): Promise<void> {
    if (!this.writer) throw new Error('序列埠寫入未就緒');
    await this.writer.write(data);
  }

  async writeText(text: string): Promise<void> {
    await this.writeBytes(encoder.encode(text));
  }

  async readUntil(marker: string, timeoutMs = 4000): Promise<string> {
    if (!this.reader) throw new Error('序列埠讀取未就緒');
    const deadline = Date.now() + timeoutMs;
    while (!this.buffer.includes(marker)) {
      if (Date.now() > deadline) {
        throw new Error(`等待裝置回應逾時（預期 "${marker}"）`);
      }
      const readPromise = this.reader.read();
      let timerId: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<{ value?: Uint8Array; done: boolean }>((_, reject) => {
        timerId = setTimeout(
          () => reject(new Error('讀取裝置回應逾時')),
          Math.max(200, deadline - Date.now())
        );
      });
      try {
        const { value, done } = await Promise.race([readPromise, timeoutPromise]);
        if (done) break;
        if (value) {
          this.buffer += decoder.decode(value, { stream: true });
        }
      } finally {
        if (timerId !== undefined) clearTimeout(timerId);
      }
    }
    const idx = this.buffer.indexOf(marker);
    const out = this.buffer.slice(0, idx + marker.length);
    this.buffer = this.buffer.slice(idx + marker.length);
    return out;
  }

  async enterRawRepl(): Promise<void> {
    // 連續送出 Ctrl-C 中斷正在執行的 main.py，再送 Ctrl-A 進入 Raw REPL
    await this.writeBytes(new Uint8Array([0x03, 0x03]));
    await new Promise((r) => setTimeout(r, 150));
    await this.writeBytes(new Uint8Array([0x01]));
    await this.readUntil('raw REPL; CTRL-B to exit\r\n>', 5000);
  }

  async execRaw(pythonCode: string): Promise<string> {
    await this.writeText(pythonCode);
    await this.writeBytes(new Uint8Array([0x04])); // Ctrl-D 執行
    await this.readUntil('OK', 5000);
    const out = await this.readUntil('\x04>', 8000);
    const parts = out.split('\x04');
    if (parts[1] && parts[1].trim()) {
      throw new Error(`裝置執行錯誤：${parts[1].trim()}`);
    }
    return parts[0] || '';
  }

  async writeFile(path: string, content: string): Promise<void> {
    const hex = toHex(content);
    const chunkSize = 512; // 256 bytes per chunk，避免超出 ESP32-C3 REPL 輸入緩衝
    await this.execRaw(`_f = open(${JSON.stringify(path)}, "wb")\n`);
    for (let i = 0; i < hex.length; i += chunkSize) {
      const slice = hex.slice(i, i + chunkSize);
      await this.execRaw(`_f.write(bytes.fromhex("${slice}"))\n`);
    }
    await this.execRaw(`_f.close()\ndel _f\n`);
  }

  async softResetAndClose(onLog?: (line: string) => void): Promise<string | null> {
    // Ctrl-B 回到正常 REPL，Ctrl-D 觸發軟重啟並執行 boot.py / main.py
    await this.writeBytes(new Uint8Array([0x02]));
    await new Promise((r) => setTimeout(r, 100));
    await this.writeBytes(new Uint8Array([0x04]));

    // 短暫監聽 2 秒開機日誌，若實機立刻報錯可自動抓回 Traceback！
    let logAcc = '';
    const listenUntil = Date.now() + 2000;
    while (this.reader && Date.now() < listenUntil) {
      try {
        const res = await Promise.race([
          this.reader.read(),
          new Promise<{ value?: Uint8Array; done: boolean }>((resolve) =>
            setTimeout(() => resolve({ done: true }), 400)
          ),
        ]);
        if (res.done || !res.value) break;
        const text = decoder.decode(res.value, { stream: true });
        logAcc += text;
        onLog?.(text);
      } catch {
        break;
      }
    }

    await this.close();
    const tbMatch = logAcc.match(/===PASSPORT_TRACEBACK_BEGIN===([\s\S]*?)===PASSPORT_TRACEBACK_END===/);
    return tbMatch ? tbMatch[1].trim() : null;
  }

  async close(): Promise<void> {
    try {
      await this.reader?.cancel();
      this.reader?.releaseLock();
    } catch {
      // ignore
    }
    try {
      this.writer?.releaseLock();
    } catch {
      // ignore
    }
    try {
      await this.port.close();
    } catch {
      // ignore
    }
  }
}

export async function syncViaRawRepl(
  mainPy: string,
  onProgress?: (percent: number, message: string) => void,
  onLog?: (text: string) => void,
  customSvgAssets?: Record<string, string>
): Promise<{ detectedTraceback: string | null }> {
  onProgress?.(5, '請選擇已插上電腦或手機的 AI Passport 裝置...');
  const compiledBitmaps = await compileBitmapsForApp(mainPy, customSvgAssets);
  const port = await requestCrossPlatformSerialPort();
  const session = new RawReplSession(port);

  try {
    await session.open();
    onProgress?.(15, '正在喚醒 AI Passport 並切換傳輸模式...');
    await session.enterRawRepl();

    const files = getVfsSourceFiles(mainPy, compiledBitmaps);
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const pct = 25 + Math.round(((i + 1) / files.length) * 60);
      onProgress?.(pct, `正在傳送 ${f.name} (${i + 1}/${files.length})...`);
      await session.writeFile(`/${f.name}`, f.content);
    }

    onProgress?.(90, '傳送完成！正在重啟 AI Passport 並檢查啟動狀態...');
    const detectedTraceback = await session.softResetAndClose(onLog);
    onProgress?.(100, detectedTraceback ? '已同步，但偵測到實機執行錯誤！' : '同步成功！作品已在 AI Passport 上啟動囉！');
    return { detectedTraceback };
  } catch (err) {
    await session.close();
    throw err;
  }
}
