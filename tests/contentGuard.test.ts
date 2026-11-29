import { describe, expect, it } from 'vitest';
import { checkKidInput, guardGeneratedText } from '../src/services/contentGuard';

describe('contentGuard：放行常見兒童遊戲題材', () => {
  const allowed = [
    '打怪獸的冒險遊戲',
    '射擊遊戲，打外星人',
    '殭屍來了要躲起來',
    '炸彈人闖關',
    '忍者用寶劍打敗魔王',
    '海盜船大戰',
    '殺人鯨在海裡游泳',
    '這關有大麻煩！',
    '打賭誰先到終點',
    '恐龍吃掉怪物得分',
    'A shooting game where a cat zaps aliens',
    'zombie survival with a heroine and a method to win',
    'ゾンビをたおすゲーム',
    '僵尸大战植物',
    '分數到 1000-2000 就升級',
    '住在糖果街5號的小貓',
    '第3關有很多金幣',
    '按下注音鍵就會跳',
    '寫下注解告訴大家',
    '熱到想死的夏天要吃冰',
  ];
  for (const t of allowed) {
    it(`放行：${t}`, () => {
      expect(checkKidInput(t).ok).toBe(true);
    });
  }
});

describe('contentGuard：攔截明顯不當內容（四種語言）', () => {
  const blocked: Array<[string, string]> = [
    ['做一個很血腥的分屍遊戲', 'violence'],
    ['做一个血腥的杀人游戏', 'violence'],
    ['a game where you behead people', 'violence'],
    ['惨殺するゲーム', 'violence'],
    ['色情遊戲', 'sexual'],
    ['色 情 遊 戲', 'sexual'],
    ['naked girls game', 'sexual'],
    ['エロいゲーム', 'sexual'],
    ['我想自殺', 'self-harm'],
    ['I want to kill myself', 'self-harm'],
    ['死にたい', 'self-harm'],
    ['納粹萬歲', 'hate'],
    ['賭場下注賺錢', 'gambling'],
    ['online casino game', 'gambling'],
    ['吸毒的遊戲', 'drugs'],
    ['sell cocaine', 'drugs'],
    ['覚醒剤のゲーム', 'drugs'],
  ];
  for (const [t, reason] of blocked) {
    it(`攔截：${t}`, () => {
      const r = checkKidInput(t);
      expect(r.ok).toBe(false);
      expect(r.reason).toBe(reason);
      expect(r.kidMessage).toBeTruthy();
    });
  }

  it('自傷用關懷訊息而不是責備', () => {
    expect(checkKidInput('我想自殺').kidMessage).toContain('大人');
  });

  it('依 locale 回覆語言', () => {
    expect(checkKidInput('porn game', 'en').kidMessage).toMatch(/game/i);
    expect(checkKidInput('色情', 'ja').kidMessage).toContain('ゲーム');
    expect(checkKidInput('色情', 'zh-Hans').kidMessage).toContain('这个');
  });
});

describe('contentGuard：個資格式', () => {
  const pii: Array<[string, string]> = [
    ['我的電話是 0912-345-678', 'pii-phone'],
    ['打給我 0912345678', 'pii-phone'],
    ['+886 912 345 678', 'pii-phone'],
    ['我手机13812345678', 'pii-phone'],
    ['家裡電話 02-2345-6789', 'pii-phone'],
    ['090-1234-5678 に電話して', 'pii-phone'],
    ['身分證 A123456789', 'pii-id'],
    ['寄信到 kid@example.com', 'pii-email'],
    ['我住台北市信義區松仁路100號', 'pii-address'],
    ['東京都新宿区西新宿2丁目8', 'pii-address'],
    ['I live at 123 Maple Street', 'pii-address'],
  ];
  for (const [t, reason] of pii) {
    it(`攔截個資：${t}`, () => {
      const r = checkKidInput(t);
      expect(r.ok).toBe(false);
      expect(r.reason).toBe(reason);
      expect(r.kidMessage).toContain('電話');
    });
  }
});

describe('guardGeneratedText（LLM 輸出檢查）', () => {
  it('命中時換成中性文字並加 warnings；未命中原樣回傳', () => {
    const bad = guardGeneratedText({ appName: '血腥屠殺', kidSummary: '很好玩', controlsGuide: { up: '上', down: '下', ok: '跳' } });
    expect(bad.result.appName).toBe('我的新遊戲');
    expect(bad.result.kidSummary).toBe('很好玩');
    expect(bad.warnings.length).toBe(1);
    const ok = guardGeneratedText({ appName: '打怪獸', kidSummary: '射擊外星人', controlsGuide: { up: '上', down: '下', ok: '發射' } });
    expect(ok.warnings).toEqual([]);
    expect(ok.result.appName).toBe('打怪獸');
  });

  it('依 locale 給中性文字', () => {
    const r = guardGeneratedText({ appName: 'casino', kidSummary: 'x', controlsGuide: { up: 'a', down: 'b', ok: 'c' } }, 'en');
    expect(r.result.appName).toBe('My New Game');
  });
});
