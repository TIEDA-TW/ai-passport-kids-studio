import type { SimButton, SimButtonEvent, SimErrorInfo } from '../types/app';
import type { CompiledBitmap } from './bitmapCompiler';
import type { DrawCmd } from './micropythonWorker';

// MicroPython 模擬器主執行緒控制器：管理 Worker 生命週期、240x320 Canvas 繪圖、看門狗、麥克風音量與 Web Audio 音效

const STORAGE_LOCAL_KEY = 'ai_passport_sim_app_data_v1';

export function rgb565ToCss(color: number): string {
  const c = color & 0xffff;
  const r = ((c >> 11) & 0x1f) * (255 / 31);
  const g = ((c >> 5) & 0x3f) * (255 / 63);
  const b = (c & 0x1f) * (255 / 31);
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

export function translateErrorToKidFriendly(rawTraceback: string): SimErrorInfo {
  // 優先擷取最深層指向使用者程式 <stdin> 的行號，避免誤抓最外層 line 1
  const stdinMatches = Array.from(rawTraceback.matchAll(/File\s+"<stdin>",\s+line\s+(\d+)/gi));
  const deepStdinLine = stdinMatches.length > 0 ? Number(stdinMatches[stdinMatches.length - 1][1]) : undefined;
  const fallbackMatch = rawTraceback.match(/line\s+(\d+)/i);
  const line = deepStdinLine ?? (fallbackMatch ? Number(fallbackMatch[1]) : undefined);

  // 擷取最後一行實際 Python 例外類型與訊息（例如 TypeError: ...）
  const tbLines = rawTraceback
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const excLine = [...tbLines].reverse().find((l) => /^[A-Za-z_][A-Za-z0-9_]*(?:Error|Exception)\b/.test(l));
  const excType = excLine ? excLine.split(':')[0].trim() : undefined;

  let baseMsg = '程式在執行時遇到一點小狀況，點下方按鈕讓 AI 老師幫你修好它！';

  if (/SyntaxError|IndentationError/i.test(rawTraceback)) {
    baseMsg = '程式的縮排或標點符號有點小錯誤，AI 老師一秒就能修好！';
  } else if (/NameError|UnboundLocalError/i.test(rawTraceback)) {
    baseMsg = '程式裡有個變數還沒有宣告就先使用或修改了，讓 AI 幫你補齊！';
  } else if (/ImportError|No module named/i.test(rawTraceback)) {
    baseMsg = '用到了 AI Passport 沒內建的套件，讓 AI 換成內建寫法吧！';
  } else if (/TypeError|ValueError/i.test(rawTraceback)) {
    baseMsg = '數字或文字的格式不太對勁，點一下讓 AI 幫你調整！';
  } else if (/timeout|卡住|無窮迴圈/i.test(rawTraceback)) {
    baseMsg = '偵測到程式好像卡在迴圈裡動不了了，讓 AI 幫你改成流暢版！';
  }

  const linePrefix = line ? `第 ${line} 行：` : '';
  const excSuffix = excType ? `（${excType}）` : '';

  return {
    friendlyMessage: `${linePrefix}${baseMsg}${excSuffix}`,
    rawTraceback,
    line,
  };
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export class PassportSimulatorClient {
  private worker: Worker | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private audioCtx: AudioContext | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private bgmTimer: ReturnType<typeof setTimeout> | null = null;
  private bgmState: { notes: Array<[number, number]>; tempoMs: number; loop: boolean; idx: number } | null = null;
  private lastHeartbeat = 0;
  private muted = false;
  private micLevel = 0;
  private bitmaps: Record<string, CompiledBitmap> = {};

  public onStatusChange?: (status: 'booting' | 'running' | 'error' | 'stopped') => void;
  public onError?: (error: SimErrorInfo) => void;
  public onLog?: (line: string) => void;

  public attachCanvas(canvas: HTMLCanvasElement | null): void {
    this.canvas = canvas;
  }

  public setBitmaps(bitmaps: Record<string, CompiledBitmap>): void {
    this.bitmaps = bitmaps;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.worker?.postMessage({ type: 'mute', muted });
    if (muted) {
      if (this.bgmTimer !== null) {
        clearTimeout(this.bgmTimer);
        this.bgmTimer = null;
      }
    } else if (this.bgmState && this.bgmTimer === null) {
      this.scheduleNextBgmNote();
    }
  }

  public setMicLevel(level: number): void {
    this.micLevel = Math.max(0, Math.min(100, Math.round(level)));
    this.worker?.postMessage({ type: 'micLevel', level: this.micLevel });
  }

  private getOrCreateAudioCtx(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return null;
    if (!this.audioCtx) {
      this.audioCtx = new AudioCtor();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  private stopBgm(): void {
    if (this.bgmTimer !== null) {
      clearTimeout(this.bgmTimer);
      this.bgmTimer = null;
    }
    this.bgmState = null;
  }

  private scheduleNextBgmNote(): void {
    if (!this.bgmState || this.muted) return;
    const state = this.bgmState;
    if (state.notes.length === 0) return;

    const [freq, beats] = state.notes[state.idx];
    const stepMs = Math.max(80, state.tempoMs * Math.max(1, beats));

    if (freq > 0) {
      try {
        const ctx = this.getOrCreateAudioCtx();
        if (ctx) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(Math.max(80, Math.min(4000, freq)), ctx.currentTime);
          const dur = Math.min(0.32, (stepMs * 0.72) / 1000);
          gain.gain.setValueAtTime(0.035, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + dur);
        }
      } catch {
        // 瀏覽器未互動前忽略音訊播放錯誤
      }
    }

    state.idx++;
    if (state.idx >= state.notes.length) {
      if (state.loop) {
        state.idx = 0;
      } else {
        this.bgmState = null;
        return;
      }
    }

    this.bgmTimer = setTimeout(() => {
      this.bgmTimer = null;
      this.scheduleNextBgmNote();
    }, stepMs);
  }

  private startBgm(notes: Array<[number, number]>, tempoMs: number, loop: boolean): void {
    this.stopBgm();
    if (!notes || notes.length === 0) return;
    this.bgmState = { notes, tempoMs: Math.max(90, tempoMs), loop, idx: 0 };
    if (!this.muted) {
      this.scheduleNextBgmNote();
    }
  }

  private playTone(hzStart: number, hzEnd: number, ms: number, delay = 0): void {
    try {
      const ctx = this.getOrCreateAudioCtx();
      if (!ctx) return;
      const startAt = ctx.currentTime + delay / 1000;
      const dur = Math.max(0.03, ms / 1000);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'square';
      const f0 = Math.max(80, Math.min(4000, hzStart));
      const f1 = Math.max(80, Math.min(4000, hzEnd));
      osc.frequency.setValueAtTime(f0, startAt);
      if (f1 !== f0) {
        osc.frequency.linearRampToValueAtTime(f1, startAt + dur);
      }
      gain.gain.setValueAtTime(0.06, startAt);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + dur);
    } catch {
      // 忽略瀏覽器尚未互動前的音效限制
    }
  }

  private renderCommands(cmds: DrawCmd[]): void {
    const ctx = this.canvas?.getContext('2d');
    if (!ctx) return;
    ctx.textBaseline = 'top';

    for (const cmd of cmds) {
      const kind = cmd[0];
      if (kind === 'clear') {
        ctx.fillStyle = rgb565ToCss(cmd[1]);
        ctx.fillRect(0, 0, 240, 320);
      } else if (kind === 'pixel') {
        ctx.fillStyle = rgb565ToCss(cmd[3]);
        ctx.fillRect(cmd[1], cmd[2], 1, 1);
      } else if (kind === 'rect') {
        const [, x, y, w, h, color, fill] = cmd;
        const css = rgb565ToCss(color);
        if (fill) {
          ctx.fillStyle = css;
          ctx.fillRect(x, y, w, h);
        } else {
          ctx.strokeStyle = css;
          ctx.lineWidth = 1;
          ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));
        }
      } else if (kind === 'round_rect') {
        const [, x, y, w, h, r, color, fill, border] = cmd;
        drawRoundedRectPath(ctx, x, y, w, h, r);
        if (fill) {
          ctx.fillStyle = rgb565ToCss(color);
          ctx.fill();
        }
        if (!fill || (border !== null && border !== undefined)) {
          ctx.strokeStyle = rgb565ToCss(border ?? color);
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      } else if (kind === 'gradient_v') {
        const [, x, y, w, h, cTop, cBot] = cmd;
        const grad = ctx.createLinearGradient(0, y, 0, y + h);
        grad.addColorStop(0, rgb565ToCss(cTop));
        grad.addColorStop(1, rgb565ToCss(cBot));
        ctx.fillStyle = grad;
        ctx.fillRect(x, y, w, h);
      } else if (kind === 'sprite') {
        const [, grid, sx, sy, palette, scale, flipX] = cmd;
        const sc = Math.max(1, scale);
        for (let ri = 0; ri < grid.length; ri++) {
          const row = grid[ri];
          const n = row.length;
          for (let ci = 0; ci < n; ci++) {
            const ch = row[flipX ? n - 1 - ci : ci];
            if (ch === '.' || ch === ' ') continue;
            const col565 = palette[ch];
            if (col565 === undefined) continue;
            ctx.fillStyle = rgb565ToCss(col565);
            ctx.fillRect(sx + ci * sc, sy + ri * sc, sc, sc);
          }
        }
      } else if (kind === 'bitmap') {
        const [, id, bx, by, scale, flipX] = cmd;
        const bmp = this.bitmaps[id];
        const sc = Math.max(1, scale);
        if (!bmp) {
          // 尚未編譯或找無貼圖時顯示柔和星標佔位
          ctx.strokeStyle = rgb565ToCss(0xfea0);
          ctx.strokeRect(bx + 4, by + 4, 24 * sc, 24 * sc);
        } else {
          const palCss = bmp.palette565.map((c) => rgb565ToCss(c));
          for (let ri = 0; ri < bmp.height; ri++) {
            const rowBytes = bmp.rowsRle[ri];
            if (!rowBytes) continue;
            const py = by + ri * sc;
            let col = 0;
            for (let k = 0; k < rowBytes.length; k++) {
              const b = rowBytes[k];
              const run = (b >> 5) + 1;
              const cidx = b & 0x1f;
              if (cidx !== 0) {
                ctx.fillStyle = palCss[cidx];
                const px = flipX ? bx + (bmp.width - col - run) * sc : bx + col * sc;
                ctx.fillRect(px, py, run * sc, sc);
              }
              col += run;
            }
          }
        }
      } else if (kind === 'line') {
        const [, x0, y0, x1, y1, color] = cmd;
        ctx.strokeStyle = rgb565ToCss(color);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0 + 0.5, y0 + 0.5);
        ctx.lineTo(x1 + 0.5, y1 + 0.5);
        ctx.stroke();
      } else if (kind === 'circle') {
        const [, cx, cy, r, color, fill] = cmd;
        const css = rgb565ToCss(color);
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(0, r), 0, Math.PI * 2);
        if (fill) {
          ctx.fillStyle = css;
          ctx.fill();
        } else {
          ctx.strokeStyle = css;
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      } else if (kind === 'text') {
        // pxSize 已由 Python shim 正規化為 12 / 16 / 24 或 16*mul
        const [, str, x, y, color, pxSize, bg] = cmd;
        const fontPx = pxSize === 12 ? 11 : pxSize === 24 ? 22 : Math.round((15 * pxSize) / 16);
        ctx.font = `bold ${fontPx}px "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", monospace`;
        if (bg !== null && bg !== undefined) {
          const width = ctx.measureText(str).width;
          ctx.fillStyle = rgb565ToCss(bg);
          ctx.fillRect(x, y, Math.ceil(width), pxSize);
        }
        ctx.fillStyle = rgb565ToCss(color);
        ctx.fillText(str, x, y + (pxSize === 12 ? 0 : 1));
      }
    }
  }

  private getSavedStorage(): Record<string, unknown> {
    try {
      const raw = localStorage.getItem(STORAGE_LOCAL_KEY);
      return raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  private clearWatchdog(): void {
    if (this.watchdogTimer !== null) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  public stop(): void {
    this.clearWatchdog();
    this.stopBgm();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.onStatusChange?.('stopped');
  }

  public run(code: string, bitmaps?: Record<string, CompiledBitmap>): void {
    this.stop();
    if (bitmaps) {
      this.bitmaps = bitmaps;
    }
    this.onStatusChange?.('booting');

    const worker = new Worker(new URL('./micropythonWorker.ts', import.meta.url), {
      type: 'module',
    });
    this.worker = worker;
    this.lastHeartbeat = Date.now();

    // 3.5 秒無心跳看門狗：自動中止無窮阻塞迴圈，保護手機與瀏覽器不閃退
    this.watchdogTimer = setInterval(() => {
      if (Date.now() - this.lastHeartbeat > 3500) {
        this.stop();
        this.onStatusChange?.('error');
        this.onError?.(
          translateErrorToKidFriendly('Execution timeout: 程式可能陷入無窮迴圈或阻塞超過 3 秒')
        );
      }
    }, 600);

    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as {
        type: string;
        cmds?: DrawCmd[];
        freq?: number;
        hzStart?: number;
        hzEnd?: number;
        ms?: number;
        delay?: number;
        notes?: Array<[number, number]>;
        tempoMs?: number;
        loop?: boolean;
        traceback?: string;
        line?: string;
        data?: Record<string, unknown>;
      };

      if (msg.type === 'ready') {
        this.lastHeartbeat = Date.now();
        this.onStatusChange?.('running');
      } else if (msg.type === 'heartbeat') {
        this.lastHeartbeat = Date.now();
      } else if (msg.type === 'frame' && msg.cmds) {
        this.lastHeartbeat = Date.now();
        this.renderCommands(msg.cmds);
      } else if (msg.type === 'beep' && typeof msg.freq === 'number') {
        this.playTone(msg.freq, msg.freq, msg.ms || 100, msg.delay || 0);
      } else if (
        msg.type === 'sweep' &&
        typeof msg.hzStart === 'number' &&
        typeof msg.hzEnd === 'number'
      ) {
        this.playTone(msg.hzStart, msg.hzEnd, msg.ms || 120, msg.delay || 0);
      } else if (msg.type === 'bgmStart' && Array.isArray(msg.notes)) {
        this.startBgm(msg.notes, msg.tempoMs || 220, msg.loop ?? true);
      } else if (msg.type === 'bgmStop') {
        this.stopBgm();
      } else if (msg.type === 'storageUpdate' && msg.data) {
        try {
          localStorage.setItem(STORAGE_LOCAL_KEY, JSON.stringify(msg.data));
        } catch {
          // 忽略私密瀏覽限制
        }
      } else if (msg.type === 'stdout' || msg.type === 'stderr') {
        if (msg.line) this.onLog?.(msg.line);
      } else if (msg.type === 'error') {
        this.clearWatchdog();
        this.stopBgm();
        this.onStatusChange?.('error');
        this.onError?.(translateErrorToKidFriendly(msg.traceback || '未知執行錯誤'));
      }
    };

    worker.onerror = (err) => {
      this.clearWatchdog();
      this.stopBgm();
      this.onStatusChange?.('error');
      this.onError?.(translateErrorToKidFriendly(err.message || '模擬器載入失敗'));
    };

    // 計算絕對基底 URL，確保相對路徑託管下 Worker 也能正確抓到 ./wasm/micropython.mjs
    const baseUrl = new URL('./', window.location.href).href;
    worker.postMessage({
      type: 'run',
      baseUrl,
      code,
      storage: this.getSavedStorage(),
      muted: this.muted,
      level: this.micLevel,
    });
  }

  public sendButton(btn: SimButton, ev: SimButtonEvent): void {
    this.worker?.postMessage({ type: 'button', btn, ev });
  }

  public captureThumbnail(): string | undefined {
    if (!this.canvas) return undefined;
    try {
      return this.canvas.toDataURL('image/png');
    } catch {
      return undefined;
    }
  }
}
