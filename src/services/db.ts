import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AppVersion, CustomBgmTrack, Project, ScannedDrawingAsset } from '../types/app';

// 本機 IndexedDB 資料庫服務：儲存專案、時光機歷史版本與加密設定（完全零伺服器）

interface PassportDbSchema extends DBSchema {
  projects: {
    key: string;
    value: Project;
    indexes: { 'by-updated': number };
  };
  versions: {
    key: string;
    value: AppVersion;
    indexes: { 'by-project': string; 'by-created': number };
  };
  settings: {
    key: string;
    value: unknown;
  };
}

const DB_NAME = 'ai-passport-kids-db';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<PassportDbSchema>> | null = null;

export function resetDbConnectionForTest(): void {
  dbPromise = null;
}

async function getDb(): Promise<IDBPDatabase<PassportDbSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<PassportDbSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('projects')) {
          const store = db.createObjectStore('projects', { keyPath: 'id' });
          store.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('versions')) {
          const store = db.createObjectStore('versions', { keyPath: 'id' });
          store.createIndex('by-project', 'projectId');
          store.createIndex('by-created', 'createdAt');
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings');
        }
      },
    });
  }
  return dbPromise;
}

export function generateId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export async function getRawSetting<T>(key: string): Promise<T | undefined> {
  const db = await getDb();
  return (await db.get('settings', key)) as T | undefined;
}

export async function setRawSetting(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  if (value === undefined || value === null) {
    await db.delete('settings', key);
  } else {
    await db.put('settings', value, key);
  }
}

export async function listProjects(): Promise<Project[]> {
  const db = await getDb();
  const all = await db.getAll('projects');
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(projectId: string): Promise<Project | undefined> {
  const db = await getDb();
  return db.get('projects', projectId);
}

export async function createProjectWithInitialVersion(params: {
  name: string;
  code: string;
  summary: string;
  promptUsed: string;
  controlsGuide: AppVersion['controlsGuide'];
  svgAssets?: Record<string, string>;
  templateId?: string;
  thumbnailDataUrl?: string;
}): Promise<{ project: Project; version: AppVersion }> {
  const db = await getDb();
  const now = Date.now();
  const projectId = generateId('proj');
  const versionId = generateId('ver');

  const version: AppVersion = {
    id: versionId,
    projectId,
    versionNumber: 1,
    summary: params.summary,
    promptUsed: params.promptUsed,
    code: params.code,
    controlsGuide: params.controlsGuide,
    svgAssets: params.svgAssets,
    thumbnailDataUrl: params.thumbnailDataUrl,
    createdAt: now,
  };

  const project: Project = {
    id: projectId,
    name: params.name,
    currentVersionId: versionId,
    templateId: params.templateId,
    createdAt: now,
    updatedAt: now,
  };

  const tx = db.transaction(['projects', 'versions'], 'readwrite');
  await tx.objectStore('versions').put(version);
  await tx.objectStore('projects').put(project);
  await tx.done;
  return { project, version };
}

export async function listVersions(projectId: string): Promise<AppVersion[]> {
  const db = await getDb();
  const list = await db.getAllFromIndex('versions', 'by-project', projectId);
  return list.sort((a, b) => a.versionNumber - b.versionNumber);
}

export async function addVersionToProject(params: {
  projectId: string;
  name?: string;
  code: string;
  summary: string;
  promptUsed: string;
  controlsGuide: AppVersion['controlsGuide'];
  svgAssets?: Record<string, string>;
  thumbnailDataUrl?: string;
}): Promise<{ project: Project; version: AppVersion }> {
  const db = await getDb();
  const project = await db.get('projects', params.projectId);
  if (!project) {
    throw new Error('找不到指定的作品專案');
  }
  const existing = await listVersions(params.projectId);
  const nextNumber = existing.length > 0 ? existing[existing.length - 1].versionNumber + 1 : 1;
  const now = Date.now();
  const version: AppVersion = {
    id: generateId('ver'),
    projectId: params.projectId,
    versionNumber: nextNumber,
    summary: params.summary,
    promptUsed: params.promptUsed,
    code: params.code,
    controlsGuide: params.controlsGuide,
    svgAssets: params.svgAssets,
    thumbnailDataUrl: params.thumbnailDataUrl,
    createdAt: now,
  };

  const updatedProject: Project = {
    ...project,
    name: params.name?.trim() ? params.name.trim() : project.name,
    currentVersionId: version.id,
    updatedAt: now,
  };

  const tx = db.transaction(['projects', 'versions'], 'readwrite');
  await tx.objectStore('versions').put(version);
  await tx.objectStore('projects').put(updatedProject);
  await tx.done;

  return { project: updatedProject, version };
}

export async function setProjectCurrentVersion(projectId: string, versionId: string): Promise<Project> {
  const db = await getDb();
  const project = await db.get('projects', projectId);
  if (!project) throw new Error('找不到作品專案');
  const version = await db.get('versions', versionId);
  if (!version || version.projectId !== projectId) throw new Error('找不到指定版本');

  const updated: Project = {
    ...project,
    currentVersionId: versionId,
    updatedAt: Date.now(),
  };
  await db.put('projects', updated);
  return updated;
}

export async function renameProject(projectId: string, newName: string): Promise<Project> {
  const db = await getDb();
  const project = await db.get('projects', projectId);
  if (!project) throw new Error('找不到作品專案');
  const updated: Project = {
    ...project,
    name: newName.trim() || project.name,
    updatedAt: Date.now(),
  };
  await db.put('projects', updated);
  return updated;
}

export async function updateVersionThumbnail(versionId: string, thumbnailDataUrl: string): Promise<void> {
  const db = await getDb();
  const ver = await db.get('versions', versionId);
  if (!ver) return;
  await db.put('versions', { ...ver, thumbnailDataUrl });
}

export async function deleteProject(projectId: string): Promise<void> {
  const db = await getDb();
  const versions = await listVersions(projectId);
  const tx = db.transaction(['projects', 'versions'], 'readwrite');
  for (const v of versions) {
    await tx.objectStore('versions').delete(v.id);
  }
  await tx.objectStore('projects').delete(projectId);
  await tx.done;
}

// 取得指定作品目前啟用版本或最新版本，供作品庫快速匯出下載
export async function getLatestVersionForProject(projectId: string): Promise<AppVersion | null> {
  const db = await getDb();
  const project = await db.get('projects', projectId);
  const versions = await listVersions(projectId);
  if (versions.length === 0) return null;
  if (project?.currentVersionId) {
    const matched = versions.find((v) => v.id === project.currentVersionId);
    if (matched) return matched;
  }
  return versions[versions.length - 1];
}

const SCANNED_DRAWINGS_SETTING_KEY = 'scanned_drawing_assets_v1';
const MAX_STORED_SCANNED_DRAWINGS = 60;

// 讀取與儲存小朋友透過 A4 ArUco 畫紙掃描匯入的本機角色素材（保留最新 60 筆）
export async function loadScannedDrawings(): Promise<ScannedDrawingAsset[]> {
  const list = await getRawSetting<ScannedDrawingAsset[]>(SCANNED_DRAWINGS_SETTING_KEY);
  return Array.isArray(list) ? list : [];
}

export async function saveScannedDrawings(items: ScannedDrawingAsset[]): Promise<void> {
  const sorted = [...items]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_STORED_SCANNED_DRAWINGS);
  await setRawSetting(SCANNED_DRAWINGS_SETTING_KEY, sorted);
}

const CUSTOM_BGM_SETTING_KEY = 'custom_bgm_tracks_v1';
const MAX_STORED_BGM_TRACKS = 16;

// 讀取與儲存學生自彈編曲的背景音樂（保留最新 16 首）
export async function loadCustomBgmTracks(): Promise<CustomBgmTrack[]> {
  const list = await getRawSetting<CustomBgmTrack[]>(CUSTOM_BGM_SETTING_KEY);
  return Array.isArray(list) ? list : [];
}

export async function saveCustomBgmTracks(tracks: CustomBgmTrack[]): Promise<void> {
  const sorted = [...tracks]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, MAX_STORED_BGM_TRACKS);
  await setRawSetting(CUSTOM_BGM_SETTING_KEY, sorted);
}
