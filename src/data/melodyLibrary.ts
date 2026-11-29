import { parseMelodyString } from '../services/bgmTrack';
import type { BgmSection, BgmSectionId, CustomBgmTrack } from '../types/app';

// 內建原創旋律庫（全部由本專案自行編寫的短旋律，未引用任何既有曲目）
// 用途：1) 音樂工坊「靈感範本」；2) 學生沒自備音樂時，LLM 以 id 呼叫 passport.audio.bgm_library("id")，
//       由平台在打包／模擬時把實際音符注入（LLM 不需要也不應該自己抄寫音符）。
// 記號：音名（C5、F#4、Bb3）= 一格；"." = 休止；"-" = 延續前一格（長音）；每段固定 16 格。

export type MelodyCategory =
  | 'adventure'
  | 'cute'
  | 'tense'
  | 'victory'
  | 'space'
  | 'bedtime'
  | 'festival'
  | 'boss';

export const MELODY_CATEGORY_LABELS: Record<MelodyCategory, { label: string; emoji: string }> = {
  adventure: { label: '冒險', emoji: '🗺️' },
  cute: { label: '可愛', emoji: '🐱' },
  tense: { label: '緊張', emoji: '⏰' },
  victory: { label: '勝利', emoji: '🏆' },
  space: { label: '太空', emoji: '🚀' },
  bedtime: { label: '睡前', emoji: '🌙' },
  festival: { label: '節慶', emoji: '🎉' },
  boss: { label: '魔王戰', emoji: '👾' },
};

export interface LibraryMelody {
  id: string;
  name: string;
  emoji: string;
  category: MelodyCategory;
  /** 給 LLM 選曲用的一句英文／中文情境描述 */
  mood: string;
  tempoBpm: number;
  sections: Partial<Record<BgmSectionId, string>>;
  order: BgmSectionId[];
}

export const MELODY_LIBRARY: LibraryMelody[] = [
  {
    id: 'adventure_hero',
    name: '小勇者出發',
    emoji: '🗡️',
    category: 'adventure',
    mood: '明亮有精神的冒險主題，適合跑酷、闖關',
    tempoBpm: 140,
    sections: {
      A: 'C5 . G4 C5 E5 - D5 C5 D5 . G4 . D5 E5 F5 D5',
      B: 'E5 - G5 E5 D5 - C5 . A4 C5 D5 E5 D5 - C5 .',
    },
    order: ['A', 'A', 'B'],
  },
  {
    id: 'adventure_trail',
    name: '森林小徑',
    emoji: '🌲',
    category: 'adventure',
    mood: '輕快探索感，適合收集、尋寶、走迷宮',
    tempoBpm: 130,
    sections: {
      A: 'G4 B4 D5 - B4 G4 A4 - B4 C5 D5 . E5 D5 B4 .',
      B: 'C5 - E5 C5 B4 - D5 B4 A4 F#4 G4 A4 G4 - - .',
    },
    order: ['A', 'B'],
  },
  {
    id: 'cute_kitten',
    name: '貓咪踮腳尖',
    emoji: '🐾',
    category: 'cute',
    mood: '俏皮可愛，適合寵物養成、輕鬆小遊戲',
    tempoBpm: 120,
    sections: {
      A: 'F5 . A5 . G5 F5 E5 . D5 . F5 . C5 - . .',
      B: 'A4 C5 F5 C5 A4 C5 E5 C5 Bb4 D5 G5 D5 C5 - - .',
    },
    order: ['A', 'A', 'B'],
  },
  {
    id: 'cute_bubble',
    name: '泡泡糖跳跳',
    emoji: '🫧',
    category: 'cute',
    mood: '蹦蹦跳跳的甜美節奏，適合接東西、點擊遊戲',
    tempoBpm: 150,
    sections: {
      A: 'E5 G5 E5 C5 D5 . G4 . E5 G5 A5 G5 E5 - . .',
      B: 'F5 E5 D5 C5 D5 E5 C5 . A4 B4 C5 D5 C5 - - .',
    },
    order: ['A', 'B'],
  },
  {
    id: 'tense_chase',
    name: '快逃快逃',
    emoji: '🏃',
    category: 'tense',
    mood: '急促重複的追逐節奏，適合躲避、倒數、被追趕',
    tempoBpm: 160,
    sections: {
      A: 'A4 A4 C5 A4 E5 A4 D5 C5 A4 A4 C5 A4 G4 A4 B4 G4',
      B: 'F4 F4 A4 F4 C5 F4 B4 A4 E4 E4 G#4 E4 B4 E4 D5 B4',
    },
    order: ['A', 'A', 'B', 'B'],
  },
  {
    id: 'tense_clock',
    name: '滴答時鐘',
    emoji: '⏱️',
    category: 'tense',
    mood: '神祕又有壓迫感的時鐘聲，適合限時挑戰、解謎',
    tempoBpm: 120,
    sections: {
      A: 'D5 . A4 . D5 . A4 . F5 E5 D5 . C#5 . A4 .',
      B: 'Bb4 . F4 . Bb4 . F4 . A4 G4 F4 . E4 . A4 .',
    },
    order: ['A', 'B'],
  },
  {
    id: 'victory_fanfare',
    name: '金盃號角',
    emoji: '🎺',
    category: 'victory',
    mood: '光榮的勝利號角，適合過關、結算、頒獎畫面',
    tempoBpm: 140,
    sections: {
      A: 'G4 C5 E5 G5 - E5 G5 - A5 - G5 F5 E5 D5 C5 -',
      B: 'F5 - A5 - G5 - E5 C5 D5 - G4 - C5 - - .',
    },
    order: ['A', 'B'],
  },
  {
    id: 'victory_parade',
    name: '凱旋遊行',
    emoji: '🎖️',
    category: 'victory',
    mood: '開心的進行曲，適合得分很多、排行榜',
    tempoBpm: 150,
    sections: {
      A: 'D5 D5 G5 . D5 B4 G4 . A4 B4 C5 E5 D5 - . .',
      B: 'G5 F#5 E5 D5 E5 D5 C5 B4 A4 C5 B4 A4 G4 - - .',
    },
    order: ['A', 'B'],
  },
  {
    id: 'space_drift',
    name: '星雲漂流',
    emoji: '🌌',
    category: 'space',
    mood: '悠長空靈的太空感，適合飛船探索、星空背景',
    tempoBpm: 100,
    sections: {
      A: 'A4 - E5 - D5 - C5 B4 C5 - - . E4 - G4 -',
      B: 'F4 - C5 - B4 - A4 G4 A4 - - - . . . .',
    },
    order: ['A', 'B'],
  },
  {
    id: 'space_beacon',
    name: '雷達訊號',
    emoji: '📡',
    category: 'space',
    mood: '電子感的脈衝旋律，適合射擊、外星人、科幻',
    tempoBpm: 125,
    sections: {
      A: 'E5 . B4 . G5 . B4 . F#5 . B4 . D5 . B4 .',
      B: 'C5 . G4 . E5 . G4 . D5 . A4 . B4 - - .',
    },
    order: ['A', 'A', 'B'],
  },
  {
    id: 'bedtime_moon',
    name: '月亮搖籃',
    emoji: '🌙',
    category: 'bedtime',
    mood: '緩慢溫柔，適合睡前、冥想呼吸、番茄鐘休息',
    tempoBpm: 90,
    sections: {
      A: 'C5 - A4 - F4 - A4 - G4 - Bb4 - A4 - - .',
      B: 'F4 - A4 - C5 - D5 - C5 - A4 - F4 - - .',
    },
    order: ['A', 'B'],
  },
  {
    id: 'bedtime_stars',
    name: '數星星',
    emoji: '✨',
    category: 'bedtime',
    mood: '安靜的分解和弦，適合養成、日記、計時工具',
    tempoBpm: 95,
    sections: {
      A: 'E4 G4 C5 G4 E4 G4 C5 G4 F4 A4 C5 A4 F4 A4 C5 A4',
      B: 'D4 G4 B4 G4 D4 G4 B4 G4 E4 G4 C5 - - - . .',
    },
    order: ['A', 'B'],
  },
  {
    id: 'festival_drum',
    name: '廟會鼓陣',
    emoji: '🥁',
    category: 'festival',
    mood: '熱鬧歡樂的節慶節奏，適合派對、生日、節日活動',
    tempoBpm: 155,
    sections: {
      A: 'D5 . D5 F#5 A5 . F#5 . G5 . E5 . F#5 D5 . .',
      B: 'B4 . B4 D5 G5 . E5 . A4 . C#5 . D5 - - .',
    },
    order: ['A', 'A', 'B'],
  },
  {
    id: 'festival_lantern',
    name: '提燈籠',
    emoji: '🏮',
    category: 'festival',
    mood: '五聲音階的東方節慶風，適合燈會、新年、猜謎',
    tempoBpm: 130,
    sections: {
      A: 'C5 D5 E5 G5 A5 - G5 E5 D5 - C5 D5 E5 - . .',
      B: 'G5 A5 G5 E5 D5 E5 C5 - A4 C5 D5 E5 C5 - - .',
    },
    order: ['A', 'B'],
  },
  {
    id: 'boss_rumble',
    name: '地底魔王',
    emoji: '🐉',
    category: 'boss',
    mood: '低沉厚重的魔王登場，適合魔王關、地城',
    tempoBpm: 150,
    sections: {
      A: 'E3 E3 G3 E3 Bb3 A3 G3 E3 E3 E3 G3 E3 B3 Bb3 A3 G3',
      B: 'C4 C4 E4 C4 F#4 E4 D4 C4 B3 B3 D#4 B3 F#4 - B3 .',
    },
    order: ['A', 'A', 'B', 'A'],
  },
  {
    id: 'boss_final',
    name: '最終決戰',
    emoji: '⚔️',
    category: 'boss',
    mood: '激烈緊湊的決戰感，適合最終關、對戰、倒數',
    tempoBpm: 165,
    sections: {
      A: 'C4 C4 Eb4 C4 G4 C4 F#4 G4 C4 C4 Eb4 C4 Ab4 G4 F4 Eb4',
      B: 'C5 - B4 - Ab4 - G4 - F4 Eb4 D4 Eb4 F4 - G4 .',
    },
    order: ['A', 'B', 'A', 'B'],
  },
];

export function findLibraryMelody(id: string): LibraryMelody | undefined {
  return MELODY_LIBRARY.find((m) => m.id === id);
}

// 把旋律庫曲目轉成音樂工坊可編輯／可儲存的 CustomBgmTrack（v2 格式）
export function libraryMelodyToTrack(melody: LibraryMelody, opts?: { id?: string; selected?: boolean }): CustomBgmTrack {
  const sections: BgmSection[] = [];
  for (const sid of ['A', 'B', 'C', 'D'] as BgmSectionId[]) {
    const src = melody.sections[sid];
    if (!src) continue;
    const { steps, ties } = parseMelodyString(src);
    sections.push({ id: sid, steps, ties });
  }
  return {
    id: opts?.id ?? `lib_${melody.id}`,
    name: melody.name,
    tempoBpm: melody.tempoBpm,
    steps: [...(sections[0]?.steps ?? [])],
    sections,
    order: [...melody.order],
    selected: opts?.selected ?? false,
    createdAt: Date.now(),
    libraryId: melody.id,
  };
}
