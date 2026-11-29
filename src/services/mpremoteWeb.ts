import { getVfsSourceFiles } from './binPackager';
import type { PlatformMediaBundle } from './mediaInjector';
import { compileBitmapsForApp } from './bitmapCompiler';
import { requestCrossPlatformSerialPort, type SerialPortRequestOptions } from './serialTransport';

// 透過 USB MicroPython Raw REPL 極速同步腳本，並支援即時捕捉實機 Traceback
// 可靠性設計：
// - 單一背景讀取幫浦（read pump）持續把序列埠資料收進緩衝，readUntil 只等待緩衝，不會留下懸空的 read()
// - 進入 Raw REPL 會重試並清空緩衝
// - 優先使用 raw-paste 模式（有流量控制、速度快），裝置不支援時退回一般 raw 模式（256 B 分段 + 間隔）
// - 每個檔案先寫 *.tmp，傳完以大小與 SHA-256 驗證，全部通過後才一次改名（rename 失敗則先刪後改名）
// - 裝置上內容未變的檔案以 SHA-256 比對後跳過

const encoder = new TextEncoder();

const RAW_REPL_BANNER = 'raw REPL; CTRL-B to exit\r\n>';
/** 一般 raw 模式下每次寫入的位元組數與間隔（與 mpremote 相同，避免 ESP32-C3 stdin 緩衝溢位） */
const RAW_WRITE_SLICE = 256;
const RAW_WRITE_GAP_MS = 10;
/** 每次 exec 搭載的原始資料量（base64 後約 4 KB，裝置編譯時記憶體負擔可接受） */
const FILE_CHUNK_BYTES = 3072;
/** 開機日誌監聽總期限 */
export const BOOT_LOG_LISTEN_MS = 7000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

/** 二進位字串（每字元 = 1 byte）→ UTF-8 解碼 */
function binaryStringToText(bin: string): string {
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
  return new TextDecoder().decode(bytes);
}

function bytesToBinaryString(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return s;
}

export async function sha256Hex(data: Uint8Array): Promise<string | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBytes(content: string | Uint8Array): Uint8Array {
  return typeof content === 'string' ? encoder.encode(content) : content;
}

/** 從開機日誌擷取錯誤：優先取 PASSPORT 標記，其次取標準 MicroPython Traceback */
export function extractDeviceTraceback(log: string): string | null {
  const tbMatch = log.match(/===PASSPORT_TRACEBACK_BEGIN===([\s\S]*?)===PASSPORT_TRACEBACK_END===/);
  if (tbMatch) return tbMatch[1].trim();
  const std = log.match(/Traceback \(most recent call last\):[\s\S]*?\n[A-Za-z_][\w.]*(?:Error|Exception|Interrupt)\b[^\r\n]*/);
  return std ? std[0].trim() : null;
}

export class RawReplSession {
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  /** 二進位字串緩衝（每字元一個 byte），控制字元與 UTF-8 皆可無損保存 */
  private buffer = '';
  private waiters: Array<() => void> = [];
  private pumpDone = false;
  private pumpPromise: Promise<void> | null = null;
  private dataListener: ((text: string) => void) | null = null;
  private logDecoder = new TextDecoder();
  /** null = 尚未探測 */
  private rawPasteSupported: boolean | null = null;

  constructor(private port: SerialPort) {}

  async open(): Promise<void> {
    await this.port.open({ baudRate: 115200 });
    if (!this.port.readable || !this.port.writable) {
      throw new Error('無法開啟序列埠讀寫串流');
    }
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.pumpPromise = this.pump();
  }

  /** 背景讀取幫浦：唯一呼叫 reader.read() 的地方 */
  private async pump(): Promise<void> {
    const reader = this.reader;
    if (!reader) return;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.length) {
          this.buffer += bytesToBinaryString(value);
          if (this.dataListener) {
            const text = this.logDecoder.decode(value, { stream: true });
            if (text) this.dataListener(text);
          }
          this.notify();
        }
      }
    } catch {
      // 讀取中斷（拔線或 cancel）
    } finally {
      this.pumpDone = true;
      this.notify();
    }
  }

  private notify(): void {
    const ws = this.waiters;
    this.waiters = [];
    for (const w of ws) w();
  }

  private waitForData(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== done);
        resolve();
      }, Math.max(1, ms));
      const done = () => {
        clearTimeout(t);
        resolve();
      };
      this.waiters.push(done);
    });
  }

  clearBuffer(): void {
    this.buffer = '';
  }

  async writeBytes(data: Uint8Array): Promise<void> {
    if (!this.writer) throw new Error('序列埠寫入未就緒');
    await this.writer.write(data);
  }

  async writeText(text: string): Promise<void> {
    await this.writeBytes(encoder.encode(text));
  }

  /** 等待緩衝出現 marker，回傳（UTF-8 解碼後）到 marker 為止的內容並從緩衝移除 */
  async readUntil(marker: string, timeoutMs = 4000): Promise<string> {
    return binaryStringToText(await this.readUntilBinary(marker, timeoutMs));
  }

  private async readUntilBinary(marker: string, timeoutMs: number): Promise<string> {
    if (!this.reader) throw new Error('序列埠讀取未就緒');
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const idx = this.buffer.indexOf(marker);
      if (idx !== -1) {
        const out = this.buffer.slice(0, idx + marker.length);
        this.buffer = this.buffer.slice(idx + marker.length);
        return out;
      }
      if (this.pumpDone) throw new Error('裝置連線已中斷，請確認傳輸線');
      const remain = deadline - Date.now();
      if (remain <= 0) {
        throw new Error(`等待裝置回應逾時（預期 "${JSON.stringify(marker).slice(1, -1)}"）`);
      }
      await this.waitForData(remain);
    }
  }

  /** 讀取精確數量的位元組（raw-paste 流量控制用） */
  private async readBytes(n: number, timeoutMs: number): Promise<string> {
    const deadline = Date.now() + timeoutMs;
    while (this.buffer.length < n) {
      if (this.pumpDone) throw new Error('裝置連線已中斷，請確認傳輸線');
      const remain = deadline - Date.now();
      if (remain <= 0) throw new Error('等待裝置回應逾時');
      await this.waitForData(remain);
    }
    const out = this.buffer.slice(0, n);
    this.buffer = this.buffer.slice(n);
    return out;
  }

  async enterRawRepl(attempts = 3): Promise<void> {
    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        // 先跳出可能殘留的 raw 模式，再連續 Ctrl-C 中斷 main.py（boot.py 保護模式下可能需要多次）
        await this.writeBytes(new Uint8Array([0x0d, 0x02, 0x03, 0x03]));
        await sleep(150 + i * 150);
        await this.writeBytes(new Uint8Array([0x03]));
        await sleep(80);
        this.clearBuffer();
        await this.writeBytes(new Uint8Array([0x01]));
        await this.readUntilBinary(RAW_REPL_BANNER, 2000 + i * 1000);
        // 清掉 banner 之後殘留的資料
        await sleep(20);
        this.clearBuffer();
        return;
      } catch (err) {
        lastErr = err;
      }
    }
    throw new Error(
      `無法讓 AI Passport 進入傳輸模式（${(lastErr as Error)?.message || '無回應'}）。請拔插 USB 後再試一次。`
    );
  }

  /** 一般 raw 模式：分段寫入以免裝置 stdin 緩衝溢位 */
  private async sendRawCode(code: Uint8Array): Promise<void> {
    for (let i = 0; i < code.length; i += RAW_WRITE_SLICE) {
      await this.writeBytes(code.subarray(i, i + RAW_WRITE_SLICE));
      if (i + RAW_WRITE_SLICE < code.length) await sleep(RAW_WRITE_GAP_MS);
    }
    await this.writeBytes(new Uint8Array([0x04])); // Ctrl-D 執行
    await this.readUntilBinary('OK', 5000);
  }

  /**
   * raw-paste 模式（MicroPython ≥ 1.14）：裝置以視窗大小做流量控制。
   * 回傳 false 代表裝置不支援（已回到一般 raw 模式，可改用 sendRawCode）。
   */
  private async sendRawPaste(code: Uint8Array): Promise<boolean> {
    await this.writeBytes(new Uint8Array([0x05, 0x41, 0x01])); // Ctrl-E 'A' 0x01
    const head = await this.readBytes(2, 2000);
    if (head === 'R\x00') return false; // 裝置認得但不支援
    if (head !== 'R\x01') {
      // 不認得 raw-paste：裝置會把它當成一般輸入，回到 raw REPL 提示
      await this.readUntilBinary('w REPL; CTRL-B to exit\r\n>', 2000).catch(() => undefined);
      this.clearBuffer();
      return false;
    }
    const ws = await this.readBytes(2, 2000);
    const windowSize = ws.charCodeAt(0) | (ws.charCodeAt(1) << 8);
    let windowRemain = windowSize;
    let i = 0;
    while (i < code.length) {
      // 處理裝置送來的流量控制位元組
      while (windowRemain === 0 || this.buffer.length > 0) {
        const b = await this.readBytes(1, 5000);
        if (b === '\x01') windowRemain += windowSize;
        else if (b === '\x04') {
          await this.writeBytes(new Uint8Array([0x04]));
          throw new Error('裝置中止了資料接收');
        }
      }
      const n = Math.min(windowRemain, code.length - i);
      await this.writeBytes(code.subarray(i, i + n));
      windowRemain -= n;
      i += n;
    }
    await this.writeBytes(new Uint8Array([0x04]));
    await this.readUntilBinary('\x04', 5000); // 裝置確認收到結尾
    return true;
  }

  async execRaw(pythonCode: string, timeoutMs = 8000): Promise<string> {
    const code = encoder.encode(pythonCode);
    let sent = false;
    if (this.rawPasteSupported !== false) {
      try {
        sent = await this.sendRawPaste(code);
      } catch (err) {
        if (this.rawPasteSupported === true) throw err;
        sent = false;
        this.clearBuffer();
      }
      if (this.rawPasteSupported === null) this.rawPasteSupported = sent;
    }
    if (!sent) {
      await this.sendRawCode(code);
    }
    const out = binaryStringToText(await this.readUntilBinary('\x04', timeoutMs));
    const errOut = binaryStringToText(await this.readUntilBinary('\x04', 5000));
    await this.readUntilBinary('>', 2000).catch(() => undefined);
    const stdout = out.slice(0, -1);
    const stderr = errOut.slice(0, -1).trim();
    if (stderr) {
      throw new Error(`裝置執行錯誤：${stderr}`);
    }
    return stdout;
  }

  /** 查詢裝置上檔案的 SHA-256（不存在回 null；裝置無 hashlib 時回 undefined） */
  async remoteSha256(paths: string[]): Promise<Record<string, string | null | undefined>> {
    const code =
      'import os\n' +
      'try:\n import hashlib as _h, ubinascii as _ub\nexcept ImportError:\n _h=None\n' +
      `for _p in ${JSON.stringify(paths)}:\n` +
      ' try:\n  os.stat(_p)\n except OSError:\n  print("H",_p,"-")\n  continue\n' +
      ' if _h is None:\n  print("H",_p,"?")\n  continue\n' +
      ' _x=_h.sha256()\n _f=open(_p,"rb")\n while True:\n  _c=_f.read(1024)\n  if not _c:\n   break\n  _x.update(_c)\n' +
      ' _f.close()\n print("H",_p,_ub.hexlify(_x.digest()).decode())\n';
    const out = await this.execRaw(code, 20000);
    const result: Record<string, string | null | undefined> = {};
    for (const line of out.split(/\r?\n/)) {
      const m = line.match(/^H (\S+) (\S+)$/);
      if (!m) continue;
      result[m[1]] = m[2] === '-' ? null : m[2] === '?' ? undefined : m[2];
    }
    return result;
  }

  /**
   * 寫入暫存檔 path.tmp 並驗證大小（與 SHA-256，若雙方都支援）。不改名，由 commitFiles 統一處理。
   */
  async writeFileToTemp(path: string, content: string | Uint8Array): Promise<string> {
    const bytes = toBytes(content);
    const tmp = `${path}.tmp`;
    await this.execRaw(`import ubinascii as _ub\n_f = open(${JSON.stringify(tmp)}, "wb")\n`);
    try {
      for (let i = 0; i < bytes.length; i += FILE_CHUNK_BYTES) {
        const b64 = bytesToBase64(bytes.subarray(i, i + FILE_CHUNK_BYTES));
        await this.execRaw(`_f.write(_ub.a2b_base64("${b64}"))\n`);
      }
    } finally {
      await this.execRaw(`_f.close()\ndel _f\n`).catch(() => undefined);
    }
    const sizeOut = await this.execRaw(`import os\nprint("SZ", os.stat(${JSON.stringify(tmp)})[6])\n`);
    const sz = Number((sizeOut.match(/SZ (\d+)/) || [])[1]);
    if (sz !== bytes.length) {
      throw new Error(`檔案 ${path} 傳輸不完整（裝置 ${sz} / 預期 ${bytes.length} bytes），請重試`);
    }
    const local = await sha256Hex(bytes);
    if (local) {
      const remote = (await this.remoteSha256([tmp]))[tmp];
      if (typeof remote === 'string' && remote !== local) {
        throw new Error(`檔案 ${path} 驗證失敗（內容不一致），請重試`);
      }
    }
    return tmp;
  }

  /** 把所有暫存檔一次改名為正式檔名；FatFS 不允許覆蓋時先刪除舊檔再改名 */
  async commitFiles(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    const code =
      'import os\n' +
      `for _p in ${JSON.stringify(paths)}:\n` +
      ' try:\n  os.rename(_p + ".tmp", _p)\n except OSError:\n' +
      '  try:\n   os.remove(_p)\n  except OSError:\n   pass\n' +
      '  os.rename(_p + ".tmp", _p)\n';
    await this.execRaw(code, 10000);
  }

  /** 舊 API：直接寫入並改名（相容既有呼叫） */
  async writeFile(path: string, content: string | Uint8Array): Promise<void> {
    await this.writeFileToTemp(path, content);
    await this.commitFiles([path]);
  }

  async removeTempFiles(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await this.execRaw(
      `import os\nfor _p in ${JSON.stringify(paths)}:\n try:\n  os.remove(_p + ".tmp")\n except OSError:\n  pass\n`
    ).catch(() => undefined);
  }

  async softResetAndClose(onLog?: (line: string) => void, listenMs = BOOT_LOG_LISTEN_MS): Promise<string | null> {
    // 開始收集開機日誌
    this.clearBuffer();
    let logAcc = '';
    this.dataListener = (text) => {
      logAcc += text;
      onLog?.(text);
    };
    // Ctrl-B 回到正常 REPL，Ctrl-D 觸發軟重啟並執行 boot.py / main.py
    await this.writeBytes(new Uint8Array([0x02]));
    await sleep(100);
    await this.writeBytes(new Uint8Array([0x04]));

    // 以「總期限」監聽開機日誌（不因短暫沉默就提早結束），抓到錯誤標記即可提早結束
    const deadline = Date.now() + listenMs;
    while (Date.now() < deadline && !this.pumpDone) {
      if (/===PASSPORT_TRACEBACK_END===|===PASSPORT_SAFE_MODE===[\s\S]*REASON:[^\n]*\n/.test(logAcc)) {
        await this.waitForData(300);
        break;
      }
      await this.waitForData(deadline - Date.now());
    }
    this.dataListener = null;

    await this.close();
    return extractDeviceTraceback(logAcc);
  }

  async close(): Promise<void> {
    this.dataListener = null;
    try {
      await this.reader?.cancel();
    } catch {
      // ignore
    }
    try {
      await this.pumpPromise;
    } catch {
      // ignore
    }
    try {
      this.reader?.releaseLock();
    } catch {
      // ignore
    }
    try {
      this.writer?.releaseLock();
    } catch {
      // ignore
    }
    this.reader = null;
    this.writer = null;
    try {
      await this.port.close();
    } catch {
      // ignore
    }
  }
}

/**
 * 兩段式 API 第 1 段：在使用者點擊的「第一時間」呼叫以取得序列埠（之前不可有長時間 await），
 * 再把回傳的 port 交給 syncViaRawRepl / flashFullFirmwareOverUsb 的 options.port。
 */
export async function requestAiPassportPort(options?: SerialPortRequestOptions): Promise<SerialPort> {
  return requestCrossPlatformSerialPort(options);
}

export interface RawReplSyncOptions extends SerialPortRequestOptions {
  /** 已由 requestAiPassportPort 取得的序列埠；未提供時本函式會在第一步就跳出選擇視窗 */
  port?: SerialPort;
  /** 不比對雜湊，強制重寫所有檔案 */
  forceAll?: boolean;
  /** 開機日誌監聽總期限（毫秒） */
  bootLogListenMs?: number;
}

export async function syncViaRawRepl(
  mainPy: string,
  onProgress?: (percent: number, message: string) => void,
  onLog?: (text: string) => void,
  customSvgAssets?: Record<string, string>,
  media?: PlatformMediaBundle,
  options: RawReplSyncOptions = {}
): Promise<{ detectedTraceback: string | null; skippedFiles?: string[] }> {
  onProgress?.(5, '請選擇已插上電腦或手機的 AI Passport 裝置...');
  // 重要：requestPort 必須在任何長時間 await（編譯貼圖）之前呼叫，否則使用者手勢會過期
  const port = options.port ?? (await requestCrossPlatformSerialPort(options));
  onProgress?.(8, '正在準備作品檔案...');
  const compiledBitmaps = await compileBitmapsForApp(mainPy, customSvgAssets);
  const session = new RawReplSession(port);
  const written: string[] = [];

  try {
    await session.open();
    onProgress?.(15, '正在喚醒 AI Passport 並切換傳輸模式...');
    await session.enterRawRepl();

    // 音訊：含 platform_media.py 與錄音 .raw（每段最大約 96 KB，USB 傳輸需要較久）
    const files = getVfsSourceFiles(mainPy, compiledBitmaps, media).map((f) => ({
      path: `/${f.name}`,
      bytes: toBytes(f.content),
    }));
    // main.py 最後改名，降低半途中斷時新舊混搭的機會
    files.sort((a, b) => Number(a.path === '/main.py') - Number(b.path === '/main.py'));

    // 比對裝置上既有檔案，內容相同就跳過
    const skipped: string[] = [];
    let toWrite = files;
    if (!options.forceAll) {
      onProgress?.(20, '正在檢查 AI Passport 上已有的檔案...');
      try {
        const remote = await session.remoteSha256(files.map((f) => f.path));
        const kept: typeof files = [];
        for (const f of files) {
          const r = remote[f.path];
          const local = typeof r === 'string' ? await sha256Hex(f.bytes) : null;
          if (local && r === local) skipped.push(f.path);
          else kept.push(f);
        }
        toWrite = kept;
      } catch {
        toWrite = files;
      }
    }

    const totalBytes = toWrite.reduce((a, f) => a + f.bytes.length, 0) || 1;
    let doneBytes = 0;
    for (let i = 0; i < toWrite.length; i++) {
      const f = toWrite[i];
      const pct = 25 + Math.round((doneBytes / totalBytes) * 60);
      onProgress?.(pct, `正在傳送 ${f.path.slice(1)} (${i + 1}/${toWrite.length})...`);
      await session.writeFileToTemp(f.path, f.bytes);
      written.push(f.path);
      doneBytes += f.bytes.length;
    }
    onProgress?.(86, '正在套用新檔案...');
    await session.commitFiles(written);
    written.length = 0;

    onProgress?.(90, '傳送完成！正在重啟 AI Passport 並檢查啟動狀態...');
    const detectedTraceback = await session.softResetAndClose(onLog, options.bootLogListenMs);
    onProgress?.(100, detectedTraceback ? '已同步，但偵測到實機執行錯誤！' : '同步成功！作品已在 AI Passport 上啟動囉！');
    return { detectedTraceback, skippedFiles: skipped };
  } catch (err) {
    await session.removeTempFiles(written);
    await session.close();
    throw err;
  }
}
