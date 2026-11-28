import type { CustomBgmTrack, GameSpecDraft } from '../types/app';

// 進階 Spec 結構化提示詞設定與自彈音符背景音樂編碼服務

export const EMPTY_GAME_SPEC: GameSpecDraft = {
  genre: '',
  characters: '',
  controlsUp: '',
  controlsOk: '',
  controlsDown: '',
  rules: '',
  world: '',
  specialFx: '',
};

export type SpecTextFieldKey = Exclude<
  keyof GameSpecDraft,
  'controlsUp' | 'controlsOk' | 'controlsDown'
>;

export interface SpecSectionMetaItem {
  id: SpecTextFieldKey;
  emoji: string;
  title: string;
  shortQuestion: string;
  placeholder: string;
  chips: string[];
}

// 結構化遊戲設計書六大維度（其中 controls 為獨立三鍵卡，另外五個為圖文文字卡）
export const SPEC_TEXT_SECTIONS: SpecSectionMetaItem[] = [
  {
    id: 'genre',
    emoji: '🎯',
    title: '遊戲類型',
    shortQuestion: '想做哪一種遊戲？',
    placeholder: '點下方貼紙或說出你想做的類型...',
    chips: ['動作跳躍闖關', '閃躲接寶物', '射擊打怪獸', '可愛電子寵物', '實用小工具'],
  },
  {
    id: 'characters',
    emoji: '🦸',
    title: '主角與敵人',
    shortQuestion: '主角是誰？有什麼怪物或寶物？',
    placeholder: '誰是主角？要閃躲或收集什麼？',
    chips: ['可愛貓咪配小怪獸', '小金魚躲大白鯊', '太空飛船打隕石', '用我剛剛畫的角色'],
  },
  {
    id: 'rules',
    emoji: '🏆',
    title: '得分與規則',
    shortQuestion: '怎麼得分？怎麼贏或輸？',
    placeholder: '例如：吃到金幣+10分、撞到怪物扣1顆愛心',
    chips: ['吃到寶物+10分、3顆愛心', '撐過30秒或100分過關', '撞到敵人扣血、顯示最高分'],
  },
  {
    id: 'world',
    emoji: '🌈',
    title: '舞台場景',
    shortQuestion: '故事發生在哪裡？',
    placeholder: '例如：深藍海底或星際霓虹太空',
    chips: ['陽光草原與白雲', '深藍海底世界', '星際霓虹太空', '古堡地城冒險'],
  },
  {
    id: 'specialFx',
    emoji: '✨',
    title: '特別機關與聲音',
    shortQuestion: '要加什麼酷炫機關或音效？',
    placeholder: '例如：大喊起跳、得分要有星星特效',
    chips: ['撞擊震動＋星星火花', '大喊／吹氣麥克風互動', '加入我的自彈背景音樂', '越玩越快＋魔王關卡'],
  },
];

export const SPEC_CONTROLS_CHIPS = {
  up: ['向上移動', '跳躍', '切換選項'],
  ok: ['確認／開始', '發射攻擊', '加速衝刺'],
  down: ['向下移動', '蹲下閃躲', '暫停／防禦'],
};

export function hasAnySpecContent(spec: GameSpecDraft): boolean {
  return Object.values(spec).some((v) => v.trim().length > 0);
}

// 將結構化遊戲設計書組合成清楚、具邏輯層次的 Spec 提示詞
export function compileGameSpecToPrompt(spec: GameSpecDraft): {
  promptText: string;
  buttonHints: { up?: string; ok?: string; down?: string };
} {
  const sections: string[] = [];
  if (spec.genre.trim()) sections.push(`【1. 遊戲類型與核心玩法】\n${spec.genre.trim()}`);
  if (spec.characters.trim()) sections.push(`【2. 主角、敵人與道具設計】\n${spec.characters.trim()}`);

  const ctrlLines: string[] = [];
  if (spec.controlsUp.trim()) ctrlLines.push(`- ▲ UP 鍵：${spec.controlsUp.trim()}`);
  if (spec.controlsOk.trim()) ctrlLines.push(`- ● OK 鍵：${spec.controlsOk.trim()}`);
  if (spec.controlsDown.trim()) ctrlLines.push(`- ▼ DOWN 鍵：${spec.controlsDown.trim()}`);
  if (ctrlLines.length > 0) {
    sections.push(`【3. 按鍵操作規格】\n${ctrlLines.join('\n')}`);
  }

  if (spec.rules.trim()) sections.push(`【4. 得分、生命值與勝負條件】\n${spec.rules.trim()}`);
  if (spec.world.trim()) sections.push(`【5. 舞台場景與畫面氣氛】\n${spec.world.trim()}`);
  if (spec.specialFx.trim()) sections.push(`【6. 特別機關、音效與特效】\n${spec.specialFx.trim()}`);

  const header = '請嚴格依照以下學生親手規劃的【結構化遊戲設計書 (Spec)】，打造完整且好玩的 AI Passport 作品：';
  return {
    promptText: `${header}\n\n${sections.join('\n\n')}`,
    buttonHints: {
      up: spec.controlsUp.trim() || undefined,
      ok: spec.controlsOk.trim() || undefined,
      down: spec.controlsDown.trim() || undefined,
    },
  };
}

// 將 16 拍音符陣列壓縮並編碼成 MicroPython tuple 字面值 ((freq, beats), ...)
export function bgmTrackToPythonNotes(track: CustomBgmTrack): {
  notesLiteral: string;
  tempoMs: number;
  activeNoteCount: number;
} {
  const bpm = Math.max(60, Math.min(200, Math.round(track.tempoBpm || 120)));
  // 每個 16 分格對應半拍 (8 分音符時長)
  const tempoMs = Math.max(100, Math.min(450, Math.round(60000 / bpm / 2)));

  const cleanSteps = (track.steps || []).map((v) =>
    typeof v === 'number' && v > 0 ? Math.round(v) : 0
  );
  const activeNoteCount = cleanSteps.filter((f) => f > 0).length;

  // 若後方全是休止符，仍保留完整 16 拍方便固定小節循環；並對連續休止符做 RLE 合併
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < cleanSteps.length; i++) {
    const f = cleanSteps[i];
    if (f === 0 && pairs.length > 0 && pairs[pairs.length - 1][0] === 0 && pairs[pairs.length - 1][1] < 4) {
      pairs[pairs.length - 1][1] += 1;
    } else {
      pairs.push([f, 1]);
    }
  }

  const notesLiteral = `(${pairs.map(([f, b]) => `(${f}, ${b})`).join(', ')})`;
  return { notesLiteral, tempoMs, activeNoteCount };
}
