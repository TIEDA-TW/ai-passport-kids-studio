import { classifySimError } from '../../services/simulatorClient';
import type { SimErrorInfo } from '../../types/app';
import { isTraditionalChinese, t, tryT, type UiLocale } from './locale';
import type { StringKey } from './strings';

// 服務層（services）的訊息目前只有繁體中文。這裡把它們對照成 ui-next 字串：
// 繁中／注音 → 原文照用；簡體、English、日本語 → 依種類或樣式改用字串表，對不上就用一般性說明。

const CJK = /[㐀-鿿]/;
/** 這段文字是否含中文字（含中文的原始錯誤訊息不能直接給非繁中介面的孩子看） */
export function hasCjk(s: string): boolean {
  return CJK.test(s);
}

/** 訊息清單的分隔符號（依語言） */
export function listSeparator(l: UiLocale): string {
  return l === 'en' ? '; ' : '；';
}

export const LLM_ERROR_KEYS: Record<string, StringKey> = {
  config: 'llmErr.config',
  timeout: 'llmErr.timeout',
  network: 'llmErr.network',
  http: 'llmErr.http',
  max_tokens: 'llmErr.max_tokens',
  safety: 'llmErr.safety',
  empty: 'llmErr.empty',
  parse: 'llmErr.parse',
  quota: 'notice.quota',
};

/** llmClient 的錯誤訊息只有繁中；其他語言依錯誤種類改用 ui-next 字串 */
export function localizeLlmError(message: string | null, kind: string | null | undefined, locale: UiLocale): string | null {
  if (!message) return null;
  if (isTraditionalChinese(locale)) return message;
  const key = kind ? LLM_ERROR_KEYS[kind] : undefined;
  return key ? t(key) : t('llmErr.generic');
}

/** 例外物件 → 目前語言的訊息（有 LlmError.kind 就照種類，否則一般性說明） */
export function localizeThrown(err: unknown, locale: UiLocale): string {
  const e = err as { message?: string; kind?: string };
  return localizeLlmError(e?.message || 'error', e?.kind, locale) ?? t('llmErr.generic');
}

/** 模擬器友善錯誤：非繁中時依錯誤種類換成字串表的說明（行號 ErrorCard 另外顯示） */
export function localizeSimError(err: SimErrorInfo | null, locale: UiLocale): SimErrorInfo | null {
  if (!err || isTraditionalChinese(locale)) return err;
  const kind = classifySimError(err.rawTraceback);
  return { ...err, friendlyMessage: t(`simErr.${kind}` as StringKey) };
}

/** 生成後的提醒（錄音沒用到、單檔 .py 不含錄音、效能、其他）：繁中沿用原文 */
export function localizeWarning(message: string, locale: UiLocale): string {
  if (isTraditionalChinese(locale)) return message;
  let m = message.match(/^錄音「(.+)」目前遊戲裡還沒有用到/);
  if (m) return t('warn.clipUnused', { name: m[1] });
  m = message.match(/^單檔 \.py 無法夾帶錄音（(\d+) 段）/);
  if (m) return t('warn.pyNoClips', { n: m[1] });
  m = message.match(/最慢的一幀花了 (\d+)ms/);
  if (m) return t('warn.perf', { ms: m[1] });
  return t('warn.generic');
}

/** 裝進掌機的進度訊息（espFlasher／mpremoteWeb 產生）：繁中沿用原文 */
const FLASH_PATTERNS: Array<[RegExp, StringKey, string[]?]> = [
  [/^請選擇.*USB 連線埠|^請選擇已插上/, 'hub.p.pickPort'],
  [/^正在組裝/, 'hub.p.assembling'],
  [/^正在連線 ESP32/, 'hub.p.connecting'],
  [/^正在把你的作品裝進.*?(\d+)%/, 'hub.p.writing', ['n']],
  [/^燒錄並驗證完成/, 'hub.p.verifying'],
  [/^全部完成/, 'hub.p.allDone'],
  [/^正在準備作品檔案/, 'hub.p.preparing'],
  [/^正在喚醒/, 'hub.p.waking'],
  [/^正在檢查 AI Passport 上已有/, 'hub.p.checking'],
  [/^正在傳送 (.+) \((\d+)\/(\d+)\)/, 'hub.p.sending', ['file', 'i', 'n']],
  [/^正在套用新檔案/, 'hub.p.applying'],
  [/^傳送完成！正在重啟/, 'hub.p.rebooting'],
  [/^已同步，但偵測到/, 'hub.p.syncedErr'],
  [/^同步成功/, 'hub.p.syncedOk'],
];

const STAGE_KEYS: Record<string, StringKey> = {
  connecting: 'hub.stage.connecting',
  preparing: 'hub.stage.preparing',
  writing: 'hub.stage.writing',
  verifying: 'hub.stage.verifying',
  done: 'hub.stage.done',
  error: 'hub.err.generic',
};

export function localizeFlashMessage(stage: string, message: string, locale: UiLocale): string {
  if (isTraditionalChinese(locale)) return message;
  for (const [re, key, names] of FLASH_PATTERNS) {
    const m = message.match(re);
    if (!m) continue;
    const params: Record<string, string> = {};
    names?.forEach((n, i) => (params[n] = m[i + 1]));
    return t(key, params);
  }
  // 沒有對照的訊息：本身不含中文就直接顯示（例如英文系統訊息），否則依階段給一般性說明
  if (!hasCjk(message)) return message;
  return t(STAGE_KEYS[stage] ?? 'hub.err.generic');
}

const QR_WARNING_KEYS: Record<string, StringKey> = {
  'unknown-endpoint': 'ps.qrw.unknown',
  'endpoint-provider-mismatch': 'ps.qrw.mismatch',
  'custom-provider': 'ps.qrw.custom',
  'daily-limit-adjusted': 'ps.qrw.limit',
};

export function localizeQrWarning(w: { code: string; message: string }, host: string, locale: UiLocale): string {
  if (isTraditionalChinese(locale)) return w.message;
  const key = QR_WARNING_KEYS[w.code];
  return key ? t(key, { host }) : t('ps.qrErr');
}

/** 繪畫紙格的提示文字、預設名稱（arucoSheetGenerator／drawingProcessor 產生） */
const SLOT_HINT_KEYS: Array<[string, StringKey]> = [
  ['畫下你的大主角', 'draw.hint.single'],
  ['① 主角', 'draw.hint.hero'],
  ['② 怪物', 'draw.hint.enemy'],
  ['③ 寶物', 'draw.hint.item'],
  ['④ 特效', 'draw.hint.effect'],
  ['智慧置中裁切', 'draw.hint.smart'],
];
export function localizeSlotHint(hint: string): string {
  for (const [prefix, key] of SLOT_HINT_KEYS) if (hint.startsWith(prefix)) return t(key);
  return hint;
}

const DEFAULT_NAME_KEYS: Record<string, StringKey> = {
  手繪主角: 'draw.defName.hero',
  手繪怪物: 'draw.defName.enemy',
  手繪道具: 'draw.defName.item',
  手繪特效: 'draw.defName.effect',
};
export function localizeDefaultName(name: string): string {
  const key = DEFAULT_NAME_KEYS[name];
  return key ? t(key) : name;
}

/** drawingProcessor 丟出的錯誤：繁中沿用，其他語言對照 */
export function localizeDrawingError(message: string | undefined, locale: UiLocale): string {
  if (isTraditionalChinese(locale) && message) return message;
  if (message && /圖片讀取失敗/.test(message)) return t('draw.errRead');
  return t('draw.errProcess');
}

/** 範本名稱／說明：有翻譯就用，沒有（自訂範本）沿用資料原文 */
export function templateText(tpl: { id: string; name: string; shortDesc: string }): { name: string; desc: string } {
  return {
    name: tryT(`tpl.${tpl.id}.name`) ?? tpl.name,
    desc: tryT(`tpl.${tpl.id}.desc`) ?? tpl.shortDesc,
  };
}
