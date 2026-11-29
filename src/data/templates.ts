import type { TemplateItem } from '../types/app';

// 6 個內建範本：孩子第一眼看到的示範作品，全部使用內建素材庫（參考圖轉出的貼圖）。
// 美術慣例：主角與重要角色用 48×48 的 "_big" 版本（封面再 scale=2 放大成 96px），道具／障礙物／小圖示用 32×32；
// 角色腳底貼齊貼圖最後一列，所以「貼圖 y = 地面 y − 46」，陰影畫在腳底下方。
export const BUILTIN_TEMPLATES: TemplateItem[] = [
  {
    id: 'shout-jump-cat',
    name: '喊叫跳跳貓',
    emoji: '😺',
    color: 'from-amber-400 to-orange-500',
    shortDesc: '對著麥克風喊「跳！」或按 OK 讓像素小貓越過障礙，喊越大聲跳越高！',
    controlsGuide: {
      up: '調高麥克風靈敏度',
      down: '調低麥克風靈敏度',
      ok: '開始遊戲／手動跳躍！',
    },
    code: `import passport
import random

d = passport.display
best = passport.storage.get("cat_jump_best", 0)
state = "title"  # title, play, over
CAT_GROUND = 186  # 48px 的貓站在地面時，貼圖左上角的 y（地面 y=232）
cat_y = CAT_GROUND
cat_vy = 0.0
ground_y = 232
obs = []
scroll_x = 0
score = 0
thresh = 35
mic_val = 0
frame_tick = 0
spawn_acc = 0
fx_t = 0.0
fx_x = 0
fx_y = 0
fx_msg = "+1!"

def reset_game():
    global state, cat_y, cat_vy, obs, score, spawn_acc, fx_t
    state = "play"
    cat_y = CAT_GROUND
    cat_vy = 0.0
    obs = [[244, 200, 4.6]]
    score = 0
    spawn_acc = 0
    fx_t = 0.0

def trigger_jump(power=100):
    global cat_vy
    if cat_y >= CAT_GROUND - 2:
        boost = min(13.5, 9.5 + (power / 100.0) * 3.8)
        cat_vy = -boost
        passport.audio.sfx("jump")

def draw():
    d.clear(passport.SKY)
    d.scene("meadow", scroll_x, top_y=26, height=260)
    d.rect(0, 266, 240, 54, passport.PEACH, fill=True)
    d.hud_bar("分數:" + str(score), "最高:" + str(best), hearts=None, bg=passport.BROWN, show_battery=True)
    if state == "title":
        d.round_rect(22, 34, 196, 176, 14, passport.CREAM, fill=True, border=passport.BROWN)
        d.text_center("喊叫跳跳貓", 44, passport.BROWN, size=2)
        d.shadow(120, 170, rx=30, ry=5)
        d.asset("cat_run_big", 72, 76, scale=2)
        d.text_center("大喊或按 OK 起跳!", 184, passport.CORAL, size=0)
        d.round_rect(34, 250, 172, 44, 10, passport.WHITE, fill=True, border=passport.BROWN)
        d.text_center("按 OK 馬上開跑!", 264, passport.BROWN, size=1)
    elif state == "play":
        d.shadow(52, 232, rx=18, ry=4)
        # 跑步兩格動畫；在空中時固定用第一格
        cat_id = "cat_run_big" if (cat_y < CAT_GROUND - 4 or (frame_tick // 4) % 2 == 0) else "cat_run_big_f2"
        d.asset(cat_id, 28, int(cat_y), scale=1)
        for ob in obs:
            d.shadow(int(ob[0]) + 16, 232, rx=12, ry=3)
            d.asset("bld_crate", int(ob[0]), int(ob[1]), scale=1)
        if 0.0 < fx_t < 1.0:
            d.fx_burst(fx_x, fx_y, fx_t, color=passport.GOLD, count=8, radius=22)
            d.float_text(fx_msg, fx_x, fx_y, fx_t, color=passport.GOLD)
        d.round_rect(12, 248, 216, 62, 10, passport.CREAM, fill=True, border=passport.BROWN)
        d.icon("mic", 22, 257, color=passport.CORAL if mic_val >= thresh else passport.GRAY, scale=2)
        d.text("音量:" + str(mic_val) + " 門檻:" + str(thresh), 44, 258, passport.BROWN, size=0)
        bar_col = passport.CORAL if mic_val >= thresh else passport.MINT
        d.progress_bar(22, 278, 196, 14, mic_val, 100, fill_color=bar_col, bg_color=passport.LIGHT_GRAY, border_color=passport.BROWN)
        d.text_center("UP/DN調門檻  OK可手跳", 296, passport.BROWN, size=0)
    else:
        d.shadow(120, 232, rx=20, ry=4)
        d.asset("cat_run_big", 96, 186, scale=1)
        d.round_rect(20, 40, 200, 142, 14, passport.CREAM, fill=True, border=passport.BROWN)
        d.asset("itm_trophy", 104, 46, scale=1)
        d.text_center("跑酷結束!", 80, passport.CORAL, size=2)
        d.text_center("本次分數: " + str(score), 112, passport.BROWN, size=1)
        d.text_center("最佳紀錄: " + str(best), 134, passport.DARK_GREEN, size=1)
        d.text_center("喊一聲或按 OK 重玩", 160, passport.INDIGO, size=0)
    d.show()

def on_button(btn, ev):
    global thresh
    if ev != "press":
        return
    if btn == "UP":
        thresh = max(12, thresh - 5)
        passport.audio.sfx("click")
    elif btn == "DOWN":
        thresh = min(85, thresh + 5)
        passport.audio.sfx("click")
    elif btn == "OK":
        if state in ("title", "over"):
            reset_game()
            passport.audio.sfx("start")
        elif state == "play":
            trigger_jump(65)

def on_frame(dt):
    global cat_y, cat_vy, obs, score, best, state, mic_val, frame_tick, spawn_acc, scroll_x, fx_t, fx_x, fx_y, fx_msg
    frame_tick += 1
    mic_val = passport.mic.level()
    if state in ("title", "over") and mic_val >= max(55, thresh + 15):
        reset_game()
        passport.audio.sfx("start")
        draw()
        return
    if fx_t > 0.0:
        fx_t = 0.0 if fx_t >= 1.0 else fx_t + 0.14
    if state == "play":
        scroll_x += 3
        if mic_val >= thresh and cat_y >= CAT_GROUND - 2:
            trigger_jump(mic_val)
        cat_vy += 0.85
        cat_y += cat_vy
        if cat_y >= CAT_GROUND:
            cat_y = CAT_GROUND
            cat_vy = 0.0
        spawn_acc += dt
        gap = max(920, 1600 - score * 22)
        if spawn_acc >= gap:
            spawn_acc = 0
            spd = min(7.5, 4.6 + score * 0.12)
            obs.append([244, 200, spd])
        next_obs = []
        for ob in obs:
            ob[0] -= ob[2]
            # 碰撞框比貼圖小一圈（貓 48px：x 38~66；箱子 32px：內縮 6）
            if ob[0] + 26 > 38 and ob[0] + 6 < 66 and cat_y + 44 > ob[1] + 6:
                state = "over"
                d.shake(180, 5)
                if score > best:
                    best = score
                    passport.storage.set("cat_jump_best", best)
                passport.audio.sfx("gameover")
            elif ob[0] > -34:
                next_obs.append(ob)
            else:
                score += 1
                fx_t = 0.05
                fx_x = 52
                fx_y = int(cat_y) + 8
                fx_msg = "+1 分!"
                passport.audio.sfx("coin")
        obs = next_obs
    draw()

passport.start(on_frame, on_button, fps=20)
`,
  },
  {
    id: 'reaction-challenge',
    name: '反應力大挑戰',
    emoji: '⚡',
    color: 'from-amber-400 to-orange-500',
    shortDesc: '等待畫面變綠馬上按 OK，挑戰閃電反射神經！',
    controlsGuide: {
      up: '查看最佳紀錄',
      down: '重置最佳紀錄',
      ok: '開始測試／搶答！',
    },
    code: `import passport
import random

d = passport.display
best_ms = passport.storage.get("best_react_ms", 9999)
state = "ready"  # ready, wait, go, result, early, best
wait_left = 0
go_start = 0
last_ms = 0
status_note = ""
dirty = True

def rank_title(ms):
    if ms < 220:
        return "閃電超人級!"
    if ms < 320:
        return "獵豹反應王!"
    if ms < 450:
        return "表現很不錯!"
    return "多練習會更快!"

def draw():
    global dirty
    if not dirty:
        return
    dirty = False
    if state == "ready":
        d.gradient_v(0, 0, 240, 320, passport.DARK_BLUE, passport.INDIGO)
        d.hud_bar("閃電測試", "最快:" + (str(best_ms) + "ms" if best_ms < 9999 else "--"), bg=passport.NAVY, show_battery=True)
        d.round_rect(18, 38, 204, 186, 16, passport.CREAM, fill=True, border=passport.GOLD)
        d.text_center("反應力大挑戰", 48, passport.BROWN, size=2)
        # 吉祥物：跑最快的小豹 + 閃電
        d.shadow(96, 132, rx=18, ry=4)
        d.asset("ani_leopard_big", 72, 84, scale=1)
        d.asset("fx_bolt", 132, 92, scale=1)
        d.text_center("畫面變綠就按 OK", 146, passport.CORAL, size=1)
        if status_note:
            d.text_center(status_note, 176, passport.BLUE, size=0)
        else:
            d.text_center("考驗你的極限手速", 176, passport.SLATE, size=0)
        d.round_rect(34, 236, 172, 42, 12, passport.MINT, fill=True, border=passport.WHITE)
        d.text_center("按 OK 開始", 249, passport.BLACK, size=1)
        d.text_center("UP看紀錄  DN重置紀錄", 292, passport.LIGHT_GRAY, size=0)
    elif state == "best":
        d.gradient_v(0, 0, 240, 320, passport.INDIGO, passport.PURPLE)
        d.round_rect(20, 48, 200, 196, 16, passport.CREAM, fill=True, border=passport.GOLD)
        d.asset("itm_crown", 104, 56, scale=1)
        d.text_center("最高紀錄榜", 94, passport.BROWN, size=2)
        if best_ms < 9999:
            d.text_center(str(best_ms) + " ms", 136, passport.DARK_GREEN, size=2)
            d.text_center(rank_title(best_ms), 178, passport.CORAL, size=1)
        else:
            d.text_center("尚無紀錄", 142, passport.SLATE, size=1)
            d.text_center("快回主頁挑戰!", 176, passport.BROWN, size=1)
        d.text_center("按任意鍵返回", 270, passport.WHITE, size=0)
    elif state == "wait":
        d.gradient_v(0, 0, 240, 320, passport.CORAL, passport.RED)
        d.asset("emo_think_big", 96, 30, scale=1)
        d.round_rect(22, 86, 196, 128, 16, passport.NAVY, fill=True, border=passport.WHITE)
        d.text_center("忍住別按!", 112, passport.YELLOW, size=2)
        d.text_center("等待畫面變成綠色...", 156, passport.WHITE, size=1)
    elif state == "go":
        d.gradient_v(0, 0, 240, 320, passport.MINT, passport.GREEN)
        d.asset("fx_bolt", 88, 26, scale=2)
        d.round_rect(20, 96, 200, 112, 16, passport.WHITE, fill=True, border=passport.DARK_GREEN)
        d.text_center("現在快按!", 126, passport.DARK_GREEN, size=2)
        d.text_center("GO! OK!", 166, passport.RED, size=1)
    elif state == "early":
        d.gradient_v(0, 0, 240, 320, passport.ORANGE, passport.CORAL)
        d.asset("emo_surprised_big", 96, 28, scale=1)
        d.round_rect(20, 82, 200, 134, 16, passport.CREAM, fill=True, border=passport.BROWN)
        d.text_center("偷跑囉!", 106, passport.RED, size=2)
        d.text_center("要等變綠色才能按", 148, passport.BROWN, size=1)
        d.text_center("按 OK 再試一次", 182, passport.INDIGO, size=0)
    elif state == "result":
        d.gradient_v(0, 0, 240, 320, passport.NAVY, passport.DARK_BLUE)
        d.round_rect(18, 42, 204, 196, 16, passport.CREAM, fill=True, border=passport.GOLD)
        d.asset("itm_trophy", 104, 52, scale=1)
        d.text_center(str(last_ms) + " ms", 94, passport.BROWN, size=2)
        d.text_center(rank_title(last_ms), 134, passport.CORAL, size=1)
        d.text_center("最佳紀錄: " + str(best_ms) + "ms", 168, passport.DARK_GREEN, size=1)
        d.progress_bar(36, 200, 168, 14, max(20, 600 - last_ms), 500, fill_color=passport.MINT, border_color=passport.BROWN)
        d.round_rect(36, 256, 168, 40, 12, passport.GOLD, fill=True, border=passport.WHITE)
        d.text_center("按 OK 再挑戰", 268, passport.BROWN, size=1)
    d.show()

def on_button(btn, ev):
    global state, wait_left, go_start, last_ms, best_ms, status_note, dirty
    if ev != "press":
        return
    if state == "best":
        state = "ready"
        status_note = ""
        passport.audio.sfx("click")
        dirty = True
        return
    if btn == "UP" and state == "ready":
        state = "best"
        passport.audio.sfx("click")
        dirty = True
    elif btn == "DOWN" and state == "ready":
        best_ms = 9999
        passport.storage.set("best_react_ms", 9999)
        status_note = "已清除歷史最佳紀錄!"
        passport.audio.sfx("hit")
        dirty = True
    elif btn == "OK":
        status_note = ""
        if state in ("ready", "result", "early"):
            state = "wait"
            wait_left = random.randint(1200, 3200)
            passport.audio.sfx("start")
            dirty = True
        elif state == "wait":
            state = "early"
            passport.audio.sfx("hit")
            dirty = True
        elif state == "go":
            last_ms = max(1, passport.system.ticks_ms() - go_start)
            if last_ms < best_ms:
                best_ms = last_ms
                passport.storage.set("best_react_ms", best_ms)
                passport.audio.sfx("win")
            else:
                passport.audio.sfx("coin")
            state = "result"
            dirty = True

def on_frame(dt):
    global state, wait_left, go_start, dirty
    if state == "wait":
        wait_left -= dt
        if wait_left <= 0:
            state = "go"
            go_start = passport.system.ticks_ms()
            passport.audio.sfx("powerup")
            dirty = True
    draw()

passport.start(on_frame, on_button, fps=20)
`,
  },
  {
    id: 'pomodoro-timer',
    name: '番茄專注鐘',
    emoji: '🍅',
    color: 'from-rose-400 to-red-500',
    shortDesc: '超療癒圓角桌面計時器，陪你專心讀書寫作業！',
    controlsGuide: {
      up: '增加 5 分鐘',
      down: '減少 5 分鐘',
      ok: '開始／暫停／重設',
    },
    code: `import passport

d = passport.display
minutes = 25
total_ms = minutes * 60 * 1000
remaining_ms = total_ms
running = False
finished = False
done_count = passport.storage.get("pomo_done", 0)
dirty = True

def draw():
    global dirty
    if not dirty:
        return
    dirty = False
    if finished:
        d.gradient_v(0, 0, 240, 320, passport.MINT, passport.SKY)
    else:
        d.gradient_v(0, 0, 240, 320, passport.PEACH, passport.CREAM)
    d.hud_bar("專注時鐘", "完成:" + str(done_count) + "次", bg=passport.BROWN, show_battery=True)

    # 主圓角卡片
    d.round_rect(18, 42, 204, 198, 18, passport.WHITE, fill=True, border=passport.BROWN)
    # 讀書小夥伴：貓頭鷹陪你專心；完成時換成開心的表情與星星
    d.shadow(98, 96, rx=18, ry=4, color=passport.LIGHT_GRAY)
    d.asset("emo_happy_big" if finished else "ani_owl_big", 74, 48, scale=1)
    d.asset("itm_star" if finished else "itm_clock", 130, 60, scale=1)

    sec_total = max(0, (remaining_ms + 999) // 1000)
    mm = sec_total // 60
    ss = sec_total % 60
    txt = "%02d:%02d" % (mm, ss)
    d.text_center(txt, 106, passport.BROWN, size=2)

    elapsed = max(0, total_ms - remaining_ms)
    bar_col = passport.GREEN if finished else (passport.CORAL if running else passport.GOLD)
    d.progress_bar(34, 142, 172, 16, elapsed, total_ms, fill_color=bar_col, bg_color=passport.CREAM, border_color=passport.BROWN)

    if finished:
        d.text_center("完成任務!休息吧", 174, passport.DARK_GREEN, size=1)
    elif running:
        d.text_center("專心模式進行中...", 174, passport.CORAL, size=1)
    else:
        d.text_center("設定:" + str(minutes) + " 分鐘待命", 174, passport.SLATE, size=1)

    d.round_rect(26, 254, 188, 46, 12, passport.CREAM, fill=True, border=passport.BROWN)
    d.text_center("OK: " + ("重設時間" if finished else ("暫停" if running else "開始專注")), 262, passport.BROWN, size=1)
    d.text_center("UP +5分   DOWN -5分", 282, passport.SLATE, size=0)
    d.show()

def on_button(btn, ev):
    global minutes, total_ms, remaining_ms, running, finished, dirty
    if ev != "press":
        return
    if btn == "UP" and not running:
        minutes = min(60, minutes + 5)
        total_ms = minutes * 60 * 1000
        remaining_ms = total_ms
        finished = False
        passport.audio.sweep(660, 880, 60)
        dirty = True
    elif btn == "DOWN" and not running:
        minutes = max(5, minutes - 5)
        total_ms = minutes * 60 * 1000
        remaining_ms = total_ms
        finished = False
        passport.audio.sweep(660, 440, 60)
        dirty = True
    elif btn == "OK":
        if finished:
            finished = False
            remaining_ms = total_ms
            running = False
            passport.audio.sfx("click")
        else:
            running = not running
            passport.audio.sfx("start" if running else "click")
        dirty = True

def on_frame(dt):
    global remaining_ms, running, finished, done_count, dirty
    if running and not finished:
        prev_sec = (remaining_ms + 999) // 1000
        remaining_ms = max(0, remaining_ms - dt)
        cur_sec = (remaining_ms + 999) // 1000
        if remaining_ms == 0:
            running = False
            finished = True
            done_count += 1
            passport.storage.set("pomo_done", done_count)
            passport.audio.sfx("win")
            dirty = True
        elif cur_sec != prev_sec:
            dirty = True
    draw()

passport.start(on_frame, on_button, fps=15)
`,
  },
  {
    id: 'virtual-pet',
    name: '電子小萌寵',
    emoji: '🐱',
    color: 'from-pink-400 to-purple-500',
    shortDesc: '超萌三花小貓等你照顧，會眨眼、撒嬌還會掉出小愛心！',
    controlsGuide: {
      up: '餵牠吃點心 (+飽食)',
      down: '陪牠玩玩具 (+快樂)',
      ok: '摸摸頭撒嬌 (+好感)',
    },
    code: `import passport

d = passport.display
hunger = passport.storage.get("pet_hunger", 80)
happy = passport.storage.get("pet_happy", 80)
mood_msg = "喵嗚~陪我玩嘛!"
blink = 0
heart_fx = 0
acc = 0
dirty = True

def draw():
    global dirty
    if not dirty:
        return
    dirty = False
    d.clear(passport.CREAM)
    d.gradient_v(0, 26, 240, 294, passport.CREAM, passport.PEACH)
    d.hud_bar("口袋小萌寵", "好感:" + str((hunger + happy) // 2) + "%", bg=passport.BROWN, show_battery=True)

    # 寵物小窩背景卡片 + 48px 三花小貓（放大 2 倍，兩格呼吸動畫）
    d.round_rect(18, 38, 204, 152, 16, passport.WHITE, fill=True, border=passport.BROWN)
    d.rect(24, 132, 192, 52, passport.SOFT_PINK, fill=True)
    d.shadow(120, 140, rx=34, ry=6, color=passport.CORAL)
    d.asset("cat_chibi_big_f2" if blink % 2 else "cat_chibi_big", 72, 46, scale=2)
    if heart_fx > 0:
        d.asset("food_fish", 30, 96, scale=1)
        d.fx_burst(120, 92, (6 - heart_fx) / 6.0, color=passport.GOLD, count=8, radius=44)
        d.asset("itm_heart", 174, 62 - heart_fx * 3, scale=1)
    elif hunger < 25:
        d.asset("emo_sad", 178, 46, scale=1)

    d.round_rect(28, 162, 184, 24, 8, passport.CREAM, fill=True, border=passport.BROWN)
    d.text_center(mood_msg, 167, passport.BROWN, size=0)

    # 雙數值儀表卡片
    d.round_rect(18, 202, 204, 78, 14, passport.WHITE, fill=True, border=passport.BROWN)
    d.text("飽食", 28, 214, passport.BROWN, size=1)
    d.progress_bar(72, 215, 136, 16, hunger, 100, fill_color=passport.MINT, bg_color=passport.CREAM, border_color=passport.BROWN)
    d.text("快樂", 28, 248, passport.BROWN, size=1)
    d.progress_bar(72, 249, 136, 16, happy, 100, fill_color=passport.CORAL, bg_color=passport.CREAM, border_color=passport.BROWN)

    d.text_center("UP餵魚  DN玩球  OK摸頭", 294, passport.BROWN, size=0)
    d.show()

def on_button(btn, ev):
    global hunger, happy, mood_msg, heart_fx, dirty
    if ev != "press":
        return
    if btn == "UP":
        hunger = min(100, hunger + 15)
        mood_msg = "小魚乾好好吃!喵~"
        heart_fx = 4
        passport.audio.sfx("coin")
    elif btn == "DOWN":
        happy = min(100, happy + 15)
        hunger = max(0, hunger - 4)
        mood_msg = "追毛線球好開心!"
        heart_fx = 4
        passport.audio.sfx("jump")
    elif btn == "OK":
        happy = min(100, happy + 8)
        mood_msg = "呼嚕呼嚕~最喜歡你!"
        heart_fx = 5
        passport.audio.sfx("powerup")
    passport.storage.set("pet_hunger", hunger)
    passport.storage.set("pet_happy", happy)
    dirty = True

def on_frame(dt):
    global blink, acc, hunger, happy, mood_msg, heart_fx, dirty
    acc += dt
    if acc >= 320:
        acc = 0
        blink += 1
        dirty = True  # 每 0.3 秒重畫一次，讓小貓有呼吸動畫
        if heart_fx > 0:
            heart_fx -= 1
        if blink % 18 == 0:
            hunger = max(0, hunger - 2)
            happy = max(0, happy - 2)
            if hunger < 25:
                mood_msg = "肚子咕嚕叫了..."
    draw()

passport.start(on_frame, on_button, fps=15)
`,
  },
  {
    id: 'lunch-wheel',
    name: '幸運抽籤機',
    emoji: '🎡',
    color: 'from-emerald-400 to-teal-500',
    shortDesc: '不知道吃什麼或誰先玩？啟動像素拉霸機抽籤！',
    controlsGuide: {
      up: '切換上一組籤筒',
      down: '切換下一組籤筒',
      ok: '拉下把手開始抽籤！',
    },
    code: `import passport
import random

d = passport.display
# (籤筒名稱, 籤的內容, 代表這個籤筒的吉祥物素材)
SETS = [
    ("今天吃什麼", ["滷肉飯", "起司蛋餅", "咖哩飯", "豚骨拉麵", "小籠包", "夏威夷披薩"], "hero_chef_big"),
    ("誰先上場", ["一號選手", "二號選手", "三號選手", "四號選手"], "hero_soccer_big"),
    ("下課玩什麼", ["跳繩PK", "畫像素畫", "拼積木", "玩桌遊", "做科學實驗"], "ani_monkey_big"),
]
set_idx = 0
pick_idx = 0
spinning = False
spin_steps = 0
acc = 0
dirty = True

def draw():
    global dirty
    if not dirty:
        return
    dirty = False
    title, items, mascot = SETS[set_idx]
    d.gradient_v(0, 0, 240, 320, passport.INDIGO, passport.DARK_BLUE)
    d.hud_bar("幸運拉霸機", str(set_idx + 1) + "/" + str(len(SETS)), bg=passport.PURPLE, show_battery=True)

    # 主題標題卡
    d.round_rect(22, 34, 196, 36, 12, passport.PURPLE, fill=True, border=passport.GOLD)
    d.text_center(title, 44, passport.YELLOW, size=1)

    # 抽籤視窗卡片：上半是吉祥物（轉動時會跳），下半是抽到的籤
    d.round_rect(18, 80, 204, 150, 16, passport.GOLD, fill=True, border=passport.WHITE)
    d.round_rect(24, 86, 192, 138, 12, passport.CREAM, fill=True, border=passport.BROWN)
    d.asset("itm_star", 34, 96, scale=1)
    d.asset("itm_star", 174, 96, scale=1)
    d.shadow(120, 142, rx=18, ry=4, color=passport.LIGHT_GRAY)
    d.asset(mascot + "_f2" if (spinning and spin_steps % 2) else mascot, 96, 94, scale=1)
    res_col = passport.CORAL if spinning else passport.BROWN
    d.text_center(items[pick_idx], 170, res_col, size=2)

    d.round_rect(28, 242, 184, 38, 12, passport.ORANGE if spinning else passport.MINT, fill=True, border=passport.WHITE)
    if spinning:
        d.text_center("滴答轉動中...", 253, passport.WHITE, size=1)
    else:
        d.text_center("按 OK 馬上抽籤!", 253, passport.BLACK, size=1)
    d.text_center("UP / DOWN 切換籤筒", 296, passport.LIGHT_GRAY, size=0)
    d.show()

def on_button(btn, ev):
    global set_idx, pick_idx, spinning, spin_steps, dirty
    if ev != "press" or spinning:
        return
    if btn == "UP":
        set_idx = (set_idx - 1) % len(SETS)
        pick_idx = 0
        passport.audio.sfx("click")
        dirty = True
    elif btn == "DOWN":
        set_idx = (set_idx + 1) % len(SETS)
        pick_idx = 0
        passport.audio.sfx("click")
        dirty = True
    elif btn == "OK":
        spinning = True
        spin_steps = random.randint(14, 22)
        passport.audio.sfx("start")
        dirty = True

def on_frame(dt):
    global pick_idx, spinning, spin_steps, acc, dirty
    if spinning:
        acc += dt
        if acc >= 85:
            acc = 0
            items = SETS[set_idx][1]
            pick_idx = (pick_idx + 1) % len(items)
            spin_steps -= 1
            passport.audio.beep(480 + (22 - spin_steps) * 28, 30)
            if spin_steps <= 0:
                spinning = False
                passport.audio.sfx("win")
            dirty = True
    draw()

passport.start(on_frame, on_button, fps=20)
`,
  },
  {
    id: 'space-dodger',
    name: '太空閃躲戰',
    emoji: '🚀',
    color: 'from-indigo-500 to-blue-600',
    shortDesc: '駕駛小火箭躲開隕石、撿取金幣能量，挑戰星際紀錄！',
    controlsGuide: {
      up: '小火箭往左閃',
      down: '小火箭往右閃',
      ok: '開始／重新出發',
    },
    code: `import passport
import random

d = passport.display
SHIP_Y = 264  # 48px 火箭的貼圖 y
ship_x = 96
rocks = []
coins = []
lives = 3
score = 0
best = passport.storage.get("space_best", 0)
state = "title"  # title, play, over
spawn_acc = 0
scroll_y = 0
fx_t = 0.0
fx_x = 0
fx_y = 0
fx_col = passport.GOLD
fx_msg = "+5!"

def reset_game():
    global ship_x, rocks, coins, score, lives, state, spawn_acc, fx_t
    ship_x = 96
    rocks = [[random.randint(12, 196), 30, 4]]
    coins = [[random.randint(18, 196), 90, 3]]
    score = 0
    lives = 3
    state = "play"
    spawn_acc = 0
    fx_t = 0.0

def draw():
    d.clear(passport.BLACK)
    d.scene("space", scroll_y, top_y=26, height=294)
    d.hud_bar("分數:" + str(score), "最高:" + str(best), hearts=lives, max_hearts=3, bg=passport.INDIGO)

    if state == "title":
        d.round_rect(22, 40, 196, 222, 16, passport.DARK_BLUE, fill=True, border=passport.CYAN)
        d.text_center("太空閃躲戰", 50, passport.GOLD, size=2)
        d.asset("veh_rocket_big", 72, 82, scale=2)
        d.asset("itm_coin", 34, 96, scale=1)
        d.asset("nat_meteor", 174, 132, scale=1)
        d.text_center("UP往左  DN往右", 190, passport.SKY, size=1)
        d.text_center("接金幣躲隕石! OK開始", 226, passport.MINT, size=0)
    elif state == "play":
        d.asset("veh_rocket_big_f2" if (scroll_y // 6) % 2 else "veh_rocket_big", ship_x, SHIP_Y, scale=1)
        for c in coins:
            d.asset("itm_coin", c[0], c[1], scale=1)
        for r in rocks:
            d.asset("nat_meteor", r[0], r[1], scale=1)
        if 0.0 < fx_t < 1.0:
            d.fx_burst(fx_x, fx_y, fx_t, color=fx_col, count=8, radius=24)
            d.float_text(fx_msg, fx_x, fx_y, fx_t, color=fx_col)
    else:
        d.round_rect(20, 56, 200, 180, 16, passport.DARK_BLUE, fill=True, border=passport.CORAL)
        d.asset("itm_trophy", 104, 62, scale=1)
        d.text_center("任務結束!", 100, passport.CORAL, size=2)
        d.text_center("本次分數: " + str(score), 138, passport.YELLOW, size=1)
        d.text_center("最佳紀錄: " + str(best), 166, passport.MINT, size=1)
        d.text_center("按 OK 再飛一次", 204, passport.WHITE, size=1)
    d.show()

def on_button(btn, ev):
    global ship_x
    if ev != "press":
        return
    if state in ("title", "over") and btn == "OK":
        reset_game()
        passport.audio.sfx("start")
        return
    if state == "play":
        if btn == "UP":
            ship_x = max(4, ship_x - 28)
            passport.audio.sfx("click")
        elif btn == "DOWN":
            ship_x = min(188, ship_x + 28)
            passport.audio.sfx("click")

def on_frame(dt):
    global score, best, lives, state, spawn_acc, scroll_y, fx_t, fx_x, fx_y, fx_col, fx_msg
    scroll_y += 2
    if fx_t > 0.0:
        fx_t = 0.0 if fx_t >= 1.0 else fx_t + 0.14
    if state == "play":
        spawn_acc += dt
        gap = max(360, 720 - score * 7)
        if spawn_acc >= gap:
            spawn_acc = 0
            spd = min(8, 4 + score // 12)
            rocks.append([random.randint(8, 200), 26, random.randint(spd, spd + 2)])
            if random.randint(1, 3) == 1:
                coins.append([random.randint(12, 200), 26, 4])
        next_coins = []
        for c in coins:
            c[1] += c[2]
            # 火箭 48px：碰撞框 x+8~x+40、y 270~304；金幣與隕石 32px 內縮 6
            if c[0] + 26 > ship_x + 8 and c[0] + 6 < ship_x + 40 and c[1] + 26 > SHIP_Y + 6 and c[1] + 6 < SHIP_Y + 40:
                score += 5
                fx_t = 0.05
                fx_x = ship_x + 24
                fx_y = 262
                fx_col = passport.GOLD
                fx_msg = "+5 金幣!"
                passport.audio.sfx("coin")
            elif c[1] < 320:
                next_coins.append(c)
        coins[:] = next_coins

        new_rocks = []
        for r in rocks:
            r[1] += r[2]
            if r[0] + 26 > ship_x + 8 and r[0] + 6 < ship_x + 40 and r[1] + 26 > SHIP_Y + 6 and r[1] + 6 < SHIP_Y + 40:
                lives -= 1
                d.shake(180, 5)
                fx_t = 0.05
                fx_x = ship_x + 24
                fx_y = 272
                fx_col = passport.CORAL
                fx_msg = "小心!"
                passport.audio.sfx("hit")
                if lives <= 0:
                    state = "over"
                    if score > best:
                        best = score
                        passport.storage.set("space_best", best)
                    passport.audio.sfx("gameover")
            elif r[1] < 320:
                new_rocks.append(r)
            else:
                score += 1
        rocks[:] = new_rocks
    draw()

passport.start(on_frame, on_button, fps=20)
`,
  },
];
