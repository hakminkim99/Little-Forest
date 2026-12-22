import { create } from 'zustand';
import {
  getCollectible,
  getVillager,
  WISH,
  type ActivityResultEvent,
  type FriendUnlock,
  type GardenPlot,
  type Reward,
  type VillagerAction,
  type VillagerId,
  type VillagerTalkEvent,
} from '@little-forest/shared';
import { playSfx } from '../sound/soundscape';
import { useSocialStore } from '../social/socialStore';
import { unlockMessage } from '../friendship/friendshipModel';

/**
 * 8단계 힐링 활동의 화면 상태.
 * 진짜 결과(얻은 아이템·쿨다운·텃밭)는 모두 서버가 정하고, 여기서는 받은 것을 보여 주기만 한다.
 */

/** 주민 (방 상태에서 읽은 값) — 위치는 자주 바뀌므로 아래 villagerPositions 에 따로 둔다 */
export interface VillagerView {
  id: VillagerId;
  action: VillagerAction | '';
}

/** 매 프레임 쓰는 주민 위치 (React 상태가 아님). 연결이 새 상태를 받으면 갱신한다. */
export const villagerTargets = new Map<string, { x: number; z: number; rotY: number; moving: boolean }>();
/** 화면에 그려진(부드럽게 따라가는) 주민 위치 — 대화 거리 계산에 쓴다 */
export const villagerShown = new Map<string, { x: number; z: number }>();

export interface Dialogue {
  villagerId: VillagerId;
  lines: string[];
  index: number;
  gift?: Reward;
  visits: number;
  /** 업데이트 26-B: 이번 대화로 오른 친밀도와 새로 받은 단계 보상 (보상 알림은 대화가 끝날 때) */
  gained?: number;
  unlocked?: FriendUnlock[];
}

export type FishingPhase = 'idle' | 'waiting' | 'bite';

export interface RewardToast {
  id: number;
  title: string;
  items: { emoji: string; name: string; quantity: number }[];
  currency: number;
  newEntries: string[];
}

interface ActivityState {
  villagers: VillagerView[];
  garden: GardenPlot[];
  dialogue: Dialogue | null;
  /** 대화를 기다리는 중 (서버 응답 전) */
  talkPending: VillagerId | null;
  fishing: FishingPhase;
  biteUntil: number;
  /** 지금 사라져 있는 채집 장소 (마을 공유, 방 상태 gatherDepleted 그대로) */
  gatherDepleted: ReadonlySet<string>;
  rewards: RewardToast[];
  /** 내 시계 - 서버 시계 (텃밭 자라는 시간 계산용) */
  clockOffset: number;
  /**
   * 업데이트 24-C: 분수에 다시 던질 수 있는 시각 (내 시계, ms). 던지기 결과·거절 때만 바뀐다 (매 프레임 아님).
   * 버튼의 "🪙 0:42" 표시용일 뿐, 실제 쿨타임은 서버·DB 가 지킨다.
   */
  wishReadyAt: number;
  /** 업데이트 24-C: 서버가 "retryInMs 뒤에" 라고 알려 주면 그 시각으로 맞춘다 */
  setWishWait: (retryInMs: number) => void;

  setVillagers: (v: VillagerView[]) => void;
  setGarden: (g: GardenPlot[]) => void;
  startTalk: (id: VillagerId) => void;
  receiveTalk: (e: VillagerTalkEvent) => void;
  /** 업데이트 26-B: 선물을 받은 주민의 한마디처럼, 서버 대화와 따로 짧은 말을 대화창에 보인다 */
  showLines: (villagerId: VillagerId, lines: string[]) => void;
  advanceDialogue: () => void;
  closeDialogue: () => void;
  setFishing: (phase: FishingPhase, biteWindowMs?: number) => void;
  setGatherDepleted: (ids: ReadonlySet<string>) => void;
  receiveGatherState: (serverNow: number) => void;
  receiveResult: (e: ActivityResultEvent) => void;
  dismissReward: (id: number) => void;
  reset: () => void;
}

let rewardSeq = 0;
const REWARD_MS = 3600;

export function rewardItems(reward: Reward | undefined) {
  return (reward?.items ?? []).map((i) => {
    const def = getCollectible(i.itemId);
    return { emoji: def?.emoji ?? '🎁', name: def?.name ?? i.itemId, quantity: i.quantity };
  });
}

export const useActivityStore = create<ActivityState>()((set, get) => ({
  villagers: [],
  garden: [],
  dialogue: null,
  talkPending: null,
  fishing: 'idle',
  biteUntil: 0,
  gatherDepleted: new Set(),
  rewards: [],
  clockOffset: 0,
  wishReadyAt: 0,

  setWishWait: (retryInMs) => set({ wishReadyAt: Date.now() + Math.max(0, retryInMs) }),

  setVillagers: (villagers) => set({ villagers }),
  setGarden: (garden) => set({ garden }),

  startTalk: (id) => set({ talkPending: id }),

  receiveTalk: (e) => {
    playSfx('talk');
    set({ talkPending: null, dialogue: { villagerId: e.villagerId, lines: e.lines.length ? e.lines : ['…'], index: 0, gift: e.gift, visits: e.visits, gained: e.friend?.gained, unlocked: e.friend?.unlocked } });
  },
  showLines: (villagerId, lines) => {
    playSfx('talk');
    set({ dialogue: { villagerId, lines, index: 0, visits: 0 } });
  },

  advanceDialogue: () => {
    const d = get().dialogue;
    if (!d) return;
    if (d.index + 1 < d.lines.length) {
      playSfx('talk');
      set({ dialogue: { ...d, index: d.index + 1 } });
      return;
    }
    // 마지막 줄까지 읽으면 닫고, 선물이 있었으면 알림
    set({ dialogue: null });
    notifyDialogueRewards(set, d);
  },

  closeDialogue: () => {
    const d = get().dialogue;
    set({ dialogue: null });
    if (d) notifyDialogueRewards(set, d);
  },

  setFishing: (phase, biteWindowMs = 0) => {
    if (phase === 'bite') playSfx('bite');
    set({ fishing: phase, biteUntil: phase === 'bite' ? Date.now() + biteWindowMs : 0 });
  },

  setGatherDepleted: (gatherDepleted) => set({ gatherDepleted }),

  receiveGatherState: (serverNow) => {
    // 내 시계 - 서버 시계 (텃밭이 자라는 시간을 내 시계로 계산할 때 쓴다)
    set({ clockOffset: Date.now() - serverNow });
  },

  receiveResult: (e) => {
    if (e.kind === 'fish') set({ fishing: 'idle', biteUntil: 0 });
    // 업데이트 24-C: 던지기에 성공하면 1분 동안 다시 못 던진다 (버튼에 남은 시간)
    if (e.kind === 'wish' && e.ok) set({ wishReadyAt: Date.now() + WISH.cooldownMs });
    if (e.ok && e.reward && (e.reward.items.length || e.reward.currency)) {
      const diamond = e.kind === 'wish' && e.reward.items.some((i) => i.itemId === 'diamond');
      playSfx(diamond ? 'wishSparkle' : e.kind === 'fish' ? 'splash' : e.kind === 'bug' ? 'bugCatch' : 'pickup');
      pushReward(set, e.message, e.reward, e.newEntries ?? []);
    } else if (e.message) {
      // 분수 소원은 동전이 물에 떨어질 때 "퐁" 소리가 난다 (CoinToss) → 여기서는 소리 없이 멘트만
      if (e.ok && e.kind !== 'wish') playSfx(e.kind === 'garden' ? 'water' : 'pickup');
      toastMessage(e.message, e.ok);
    }
  },

  dismissReward: (id) => set((s) => ({ rewards: s.rewards.filter((r) => r.id !== id) })),

  reset: () => {
    villagerTargets.clear();
    villagerShown.clear();
    set({ villagers: [], garden: [], dialogue: null, talkPending: null, fishing: 'idle', biteUntil: 0, gatherDepleted: new Set(), rewards: [], clockOffset: 0, wishReadyAt: 0 });
  },
}));

type Setter = (fn: (s: ActivityState) => Partial<ActivityState>) => void;

/** 대화가 끝날 때 받은 것 알림: 첫 선물 → 친밀도 단계 보상 → 새 단계 한 줄 */
function notifyDialogueRewards(set: Setter, d: Dialogue) {
  const name = getVillager(d.villagerId)?.name ?? '주민';
  if (d.gift && (d.gift.items.length || d.gift.currency)) pushReward(set, `${name}의 선물`, d.gift, []);
  const unlocked = d.unlocked ?? [];
  for (const u of unlocked) if (u.reward) pushReward(set, `${name}의 ♥${u.level} 선물`, u.reward, []);
  const message = unlockMessage(name, unlocked);
  if (message) {
    playSfx('levelUp');
    useSocialStore.getState().toast(message, 'info');
  }
}

function pushReward(set: Setter, title: string, reward: Reward, newEntries: string[]) {
  const id = ++rewardSeq;
  const toast: RewardToast = {
    id,
    title,
    items: rewardItems(reward),
    currency: reward.currency,
    newEntries: newEntries.map((i) => getCollectible(i)?.name ?? i),
  };
  set((s) => ({ rewards: [...s.rewards, toast].slice(-3) }));
  setTimeout(() => useActivityStore.getState().dismissReward(id), REWARD_MS);
}

function toastMessage(text: string, ok: boolean) {
  useSocialStore.getState().toast(ok ? text : `🍃 ${text}`, 'info');
}

// 브라우저 테스트용 (개발 모드에서만): 주민 위치·활동 상태 들여다보기
if (import.meta.env.DEV) {
  (window as unknown as { __lfActivity?: object }).__lfActivity = { store: useActivityStore, villagerShown, villagerTargets };
}
