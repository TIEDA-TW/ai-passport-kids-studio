// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadNodeMicroPython, runPyJson, type NodeMp } from './helpers/micropythonNode';

// 以 MicroPython WASM 執行 firmware-base/captive_portal.py 與 boot.py（假 socket／假 os），驗證：
// 配對碼／密碼產生、錯誤次數限制、串流上傳的成功與失敗清理、rename 覆蓋退路、boot.py 不返回

let mp: NodeMp;
let out: string[];

beforeAll(async () => {
  ({ mp, out } = await loadNodeMicroPython());
  const root = resolve(__dirname, '..', 'firmware-base');
  mp.FS.writeFile('/captive_portal.py', readFileSync(resolve(root, 'captive_portal.py'), 'utf-8'));
  mp.FS.writeFile('/pboot.py', readFileSync(resolve(root, 'boot.py'), 'utf-8'));
  mp.runPython(`
import json, os, captive_portal as cp

class FakeConn:
    def __init__(self, chunks, fail_after=None):
        self.chunks = list(chunks)
        self.sent = b""
        self.closed = False
        self.fail_after = fail_after
        self.calls = 0
    def settimeout(self, t):
        pass
    def recv(self, n):
        self.calls += 1
        if self.fail_after is not None and self.calls > self.fail_after:
            raise OSError(110)
        if not self.chunks:
            return b""
        c = self.chunks.pop(0)
        if len(c) > n:
            self.chunks.insert(0, c[n:])
            c = c[:n]
        return c
    def sendall(self, b):
        self.sent += b
    def close(self):
        self.closed = True

def status_of(conn):
    return conn.sent.split(b"\\r\\n", 1)[0].decode()

def exists(p):
    try:
        os.stat(p)
        return True
    except OSError:
        return False

def make_req(pin, body, length=None):
    if length is None:
        length = len(body)
    head = "POST /upload HTTP/1.1\\r\\nHost: 192.168.4.1\\r\\nContent-Length: %d\\r\\nX-Pairing-Pin: %s\\r\\n\\r\\n" % (length, pin)
    return head.encode() + body
`);
});

describe('captive_portal.py', () => {
  it('配對碼為 6 位數、AP 密碼 10 碼且與配對碼互相獨立', () => {
    const r = runPyJson<{ pins: string[]; passes: string[] }>(
      mp,
      out,
      `
pins = [cp._random_pin() for _ in range(30)]
passes = [cp._random_ap_pass() for _ in range(30)]
print("JSON:" + json.dumps({"pins": pins, "passes": passes}))
`
    );
    for (const p of r.pins) expect(p).toMatch(/^\d{6}$/);
    for (const p of r.passes) {
      expect(p).toMatch(/^[a-z2-9]{10}$/);
      expect(p).not.toMatch(/[01lo]/);
    }
    expect(new Set(r.pins).size).toBeGreaterThan(25);
    expect(new Set(r.passes).size).toBe(30);
  });

  it('正確配對碼：串流寫入並覆蓋既有 /main.py、清掉暫存檔、崩潰計數歸零', () => {
    const r = runPyJson<{ ok: boolean; status: string; main: string; tmp: boolean; closed: boolean; crash: string }>(
      mp,
      out,
      `
f = open("/main.py", "w"); f.write("old"); f.close()
f = open("/crash_state.json", "w"); f.write('{"count":2}'); f.close()
st = cp.new_state("AI-Passport-0001", "pass", "")
body = ("import passport\\n# " + "中" * 600 + "\\n").encode()
req = make_req(st["pin"], b"", len(body))
ok = cp.serve_connection(FakeConn([req + body[:100], body[100:]]), st)
main = open("/main.py").read()
print("JSON:" + json.dumps({"ok": ok, "status": "", "main": main[:15], "tmp": exists("/main.py.tmp"), "closed": True, "crash": open("/crash_state.json").read()}))
`
    );
    expect(r.ok).toBe(true);
    expect(r.main).toBe('import passport');
    expect(r.tmp).toBe(false);
    expect(r.crash).toContain('"count":0');
  });

  it('上傳中途 socket 逾時 → 408、刪除暫存檔、不動到 /main.py、連線一定關閉', () => {
    const r = runPyJson<{ ok: boolean; status: string; main: string; tmp: boolean; closed: boolean }>(
      mp,
      out,
      `
f = open("/main.py", "w"); f.write("keep"); f.close()
st = cp.new_state("s", "p", "")
conn = FakeConn([make_req(st["pin"], b"x" * 10, 5000)], fail_after=1)
ok = cp.serve_connection(conn, st)
print("JSON:" + json.dumps({"ok": ok, "status": status_of(conn), "main": open("/main.py").read(), "tmp": exists("/main.py.tmp"), "closed": conn.closed}))
`
    );
    expect(r.ok).toBe(false);
    expect(r.status).toContain('408');
    expect(r.main).toBe('keep');
    expect(r.tmp).toBe(false);
    expect(r.closed).toBe(true);
  });

  it('傳輸不完整 → 400 並清理；超過 64KB → 413', () => {
    const r = runPyJson<{ a: string; atmp: boolean; b: string }>(
      mp,
      out,
      `
st = cp.new_state("s", "p", "")
c1 = FakeConn([make_req(st["pin"], b"abc", 10)])
cp.serve_connection(c1, st)
a_tmp = exists("/main.py.tmp")
c2 = FakeConn([make_req(st["pin"], b"", 70000)])
cp.serve_connection(c2, st)
print("JSON:" + json.dumps({"a": status_of(c1), "atmp": a_tmp, "b": status_of(c2)}))
`
    );
    expect(r.a).toContain('400');
    expect(r.atmp).toBe(false);
    expect(r.b).toContain('413');
  });

  it('配對碼錯誤 5 次 → 更換配對碼並暫停受理（期間正確碼也被拒絕）', () => {
    const r = runPyJson<{ statuses: string[]; changed: boolean; lockedOk: boolean; afterOk: boolean }>(
      mp,
      out,
      `
st = cp.new_state("s", "p", "")
old = st["pin"]
wrong = "000000" if old != "000000" else "111111"
statuses = []
for i in range(5):
    ok, status, msg = cp.check_pin(st, wrong, now_ms=1000)
    statuses.append(status)
changed = st["pin"] != old
locked_ok = cp.check_pin(st, st["pin"], now_ms=2000)[0]
after_ok = cp.check_pin(st, st["pin"], now_ms=1000 + cp.PIN_COOLDOWN_MS + 10)[0]
print("JSON:" + json.dumps({"statuses": statuses, "changed": changed, "lockedOk": locked_ok, "afterOk": after_ok}))
`
    );
    expect(r.statuses.slice(0, 4).every((s) => s.startsWith('403'))).toBe(true);
    expect(r.statuses[4]).toContain('429');
    expect(r.changed).toBe(true);
    expect(r.lockedOk).toBe(false);
    expect(r.afterOk).toBe(true);
  });

  it('replace_file：rename 因目標存在而失敗時，先刪除再改名', () => {
    const r = runPyJson<{ content: string; calls: number }>(
      mp,
      out,
      `
real_os = cp.os
class StrictOs:
    calls = 0
    def rename(self, a, b):
        StrictOs.calls += 1
        if exists(b):
            raise OSError(17)
        real_os.rename(a, b)
    def remove(self, p):
        real_os.remove(p)
    def stat(self, p):
        return real_os.stat(p)
cp.os = StrictOs()
try:
    f = open("/x.tmp", "w"); f.write("new"); f.close()
    f = open("/x.py", "w"); f.write("old"); f.close()
    cp.replace_file("/x.tmp", "/x.py")
finally:
    cp.os = real_os
print("JSON:" + json.dumps({"content": open("/x.py").read(), "calls": StrictOs.calls}))
`
    );
    expect(r.content).toBe('new');
    expect(r.calls).toBe(2);
  });

  it('單一請求丟出非預期例外時仍會關閉連線且不會讓服務結束', () => {
    const r = runPyJson<{ ok: boolean; closed: boolean }>(
      mp,
      out,
      `
class BadConn(FakeConn):
    def recv(self, n):
        raise ValueError("boom")
st = cp.new_state("s", "p", "")
c = BadConn([])
ok = cp.serve_connection(c, st)
print("JSON:" + json.dumps({"ok": ok, "closed": c.closed}))
`
    );
    expect(r.ok).toBe(false);
    expect(r.closed).toBe(true);
  });

  it('GET 會回傳要求 6 位數配對碼的上傳頁', () => {
    const r = runPyJson<{ html: boolean }>(
      mp,
      out,
      `
c = FakeConn([b"GET / HTTP/1.1\\r\\n\\r\\n"])
cp.serve_connection(c, cp.new_state("s", "p", ""))
print("JSON:" + json.dumps({"html": b'maxlength="6"' in c.sent}))
`
    );
    expect(r.html).toBe(true);
  });
});

describe('boot.py', () => {
  const prelude = `
import pboot, sys
class _Idle(Exception):
    pass
calls = []
def _fake_idle(msg, *args):
    calls.append(("idle", msg))
    raise _Idle()
def _fake_safe(reason, detail=""):
    calls.append(("safe", reason))
pboot._idle_forever = _fake_idle
pboot._enter_safe_mode = _fake_safe
if "__main__" not in sys.modules:
    f = open("/fakemain.py", "w"); f.write(""); f.close()
    import fakemain
    sys.modules["__main__"] = fakemain
g = sys.modules["__main__"].__dict__
if "_PASSPORT_BOOT_RAN" in g:
    del g["_PASSPORT_BOOT_RAN"]
f = open("/crash_state.json", "w"); f.write('{"count":0,"last_error":""}'); f.close()
def run_boot():
    try:
        pboot.main()
        return "returned"
    except _Idle:
        return "idle"
`;

  it('作品正常結束後不返回（停在待機），避免 MicroPython 再自動執行 main.py', () => {
    const r = runPyJson<{ res: string; calls: string[][]; ran: boolean; crash: string }>(
      mp,
      out,
      prelude +
        `
f = open("/main.py", "w"); f.write("USER_RAN = True\\n"); f.close()
res = run_boot()
print("JSON:" + json.dumps({"res": res, "calls": [list(c) for c in calls], "ran": g.get("USER_RAN", False), "crash": open("/crash_state.json").read()}))
`
    );
    expect(r.res).toBe('idle');
    expect(r.ran).toBe(true);
    expect(r.calls[0][0]).toBe('idle');
    expect(r.crash).toContain('"count": 0');
  });

  it('SystemExit 不會離開 boot.py；例外會進入救援模式後待機', () => {
    const r = runPyJson<{ a: string; b: string; bcalls: string[][]; crash: string }>(
      mp,
      out,
      prelude +
        `
f = open("/main.py", "w"); f.write("import sys\\nsys.exit()\\n"); f.close()
a = run_boot()
del g["_PASSPORT_BOOT_RAN"]
calls.clear()
f = open("/main.py", "w"); f.write("1/0\\n"); f.close()
b = run_boot()
print("JSON:" + json.dumps({"a": a, "b": b, "bcalls": [list(c) for c in calls], "crash": open("/crash_state.json").read()}))
`
    );
    expect(r.a).toBe('idle');
    expect(r.b).toBe('idle');
    expect(r.bcalls[0][0]).toBe('safe');
    expect(r.bcalls[1][0]).toBe('idle');
    expect(r.crash).toContain('ZeroDivisionError');
  });

  it('作品與 boot.py 共用命名空間：覆蓋 time／json／內部函式名稱也不影響收尾', () => {
    const r = runPyJson<{ res: string; calls: string[][]; crash: string }>(
      mp,
      out,
      prelude +
        `
saved_main = sys.modules["__main__"]
orig_save = pboot._save_crash_state
sys.modules["__main__"] = pboot
if "_PASSPORT_BOOT_RAN" in pboot.__dict__:
    del pboot.__dict__["_PASSPORT_BOOT_RAN"]
f = open("/main.py", "w"); f.write("time = 60\\njson = None\\nos = None\\n_save_crash_state = None\\n_idle_forever = None\\n"); f.close()
try:
    res = run_boot()
finally:
    sys.modules["__main__"] = saved_main
    import time as _t
    import json as _j
    import os as _o
    pboot.time = _t
    pboot.json = _j
    pboot.os = _o
    pboot._save_crash_state = orig_save
print("JSON:" + _j.dumps({"res": res, "calls": [list(c) for c in calls], "crash": open("/crash_state.json").read()}))
`
    );
    expect(r.res).toBe('idle');
    expect(r.calls[0][0]).toBe('idle');
    expect(r.crash).toContain('"count": 0');
  });

  it('崩潰計數達 3 時直接進入救援模式且不執行 main.py', () => {
    const r = runPyJson<{ res: string; calls: string[][]; ran: boolean }>(
      mp,
      out,
      prelude +
        `
g.pop("USER_RAN", None)
f = open("/crash_state.json", "w"); f.write('{"count":3,"last_error":"x"}'); f.close()
f = open("/main.py", "w"); f.write("USER_RAN = True\\n"); f.close()
res = run_boot()
print("JSON:" + json.dumps({"res": res, "calls": [list(c) for c in calls], "ran": g.get("USER_RAN", False)}))
`
    );
    expect(r.res).toBe('idle');
    expect(r.calls[0][0]).toBe('safe');
    expect(r.ran).toBe(false);
  });

  it('開機第一件事就用凍結的 st7789 驅動清畫面；main.py 記憶體不足／匯入失敗時螢幕顯示精簡錯誤', () => {
    const r = runPyJson<{ early: string[][]; mem: string[][]; imp: string[][]; calls: string[][] }>(
      mp,
      out,
      prelude +
        `
import sys as _s
LCDLOG = []
class _FakeLcd:
    def __init__(self, *a, **k):
        LCDLOG.append(["init"])
    def fill(self, c):
        LCDLOG.append(["fill", str(c)])
    def text(self, m, x, y, c=0xFFFF, scale=2, background=None):
        LCDLOG.append(["text", str(m)])
class _St:
    ST7789 = _FakeLcd
_s.modules["st7789"] = _St
# 1) 重新執行 boot.py 的開機畫面（模擬實機開機：模組層級就會清畫面）
early_ns = {"__name__": "early"}
exec(open("/pboot.py").read(), early_ns)
early = list(LCDLOG)
LCDLOG.clear()
pboot._EARLY_LCD = _FakeLcd()
LCDLOG.clear()
# 2) main.py 拋出 MemoryError
f = open("/main.py", "w"); f.write("raise MemoryError('memory allocation failed, allocating 4096 bytes')\\n"); f.close()
run_boot()
mem = list(LCDLOG)
LCDLOG.clear()
del g["_PASSPORT_BOOT_RAN"]
calls.clear()
# 3) main.py 匯入不存在的模組（例如 passport 載入失敗）
f = open("/main.py", "w"); f.write("import passport_missing_xyz\\n"); f.close()
run_boot()
imp = list(LCDLOG)
del _s.modules["st7789"]
print("JSON:" + json.dumps({"early": early, "mem": mem, "imp": imp, "calls": [list(c) for c in calls]}))
`
    );
    expect(r.early[0]).toEqual(['init']);
    expect(r.early).toContainEqual(['fill', '0']);
    expect(r.early).toContainEqual(['text', 'AI PASSPORT']);
    expect(r.mem).toContainEqual(['fill', String(0x8000)]);
    expect(r.mem).toContainEqual(['text', 'OUT OF MEMORY']);
    expect(r.mem).toContainEqual(['text', 'MemoryError']);
    expect(r.mem.some((c) => c[0] === 'text' && c[1].startsWith('memory allocation failed'))).toBe(true);
    expect(r.imp).toContainEqual(['text', 'PROGRAM ERROR']);
    expect(r.imp).toContainEqual(['text', 'ImportError']);
    // 畫完錯誤後仍會進入救援模式再待機
    expect(r.calls.map((c) => c[0])).toEqual(['safe', 'idle']);
  });

  it('沒有 st7789 模組（模擬器或驅動缺失）時開機畫面與錯誤畫面都只印出訊息，不會讓 boot.py 失敗', () => {
    const r = runPyJson<{ res: string }>(
      mp,
      out,
      prelude +
        `
pboot._EARLY_LCD = None
f = open("/main.py", "w"); f.write("1/0\\n"); f.close()
res = run_boot()
print("JSON:" + json.dumps({"res": res}))
`
    );
    expect(r.res).toBe('idle');
    expect(out.some((l) => l.includes('PASSPORT_LCD_ERROR_FAIL'))).toBe(true);
  });
});

