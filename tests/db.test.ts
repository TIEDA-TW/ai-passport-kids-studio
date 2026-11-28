import { beforeEach, describe, expect, it } from 'vitest';
import { decodeConfigFromQr, encodeConfigForQr } from '../src/services/cryptoStorage';
import {
  addVersionToProject,
  createProjectWithInitialVersion,
  listVersions,
  resetDbConnectionForTest,
  setProjectCurrentVersion,
} from '../src/services/db';

describe('db & time machine', () => {
  beforeEach(() => {
    resetDbConnectionForTest();
  });

  it('支援建立 v1 -> 疊代 v2 -> 時光機一鍵還原回 v1', async () => {
    const { project, version: v1 } = await createProjectWithInitialVersion({
      name: '測試小遊戲',
      code: 'import passport\n# v1',
      summary: '初始版本',
      promptUsed: '建立遊戲',
      controlsGuide: { up: '上', down: '下', ok: '確認' },
    });

    const { project: p2, version: v2 } = await addVersionToProject({
      projectId: project.id,
      code: 'import passport\n# v2',
      summary: '加上音效',
      promptUsed: '加上音效',
      controlsGuide: { up: '上', down: '下', ok: '發聲' },
    });

    expect(v2.versionNumber).toBe(2);
    expect(p2.currentVersionId).toBe(v2.id);

    const allVers = await listVersions(project.id);
    expect(allVers.length).toBe(2);

    const restored = await setProjectCurrentVersion(project.id, v1.id);
    expect(restored.currentVersionId).toBe(v1.id);
  });

  it('家長 QR Code 設定能正確編碼並離線還原', () => {
    const qrText = encodeConfigForQr({
      provider: 'deepseek',
      apiKey: 'sk-test-123456',
      model: 'deepseek-chat',
      dailyLimit: 30,
    });
    const decoded = decodeConfigFromQr(qrText);
    expect(decoded.provider).toBe('deepseek');
    expect(decoded.apiKey).toBe('sk-test-123456');
    expect(decoded.dailyLimit).toBe(30);
  });
});
