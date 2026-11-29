// 在 Node（vitest environment: node）中載入真正的 MicroPython WebAssembly，
// 用來執行 firmware-base/passport_sdk.py 與模擬器墊片，驗證兩邊音訊 API 行為一致。

export interface NodeMp {
  runPython: (code: string) => unknown;
  registerJsModule: (name: string, mod: Record<string, unknown>) => void;
  FS: { writeFile: (path: string, data: string | Uint8Array) => void };
}

export async function loadNodeMicroPython(opts: { heapsize?: number } = {}): Promise<{ mp: NodeMp; out: string[] }> {
  const out: string[] = [];
  const modPath = '@micropython/micropython-webassembly-pyscript/micropython.mjs';
  const mod = (await import(/* @vite-ignore */ modPath)) as {
    loadMicroPython: (opts: Record<string, unknown>) => Promise<NodeMp>;
  };
  const mp = await mod.loadMicroPython({
    // 選用：初始 GC 堆積大小（未指定時沿用套件預設 1 MiB）。注意：這個建置的堆積會自動擴充，
    // heapsize 不能拿來模擬實機上限；模擬器改用 micropythonWorker 的記憶體軟上限（DEFAULT_SIM_HEAP_LIMIT_BYTES）
    ...(opts.heapsize ? { heapsize: opts.heapsize } : {}),
    linebuffer: true,
    stdout: (l: string) => out.push(l),
    stderr: (l: string) => out.push(`ERR ${l}`),
  });
  mp.runPython(`import sys\nif '/' not in sys.path:\n    sys.path.insert(0, '/')`);
  return { mp, out };
}

// 讓 Python 端把結果以 JSON 印出，再由測試解析
export function runPyJson<T>(mp: NodeMp, out: string[], code: string): T {
  const before = out.length;
  mp.runPython(code);
  const lines = out.slice(before).filter((l) => l.startsWith('JSON:'));
  if (lines.length === 0) throw new Error(`Python 沒有輸出 JSON：\n${out.slice(before).join('\n')}`);
  return JSON.parse(lines[lines.length - 1].slice(5)) as T;
}

// 假的 machine / es8311 模組：I2S.write 只記錄寫入長度與是否非靜音
export const FAKE_MACHINE_PY = `
LOG = []
class Pin:
    def __init__(self, *a, **k):
        pass
class ADC:
    ATTN_11DB = 3
    def __init__(self, *a):
        pass
    def atten(self, a):
        pass
    def read_uv(self):
        return 3000000
class I2C:
    def __init__(self, *a, **k):
        pass
class I2S:
    TX = 0
    RX = 1
    MONO = 0
    def __init__(self, *a, **k):
        self.mode = k.get("mode")
        LOG.append(("init", self.mode, k.get("ibuf")))
    def write(self, buf):
        LOG.append(("w", len(buf), max(buf) != 0))
        return len(buf)
    def readinto(self, buf):
        LOG.append(("r", len(buf)))
        return len(buf)
    def deinit(self):
        LOG.append(("deinit", self.mode))
`;

export const FAKE_ES8311_PY = `class ES8311:
    def configure_slave(self):
        pass
`;
