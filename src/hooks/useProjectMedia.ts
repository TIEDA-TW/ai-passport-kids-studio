import React from 'react';
import type { CustomBgmTrack, ProjectBgmChoice, ProjectRecording, RecordingTag } from '../types/app';
import { CLIP_SAMPLE_RATE } from '../services/audioClip';
import { withLegacySteps } from '../services/bgmTrack';
import {
  auditMediaUsage,
  buildMediaBundle,
  buildSimMediaPayload,
  clipIdForSlot,
  type PlatformMediaBundle,
} from '../services/mediaInjector';
import {
  copyProjectMedia,
  deleteProjectMedia,
  deleteRecording,
  getProjectMedia,
  listRecordings,
  saveRecording,
  setProjectBgm,
  updateRecordingMeta,
} from '../services/mediaStore';
import type { ClipPromptInfo } from '../services/promptTemplates';
import type { SimMediaPayload } from '../services/simulatorClient';

// 讀取任一作品的完整媒體（給模擬器啟動、下載 .bin/.py、作品庫匯出等「不一定是目前作品」的場合）
export async function loadProjectMediaBundle(projectId: string | null | undefined): Promise<PlatformMediaBundle> {
  if (!projectId) return { clips: [] };
  try {
    const [media, recordings] = await Promise.all([getProjectMedia(projectId), listRecordings(projectId)]);
    return buildMediaBundle({ bgm: media?.bgm, recordings });
  } catch {
    return { clips: [] };
  }
}

export function bundleToClipPromptInfos(bundle: PlatformMediaBundle): ClipPromptInfo[] {
  return bundle.clips.map((c) => ({ id: c.id, name: c.name, tag: c.tag, durationMs: c.durationMs }));
}

export interface ProjectMediaApi {
  /** 已載入的作品 id（與傳入 projectId 相同時代表資料就緒） */
  loadedProjectId: string | null;
  bgmChoice: ProjectBgmChoice | undefined;
  /** 作品使用中的自選音樂（off / 未設定時為 null） */
  activeTrack: CustomBgmTrack | null;
  recordings: ProjectRecording[];
  bundle: PlatformMediaBundle;
  clipPromptInfos: ClipPromptInfo[];
  setBgmTrack: (track: CustomBgmTrack | null) => Promise<void>;
  saveNewRecording: (rec: {
    name: string;
    tag: RecordingTag;
    pcm: Uint8Array;
    durationMs: number;
    effect?: string;
  }) => Promise<ProjectRecording | null>;
  removeRecording: (id: string) => Promise<void>;
  updateRecording: (id: string, patch: { name?: string; tag?: RecordingTag }) => Promise<void>;
  simPayloadFor: (code: string) => SimMediaPayload;
  audit: (code: string) => string[];
  copyTo: (toProjectId: string) => Promise<void>;
  removeAllFor: (projectId: string) => Promise<void>;
  reload: () => Promise<void>;
}

// 作品媒體狀態 hook（音樂選擇 + 錄音），App 與之後的新介面都可直接使用
// onMediaChanged：音樂或錄音變更後呼叫（App 用來重新啟動模擬器，讓既有作品立即套用新音樂）
export function useProjectMedia(projectId: string | null, onMediaChanged?: () => void): ProjectMediaApi {
  const [loadedProjectId, setLoadedProjectId] = React.useState<string | null>(null);
  const [bgmChoice, setBgmChoice] = React.useState<ProjectBgmChoice | undefined>(undefined);
  const [recordings, setRecordings] = React.useState<ProjectRecording[]>([]);
  const changedRef = React.useRef(onMediaChanged);
  changedRef.current = onMediaChanged;

  const reload = React.useCallback(async () => {
    if (!projectId) {
      setBgmChoice(undefined);
      setRecordings([]);
      setLoadedProjectId(null);
      return;
    }
    const [media, recs] = await Promise.all([getProjectMedia(projectId), listRecordings(projectId)]);
    setBgmChoice(media?.bgm);
    setRecordings(recs);
    setLoadedProjectId(projectId);
  }, [projectId]);

  React.useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        if (!projectId) {
          if (alive) {
            setBgmChoice(undefined);
            setRecordings([]);
            setLoadedProjectId(null);
          }
          return;
        }
        const [media, recs] = await Promise.all([getProjectMedia(projectId), listRecordings(projectId)]);
        if (!alive) return;
        setBgmChoice(media?.bgm);
        setRecordings(recs);
        setLoadedProjectId(projectId);
      } catch {
        // IndexedDB 不可用時維持空媒體
      }
    })();
    return () => {
      alive = false;
    };
  }, [projectId]);

  const bundle = React.useMemo(() => buildMediaBundle({ bgm: bgmChoice, recordings }), [bgmChoice, recordings]);
  const bundleRef = React.useRef(bundle);
  bundleRef.current = bundle;

  const setBgmTrack = React.useCallback(
    async (track: CustomBgmTrack | null) => {
      if (!projectId) return;
      // 取消音樂：若作品原本有設定（或可能有 LLM 寫死的 BGM_NOTES），記錄為 off 讓平台靜音
      const choice: ProjectBgmChoice = track ? { kind: 'track', track: withLegacySteps(track) } : { kind: 'off' };
      await setProjectBgm(projectId, choice);
      setBgmChoice(choice);
      changedRef.current?.();
    },
    [projectId]
  );

  const saveNewRecording = React.useCallback<ProjectMediaApi['saveNewRecording']>(
    async (rec) => {
      if (!projectId) return null;
      const saved = await saveRecording({
        projectId,
        name: rec.name,
        tag: rec.tag,
        pcm: rec.pcm,
        sampleRate: CLIP_SAMPLE_RATE,
        durationMs: rec.durationMs,
        effect: rec.effect,
      });
      setRecordings(await listRecordings(projectId));
      changedRef.current?.();
      return saved;
    },
    [projectId]
  );

  const removeRecording = React.useCallback(
    async (id: string) => {
      if (!projectId) return;
      await deleteRecording(id);
      setRecordings(await listRecordings(projectId));
      changedRef.current?.();
    },
    [projectId]
  );

  const updateRecording = React.useCallback(
    async (id: string, patch: { name?: string; tag?: RecordingTag }) => {
      if (!projectId) return;
      await updateRecordingMeta(id, patch);
      setRecordings(await listRecordings(projectId));
      changedRef.current?.();
    },
    [projectId]
  );

  const simPayloadFor = React.useCallback((code: string) => buildSimMediaPayload(code, bundleRef.current), []);
  const audit = React.useCallback((code: string) => auditMediaUsage(code, bundleRef.current).warnings, []);

  const copyTo = React.useCallback(
    async (toProjectId: string) => {
      if (!projectId) return;
      await copyProjectMedia(projectId, toProjectId);
    },
    [projectId]
  );

  const removeAllFor = React.useCallback(async (pid: string) => {
    await deleteProjectMedia(pid);
  }, []);

  return {
    loadedProjectId,
    bgmChoice,
    activeTrack: bgmChoice?.kind === 'track' ? bgmChoice.track : null,
    recordings,
    bundle,
    clipPromptInfos: bundleToClipPromptInfos(bundle),
    setBgmTrack,
    saveNewRecording,
    removeRecording,
    updateRecording,
    simPayloadFor,
    audit,
    copyTo,
    removeAllFor,
    reload,
  };
}

export { clipIdForSlot };
