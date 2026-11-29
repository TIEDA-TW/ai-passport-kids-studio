// 「非圖片」素材目錄：場景配置、UI 樣式組、敵人波次樣板、常用遊戲機制片段
// LLM 可依 id 調用（直接照抄片段或依配置擺放），目的是讓成品的排版與手感穩定，不必每次從零發明。
//
// 全平台素材 ID 命名慣例：<類別前綴>_<名稱>，小寫英數與底線
//   圖片：ani_ hero_ mon_ cat_ veh_ itm_ food_ nat_ bld_ obs_ prop_ ui_ emo_ fx_
//   非圖片：scn_（場景配置）uik_（UI 樣式組）wav_（波次樣板）mech_（機制片段）
//   音訊（由 src/data/melodyLibrary.ts 管理，前綴預留）：bgm_（背景音樂）sfx_（音效）jgl_（短樂句）

export interface SceneLayout {
  id: string;
  name: string;
  keywords: RegExp;
  /** d.scene 主題 */
  theme: 'meadow' | 'castle' | 'space' | 'dungeon' | 'ocean' | 'night';
  /** 角色腳底站立的 y（貼圖左上角 y = groundY - 32） */
  groundY: number;
  /** 建議擺放的場景小物：[素材 ID, x, y] */
  props: Array<[string, number, number]>;
  note: string;
}

export const SCENE_LAYOUTS: SceneLayout[] = [
  { id: 'scn_meadow_run', name: '草原跑酷', keywords: /跑酷|跳|草原|動物|農場|森林/, theme: 'meadow', groundY: 262, props: [['prop_bush', 20, 232], ['nat_tree', 180, 224], ['prop_fence', 100, 236]], note: '主角固定在 x=40，障礙物從 x=240 往左移動；背景 scroll 每幀 +2' },
  { id: 'scn_ocean_swim', name: '海底悠游', keywords: /海|魚|潛水|游泳|水族/, theme: 'ocean', groundY: 290, props: [['prop_coral', 16, 258], ['prop_seaweed', 196, 256], ['prop_shell', 110, 268], ['prop_bubble', 60, 120]], note: '主角可上下自由移動（y 介於 40~250），泡泡緩慢往上飄' },
  { id: 'scn_space_shoot', name: '太空射擊', keywords: /太空|宇宙|射擊|飛船|外星|隕石/, theme: 'space', groundY: 300, props: [['nat_planet', 180, 50]], note: '主角在底部 y=250 左右或上下移動，敵人從上方往下；背景 scroll 每幀 +3' },
  { id: 'scn_castle_defend', name: '城堡守衛戰', keywords: /城堡|守|塔防|戰爭|勇者|騎士|打怪/, theme: 'castle', groundY: 258, props: [['bld_castle', 4, 204], ['bld_flag', 30, 190]], note: '我方在左（x<90），敵人從右邊 x=240 走來並 flip_x=True 面向左' },
  { id: 'scn_dungeon_explore', name: '地城探險', keywords: /地城|地下城|迷宮|探險|寶藏|洞/, theme: 'dungeon', groundY: 262, props: [['prop_torch', 24, 150], ['prop_torch', 184, 150], ['itm_chest', 190, 230], ['prop_door', 104, 230]], note: '寶箱與門放在地面，火把掛在牆上' },
  { id: 'scn_night_catch', name: '星空接接樂', keywords: /接|掉下來|星星|夜|許願|收集/, theme: 'night', groundY: 270, props: [['nat_moon', 190, 40]], note: '東西從 y=30 往下掉，主角在地面左右接；UP=往左、DOWN=往右' },
  { id: 'scn_room_pet', name: '寵物小窩', keywords: /寵物|養|照顧|餵|電子雞/, theme: 'meadow', groundY: 230, props: [['prop_bed', 180, 198], ['prop_yarn', 30, 206]], note: '寵物放中央並用 _big 48px 版本；下方 80px 留給狀態條與按鍵說明' },
];

export interface UiKit {
  id: string;
  name: string;
  keywords: RegExp;
  /** 直接可貼的畫面規格（座標已針對 240×320 調好） */
  spec: string;
}

export const UI_KITS: UiKit[] = [
  {
    id: 'uik_arcade',
    name: '街機遊戲版面',
    keywords: /./,
    spec: `封面：d.scene(...) 當底；主角 d.asset(hero + "_big", 96, 70)（48px）或 scale=2；標題 d.text_center(名稱, 150, passport.WHITE, size=2)；d.asset("ui_button", 88, 196, scale=2) 上疊 d.text_center("按 OK 開始", 212, passport.WHITE, size=1)；底部 y=296 用 size=0 寫按鍵說明。
遊玩：頂部 d.hud_bar(left_text="分數 %d" % score, hearts=hp, max_hearts=3)；遊戲區 y=26~300；所有角色先畫 d.shadow 再畫貼圖。
結算：半透明感用 d.round_rect(24, 70, 192, 180, r=12, color=passport.CREAM, border=passport.BROWN)；d.asset("itm_trophy", 88, 84, scale=2)；分數 size=2；最高分 size=1；"按 OK 再玩一次" size=1。`,
  },
  {
    id: 'uik_quiz',
    name: '問答／學習版面',
    keywords: /問答|猜|考|測驗|單字|數學|九九|英文|學習/,
    spec: `題目卡：d.round_rect(12, 40, 216, 96, r=10, color=passport.WHITE, border=passport.NAVY)，題目文字 size=1、每行最多 12 個中文字。
三個選項：y=150/196/242 各一張 d.round_rect(20, y, 200, 38, r=8)，目前選到的用 border=passport.GOLD 並在左側畫 d.asset("ui_cursor", 0, y+4)；UP/DOWN 移動、OK 作答。
答對：d.asset("ui_check", 104, 100) + d.fx_burst + sfx("coin")；答錯：d.asset("ui_cross", 104, 100) + d.shake + sfx("hit")。進度用 d.progress_bar(20, 292, 200, 10, 第幾題, 總題數)。`,
  },
  {
    id: 'uik_pet',
    name: '養成／工具版面',
    keywords: /寵物|養|照顧|計時|時鐘|番茄|工具|記錄|日記|心情/,
    spec: `上半部 y=30~190：大角色（_big 或 scale=2）置中 + 表情素材 emo_*（32px）放在角色右上角。
下半部：三條狀態 d.progress_bar(70, 204/226/248, 150, 12, 值, 100, fill_color=...)，左側各放 d.icon 或 16px 文字標籤。
底部 y=272 一排三個 d.round_rect 小按鈕對應 UP / OK / DOWN 的功能文字（size=0）。`,
  },
];

export interface WaveTemplate {
  id: string;
  name: string;
  keywords: RegExp;
  /** MicroPython 資料與說明 */
  code: string;
}

export const WAVE_TEMPLATES: WaveTemplate[] = [
  {
    id: 'wav_ramp_up',
    name: '漸進加速（跑酷／閃避）',
    keywords: /跑酷|閃|躲|障礙|跳|接/,
    code: `# 難度隨分數平滑上升：速度與出現頻率都有上限，不會快到不能玩
def level_speed(score):
    return min(9, 3 + score // 5)          # 每幀移動像素
def spawn_gap(score):
    return max(14, 34 - score // 3)         # 每隔幾幀生成一個`,
  },
  {
    id: 'wav_enemy_waves',
    name: '敵人波次表（射擊／塔防）',
    keywords: /射擊|塔防|守|打怪|戰|波|魔王|敵人/,
    code: `# 每一波：(敵人素材ID, 數量, 血量, 速度)；最後一波是魔王
WAVES = (
    ("mon_slime", 4, 1, 2),
    ("mon_bat", 5, 1, 3),
    ("mon_goblin", 5, 2, 2),
    ("mon_ghost", 6, 2, 3),
    ("mon_dragon", 1, 12, 1),   # 魔王：用 scale=2 畫，並顯示 d.progress_bar 血條
)
# wave_idx 指向目前波次；場上敵人清空後 wave_idx += 1，全部打完就勝利`,
  },
  {
    id: 'wav_collect_mix',
    name: '好壞物品混合（接東西／收集）',
    keywords: /接|收集|撿|吃|水果|金幣/,
    code: `# (素材ID, 分數, 出現權重)；負分代表要閃開的東西
DROPS = (
    ("itm_coin", 1, 6),
    ("itm_star", 3, 2),
    ("itm_gem", 5, 1),
    ("itm_bomb", -1, 3),     # 碰到扣一顆心
)
def pick_drop():
    total = 0
    for d0 in DROPS:
        total += d0[2]
    r = random.randint(1, int(total))
    for d0 in DROPS:
        r -= d0[2]
        if r <= 0:
            return d0
    return DROPS[0]`,
  },
];

export interface MechanicSnippet {
  id: string;
  name: string;
  keywords: RegExp;
  code: string;
}

export const MECHANIC_SNIPPETS: MechanicSnippet[] = [
  {
    id: 'mech_state_machine',
    name: '三畫面狀態機（封面→遊玩→結算）',
    keywords: /./,
    code: `state = "title"   # "title" / "play" / "over"
def on_button(btn, kind):
    global state
    if state == "title" and btn == "OK":
        reset_game(); state = "play"; passport.audio.sfx("start")
    elif state == "over" and btn == "OK":
        state = "title"
    elif state == "play":
        handle_play_button(btn, kind)
def on_frame(dt):          # dt = 距離上一幀的毫秒數（一定要有這個參數）
    if state == "title": draw_title()
    elif state == "play": update_play(); draw_play()
    else: draw_over()
    d.show()`,
  },
  {
    id: 'mech_jump_gravity',
    name: '重力跳躍',
    keywords: /跳|跑酷|平台|恐龍/,
    code: `GROUND_Y = 230          # 主角貼圖左上角站在地面時的 y
hero_y = GROUND_Y; hero_vy = 0
def jump():
    global hero_vy
    if hero_y >= GROUND_Y:          # 在地上才能跳
        hero_vy = -11; passport.audio.sfx("jump")
def update_hero():
    global hero_y, hero_vy
    hero_vy += 1                    # 重力
    hero_y += hero_vy
    if hero_y > GROUND_Y:
        hero_y = GROUND_Y; hero_vy = 0`,
  },
  {
    id: 'mech_hitbox',
    name: '寬容碰撞框（比貼圖小一圈，玩起來才公平）',
    keywords: /撞|碰|打|接|閃|躲|射|吃|收集|跑酷/,
    code: `def hit(ax, ay, bx, by, asize=48, bsize=32, pad=6):
    # 兩張貼圖是否相撞：asize / bsize 是邊長（_big 角色 48、一般道具 32）；pad 是每邊內縮的像素
    return (ax + pad < bx + bsize - pad and ax + asize - pad > bx + pad and
            ay + pad < by + bsize - pad and ay + asize - pad > by + pad)`,
  },
  {
    id: 'mech_two_frame_anim',
    name: '兩格動畫（走路／拍翅）',
    keywords: /走|跑|飛|游|動畫|動起來/,
    code: `frame = 0
def hero_sprite(base_id):
    # 每 4 幀切換一次：內建素材與角色配方都支援 "_f2" 第二格
    return base_id + "_f2" if (frame // 4) % 2 else base_id
# on_frame 裡：frame += 1；d.asset(hero_sprite("ani_cat_big"), x, y)`,
  },
  {
    id: 'mech_spawner_list',
    name: '物件生成與回收（敵人／子彈／金幣）',
    keywords: /敵人|子彈|射|障礙|掉|金幣|生成|怪/,
    code: `things = []            # 每個元素是 [x, y, 素材ID]
spawn_cd = 0
def update_things(speed):
    global spawn_cd
    spawn_cd -= 1
    if spawn_cd <= 0 and len(things) < 6:      # 同時最多 6 個，保護掌機效能
        things.append([240, random.randint(60, 220), "mon_slime"])
        spawn_cd = 24
    for t in things:
        t[0] -= speed
    things[:] = [t for t in things if t[0] > -32]   # 離開畫面就回收`,
  },
  {
    id: 'mech_fx_timer',
    name: '特效計時器（爆炸、飄字不會只閃一幀）',
    keywords: /./,
    code: `fx = []   # [x, y, 文字, 剩餘幀數]
def add_fx(x, y, label):
    fx.append([x, y, label, 10]); d.shake(120, 3)
def draw_fx():
    for f in fx:
        p = 1.0 - f[3] / 10.0
        d.fx_burst(int(f[0]), int(f[1]), p)
        d.float_text(f[2], int(f[0]), int(f[1]) - 10, p)
        f[3] -= 1
    fx[:] = [f for f in fx if f[3] > 0]`,
  },
  {
    id: 'mech_high_score',
    name: '最高分存檔',
    keywords: /分數|得分|最高|紀錄|計分/,
    code: `best = int(passport.storage.get("best", 0) or 0)
def save_best(score):
    global best
    if score > best:
        best = score
        passport.storage.set("best", best)
        return True      # 破紀錄：可以多放一次 sfx("win")
    return False`,
  },
  {
    id: 'mech_menu_select',
    name: '三鍵選單（UP/DOWN 移動、OK 確認）',
    keywords: /選單|選擇|選項|問答|猜|商店|選角/,
    code: `OPTIONS = ("選項一", "選項二", "選項三")
sel = 0
def menu_button(btn):
    global sel
    if btn == "UP": sel = (sel - 1) % len(OPTIONS); passport.audio.sfx("click")
    elif btn == "DOWN": sel = (sel + 1) % len(OPTIONS); passport.audio.sfx("click")
    elif btn == "OK": return OPTIONS[sel]
    return None`,
  },
];

export interface SelectedGameKits {
  scene?: SceneLayout;
  uiKit: UiKit;
  waves: WaveTemplate[];
  mechanics: MechanicSnippet[];
}

/** 依點子挑出最相關的一小組（控制提示詞長度：最多 1 場景、1 UI、1 波次、4 機制） */
export function selectGameKits(ideaText: string): SelectedGameKits {
  const q = String(ideaText || '');
  const scene = SCENE_LAYOUTS.find((s) => s.keywords.test(q));
  const uiKit = UI_KITS.slice(1).find((u) => u.keywords.test(q)) || UI_KITS[0];
  const waves = WAVE_TEMPLATES.filter((w) => w.keywords.test(q)).slice(0, 1);
  const always = MECHANIC_SNIPPETS.filter((m) => m.id === 'mech_state_machine' || m.id === 'mech_fx_timer');
  const matched = MECHANIC_SNIPPETS.filter((m) => !always.includes(m) && m.keywords.test(q)).slice(0, uiKit.id === 'uik_arcade' ? 3 : 2);
  return { scene, uiKit, waves, mechanics: [...always.slice(0, uiKit.id === 'uik_arcade' ? 2 : 1), ...matched].slice(0, 4) };
}

export function formatGameKitsBlock(ideaText: string): string {
  const kits = selectGameKits(ideaText);
  const parts: string[] = ['【設計樣板庫（已依點子挑好，請直接沿用這些座標與寫法，可依需要微調）】'];
  if (kits.scene) {
    const s = kits.scene;
    parts.push(`■ 場景配置 ${s.id}（${s.name}）：d.scene("${s.theme}", scroll)；角色腳底地面 y=${s.groundY}（48px 的 _big 角色 y 用 ${s.groundY - 48}、陰影 d.shadow(x+24, ${s.groundY - 2}, rx=18)；32px 道具 y 用 ${s.groundY - 32}、陰影 d.shadow(x+16, ${s.groundY - 2})）；小物：${s.props.map(([id, x, y]) => `d.asset("${id}", ${x}, ${y})`).join('、')}。${s.note}`);
  }
  parts.push(`■ UI 樣式組 ${kits.uiKit.id}（${kits.uiKit.name}）：\n${kits.uiKit.spec}`);
  for (const w of kits.waves) parts.push(`■ 關卡樣板 ${w.id}（${w.name}）：\n${w.code}`);
  for (const m of kits.mechanics) parts.push(`■ 機制片段 ${m.id}（${m.name}）：\n${m.code}`);
  const others = [...SCENE_LAYOUTS, ...UI_KITS, ...WAVE_TEMPLATES, ...MECHANIC_SNIPPETS].map((x) => x.id).join(', ');
  parts.push(`（樣板庫完整 id 清單，僅供企劃時引用名稱：${others}）`);
  return parts.join('\n');
}
