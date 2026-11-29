import { beforeEach, describe, expect, it } from 'vitest';
import { loadProjectMediaBundle } from '../src/hooks/useProjectMedia';
import {
  copyProjectMedia,
  deleteProjectMedia,
  deleteRecording,
  getProjectMedia,
  listRecordings,
  resetMediaDbConnectionForTest,
  saveRecording,
  setProjectBgm,
  updateRecordingMeta,
} from '../src/services/mediaStore';
import type { CustomBgmTrack } from '../src/types/app';

const track: CustomBgmTrack = {
  id: 'b1',
  name: '歌',
  tempoBpm: 120,
  steps: [440, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null],
  selected: true,
  createdAt: 1,
};

function base(projectId: string, name = '聲音') {
  return { projectId, name, tag: 'custom' as const, pcm: new Uint8Array([1, 2, 3, 4]), sampleRate: 16000, durationMs: 1 };
}

describe('mediaStore 作品媒體（獨立 IndexedDB）', () => {
  beforeEach(async () => {
    resetMediaDbConnectionForTest();
    await deleteProjectMedia('pA');
    await deleteProjectMedia('pB');
  });

  it('音樂選擇跟著作品存；未設定 = undefined，取消 = off', async () => {
    expect(await getProjectMedia('pA')).toBeUndefined();
    await setProjectBgm('pA', { kind: 'track', track });
    expect((await getProjectMedia('pA'))?.bgm).toEqual({ kind: 'track', track });
    await setProjectBgm('pA', { kind: 'off' });
    expect((await getProjectMedia('pA'))?.bgm).toEqual({ kind: 'off' });
    expect(await getProjectMedia('pB')).toBeUndefined();
  });

  it('錄音自動分配 1~6 槽、刪除後空槽可重用、第 7 段丟出錯誤', async () => {
    const saved = [];
    for (let i = 0; i < 6; i++) saved.push(await saveRecording(base('pA', `s${i}`)));
    expect(saved.map((r) => r.slot)).toEqual([1, 2, 3, 4, 5, 6]);
    await expect(saveRecording(base('pA'))).rejects.toThrow('最多 6 段');
    await deleteRecording(saved[2].id);
    const again = await saveRecording(base('pA', 'new'));
    expect(again.slot).toBe(3);
    const list = await listRecordings('pA');
    expect(list).toHaveLength(6);
    // fake-indexeddb 的 structured clone 來自不同 realm，比較內容即可
    expect(Array.from(list[0].pcm)).toEqual([1, 2, 3, 4]);
    await updateRecordingMeta(again.id, { tag: 'score', name: '耶' });
    expect((await listRecordings('pA')).find((r) => r.id === again.id)?.tag).toBe('score');
  });

  it('做新遊戲時複製媒體到新作品；loadProjectMediaBundle 組出注入資料', async () => {
    await setProjectBgm('pA', { kind: 'track', track });
    await saveRecording({ ...base('pA'), tag: 'score' });
    await copyProjectMedia('pA', 'pB');
    const bundle = await loadProjectMediaBundle('pB');
    expect(bundle.bgm?.kind).toBe('track');
    expect(bundle.clips.map((c) => c.id)).toEqual(['snd_1']);
    expect((await listRecordings('pA'))[0].id).not.toBe((await listRecordings('pB'))[0].id);
    await deleteProjectMedia('pB');
    expect((await loadProjectMediaBundle('pB')).clips).toEqual([]);
    expect((await loadProjectMediaBundle(null)).clips).toEqual([]);
  });
});
