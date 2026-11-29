import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addVersionToProject,
  createProjectWithInitialVersion,
  deleteProject,
  getRawSetting,
  listProjects,
  listVersions,
  requestPersistentStorage,
  resetDbConnectionForTest,
  setDbEventListener,
  setRawSetting,
} from '../src/services/db';

// 儲存層可靠性：開啟失敗不快取、同交易計算版本號、blocking 讓出連線、persist()

const DB_NAME = 'ai-passport-kids-db';

function deleteDb(): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve();
  });
}

function openRaw(version: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, version);
    req.onupgradeneeded = () => {
      // 不建立任何 store，只是佔用較新的版本
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const baseVersion = {
  summary: 's',
  promptUsed: 'p',
  controlsGuide: { up: 'u', down: 'd', ok: 'o' },
};

describe('db 可靠性', () => {
  beforeEach(async () => {
    resetDbConnectionForTest();
    await deleteDb();
  });
  afterEach(() => {
    setDbEventListener(null);
    vi.unstubAllGlobals();
  });

  it('開啟失敗（VersionError）不會快取被拒絕的 promise，修復後可重新開啟', async () => {
    const newer = await openRaw(5);
    newer.close();
    await expect(getRawSetting('x')).rejects.toBeTruthy();
    await deleteDb();
    await setRawSetting('x', 42);
    expect(await getRawSetting('x')).toBe(42);
  });

  it('同時新增兩個版本會得到不重複的版本編號', async () => {
    const { project } = await createProjectWithInitialVersion({ name: 'P', code: 'v1', ...baseVersion });
    const [a, b] = await Promise.all([
      addVersionToProject({ projectId: project.id, code: 'v2a', ...baseVersion }),
      addVersionToProject({ projectId: project.id, code: 'v2b', ...baseVersion }),
    ]);
    const nums = [a.version.versionNumber, b.version.versionNumber].sort();
    expect(nums).toEqual([2, 3]);
    const all = await listVersions(project.id);
    expect(all.map((v) => v.versionNumber)).toEqual([1, 2, 3]);
  });

  it('找不到專案時拋出錯誤且不寫入任何版本', async () => {
    await expect(addVersionToProject({ projectId: 'nope', code: 'x', ...baseVersion })).rejects.toThrow(/找不到/);
    expect(await listVersions('nope')).toEqual([]);
  });

  it('deleteProject 會刪除所有版本', async () => {
    const { project } = await createProjectWithInitialVersion({ name: 'P', code: 'v1', ...baseVersion });
    await addVersionToProject({ projectId: project.id, code: 'v2', ...baseVersion });
    await deleteProject(project.id);
    expect(await listVersions(project.id)).toEqual([]);
    expect((await listProjects()).find((p) => p.id === project.id)).toBeUndefined();
  });

  it('其他分頁要升級時（blocking）會讓出連線並通知，之後可自動重新開啟', async () => {
    const events: string[] = [];
    setDbEventListener((e) => events.push(e));
    await setRawSetting('k', 'v');
    // 模擬另一個分頁開啟較新版本：若本連線不讓出，這個 open 會一直被 blocked
    const newer = await openRaw(2);
    expect(events).toContain('blocking');
    newer.close();
    await deleteDb();
    await setRawSetting('k', 'v2');
    expect(await getRawSetting('k')).toBe('v2');
  });

  it('requestPersistentStorage 呼叫 navigator.storage.persist()', async () => {
    const persist = vi.fn().mockResolvedValue(true);
    vi.stubGlobal('navigator', { storage: { persisted: vi.fn().mockResolvedValue(false), persist } });
    expect(await requestPersistentStorage()).toBe(true);
    expect(persist).toHaveBeenCalled();
    vi.stubGlobal('navigator', {});
    expect(await requestPersistentStorage()).toBe(false);
  });
});
