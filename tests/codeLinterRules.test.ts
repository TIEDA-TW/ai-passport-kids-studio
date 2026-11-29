import { describe, expect, it } from 'vitest';
import { BUILTIN_TEMPLATES } from '../src/data/templates';
import { extractPassportApi, getPassportApi, lintPassportCode, scanPython } from '../src/services/codeLinter';
import { PASSPORT_SHIM_PY } from '../src/services/micropythonWorker';

const HEAD = 'import passport\nd = passport.display\n';
const TAIL = '\npassport.start(None, None)\n';
const lint = (body: string) => lintPassportCode(`${HEAD}${body}${TAIL}`);
const errors = (body: string) => lint(body).issues.filter((i) => i.severity === 'error');
const has = (body: string, text: string) => errors(body).some((i) => i.message.includes(text));

describe('codeLinter：不可誤報（每次誤報都會多花一次 API）', () => {
  it('註解與字串（含三引號多行字串）中的關鍵字不報錯', () => {
    const body = `# import numpy 這只是註解
# eval("1+1")
d.text("請不要 eval(x) 或 import os", 0, 0)
HELP = """
說明：while True: 是錯的
import datetime
range(0.5)
"""
x = 'machine.reset()'
`;
    expect(errors(body)).toEqual([]);
  });

  it('try/except 裡的可選匯入只降為提醒', () => {
    const r = lint('try:\n    import ujson as json\nexcept ImportError:\n    import json\ntry:\n    import typing\nexcept ImportError:\n    pass\n');
    expect(r.ok).toBe(true);
    expect(r.issues.some((i) => i.severity === 'warning' && i.message.includes('typing'))).toBe(true);
  });

  it('正常的 range／randint 用法、int() 包住的除法、整數除法都不報錯', () => {
    const body = `import random
n = 10
for i in range(n // 2):
    pass
for i in range(int(n / 2)):
    pass
x = random.randint(0, 239 - 16)
y = random.randint(int(n * 1.5), 100)
`;
    expect(errors(body)).toEqual([]);
  });

  it('區域變數、參數同名、已宣告 global 都不報 UnboundLocalError', () => {
    const body = `score = 0
best = 0
def add(score):
    score += 1
    return score
def reset():
    global best
    best += 1
def local_only():
    tmp = 1
    tmp += 1
    return tmp
`;
    expect(errors(body)).toEqual([]);
  });

  it('有 break／return 的 while True 不報錯', () => {
    const body = `def find():
    i = 0
    while True:
        i += 1
        if i > 3:
            return i
k = 0
while True:
    k += 1
    if k > 5:
        break
`;
    expect(errors(body)).toEqual([]);
  });

  it('6 個內建範本都通過（新規則下也不誤報）', () => {
    for (const tpl of BUILTIN_TEMPLATES) {
      const r = lintPassportCode(tpl.code);
      expect(r.ok, `${tpl.name}: ${r.issues.map((i) => `${i.line}:${i.message}`).join('；')}`).toBe(true);
    }
  });

  it('跨行的函式呼叫參數（color=...）不會被當成賦值', () => {
    const body = `color = 1
def draw():
    d.text("hi", 0, 0,
           color=passport.WHITE,
           size=1)
    color2 = color
`;
    expect(errors(body)).toEqual([]);
  });
});

describe('codeLinter：不可漏報', () => {
  it('逗號匯入逐一檢查', () => {
    expect(has('import math, datetime, random\n', 'datetime')).toBe(true);
    expect(has('import copy as cp, itertools\n', 'itertools')).toBe(true);
    expect(has('import copy as cp, itertools\n', '"copy"')).toBe(true);
  });

  it('模擬器有但實機沒有、或兩邊都沒有的模組', () => {
    for (const mod of ['datetime', 'enum', 'copy', 'itertools', 'functools', 'statistics', 'typing', 'dataclasses', 'abc', 'string']) {
      expect(has(`import ${mod}\n`, mod), mod).toBe(true);
    }
    expect(has('from typing import List\n', 'typing')).toBe(true);
    expect(has('import asyncio\n', 'passport.start')).toBe(true);
    expect(has('import _thread\n', 'passport.start')).toBe(true);
    expect(has('import machine\n', '硬體')).toBe(true);
    expect(has('import socket\n', '網路')).toBe(true);
    expect(has('import js\n', '瀏覽器')).toBe(true);
  });

  it('MicroPython 沒有的常用方法（collections.Counter、random.shuffle、str.zfill…）', () => {
    expect(has('import random\nL = [1, 2]\nrandom.shuffle(L)\n', 'shuffle')).toBe(true);
    expect(has('import collections\nc = collections.Counter("aab")\n', 'Counter')).toBe(true);
    expect(has('s = str(5).zfill(3)\n', 'zfill')).toBe(true);
    expect(has('import math\nr = math.hypot(3, 4)\n', 'hypot')).toBe(true);
  });

  it('deque 必須帶 maxlen（deque() / deque([1]) 報錯，deque((), 10) 放行）', () => {
    expect(has('from collections import deque\nq = deque()\n', 'deque')).toBe(true);
    expect(has('import collections\nq = collections.deque([1, 2])\n', 'deque')).toBe(true);
    expect(errors('from collections import deque\nq = deque((), 10)\nr = deque([1, 2], 5)\n')).toEqual([]);
  });

  it('寫入、刪除系統檔與重新開機', () => {
    expect(has('f = open("/boot.py", "w")\n', '/boot.py')).toBe(true);
    expect(has('import os\nos.remove("/passport.py")\n', '/passport.py')).toBe(true);
    expect(has('import os\nos.rename("captive_portal.py", "x.py")\n', 'captive_portal.py')).toBe(true);
    expect(has('from machine import reset\nreset()\n', '硬體')).toBe(true);
    expect(has('import machine\nmachine.reset()\n', 'machine.reset')).toBe(true);
  });

  it('頂層無窮迴圈、函式內沒有出口的 while True、過長 sleep', () => {
    expect(has('while True:\n    d.show()\n', '無窮迴圈')).toBe(true);
    expect(has('def loop():\n    while 1:\n        d.show()\n', 'while True')).toBe(true);
    expect(has('import time\ntime.sleep(5)\n', '卡住')).toBe(true);
    expect(has('import time\ntime.sleep_ms(4000)\n', '卡住')).toBe(true);
    const warn = lint('import time\ntime.sleep(0.5)\n');
    expect(warn.ok).toBe(true);
    expect(warn.issues.some((i) => i.rule === 'long-sleep' && i.severity === 'warning')).toBe(true);
  });

  it('passport.* 與 d.* 的 API 名稱必須存在，並提供建議', () => {
    const r = errors('d.draw_text("hi", 0, 0)\npassport.audio.play_sound("coin")\npassport.screen.clear()\nd.text("ok", 0, 0)\n');
    expect(r.some((i) => i.message.includes('d.draw_text'))).toBe(true);
    expect(r.some((i) => i.message.includes('passport.audio.play_sound'))).toBe(true);
    expect(r.some((i) => i.message.includes('passport.screen'))).toBe(true);
    expect(r.some((i) => i.message.includes('d.text') && !i.message.includes('draw_text'))).toBe(false);
    expect(has('from passport import show_text\n', 'show_text')).toBe(true);
    // 建議最接近的正確名稱
    expect(errors('d.text_centre("x", 10)\n').some((i) => i.message.includes('text_center'))).toBe(true);
  });

  it('自訂別名（screen = passport.display）也檢查', () => {
    const code = 'import passport\nscreen = passport.display\nscreen.draw_rect(0, 0, 1, 1)\npassport.start(None, None)\n';
    expect(lintPassportCode(code).issues.some((i) => i.message.includes('screen.draw_rect'))).toBe(true);
  });

  it('class 內的方法也檢查 global', () => {
    const body = `score = 0
class Game:
    def hit(self):
        if score > 3:
            pass
        score += 1
`;
    expect(errors(body).some((i) => i.rule === 'missing-global' && i.message.includes('hit()'))).toBe(true);
  });

  it('巢狀函式也檢查 global', () => {
    const body = `lives = 3
def outer():
    def inner():
        lives -= 1
    inner()
`;
    expect(errors(body).some((i) => i.message.includes('inner()'))).toBe(true);
  });

  it('使用 random./math. 卻沒 import、使用 d. 卻沒定義 d', () => {
    expect(lintPassportCode('import passport\nx = random.randint(0, 3)\npassport.start(None, None)\n').issues.some((i) => i.rule === 'missing-import')).toBe(true);
    expect(lintPassportCode('import passport\nd.clear()\npassport.start(None, None)\n').issues.some((i) => i.rule === 'missing-display-alias')).toBe(true);
  });

  it('range 傳入除法或浮點常值', () => {
    expect(has('n = 7\nfor i in range(n / 2):\n    pass\n', 'range()')).toBe(true);
    expect(has('for i in range(0, 10, 0.5):\n    pass\n', 'range()')).toBe(true);
    expect(has('import random\nx = random.randint(0, 240 / 2)\n', 'randint')).toBe(true);
  });

  it('未結束的字串與未配對括號', () => {
    expect(has('d.text("hi, 0, 0)\n', '引號')).toBe(true);
    expect(has('x = (1, 2\n', '括號')).toBe(true);
  });
});

describe('passport API 自動萃取', () => {
  it('從 passport_sdk.py 萃取出常數、函式、實例與類別成員', () => {
    const api = getPassportApi();
    for (const n of ['display', 'audio', 'mic', 'storage', 'system', 'start', 'rgb', 'CREAM', 'GOLD', 'WHITE']) {
      expect(api.moduleNames.has(n), n).toBe(true);
    }
    const disp = api.classMembers.get(api.instanceClass.get('display')!)!;
    for (const m of ['text', 'text_center', 'scene', 'asset', 'bitmap', 'hud_bar', 'fx_burst', 'shadow', 'show', 'WIDTH']) {
      expect(disp.has(m), m).toBe(true);
    }
    const audio = api.classMembers.get(api.instanceClass.get('audio')!)!;
    for (const m of ['sfx', 'bgm_library', 'play_clip', 'bgm_stop']) expect(audio.has(m), m).toBe(true);
  });

  it('模擬器墊片與實機 SDK 的遊戲用公開 API 一致（防止兩邊漂移）', () => {
    const sdk = getPassportApi();
    const shim = extractPassportApi(PASSPORT_SHIM_PY);
    // 只有實機才需要的硬體細節（按鍵掃描、釋放 I2S、重新載入字型）
    const deviceOnly = new Set(['Buttons', 'buttons', 'release', 'reload_fonts', 'read_raw', 'sample', 'poll', 'PATH']);
    const missing: string[] = [];
    for (const n of sdk.moduleNames) if (!deviceOnly.has(n) && !shim.moduleNames.has(n)) missing.push(n);
    for (const inst of ['display', 'audio', 'mic', 'storage', 'system']) {
      const a = sdk.classMembers.get(sdk.instanceClass.get(inst)!) ?? new Set<string>();
      const b = shim.classMembers.get(shim.instanceClass.get(inst)!) ?? new Set<string>();
      for (const m of a) if (!deviceOnly.has(m) && !b.has(m) && !/^[a-z]+_(?:buf|fb|lcd)$/.test(m)) missing.push(`${inst}.${m}`);
    }
    expect(missing).toEqual([]);
  });
});

describe('scanPython', () => {
  it('邏輯行合併括號內換行，字串內容另外保存', () => {
    const s = scanPython('x = foo(1,\n  2)\ny = "a#b"  # 註解\n');
    expect(s.statements.map((st) => st.code)).toEqual(['x = foo(1, 2)', 'y = ""']);
    expect(s.statements[1].strings).toEqual(['a#b']);
  });
});
