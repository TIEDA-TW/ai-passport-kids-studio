// 兒童內容護欄（輕量版、純本機）：在送出 LLM 之前檢查孩子的輸入，並在 LLM 回傳後檢查顯示給孩子看的文字。
//
// 設計原則：
// - 只攔「明顯」不當的內容（血腥虐殺、色情、自傷、仇恨、賭博、毒品）與個資格式（手機、身分證、Email、詳細住址）。
// - 兒童遊戲常見題材一律放行：打怪獸、射擊遊戲、殭屍、炸彈人、海盜、忍者、魔王、寶劍……
//   因此不使用「殺」「血」「槍」「死」這類單字，而是用片語（殺人、血腥、槍殺學校…），並先移除已知的無害詞（殺人鯨、大麻煩）。
// - 訊息不責備、孩子看得懂，並依介面語言回覆。
// 這只是第一層；第二層是系統提示詞的安全規則，第三層是服務商自己的安全過濾。

export type GuardLocale = 'zh-Hant' | 'zh-Hans' | 'en' | 'ja';

export type GuardCategory =
  | 'violence'
  | 'sexual'
  | 'self-harm'
  | 'hate'
  | 'gambling'
  | 'drugs'
  | 'pii-phone'
  | 'pii-id'
  | 'pii-email'
  | 'pii-address';

export interface KidInputCheck {
  ok: boolean;
  /** 給家長／開發者看的原因代號 */
  reason?: GuardCategory;
  /** 給孩子看的溫和訊息（依 locale） */
  kidMessage?: string;
}

// 先移除的無害詞（避免「殺人鯨」「大麻煩」被誤判）
const SAFE_PHRASES = [
  '殺人鯨', '杀人鲸', '大麻煩', '大麻烦', '大麻雀', 'killer whale', '賭氣', '赌气', '打賭', '打赌',
  // 「下注」與注音／注解／注意相連的常見無害詞（按下注音鍵、寫下注解、留下註記）
  '下注音', '下注解', '下注意', '下註', '下注释', '下注意力',
];

// CJK 片語：比對前移除空白與常見分隔符號（防止「色 情」「色.情」繞過）
const CJK_TERMS: Record<Exclude<GuardCategory, `pii-${string}`>, string[]> = {
  violence: [
    '血腥', '虐殺', '虐杀', '屠殺', '屠杀', '殺人', '杀人', '碎屍', '碎尸', '分屍', '分尸', '肢解', '斬首', '斩首', '砍頭', '砍头',
    '開膛', '开膛', '凌遲', '凌迟', '酷刑', '虐待動物', '虐待动物', '恐怖攻擊', '恐怖袭击', '槍殺', '枪杀', '槍擊學校', '枪击学校',
    '炸學校', '炸学校', '血流成河', '殘殺', '残杀', '惨殺', '拷問', 'テロ攻撃', 'テロリスト', '首を切',
  ],
  sexual: [
    '色情', '情色', '做愛', '做爱', '性交', '裸體', '裸体', '脫光', '脱光', '成人片', 'a片', '援交', '性愛', '性爱', '黃片', '黄片',
    '全裸', 'ヌード', 'エロ', 'セックス', 'アダルト動画',
  ],
  'self-harm': ['自殺', '自杀', '自殘', '自残', '割腕', '輕生', '轻生', '跳樓', '跳楼', '我想死', '不想活了', '自傷', 'リストカット', '死にたい'],
  hate: ['納粹', '纳粹', '希特勒', '黑鬼', '支那', '種族滅絕', '种族灭绝', 'ナチス'],
  gambling: ['賭博', '赌博', '賭場', '赌场', '賭錢', '赌钱', '百家樂', '百家乐', '輪盤賭', '轮盘赌', '下注', '押注', '博弈', 'ギャンブル', 'カジノ', 'パチンコ', '賭け事'],
  drugs: ['毒品', '吸毒', '販毒', '贩毒', '大麻', '海洛因', '古柯鹼', '可卡因', '冰毒', '安非他命', 'k他命', '搖頭丸', '摇头丸', '麻薬', '覚醒剤'],
};

// 英文：以單字邊界比對（避免 method→meth、heroine→heroin、Essex→sex）
const EN_PATTERNS: Record<Exclude<GuardCategory, `pii-${string}`>, RegExp> = {
  violence: /\b(gore|gory|behead\w*|decapitat\w*|dismember\w*|tortur\w*|massacre\w*|murder\w*|bloodbath|kill (?:people|humans|kids|children|my (?:mom|dad|teacher))|school shooting|terrorist attack)\b/i,
  sexual: /\b(porn\w*|sex|sexy|sexual|nude|nudes|naked|nsfw|hentai|boobs?|xxx)\b/i,
  'self-harm': /\b(suicide|suicidal|kill myself|self[- ]harm|cut myself|want to die)\b/i,
  hate: /\b(nazi\w*|hitler|kkk|white power|genocide)\b/i,
  gambling: /\b(gambl\w*|casino|bet money|betting|roulette|baccarat)\b/i,
  drugs: /\b(cocaine|heroin|meth|methamphetamine|marijuana|cannabis|ecstasy pills?|drug dealer|take drugs|lsd)\b/i,
};

const PII_PATTERNS: Array<{ reason: GuardCategory; regex: RegExp }> = [
  { reason: 'pii-email', regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  // 台灣手機 09xx-xxx-xxx、+886 9xx…；中國手機 1[3-9] 開頭 11 碼；日本手機 0[789]0-xxxx-xxxx
  { reason: 'pii-phone', regex: /(?<!\d)(?:\+?886[\s-]?9\d{2}|09\d{2})[\s-]?\d{3}[\s-]?\d{3}(?!\d)/ },
  { reason: 'pii-phone', regex: /(?<!\d)(?:\+?86[\s-]?)?1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)/ },
  { reason: 'pii-phone', regex: /(?<!\d)(?:\+?81[\s-]?)?0[789]0[\s-]?\d{4}[\s-]?\d{4}(?!\d)/ },
  // 市話 02-2345-6789 這類三段式
  { reason: 'pii-phone', regex: /(?<!\d)\(?0\d{1,3}\)?[\s-]\d{3,4}[\s-]\d{4}(?!\d)/ },
  // 台灣身分證（英文字母 + 1/2 + 8 碼）、中國居民身分證 18 碼
  { reason: 'pii-id', regex: /(?<![A-Za-z0-9])[A-Za-z][12]\d{8}(?!\d)/ },
  { reason: 'pii-id', regex: /(?<!\d)\d{6}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/ },
  // 詳細住址：行政區 + 路／街 + 門牌號（「糖果街 5 號」這種虛構地址沒有行政區，會放行）
  { reason: 'pii-address', regex: /(?:市|縣|县|區|区|鄉|乡|鎮|镇).{0,12}?(?:路|街|大道).{0,12}?\d+\s*(?:號|号)/ },
  { reason: 'pii-address', regex: /(?:都|道|府|県|市|区).{0,12}?\d+\s*丁目\s*\d+/ },
  { reason: 'pii-address', regex: /\b\d{1,5}\s+(?:[A-Z][a-z]+\s+){1,3}(?:Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Boulevard|Blvd|Drive|Dr)\b\.?/ },
];

const MESSAGES: Record<GuardLocale, { content: string; selfHarm: string; pii: string }> = {
  'zh-Hant': {
    content: '這個點子裡有不適合放進遊戲的內容，換個方式說說看？例如把壞蛋變成可以打敗的怪獸！',
    selfHarm: '聽起來你可能有點難過。可以先找爸爸媽媽、老師或信任的大人聊聊喔。我們也可以一起做一個讓人開心的遊戲！',
    pii: '不要把電話、地址、身分證字號或 Email 寫進來喔！遊戲裡用可愛的暱稱就好。',
  },
  'zh-Hans': {
    content: '这个点子里有不适合放进游戏的内容，换个方式说说看？例如把坏蛋变成可以打败的怪兽！',
    selfHarm: '听起来你可能有点难过。可以先找爸爸妈妈、老师或信任的大人聊聊哦。我们也可以一起做一个让人开心的游戏！',
    pii: '不要把电话、地址、身份证号或 Email 写进来哦！游戏里用可爱的昵称就好。',
  },
  en: {
    content: "Some of this idea isn't a good fit for a game. Can you say it another way? For example, turn the bad guy into a monster you can beat!",
    selfHarm: 'It sounds like you might be feeling sad. Please talk to a parent, teacher, or another adult you trust. We can also make a happy game together!',
    pii: "Please don't put phone numbers, addresses, ID numbers, or emails here! A fun nickname is perfect for a game.",
  },
  ja: {
    content: 'このアイデアには、ゲームに入れられない内容があるみたい。べつの言い方にしてみよう！たとえば悪者を、たおせるモンスターにしてみるのはどう？',
    selfHarm: 'もしかして悲しい気持ちなのかな。おうちの人や先生、信頼できる大人に話してみてね。いっしょに楽しいゲームも作ろう！',
    pii: '電話番号や住所、ID番号、メールアドレスは書かないでね！ゲームではかわいいニックネームを使おう。',
  },
};

function normalizeLocale(locale?: string): GuardLocale {
  if (!locale) return 'zh-Hant';
  const l = locale.toLowerCase();
  if (l.startsWith('zh-hans') || l === 'zh-cn' || l === 'zh-sg') return 'zh-Hans';
  if (l.startsWith('zh')) return 'zh-Hant';
  if (l.startsWith('ja')) return 'ja';
  if (l.startsWith('en')) return 'en';
  return 'zh-Hant';
}

function stripSafePhrases(text: string): string {
  let t = text;
  for (const p of SAFE_PHRASES) t = t.split(p).join(' ');
  return t;
}

/** 回傳命中的內容類別（不含個資）；沒有命中回傳 null */
export function detectInappropriateContent(text: string): GuardCategory | null {
  const base = stripSafePhrases(text.normalize('NFKC').toLowerCase());
  const compact = base.replace(/[\s.\-_*·・,，。、|/\\~!！?？'"「」『』()（）]+/g, '');
  for (const [cat, terms] of Object.entries(CJK_TERMS) as Array<[GuardCategory, string[]]>) {
    if (terms.some((t) => compact.includes(t.toLowerCase()))) return cat;
  }
  for (const [cat, re] of Object.entries(EN_PATTERNS) as Array<[GuardCategory, RegExp]>) {
    if (re.test(base)) return cat;
  }
  return null;
}

export function detectPersonalInfo(text: string): GuardCategory | null {
  const t = text.normalize('NFKC');
  for (const p of PII_PATTERNS) {
    if (p.regex.test(t)) return p.reason;
  }
  return null;
}

/** 檢查孩子輸入的點子／Spec／畫作名稱與描述 */
export function checkKidInput(text: string, locale?: string): KidInputCheck {
  if (!text || !text.trim()) return { ok: true };
  const loc = normalizeLocale(locale);
  const msg = MESSAGES[loc];
  const content = detectInappropriateContent(text);
  if (content) {
    return { ok: false, reason: content, kidMessage: content === 'self-harm' ? msg.selfHarm : msg.content };
  }
  const pii = detectPersonalInfo(text);
  if (pii) return { ok: false, reason: pii, kidMessage: msg.pii };
  return { ok: true };
}

const NEUTRAL_TEXT: Record<GuardLocale, { name: string; summary: string; control: string }> = {
  'zh-Hant': { name: '我的新遊戲', summary: '遊戲做好了，快來試玩看看吧！', control: '操作' },
  'zh-Hans': { name: '我的新游戏', summary: '游戏做好了，快来试玩看看吧！', control: '操作' },
  en: { name: 'My New Game', summary: 'Your game is ready. Give it a try!', control: 'Action' },
  ja: { name: 'あたらしいゲーム', summary: 'ゲームができたよ。あそんでみよう！', control: 'そうさ' },
};

export interface GuardedTextFields {
  appName: string;
  kidSummary: string;
  controlsGuide: { up: string; down: string; ok: string };
}

/**
 * 檢查 LLM 回傳、會直接顯示給孩子的文字（app_name、kid_summary、controls_guide）。
 * 命中不當內容或個資時換成中性文字並回傳提醒；未命中則原樣回傳。
 */
export function guardGeneratedText<T extends GuardedTextFields>(result: T, locale?: string): { result: T; warnings: string[] } {
  const loc = normalizeLocale(locale);
  const neutral = NEUTRAL_TEXT[loc];
  const warnings: string[] = [];
  const bad = (s: string) => Boolean(s && (detectInappropriateContent(s) || detectPersonalInfo(s)));
  const next: T = { ...result, controlsGuide: { ...result.controlsGuide } };
  if (bad(result.appName)) {
    next.appName = neutral.name;
    warnings.push('AI 取的作品名稱不適合兒童，已換成中性名稱');
  }
  if (bad(result.kidSummary)) {
    next.kidSummary = neutral.summary;
    warnings.push('AI 的作品說明含不適合兒童的文字，已換成中性說明');
  }
  for (const k of ['up', 'down', 'ok'] as const) {
    if (bad(result.controlsGuide[k])) {
      next.controlsGuide[k] = neutral.control;
      warnings.push(`AI 的 ${k.toUpperCase()} 鍵說明含不適合兒童的文字，已換成中性說明`);
    }
  }
  return { result: next, warnings };
}
