/**
 * 내 저장 데이터(재화·가방·도감·장식물·개인 설정)와 마을 정보.
 *
 * - 기준은 언제나 서버(DB). 서버가 보내 준 값(PLAYER_DATA)을 그대로 보여 준다.
 * - 연결이 끊겨도 마지막으로 받은 값은 화면에 남겨 둔다 (offline 표시와 함께).
 * - 개인 설정(음소거·채팅창)은 바꾸면 화면에 바로 반영하고 서버에 저장한다.
 *   저장하지 못하면(연결 끊김) 이 탭에 "보낼 것"으로 보관했다가, 다시 연결되면 보낸다.
 *   그 사이 다른 창에서 설정이 바뀌었다면(저장 번호가 다름) 서버 값을 따른다.
 */
import { create } from 'zustand';
import {
  DEFAULT_PLAYER_SETTINGS,
  sanitizePlayerSettings,
  type PlayerProgress,
  type PlayerSettings,
  type VillageInfoEvent,
} from '@little-forest/shared';
import { ApiError, gameApi } from '../api/gameApi';
import { useSocialStore } from '../social/socialStore';

/** 놓인 장식물 (방 상태에서 받아 온 것) */
export interface PlacedDecoration {
  id: string;
  itemId: string;
  x: number;
  z: number;
  rotY: number;
  placedBy: string;
  placedByName: string;
}

interface PendingSettings {
  settings: PlayerSettings;
  /** 이 변경을 할 때 알고 있던 서버 저장 번호 */
  baseVersion: number;
}

interface ProgressState {
  userId: string | null;
  role: 'owner' | 'member';
  progress: PlayerProgress | null;
  /** 지금 보여 주는 설정 (아직 저장 안 된 변경 포함) */
  settings: PlayerSettings;
  /** 서버에 아직 저장하지 못한 설정 변경 */
  pending: PendingSettings | null;
  saving: boolean;
  village: VillageInfoEvent | null;
  decorations: PlacedDecoration[];
  /** 마지막으로 서버에서 받은 시각 */
  receivedAt: number | null;

  init: (userId: string, role: 'owner' | 'member') => void;
  receive: (progress: PlayerProgress, isNew?: boolean) => void;
  setVillage: (info: VillageInfoEvent) => void;
  setDecorations: (list: PlacedDecoration[]) => void;
  updateSettings: (change: (s: PlayerSettings) => PlayerSettings) => void;
  flushPending: () => Promise<void>;
  reset: () => void;
}

const pendingKey = (userId: string) => `little-forest:pending-settings:${userId}`;

function loadPending(userId: string): PendingSettings | null {
  try {
    const raw = localStorage.getItem(pendingKey(userId));
    if (!raw) return null;
    const v = JSON.parse(raw) as { settings?: unknown; baseVersion?: unknown };
    const settings = sanitizePlayerSettings(v.settings);
    return settings && typeof v.baseVersion === 'number' ? { settings, baseVersion: v.baseVersion } : null;
  } catch {
    return null;
  }
}

function storePending(userId: string | null, pending: PendingSettings | null) {
  if (!userId) return;
  try {
    if (pending) localStorage.setItem(pendingKey(userId), JSON.stringify(pending));
    else localStorage.removeItem(pendingKey(userId));
  } catch {
    // 저장 공간을 못 써도 이번 화면 동안은 메모리에 남아 있다
  }
}

/**
 * 진행 데이터가 아직 없을 때 선택 함수가 돌려줄 고정 빈 목록 (읽기만 한다).
 * 선택 함수가 `?? []` 로 매번 새 배열을 돌려주면 zustand 5 에서
 * 끝없이 다시 그려 화면이 하얘진다 (React #185, 업데이트 22 배포 때 "지금 나오는 것" 버튼에서 생김).
 */
export const NO_INVENTORY: PlayerProgress['inventory'] = [];
export const NO_COLLECTION: PlayerProgress['collection'] = [];
export const NO_DECORATIONS: PlayerProgress['decorations'] = [];

const toast = (text: string, tone: 'info' | 'warn' = 'info') => useSocialStore.getState().toast(text, tone);

export const useProgressStore = create<ProgressState>()((set, get) => ({
  userId: null,
  role: 'member',
  progress: null,
  settings: DEFAULT_PLAYER_SETTINGS,
  pending: null,
  saving: false,
  village: null,
  decorations: [],
  receivedAt: null,

  init: (userId, role) => {
    if (get().userId === userId && get().role === role) return;
    const pending = loadPending(userId);
    set({ userId, role, pending, progress: null, receivedAt: null, settings: pending?.settings ?? DEFAULT_PLAYER_SETTINGS });
  },

  receive: (progress, isNew) => {
    const { pending } = get();
    let settings = progress.settings;
    let nextPending = pending;
    if (pending) {
      if (pending.baseVersion === progress.settingsVersion) {
        // 끊겨 있는 동안 바꾼 설정이 아직 유효 → 화면은 그대로 두고 다시 저장
        settings = pending.settings;
      } else if (progress.settingsVersion > pending.baseVersion) {
        // 그 사이 다른 창에서 먼저 바뀜 → 서버(최신) 값을 따른다
        nextPending = null;
        storePending(get().userId, null);
        toast('다른 창에서 바뀐 최신 설정으로 맞췄어요.');
      }
    }
    set({ progress, settings, pending: nextPending, receivedAt: Date.now() });
    if (isNew) toast('🎁 처음 오셨네요! 도토리와 장식물 선물을 가방에 넣어 드렸어요. (B 키)');
    if (nextPending) void get().flushPending();
  },

  setVillage: (info) => {
    const prev = get().village;
    set({ village: info });
    if (info.settings.welcomeMessage && info.settings.welcomeMessage !== prev?.settings.welcomeMessage) {
      toast(`🏡 ${info.settings.welcomeMessage}`);
    }
  },

  setDecorations: (decorations) => set({ decorations }),

  updateSettings: (change) => {
    const { settings, progress, pending, userId } = get();
    const next = change(settings);
    const baseVersion = pending?.baseVersion ?? progress?.settingsVersion;
    set({ settings: next });
    if (baseVersion === undefined) return; // 아직 서버 값을 못 받음 → 받을 때 서버 값이 기준
    const p = { settings: next, baseVersion };
    storePending(userId, p);
    set({ pending: p });
    void get().flushPending();
  },

  flushPending: async () => {
    const { pending, saving, userId } = get();
    if (!pending || saving) return;
    set({ saving: true });
    try {
      const r = await gameApi.saveSettings(pending.settings, pending.baseVersion);
      const progress = get().progress;
      // 저장하는 동안 또 바뀌었으면 그 변경은 새 번호 기준으로 이어서 저장
      const latest = get().pending;
      const changedMeanwhile = latest && latest !== pending;
      set({
        progress: progress ? { ...progress, settings: r.settings, settingsVersion: r.settingsVersion } : progress,
        pending: changedMeanwhile ? { settings: latest.settings, baseVersion: r.settingsVersion } : null,
        settings: changedMeanwhile ? latest.settings : r.settings,
      });
      storePending(userId, get().pending);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'conflict') {
        const settings = sanitizePlayerSettings(e.body.settings) ?? DEFAULT_PLAYER_SETTINGS;
        const version = Number(e.body.settingsVersion);
        const progress = get().progress;
        set({ settings, pending: null, progress: progress ? { ...progress, settings, settingsVersion: version } : progress });
        storePending(userId, null);
        toast(e.message, 'warn');
      } else if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401) {
        // 서버가 받아 주지 않는 값 → 버리고 서버 값으로
        const progress = get().progress;
        set({ pending: null, settings: progress?.settings ?? DEFAULT_PLAYER_SETTINGS });
        storePending(userId, null);
        toast(`설정을 저장하지 못했어요: ${e.message}`, 'warn');
      } else {
        toast('설정을 저장하지 못했어요. 이 화면에는 그대로 두고, 다시 연결되면 저장할게요.', 'warn');
      }
    } finally {
      set({ saving: false });
      if (get().pending && get().pending !== pending) void get().flushPending();
    }
  },

  reset: () => set({ progress: null, village: null, decorations: [], receivedAt: null }),
}));
