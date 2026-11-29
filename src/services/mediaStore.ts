import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ProjectBgmChoice, ProjectMediaSettings, ProjectRecording } from '../types/app';
import { MAX_CLIPS_PER_PROJECT } from './audioClip';

// 作品媒體資料庫（每個作品的背景音樂選擇 + 學生錄音）
// 刻意使用獨立的 IndexedDB 資料庫，不調整共用 db.ts 的 DB_VERSION，避免與其他模組的升級流程衝突。
// 音樂選擇以 projectId 為鍵（不綁版本）：時光機還原任何舊版本，都會套用作品目前的音樂與錄音。

interface MediaDbSchema extends DBSchema {
  projectMedia: {
    key: string;
    value: ProjectMediaSettings;
  };
  recordings: {
    key: string;
    value: ProjectRecording;
    indexes: { 'by-project': string };
  };
}

const MEDIA_DB_NAME = 'ai-passport-media-db';
const MEDIA_DB_VERSION = 1;

let mediaDbPromise: Promise<IDBPDatabase<MediaDbSchema>> | null = null;

export function resetMediaDbConnectionForTest(): void {
  mediaDbPromise = null;
}

async function getMediaDb(): Promise<IDBPDatabase<MediaDbSchema>> {
  if (!mediaDbPromise) {
    mediaDbPromise = openDB<MediaDbSchema>(MEDIA_DB_NAME, MEDIA_DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projectMedia')) {
          db.createObjectStore('projectMedia', { keyPath: 'projectId' });
        }
        if (!db.objectStoreNames.contains('recordings')) {
          const store = db.createObjectStore('recordings', { keyPath: 'id' });
          store.createIndex('by-project', 'projectId');
        }
      },
    });
  }
  return mediaDbPromise;
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export async function getProjectMedia(projectId: string): Promise<ProjectMediaSettings | undefined> {
  const db = await getMediaDb();
  return db.get('projectMedia', projectId);
}

// 設定作品背景音樂；choice = undefined 代表回到「平台不介入」
export async function setProjectBgm(projectId: string, choice: ProjectBgmChoice | undefined): Promise<ProjectMediaSettings> {
  const db = await getMediaDb();
  const next: ProjectMediaSettings = { projectId, bgm: choice, updatedAt: Date.now() };
  await db.put('projectMedia', next);
  return next;
}

export async function listRecordings(projectId: string): Promise<ProjectRecording[]> {
  const db = await getMediaDb();
  const list = await db.getAllFromIndex('recordings', 'by-project', projectId);
  return list.sort((a, b) => a.slot - b.slot);
}

export function nextFreeSlot(existing: ProjectRecording[]): number | null {
  const used = new Set(existing.map((r) => r.slot));
  for (let s = 1; s <= MAX_CLIPS_PER_PROJECT; s++) {
    if (!used.has(s)) return s;
  }
  return null;
}

// 新增或覆寫錄音；新錄音自動分配 1~6 空槽，超過 6 段丟出錯誤
export async function saveRecording(
  rec: Omit<ProjectRecording, 'id' | 'slot' | 'createdAt'> & Partial<Pick<ProjectRecording, 'id' | 'slot' | 'createdAt'>>
): Promise<ProjectRecording> {
  const db = await getMediaDb();
  const existing = await listRecordings(rec.projectId);
  const prev = rec.id ? existing.find((r) => r.id === rec.id) : undefined;
  let slot = prev?.slot ?? rec.slot;
  if (slot === undefined || existing.some((r) => r.slot === slot && r.id !== rec.id)) {
    const free = nextFreeSlot(existing);
    if (free === null) throw new Error(`每個作品最多 ${MAX_CLIPS_PER_PROJECT} 段錄音`);
    slot = free;
  }
  const full: ProjectRecording = {
    ...rec,
    id: rec.id ?? makeId('rec'),
    slot,
    createdAt: prev?.createdAt ?? rec.createdAt ?? Date.now(),
  };
  await db.put('recordings', full);
  return full;
}

export async function updateRecordingMeta(
  id: string,
  patch: Partial<Pick<ProjectRecording, 'name' | 'tag'>>
): Promise<ProjectRecording | undefined> {
  const db = await getMediaDb();
  const cur = await db.get('recordings', id);
  if (!cur) return undefined;
  const next = { ...cur, ...patch };
  await db.put('recordings', next);
  return next;
}

export async function deleteRecording(id: string): Promise<void> {
  const db = await getMediaDb();
  await db.delete('recordings', id);
}

export async function deleteProjectMedia(projectId: string): Promise<void> {
  const db = await getMediaDb();
  const recs = await listRecordings(projectId);
  const tx = db.transaction(['projectMedia', 'recordings'], 'readwrite');
  for (const r of recs) await tx.objectStore('recordings').delete(r.id);
  await tx.objectStore('projectMedia').delete(projectId);
  await tx.done;
}

// 做新遊戲時沿用目前素材列上的音樂與錄音（複製一份到新作品，兩者之後各自獨立）
export async function copyProjectMedia(fromProjectId: string, toProjectId: string): Promise<void> {
  if (fromProjectId === toProjectId) return;
  const db = await getMediaDb();
  const media = await getProjectMedia(fromProjectId);
  const recs = await listRecordings(fromProjectId);
  const tx = db.transaction(['projectMedia', 'recordings'], 'readwrite');
  if (media) {
    await tx.objectStore('projectMedia').put({ ...media, projectId: toProjectId, updatedAt: Date.now() });
  }
  for (const r of recs) {
    await tx.objectStore('recordings').put({ ...r, id: makeId('rec'), projectId: toProjectId });
  }
  await tx.done;
}
