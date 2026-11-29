// 效能基準用的「AI 生成風格」作品：模仿 LLM 常寫出的畫面組合（捲動場景、多個 48px 貼圖、HUD、中文字、粒子特效）。
// 寫法刻意貼近提示詞教出來的樣子（每幀 d.clear → 全部重畫 → d.show），不是為了跑得快而寫的。

export interface PerfGame {
  id: string;
  name: string;
  code: string;
}

// 畫面一致性的邊界案例（只用來逐幀比對 CRC，不列入效能表）：貼圖跨出螢幕四邊、flip、放大 2/3 倍、
// 各種字級加背景色、缺字方框、震動、圓角／漸層各種尺寸
export const PERF_EDGE_CASES: PerfGame[] = [
  {
    id: 'edge-clip',
    name: '邊界：裁切、翻轉、放大、字級、震動',
    code: `import passport

d = passport.display
t = 0

def on_frame(dt):
    global t
    t += 1
    d.clear(passport.NAVY)
    d.gradient_v(0, -10, 240, 340, passport.SKY, passport.CORAL)
    d.gradient_v(30, 40, 100, 7, passport.WHITE, passport.BLACK)
    d.asset("cat_run_big", -20 + (t % 7), -12, scale=1)
    d.asset("cat_run_big", 210, 300 - (t % 5), scale=1, flip_x=True)
    d.asset("itm_coin", 100, 40, scale=2)
    d.asset("itm_coin", 150, 70, scale=3, flip_x=(t % 2 == 0))
    d.asset("ani_owl_big", 60, 150, scale=2, flip_x=True)
    d.asset("not_a_real_asset_zz", 10, 200)
    d.text("小貓 Ab9:", -6, 2, passport.WHITE, size=0, bg=passport.BLACK)
    d.text("小貓 Ab9:", 20, 30 + (t % 9), passport.GOLD, size=1, bg=passport.BROWN)
    d.text("小貓 Ab9", 0, 90, passport.MINT, size=2)
    d.text("貓 A1", 120, 118, passport.PINK, size=3, bg=passport.DARK_GRAY)
    d.text("Ab 12", 4, 250, passport.YELLOW, size=24)
    d.text("缺字齉", 120, 280, passport.WHITE, size=1)
    d.text("跨帶", 60, 20 + t % 30, passport.CYAN, size=2, bg=passport.BLACK)
    d.round_rect(-8, 180, 90, 50, 14, passport.CREAM, fill=True, border=passport.BROWN)
    d.round_rect(150, 186, 80, 3, 8, passport.GOLD, fill=True)
    d.round_rect(150, 200, 60, 40, 0, passport.MINT, fill=False)
    d.round_rect(160, 250, 50, 30, 1, passport.WHITE, fill=False, border=passport.RED)
    d.progress_bar(10, 300, 200, 12, t % 100, 100)
    if t % 10 == 3:
        d.shake(120, 4)
    d.show()

passport.start(on_frame, None, fps=20)
`,
  },
];

export const PERF_GAMES: PerfGame[] = [
  {
    id: 'ai-runner',
    name: 'AI 風格：捲動跑酷（場景＋3 個 48px 角色＋金幣＋HUD＋粒子）',
    code: `import passport
import random

d = passport.display
t = 0
score = 0
hp = 3
hero_y = 186
coins = [[60 + i * 50, 150 + (i % 2) * 20] for i in range(4)]
fx = 0.0

def on_button(btn, ev):
    global hero_y, fx
    if btn == "OK" and ev == "press":
        hero_y = 150
        fx = 0.05
        passport.audio.sfx("jump")

def on_frame(dt):
    global t, score, hero_y, fx
    t += 1
    if hero_y < 186:
        hero_y += 4
    for c in coins:
        c[0] -= 3
        if c[0] < -32:
            c[0] = 250
            score += 1
    if fx > 0.0:
        fx = 0.0 if fx >= 1.0 else fx + 0.15
    d.clear(passport.SKY)
    d.scene("meadow", t * 3, top_y=26, height=260)
    d.hud_bar("分數:" + str(score), "第1關", hearts=hp, max_hearts=3, bg=passport.BROWN)
    d.shadow(52, 232, rx=18, ry=4)
    d.asset("cat_run_big" if (t // 4) % 2 == 0 else "cat_run_big_f2", 28, hero_y, scale=1)
    d.asset("ani_leopard_big", 150, 186, scale=1, flip_x=True)
    d.asset("mon_slime_big", 100 + (t % 40), 186, scale=1)
    for c in coins:
        d.asset("itm_coin", c[0], c[1], scale=1)
    if 0.0 < fx < 1.0:
        d.fx_burst(52, 170, fx, color=passport.GOLD, count=10, radius=26)
        d.float_text("+1 分!", 52, 160, fx)
    d.text("按OK跳躍 收集金幣", 12, 292, passport.BROWN, size=0)
    d.show()

passport.start(on_frame, on_button, fps=20)
`,
  },
  {
    id: 'ai-shooter',
    name: 'AI 風格：太空射擊（星空場景＋8 個 32px 敵人＋子彈＋爆炸粒子＋中文字）',
    code: `import passport
import random

d = passport.display
t = 0
px = 100
bullets = []
enemies = [[20 + (i % 4) * 52, 40 + (i // 4) * 40, 1 if i % 2 else -1] for i in range(8)]
booms = []
score = 0

def on_button(btn, ev):
    global px
    if ev != "press":
        return
    if btn == "UP":
        px = max(0, px - 16)
    elif btn == "DOWN":
        px = min(192, px + 16)
    else:
        bullets.append([px + 22, 250])
        passport.audio.sfx("click")

def on_frame(dt):
    global t, score
    t += 1
    if t % 6 == 0:
        bullets.append([px + 22, 250])
    for b in bullets:
        b[1] -= 9
    while bullets and bullets[0][1] < 20:
        bullets.pop(0)
    for e in enemies:
        e[0] += e[2] * 2
        if e[0] < 0 or e[0] > 208:
            e[2] = -e[2]
    if t % 15 == 0:
        booms.append([random.randint(20, 200), random.randint(60, 160), 0.05])
        score += 10
    for bm in booms:
        bm[2] += 0.12
    while booms and booms[0][2] >= 1.0:
        booms.pop(0)
    d.clear(passport.BLACK)
    d.scene("space", t, top_y=26, height=294)
    d.hud_bar("得分 " + str(score), "太空巡邏", hearts=3, bg=passport.NAVY)
    for e in enemies:
        d.asset("mon_slime", e[0], e[1], scale=1)
    for b in bullets:
        d.rect(b[0], b[1], 4, 10, passport.YELLOW, fill=True)
    for bm in booms:
        d.fx_burst(bm[0], bm[1], bm[2], color=passport.CORAL, count=12, radius=24)
    d.asset("veh_rocket_big", px, 250, scale=1)
    d.text_center("上下移動 OK發射", 300, passport.CYAN, size=0)
    d.show()

passport.start(on_frame, on_button, fps=20)
`,
  },
  {
    id: 'ai-quiz',
    name: 'AI 風格：問答卡（大量中文字＋圓角卡片，只有游標閃爍）',
    code: `import passport

d = passport.display
t = 0
sel = 0
QUESTION = ["小朋友，請問彩虹", "一共有幾種顏色呢？"]
CHOICES = ["五種顏色", "七種顏色", "十種顏色"]

def on_button(btn, ev):
    global sel
    if ev != "press":
        return
    if btn == "UP":
        sel = (sel - 1) % 3
    elif btn == "DOWN":
        sel = (sel + 1) % 3

def on_frame(dt):
    global t
    t += 1
    d.clear(passport.CREAM)
    d.hud_bar("自然科學問答", "第3題", bg=passport.INDIGO)
    d.round_rect(10, 36, 220, 90, 12, passport.WHITE, fill=True, border=passport.BROWN)
    d.asset("ani_owl_big", 172, 70, scale=1)
    for i, line in enumerate(QUESTION):
        d.text(line, 20, 50 + i * 26, passport.BROWN, size=1)
    for i, c in enumerate(CHOICES):
        y = 140 + i * 50
        d.round_rect(20, y, 200, 40, 10, passport.GOLD if i == sel else passport.LIGHT_GRAY, fill=True, border=passport.BROWN)
        d.text(c, 60, y + 12, passport.BROWN, size=1)
    if (t // 10) % 2 == 0:
        d.text(">", 34, 152 + sel * 50, passport.CORAL, size=1)
    d.text_center("上下選擇 OK確認", 300, passport.SLATE, size=0)
    d.show()

passport.start(on_frame, on_button, fps=15)
`,
  },
];
