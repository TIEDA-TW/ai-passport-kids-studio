import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../src/ui-next/i18n/locale';
import { classifySimError, translateErrorToKidFriendly } from '../src/services/simulatorClient';
import { localizeFlashMessage, localizeLlmError, localizeSimError, localizeWarning } from '../src/ui-next/i18n/serviceMessages';
import { STRINGS } from '../src/ui-next/i18n/strings';

describe('服務層訊息對照', () => {
  afterEach(() => setLocale('zh-Hant'));

  it('classifySimError 與 translateErrorToKidFriendly 結果一致（繁中行為不變）', () => {
    expect(classifySimError('NameError: x')).toBe('name');
    expect(translateErrorToKidFriendly('NameError: x').friendlyMessage).toContain('變數');
    expect(classifySimError('Execution timeout')).toBe('timeout');
  });

  it('非繁中時模擬器錯誤改用字串表，繁中沿用原文', async () => {
    await setLocale('en');
    const err = translateErrorToKidFriendly('File "<stdin>", line 3\nSyntaxError: bad');
    expect(localizeSimError(err, 'zh-Hant')).toBe(err);
    const en = localizeSimError(err, 'en');
    expect(en?.friendlyMessage).toBe(STRINGS.en['simErr.syntax']);
    expect(en?.line).toBe(3);
  });

  it('錄音與單檔 .py 提醒對照成目前語言', async () => {
    await setLocale('en');
    // 注意：t() 讀目前語言（預設繁中），這裡只驗證「繁中原文照用」與「非繁中不含中文原文」的分支
    const zh = '錄音「爆炸聲」目前遊戲裡還沒有用到，可以跟 AI 說';
    expect(localizeWarning(zh, 'zh-Hant')).toBe(zh);
    expect(localizeWarning('完全沒見過的訊息', 'en')).toBe(STRINGS.en['warn.generic']);
    expect(localizeWarning(zh.replace('」目前', '」目前'), 'en')).toContain('爆炸聲');
  });

  it('LLM 錯誤：非繁中沒有對照時用一般性說明，不外洩中文原文', () => {
    expect(localizeLlmError('連不上', 'network', 'zh-Hant')).toBe('連不上');
    expect(localizeLlmError('奇怪的中文錯誤', null, 'en')).not.toContain('奇怪');
  });

  it('掌機進度訊息：繁中原文照用', () => {
    expect(localizeFlashMessage('writing', '正在套用新檔案...', 'zh-Hant')).toBe('正在套用新檔案...');
  });
});
