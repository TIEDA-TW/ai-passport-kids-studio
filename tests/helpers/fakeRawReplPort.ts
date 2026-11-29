// 以 MicroPython WebAssembly 模擬一台「會講 Raw REPL 的 ESP32」序列埠，供 mpremoteWeb 測試
// 支援：Ctrl-A 進入 raw、Ctrl-B 離開、Ctrl-D 執行／軟重啟、raw-paste（Ctrl-E A 0x01）流量控制
import type { NodeMp } from './micropythonNode';

export interface FakeReplOptions {
  supportsRawPaste?: boolean;
  /** raw-paste 視窗大小 */
  windowSize?: number;
  /** 軟重啟後送出的開機日誌（可分段，模擬間隔） */
  bootLog?: Array<{ delayMs: number; text: string }>;
  /** 每次 exec 前呼叫，可用來注入錯誤 */
  beforeExec?: (code: string) => string | void;
}

const enc = new TextEncoder();

export class FakeRawReplPort {
  readable: ReadableStream<Uint8Array> | null = null;
  writable: WritableStream<Uint8Array> | null = null;
  private ctrl: ReadableStreamDefaultController<Uint8Array> | null = null;
  private mode: 'friendly' | 'raw' | 'paste' = 'friendly';
  private code: number[] = [];
  private pastePrefix: number[] = [];
  private pasteReceivedInWindow = 0;
  execCount = 0;
  pasteExecCount = 0;
  opened = false;
  closed = false;

  constructor(
    private mp: NodeMp,
    private out: string[],
    private opts: FakeReplOptions = {}
  ) {}

  async open(_opts: { baudRate: number }): Promise<void> {
    this.opened = true;
    this.readable = new ReadableStream<Uint8Array>({
      start: (c) => {
        this.ctrl = c;
      },
      cancel: () => {
        this.ctrl = null;
      },
    });
    this.writable = new WritableStream<Uint8Array>({
      write: (chunk) => {
        for (const b of chunk) this.onByte(b);
      },
    });
  }

  async close(): Promise<void> {
    this.closed = true;
  }

  private emit(data: string | Uint8Array): void {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    try {
      this.ctrl?.enqueue(bytes);
    } catch {
      // 已關閉
    }
  }

  private emitBinary(bin: string): void {
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    this.emit(u);
  }

  private onByte(b: number): void {
    if (this.mode === 'paste') {
      if (b === 0x04) {
        this.emit('\x04');
        this.mode = 'raw';
        this.pasteExecCount++;
        this.execute(new TextDecoder().decode(new Uint8Array(this.code)), false);
        this.code = [];
        return;
      }
      this.code.push(b);
      this.pasteReceivedInWindow++;
      const ws = this.opts.windowSize ?? 128;
      if (this.pasteReceivedInWindow >= ws) {
        this.pasteReceivedInWindow = 0;
        this.emit('\x01');
      }
      return;
    }
    if (this.mode === 'friendly') {
      if (b === 0x01) {
        this.mode = 'raw';
        this.code = [];
        this.emit('raw REPL; CTRL-B to exit\r\n>');
      } else if (b === 0x04) {
        this.softReboot();
      }
      return;
    }
    // raw 模式
    if (this.pastePrefix.length > 0 || (b === 0x05 && this.code.length === 0)) {
      this.pastePrefix.push(b);
      if (this.pastePrefix.length === 3) {
        const ok = this.pastePrefix[1] === 0x41 && this.pastePrefix[2] === 0x01;
        this.pastePrefix = [];
        if (ok && this.opts.supportsRawPaste !== false) {
          const ws = this.opts.windowSize ?? 128;
          this.mode = 'paste';
          this.pasteReceivedInWindow = 0;
          this.emitBinary('R\x01' + String.fromCharCode(ws & 0xff, (ws >> 8) & 0xff));
        } else {
          this.emit('R\x00');
        }
      }
      return;
    }
    if (b === 0x01) {
      this.code = [];
      this.emit('raw REPL; CTRL-B to exit\r\n>');
    } else if (b === 0x02) {
      this.mode = 'friendly';
      this.emit('\r\n>>> ');
    } else if (b === 0x03) {
      this.code = [];
    } else if (b === 0x04) {
      const src = new TextDecoder().decode(new Uint8Array(this.code));
      this.code = [];
      this.execute(src, true);
    } else {
      this.code.push(b);
    }
  }

  private execute(src: string, sendOk: boolean): void {
    this.execCount++;
    if (sendOk) this.emit('OK');
    const injected = this.opts.beforeExec?.(src);
    if (typeof injected === 'string') {
      this.emit(`\x04${injected}\x04>`);
      return;
    }
    const before = this.out.length;
    let err = '';
    try {
      this.mp.runPython(src);
    } catch (e) {
      err = `Traceback (most recent call last):\n${(e as Error).message}`;
    }
    const lines = this.out.splice(before);
    const stdout = lines.length ? lines.join('\r\n') + '\r\n' : '';
    this.emit(`${stdout}\x04${err}\x04>`);
  }

  private softReboot(): void {
    this.emit('MPY: soft reboot\r\n');
    for (const part of this.opts.bootLog || []) {
      setTimeout(() => this.emit(part.text), part.delayMs);
    }
  }

  /** 測試用：讀取模擬裝置上的檔案 */
  readFile(path: string): string {
    const before = this.out.length;
    this.mp.runPython(`import ubinascii\nprint('F:' + ubinascii.hexlify(open(${JSON.stringify(path)}, 'rb').read()).decode())`);
    const line = this.out.splice(before).find((l) => l.startsWith('F:')) || 'F:';
    const hex = line.slice(2);
    const bytes = new Uint8Array(hex.length / 2);
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    return new TextDecoder().decode(bytes);
  }

  exists(path: string): boolean {
    const before = this.out.length;
    this.mp.runPython(`import os\ntry:\n    os.stat(${JSON.stringify(path)})\n    print('E:1')\nexcept OSError:\n    print('E:0')`);
    return this.out.splice(before).includes('E:1');
  }
}
