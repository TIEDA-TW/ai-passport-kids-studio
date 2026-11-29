import { STALE_DEVICE_FILES, getVfsSourceFiles } from './binPackager';
import type { PlatformMediaBundle } from './mediaInjector';
import { compileBitmapsForApp } from './bitmapCompiler';
import {
  DeviceTransportError,
  OperationTimeoutError,
  baseDiagnostics,
  escapePreview,
  forceReleaseSerialPort,
  isDeviceTransportError,
  isUsbSerialJtag,
  requestCrossPlatformSerialPort,
  settleWithin,
  withTimeout,
  type DeviceFailureKind,
  type SerialPortRequestOptions,
} from './serialTransport';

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
/**
 * 單次寫入期限。ESP32-C3 USB-Serial-JTAG 的韌體若不讀 CDC 資料（例如原廠 ESP-IDF 系統沒有安裝 USJ 驅動），
 * 硬體只收下第一個 64 bytes 封包，之後主機的 transferOut 會一直收到 NAK、promise 永遠不結束。
 * 因此每次寫入都要有期限，逾時就判定「裝置沒有在讀取」。
 */
export const DEFAULT_WRITE_TIMEOUT_MS = 3000;
/** 開啟序列埠＋探測＋進入 Raw REPL 的整體看門狗 */
export const CONNECT_WATCHDOG_MS = 12000;
/** 快速探測期限（硬期限：不因持續收到資料而延長，參考 ViperIDE rawmode.js probeRepl 的做法） */
export const PROBE_WINDOW_MS = 1500;

/** 看得出是 MicroPython 的回應（提示字元、raw REPL 標語、開機標語、本平台 boot.py 的標記） */
const MICROPYTHON_MARKERS = /(>>> |raw REPL; CTRL-B to exit|MicroPython v\d|Type "help\(\)" for more information|Traceback \(most recent call last\)|===PASSPORT_|MPY: soft reboot)/;
/** ESP-IDF 原廠系統的日誌樣式，例如 "I (1234) bsp: ..." 或原廠 main.c 的開機字串 */
const ESP_IDF_LOG = /(^|[\r\n])(\x1b\[[0-9;]*m)?[IWEDV] \(\d+\) [\w.-]+:|FoloToy AI Passport BSP demo/;

export interface ProbeResult {
  kind: 'micropython' | DeviceFailureKind;
  bytes: number;
  preview: string;
  raw: string;
}

/** 依探測時收到的資料判斷掌機目前的系統 */
export function classifyProbeResponse(raw: string, writeTimedOut = false): ProbeResult['kind'] {
  if (MICROPYTHON_MARKERS.test(raw)) return 'micropython';
  if (raw.length === 0) return 'no-response';
  if (ESP_IDF_LOG.test(raw)) return 'factory-firmware';
  if (writeTimedOut) return 'no-response';
  return 'not-micropython';
}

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

  /** 曾發生寫入逾時：串流可能卡著一個永遠不會結束的 transfer，之後不可再寫，關閉時必須強制釋放 */
  poisoned = false;
  /** 開機以來從裝置收到的總位元組數（診斷用） */
  totalReceived = 0;
  private writeTimeoutMs: number;
  private closed = false;

  constructor(
    private port: SerialPort,
    opts: { writeTimeoutMs?: number } = {}
  ) {
    this.writeTimeoutMs = opts.writeTimeoutMs ?? DEFAULT_WRITE_TIMEOUT_MS;
  }

  async open(timeoutMs = 6000): Promise<void> {
    try {
      await withTimeout(this.port.open({ baudRate: 115200 }), timeoutMs, '開啟序列埠');
    } catch (err) {
      if (err instanceof OperationTimeoutError) this.poisoned = true;
      throw err;
    }
    if (!this.port.readable || !this.port.writable) {
      throw new Error('無法開啟序列埠讀寫串流');
    }
    this.reader = this.port.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.pumpPromise = this.pump();
  }

  /** 設定即時資料監聽（UTF-8 解碼後的文字） */
  setDataListener(fn: ((text: string) => void) | null): void {
    this.dataListener = fn;
  }

  isPumpDone(): boolean {
    return this.pumpDone;
  }

  waitForDataPublic(ms: number): Promise<void> {
    return this.waitForData(ms);
  }

  /** 原始緩衝的快照（診斷用，不會清除緩衝） */
  peekBuffer(): string {
    return this.buffer;
  }

  /**
   * 快速探測：送出 Enter、Ctrl-C ×2（中斷執行中的作品）與 Ctrl-B（讓 MicroPython 從 raw 或一般 REPL 印出標語與 >>>），
   * 一次寫入一個封包（USB-Serial-JTAG 硬體即使韌體不讀也收得下 64 bytes，不會因第二次寫入卡住）。
   * 以硬期限收集回應：看到 MicroPython 標記就提早結束。
   */
  async probe(windowMs = PROBE_WINDOW_MS): Promise<ProbeResult> {
    this.clearBuffer();
    let writeTimedOut = false;
    try {
      await this.writeBytes(new Uint8Array([0x0d, 0x03, 0x03, 0x02]));
    } catch (err) {
      if (!(err instanceof OperationTimeoutError)) throw err;
      writeTimedOut = true;
    }
    const deadline = Date.now() + windowMs;
    while (!writeTimedOut && Date.now() < deadline && !this.pumpDone) {
      if (MICROPYTHON_MARKERS.test(this.buffer)) {
        await this.waitForData(80); // 讓提示字元後的殘餘資料進來
        break;
      }
      await this.waitForData(deadline - Date.now());
    }
    const raw = this.buffer;
    return {
      kind: classifyProbeResponse(raw, writeTimedOut),
      bytes: raw.length,
      preview: escapePreview(raw),
      raw,
    };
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
          this.totalReceived += value.length;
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
    if (this.poisoned) throw new Error('序列埠寫入已失效（先前寫入逾時）');
    try {
      await withTimeout(this.writer.write(data), this.writeTimeoutMs, '寫入裝置');
    } catch (err) {
      if (err instanceof OperationTimeoutError) this.poisoned = true;
      throw err;
    }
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

  /** 刪除裝置上的檔案（不存在就略過） */
  async removeFiles(paths: string[]): Promise<void> {
    if (paths.length === 0) return;
    await this.execRaw(
      `import os\nfor _p in ${JSON.stringify(paths)}:\n try:\n  os.remove(_p)\n except OSError:\n  pass\n`
    );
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

  /**
   * 釋放所有資源；每一步都有期限，保證一定會結束。
   * 寫入曾逾時（poisoned）時，先強制關閉底層 USB 裝置讓懸空的 transfer 失敗，
   * 否則 writer.abort()／port.close() 會等那個永遠不結束的 write 而一起卡死。
   */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.dataListener = null;
    const reader = this.reader;
    const writer = this.writer;
    this.reader = null;
    this.writer = null;

    if (this.poisoned) {
      await forceReleaseSerialPort(this.port);
    }
    await settleWithin(reader?.cancel(), 800);
    await settleWithin(this.pumpPromise, 800);
    try {
      reader?.releaseLock();
    } catch {
      // ignore
    }
    if (writer) {
      if (this.poisoned) {
        // 不 await：abort 會等進行中的 write；裝置已強制關閉時它會隨之結束
        void writer.abort().catch(() => undefined);
      } else {
        try {
          writer.releaseLock();
        } catch {
          // ignore
        }
      }
    }
    if (!this.poisoned) {
      const ok = await settleWithin(
        (async () => {
          try {
            await this.port.close();
          } catch {
            // ignore
          }
        })(),
        1500
      );
      if (!ok) await forceReleaseSerialPort(this.port);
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
  /** 單次寫入期限（毫秒），預設 DEFAULT_WRITE_TIMEOUT_MS */
  writeTimeoutMs?: number;
  /** 開啟＋探測＋進入傳輸模式的整體看門狗（毫秒），預設 CONNECT_WATCHDOG_MS */
  connectWatchdogMs?: number;
  /** 探測期限（毫秒），預設 PROBE_WINDOW_MS */
  probeWindowMs?: number;
}

const FAILURE_MESSAGES: Record<DeviceFailureKind, string> = {
  'no-response':
    '掌機沒有回應傳輸指令。這台掌機可能還是原廠系統，或還沒裝過本平台的底座，需要先做一次「完整安裝」。',
  'factory-firmware':
    '這台掌機目前是原廠系統，不是本平台的系統，需要先做一次「完整安裝」才能快速同步。',
  'not-micropython':
    '這台掌機目前不是本平台的系統（例如原廠系統），需要先做一次「完整安裝」。',
  timeout: '連線掌機逾時，掌機一直沒有完成切換傳輸模式。請拔插 USB 線再試，或改用「完整安裝」。',
  failed: '傳送沒有成功。',
};

/** 把任何錯誤包成帶診斷資訊的 DeviceTransportError（已是的話補上步驟資訊） */
function toTransportError(
  err: unknown,
  port: SerialPort,
  step: string,
  probe: ProbeResult | null,
  kind?: DeviceFailureKind
): DeviceTransportError {
  if (isDeviceTransportError(err)) return err;
  const raw = (err as Error)?.message || String(err);
  const k: DeviceFailureKind = kind ?? (err instanceof OperationTimeoutError ? 'timeout' : 'failed');
  const diag = {
    ...baseDiagnostics(port, step),
    ...(probe ? { probeBytes: probe.bytes, probePreview: probe.preview } : {}),
    error: raw,
  };
  // failed：保留原本具體的錯誤說明（例如裝置執行錯誤、檔案驗證失敗）
  const msg = k === 'failed' ? raw : FAILURE_MESSAGES[k];
  return new DeviceTransportError(msg, k, diag);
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
  const session = new RawReplSession(port, { writeTimeoutMs: options.writeTimeoutMs });
  const written: string[] = [];
  let step = 'open';
  let probe: ProbeResult | null = null;

  try {
    // 整體看門狗：開啟＋探測＋進入 Raw REPL 不可超過期限（逾時就強制釋放序列埠，畫面一定會結束轉圈）
    const connect = (async () => {
      await session.open();
      onProgress?.(15, '正在喚醒 AI Passport 並切換傳輸模式...');
      step = 'probe';
      probe = await session.probe(options.probeWindowMs);
      if (probe.kind !== 'micropython') {
        // 不是本平台的 MicroPython 底座（或完全沒回應）：快速失敗，不再重試拖時間
        throw toTransportError(new Error(`probe: ${probe.kind}`), port, step, probe, probe.kind);
      }
      step = 'enter-raw-repl';
      await session.enterRawRepl();
    })();
    try {
      await withTimeout(connect, options.connectWatchdogMs ?? CONNECT_WATCHDOG_MS, '連線掌機');
    } catch (err) {
      if (err instanceof OperationTimeoutError && err.message.startsWith('連線掌機')) {
        session.poisoned = true; // 還有東西卡在串流上：關閉時走強制釋放
        connect.catch(() => undefined);
      }
      throw err;
    }
    step = 'transfer';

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
    // 舊版留下的 passport.py 等會比新的 .mpy 優先被 import（MicroPython 先找 .py），改名前先刪掉
    await session.removeFiles(STALE_DEVICE_FILES.map((n) => `/${n}`));
    await session.commitFiles(written);
    written.length = 0;

    onProgress?.(90, '傳送完成！正在重啟 AI Passport 並檢查啟動狀態...');
    step = 'soft-reset';
    const detectedTraceback = await session.softResetAndClose(onLog, options.bootLogListenMs);
    onProgress?.(100, detectedTraceback ? '已同步，但偵測到實機執行錯誤！' : '同步成功！作品已在 AI Passport 上啟動囉！');
    return { detectedTraceback, skippedFiles: skipped };
  } catch (err) {
    if (!session.poisoned && written.length > 0) await session.removeTempFiles(written);
    await session.close();
    throw toTransportError(err, port, step, probe);
  }
}

// ---------------------------------------------------------------------------
// 給大人用的診斷工具：讀取掌機開機訊息
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 實機效能統計：SDK 的 passport.start 每 2 秒印一行
// ===PASSPORT_PERF=== fps=18.5 target=20 frame_ms=42 max_ms=80 logic_ms=8 draw_ms=12 spi_ms=20 spi_kb=90 bands=6.0 io=0 gc=1 late=3 rle=0 bmp_kb=9 free=51234
// ---------------------------------------------------------------------------

export interface PerfSample {
  fps: number;
  target: number;
  frameMs: number;
  maxMs: number;
  logicMs: number;
  drawMs: number;
  spiMs: number;
  spiKb: number;
  bands: number;
  io: number;
  gc: number;
  late: number;
  rle: number;
  bmpKb: number;
  free: number;
}

const PERF_KEYS: Record<string, keyof PerfSample> = {
  fps: 'fps',
  target: 'target',
  frame_ms: 'frameMs',
  max_ms: 'maxMs',
  logic_ms: 'logicMs',
  draw_ms: 'drawMs',
  spi_ms: 'spiMs',
  spi_kb: 'spiKb',
  bands: 'bands',
  io: 'io',
  gc: 'gc',
  late: 'late',
  rle: 'rle',
  bmp_kb: 'bmpKb',
  free: 'free',
};

/** 從序列輸出中找出所有 ===PASSPORT_PERF=== 行（缺欄位的以 0 補） */
export function parsePerfLines(text: string): PerfSample[] {
  const out: PerfSample[] = [];
  for (const line of text.split(/\r?\n/)) {
    const at = line.indexOf('===PASSPORT_PERF===');
    // free= 是最後一欄：沒有它代表這行在錄製結束時被截斷
    if (at < 0 || !/\bfree=\d+/.test(line)) continue;
    const s: PerfSample = { fps: 0, target: 0, frameMs: 0, maxMs: 0, logicMs: 0, drawMs: 0, spiMs: 0, spiKb: 0, bands: 0, io: 0, gc: 0, late: 0, rle: 0, bmpKb: 0, free: 0 };
    let any = false;
    for (const m of line.slice(at).matchAll(/([a-z_]+)=(-?\d+(?:\.\d+)?)/g)) {
      const k = PERF_KEYS[m[1]];
      if (k) {
        s[k] = Number(m[2]);
        any = true;
      }
    }
    if (any && s.fps >= 0) out.push(s);
  }
  return out;
}

/** 主要瓶頸：smooth = 已接近目標幀率；logic = 作品自己的程式；draw = SDK 畫圖；spi = 傳到螢幕；io = 一直讀檔 */
export type PerfBottleneck = 'smooth' | 'logic' | 'draw' | 'spi' | 'io';

export interface PerfSummary {
  samples: number;
  fps: number;
  /** 最慢的那 2 秒的幀率 */
  worstFps: number;
  target: number;
  frameMs: number;
  maxMs: number;
  logicMs: number;
  drawMs: number;
  spiMs: number;
  io: number;
  late: number;
  /** 貼圖快取放不下、退回慢速畫法的次數（每 2 秒） */
  rle: number;
  minFree: number;
  bottleneck: PerfBottleneck;
  /** 剩餘記憶體偏低（< 20 KB） */
  lowMemory: boolean;
}

/**
 * 整理成給家長看的摘要。第一筆包含開機載入，樣本夠多時略過；
 * 重開機後多半先停在靜止的標題畫面（差異更新 → 幾乎不花時間），所以只用「畫面有在變」(bands > 0) 的樣本判斷，
 * 免得把卡頓的遊玩畫面平均成「很順暢」。
 */
export function summarizePerf(samples: PerfSample[]): PerfSummary | null {
  if (!samples.length) return null;
  const all = samples.length > 2 ? samples.slice(1) : samples;
  const active = all.filter((s) => s.bands > 0);
  const use = active.length ? active : all;
  const avg = (k: keyof PerfSample) => use.reduce((a, s) => a + s[k], 0) / use.length;
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const target = use[use.length - 1].target || 20;
  const fps = r1(avg('fps'));
  const logicMs = Math.round(avg('logicMs'));
  const drawMs = Math.round(avg('drawMs'));
  const spiMs = Math.round(avg('spiMs'));
  const io = r1(avg('io'));
  const worstFps = Math.min(...use.map((s) => s.fps));
  let bottleneck: PerfBottleneck = 'smooth';
  if (fps < target * 0.85 || worstFps < target * 0.6) {
    if (io >= 5) bottleneck = 'io';
    else if (logicMs >= drawMs && logicMs >= spiMs) bottleneck = 'logic';
    else bottleneck = drawMs >= spiMs ? 'draw' : 'spi';
  }
  const minFree = Math.min(...use.map((s) => s.free));
  return {
    samples: use.length,
    fps,
    worstFps,
    target,
    frameMs: Math.round(avg('frameMs')),
    maxMs: Math.max(...use.map((s) => s.maxMs)),
    logicMs,
    drawMs,
    spiMs,
    io,
    late: Math.round(avg('late')),
    rle: Math.round(avg('rle')),
    minFree,
    bottleneck,
    lowMemory: minFree > 0 && minFree < 20000,
  };
}

export interface BootLogResult {
  text: string;
  bytes: number;
  usbId: string;
  adapter: string;
  platform: string;
  /** 使用的重開方式 */
  resetMethod: 'usb-jtag-rts' | 'ctrl-d' | 'none';
  /** 擷取過程中的非致命錯誤 */
  notes: string[];
}

/**
 * 重新啟動掌機並擷取約 durationMs 的序列輸出（原文）。不依賴 REPL：
 * - ESP32-C3 USB-Serial-JTAG（303A:1001）：以 RTS 脈衝做硬體重置（與 esptool-js HardReset 相同：DTR 先放低，
 *   因為 DTR 高＋重置會讓晶片進下載模式），不論掌機跑的是原廠系統、MicroPython 或卡在開機迴圈都能看到開機日誌。
 * - 其他介面（CH340 等）或 RTS 沒有作用：改送 Ctrl-C、Ctrl-D 做 MicroPython 軟重啟。
 * 以硬期限結束並強制釋放序列埠，本身不會卡住。
 */
export async function readDeviceBootLog(
  port: SerialPort,
  opts: { durationMs?: number; onText?: (text: string) => void; writeTimeoutMs?: number } = {}
): Promise<BootLogResult> {
  const durationMs = opts.durationMs ?? 8000;
  const session = new RawReplSession(port, { writeTimeoutMs: opts.writeTimeoutMs ?? 1500 });
  const diag = baseDiagnostics(port, 'boot-log');
  const notes: string[] = [];
  let resetMethod: BootLogResult['resetMethod'] = 'none';
  let text = '';
  try {
    await session.open();
    session.setDataListener((t) => {
      text += t;
      opts.onText?.(t);
    });
    const signals = port as unknown as { setSignals?: (s: Record<string, boolean>) => Promise<void> };
    if (isUsbSerialJtag(port) && typeof signals.setSignals === 'function') {
      try {
        await withTimeout(signals.setSignals({ dataTerminalReady: false, requestToSend: false }), 1000, 'DTR');
        await withTimeout(signals.setSignals({ requestToSend: true }), 1000, 'RTS');
        await sleep(100);
        await withTimeout(signals.setSignals({ requestToSend: false }), 1000, 'RTS');
        resetMethod = 'usb-jtag-rts';
      } catch (err) {
        notes.push(`reset: ${(err as Error).message}`);
      }
    }
    const deadline = Date.now() + durationMs;
    let triedSoft = false;
    while (Date.now() < deadline && !session.isPumpDone()) {
      // 1.5 秒內什麼都沒收到：改用 MicroPython 軟重啟（Ctrl-C 中斷、Ctrl-B 回一般 REPL、Ctrl-D 重啟）
      if (!triedSoft && session.totalReceived === 0 && Date.now() > deadline - durationMs + 1500) {
        triedSoft = true;
        try {
          await session.writeBytes(new Uint8Array([0x03, 0x03, 0x02, 0x04]));
          if (resetMethod === 'none') resetMethod = 'ctrl-d';
        } catch (err) {
          notes.push(`ctrl-d: ${(err as Error).message}`);
        }
      }
      await session.waitForDataPublic(Math.min(300, Math.max(1, deadline - Date.now())));
    }
  } catch (err) {
    notes.push(`error: ${(err as Error).message}`);
  } finally {
    await session.close();
  }
  return {
    text,
    bytes: session.totalReceived,
    usbId: diag.usbId,
    adapter: diag.adapter,
    platform: diag.platform,
    resetMethod,
    notes,
  };
}
