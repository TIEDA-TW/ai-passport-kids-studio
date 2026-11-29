// 音樂工坊用的極簡試聽：Web Audio 方波短音（只在使用者點擊後才建立 AudioContext）
let ctx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

export function playTone(freq: number, ms = 220): void {
  const c = getCtx();
  if (!c) return;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = 'square';
  osc.frequency.value = freq;
  const t = c.currentTime;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + ms / 1000);
  osc.connect(gain).connect(c.destination);
  osc.start(t);
  osc.stop(t + ms / 1000 + 0.02);
}

// C 大調 8 個音（低音八度），高音八度乘以 2
export const BASE_NOTES = [261.63, 293.66, 329.63, 349.23, 392.0, 440.0, 493.88, 523.25];
export const NOTE_NAMES = ['Do', 'Re', 'Mi', 'Fa', 'So', 'La', 'Si', 'Do'];

export function noteLabel(freq: number | null): string {
  if (freq === null) return '';
  let best = 0;
  let bestMult = 1;
  let bestDiff = Infinity;
  for (const mult of [0.5, 1, 2]) {
    BASE_NOTES.forEach((f, i) => {
      const d = Math.abs(f * mult - freq);
      if (d < bestDiff) {
        bestDiff = d;
        best = i;
        bestMult = mult;
      }
    });
  }
  // 低八度加「,」、高八度加「'」，孩子看得出高低
  return NOTE_NAMES[best] + (bestMult === 0.5 ? ',' : bestMult === 2 ? "'" : '');
}
