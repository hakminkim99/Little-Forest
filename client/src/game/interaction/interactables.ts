import {
  DECOR,
  DECORATION_REMOVE_RANGE,
  GARDEN_PLOTS,
  GATHER_INFO,
  GATHER_SPOTS,
  GREET_PROMPT_RANGE,
  POND,
  SEED_ITEM,
  TALK_RANGE,
  VILLAGERS,
  canFishFrom,
  flowerItemFor,
  getCollectible,
  getDecoration,
  nearestGardenPlot,
  plotStage,
  withJosa,
  type VillagerId,
} from '@little-forest/shared';
import { useActivityStore, villagerShown } from '../../activity/activityStore';
import { playSfx } from '../../sound/soundscape';
import { useProgressStore } from '../../progress/progressStore';
import type { InteractTarget } from '../../store/uiStore';
import { useUiStore } from '../../store/uiStore';
import { useNetworkStore } from '../../net/networkStore';
import { getVillageConnection } from '../../net/villageConnection';
import { useSocialStore } from '../../social/socialStore';

/**
 * 상호작용할 수 있는 것들의 목록.
 * - 표지판 읽기
 * - 가까이 있는 다른 플레이어에게 인사하기 (id = "player:<sessionId>")
 * - 마을에 놓인 장식물 치우기/살펴보기 (id = "decoration:<id>") — 치울 권한은 서버가 다시 확인
 * - 8단계: 주민과 대화, 연못 낚시, 꽃·열매 채집, 텃밭 심기·물 주기·거두기 (결과는 모두 서버가 정한다)
 */
interface Interactable {
  id: string;
  x: number;
  z: number;
  range: number;
  actionLabel: string;
  interact: () => void;
}

const SIGN_NAMES: Record<string, string> = {
  'sign-forest': '숲속 산책로 표지판',
  'sign-flowers': '꽃밭 표지판',
  'sign-pond': '연못 표지판',
  'sign-villagers': '주민 마을 표지판',
};

const INTERACTABLES: Interactable[] = DECOR.filter((d) => d.kind === 'signpost' && d.label).map((d) => ({
  id: d.id,
  x: d.x,
  z: d.z,
  range: 1.9,
  actionLabel: '표지판 읽기',
  interact: () =>
    useUiStore.getState().setMessage({ sourceId: d.id, title: SIGN_NAMES[d.id] ?? '표지판', text: d.label ?? '' }),
}));

const PLAYER_PREFIX = 'player:';
const DECORATION_PREFIX = 'decoration:';
const VILLAGER_PREFIX = 'villager:';
const GATHER_PREFIX = 'gather:';
const GARDEN_PREFIX = 'garden:';
const FISH_PREFIX = 'fish:';

/** 내 캐릭터의 지금 위치·방향 (LocalPlayer 가 매 프레임 갱신) — 장식물을 앞에 놓을 때 사용 */
export const localPose = { x: 0, z: 0, rotY: 0 };

/**
 * 내 캐릭터가 바라볼 곳 요청 (인사할 때 상대 쪽으로 몸을 돌림).
 * 매 프레임 쓰는 값이라 React 상태가 아닌 모듈 변수. LocalPlayer 가 꺼내 쓴다.
 */
export const localFacing = { target: null as { x: number; z: number } | null };

/** 지금 화면에 보이는(보간 버퍼의 최신) 다른 플레이어 위치 */
function remotePosition(sessionId: string): { x: number; z: number } | null {
  const latest = getVillageConnection()?.buffers.get(sessionId)?.latest;
  return latest ? { x: latest.x, z: latest.z } : null;
}

/** 내가 지금 낚시 중인지 (서버가 정한 내 캐릭터 동작 + 입질 알림) */
function fishingPhase(): 'idle' | 'waiting' | 'bite' {
  const { fishing } = useActivityStore.getState();
  if (fishing === 'bite') return 'bite';
  const self = useNetworkStore.getState().players.find((p) => p.isSelf);
  if (self?.action === 'fishBite') return 'bite';
  if (self?.action === 'fishing') return 'waiting';
  return 'idle';
}

function itemCount(itemId: string): number {
  return useProgressStore.getState().progress?.inventory.find((s) => s.itemId === itemId)?.quantity ?? 0;
}

/** 텃밭 칸에 지금 할 수 있는 일 */
function gardenTarget(plotId: string): InteractTarget {
  const { garden, clockOffset } = useActivityStore.getState();
  const plot = garden.find((p) => p.plotId === plotId);
  const no = Number(plotId.split('-')[1]) + 1;
  if (!plot?.plantedBy) {
    const seeds = itemCount(SEED_ITEM);
    return { id: `${GARDEN_PREFIX}${plotId}:plant:${seeds}`, actionLabel: seeds > 0 ? `${no}번 칸에 꽃씨 심기 (${getCollectible(SEED_ITEM)?.emoji ?? '🌱'} ${seeds})` : `${no}번 칸 살펴보기` };
  }
  const stage = plotStage(plot, Date.now() - clockOffset);
  const mine = plot.plantedBy === useProgressStore.getState().userId;
  const who = mine ? '내' : `${plot.plantedByName || '이웃'}의`;
  switch (stage) {
    case 'seed':
    case 'sprout':
      return { id: `${GARDEN_PREFIX}${plotId}:water:${stage}`, actionLabel: `${who} ${stage === 'seed' ? '꽃씨' : '새싹'}에 물 주기` };
    case 'growingSprout':
    case 'growingBloom':
      return { id: `${GARDEN_PREFIX}${plotId}:look:${stage}`, actionLabel: `${who} 꽃이 자라는 중이에요` };
    case 'bloom':
      return mine
        ? { id: `${GARDEN_PREFIX}${plotId}:harvest`, actionLabel: '활짝 핀 해바라기 거두기' }
        : { id: `${GARDEN_PREFIX}${plotId}:look:bloom`, actionLabel: `${who} 해바라기 구경하기` };
  }
}

/** (x, z)에서 손이 닿는 가장 가까운 대상 */
export function findInteractable(x: number, z: number): InteractTarget | null {
  // 낚시 중이면 낚시가 먼저
  const phase = fishingPhase();
  if (phase === 'bite') return { id: `${FISH_PREFIX}reel`, actionLabel: '지금 당기기!' };
  if (phase === 'waiting') return { id: `${FISH_PREFIX}wait`, actionLabel: '기다리는 중… (누르면 거두기)' };

  let best: InteractTarget | null = null;
  let bestDist = Infinity;
  const online = useNetworkStore.getState().status === 'connected';
  for (const it of INTERACTABLES) {
    const d = Math.hypot(x - it.x, z - it.z);
    if (d <= it.range && d < bestDist) {
      best = { id: it.id, actionLabel: it.actionLabel };
      bestDist = d;
    }
  }
  // 놓인 장식물: 내가 놓았거나 관리자면 "치우기", 아니면 "살펴보기"
  const { decorations, userId, role } = useProgressStore.getState();
  for (const d of decorations) {
    const dist = Math.hypot(x - d.x, z - d.z);
    if (dist > DECORATION_REMOVE_RANGE || dist >= bestDist) continue;
    const name = getDecoration(d.itemId)?.name ?? '장식물';
    const canRemove = d.placedBy === userId || role === 'owner';
    best = { id: DECORATION_PREFIX + d.id, actionLabel: canRemove ? `${name} 치우기` : `${name} 살펴보기` };
    bestDist = dist;
  }

  if (online) {
    // 꽃·열매 (내가 딴 곳은 다시 자랄 때까지 제외)
    const { cooldowns } = useActivityStore.getState();
    const now = Date.now();
    for (const spot of GATHER_SPOTS) {
      if (Math.abs(spot.x - x) > 3 || Math.abs(spot.z - z) > 3) continue;
      const d = Math.hypot(x - spot.x, z - spot.z);
      if (d > spot.reach || d >= bestDist || cooldowns[spot.id] > now) continue;
      const label =
        spot.kind === 'flower'
          ? `${getCollectible(flowerItemFor(spot.color ?? 0))?.name ?? '꽃'} 따기`
          : GATHER_INFO[spot.kind].label;
      best = { id: GATHER_PREFIX + spot.id, actionLabel: label };
      bestDist = d;
    }

    // 텃밭
    const plot = nearestGardenPlot(x, z);
    if (plot) {
      const d = Math.hypot(x - plot.x, z - plot.z) - 0.6; // 텃밭은 울타리 밖에서 손을 뻗으므로 조금 우선
      if (d < bestDist) {
        best = gardenTarget(plot.id);
        bestDist = d;
      }
    }

    // 연못가: 낚싯대 던지기 (다른 게 더 가까우면 그것 먼저)
    if (!best && canFishFrom(x, z)) best = { id: `${FISH_PREFIX}cast`, actionLabel: '낚싯대 던지기 🎣' };

    // 주민 (가장 우선 — 말을 걸 수 있는 거리면)
    for (const v of VILLAGERS) {
      const pos = villagerShown.get(v.id);
      if (!pos) continue;
      const d = Math.hypot(x - pos.x, z - pos.z);
      if (d <= TALK_RANGE && d - 0.8 < bestDist) {
        best = { id: VILLAGER_PREFIX + v.id, actionLabel: `${v.emoji} ${withJosa(v.name, '와/과')} 이야기하기` };
        bestDist = d - 0.8;
      }
    }
  }

  // 가까이 있는 친구 (연결이 잠깐 끊긴 친구는 제외)
  const { status, players } = useNetworkStore.getState();
  if (status === 'connected') {
    for (const p of players) {
      if (p.isSelf || !p.connected) continue;
      const pos = remotePosition(p.sessionId);
      if (!pos) continue;
      const d = Math.hypot(x - pos.x, z - pos.z);
      // 친구가 표지판보다 조금 더 우선 (같은 거리면 인사)
      if (d <= GREET_PROMPT_RANGE && d - 0.3 < bestDist) {
        best = { id: PLAYER_PREFIX + p.sessionId, actionLabel: `${p.name}에게 인사하기` };
        bestDist = d - 0.3;
      }
    }
  }
  return best;
}

/** 지금 대상과 상호작용 (E 키 또는 버튼) */
export function interactWithCurrentTarget(): boolean {
  const target = useUiStore.getState().interactTarget;
  if (!target) return false;
  if (target.id.startsWith(PLAYER_PREFIX)) return greet(target.id.slice(PLAYER_PREFIX.length));
  if (target.id.startsWith(DECORATION_PREFIX)) return handleDecoration(target.id.slice(DECORATION_PREFIX.length), target.id);
  if (target.id.startsWith(VILLAGER_PREFIX)) return talkTo(target.id.slice(VILLAGER_PREFIX.length) as VillagerId);
  if (target.id.startsWith(FISH_PREFIX)) return fish(target.id.slice(FISH_PREFIX.length));
  if (target.id.startsWith(GATHER_PREFIX)) return gather(target.id.slice(GATHER_PREFIX.length));
  if (target.id.startsWith(GARDEN_PREFIX)) {
    const [plotId, action] = target.id.slice(GARDEN_PREFIX.length).split(':');
    return gardenAction(plotId, action);
  }
  const it = INTERACTABLES.find((i) => i.id === target.id);
  it?.interact();
  return Boolean(it);
}

/** 친구에게 인사: 서버로 보내고, 내 캐릭터는 바로 상대를 바라본다 (손 흔들기는 서버가 확정해서 모두에게 보여 줌) */
function greet(sessionId: string): boolean {
  const connection = getVillageConnection();
  if (!connection?.sendGreet(sessionId)) {
    useSocialStore.getState().toast('마을 서버와 연결되어 있을 때만 인사할 수 있어요.', 'warn');
    return false;
  }
  localFacing.target = remotePosition(sessionId);
  return true;
}

/** 장식물: 치울 수 있으면 서버에 치우기 요청 (결과는 서버가 확정해서 모두에게), 아니면 누가 놓았는지 보여 줌 */
function handleDecoration(id: string, sourceId: string): boolean {
  const { decorations, userId, role } = useProgressStore.getState();
  const d = decorations.find((x) => x.id === id);
  if (!d) return false;
  const def = getDecoration(d.itemId);
  if (d.placedBy !== userId && role !== 'owner') {
    useUiStore.getState().setMessage({
      sourceId,
      title: `${def?.emoji ?? '🎁'} ${def?.name ?? '장식물'}`,
      text: `${d.placedByName || '누군가'} 님이 놓은 장식물이에요. ${def?.description ?? ''}`,
    });
    return true;
  }
  if (!getVillageConnection()?.removeDecoration(id)) {
    useSocialStore.getState().toast('마을 서버와 연결되어 있을 때만 치울 수 있어요.', 'warn');
    return false;
  }
  return true;
}

// ───────────── 8단계: 주민·활동 ─────────────

function offline(): false {
  useSocialStore.getState().toast('마을 서버와 연결되어 있을 때만 할 수 있어요.', 'warn');
  return false;
}

function talkTo(villagerId: VillagerId): boolean {
  if (useActivityStore.getState().talkPending) return true;
  if (!getVillageConnection()?.talk(villagerId, new Date().getHours())) return offline();
  useActivityStore.getState().startTalk(villagerId);
  localFacing.target = villagerShown.get(villagerId) ?? null;
  return true;
}

function fish(step: string): boolean {
  const connection = getVillageConnection();
  if (!connection) return offline();
  if (step === 'cast') {
    if (!connection.fishCast()) return offline();
    useActivityStore.getState().setFishing('idle');
    localFacing.target = { x: POND.x, z: POND.z };
    playSfx('cast');
    return true;
  }
  if (step === 'reel') return connection.fishReel() || offline();
  // 기다리는 중에 누르면 거둔다 (너무 일찍 당긴 것으로 처리)
  return connection.fishReel() || offline();
}

function gather(spotId: string): boolean {
  if (!getVillageConnection()?.gather(spotId)) return offline();
  const spot = GATHER_SPOTS.find((s) => s.id === spotId);
  if (spot) localFacing.target = { x: spot.x, z: spot.z };
  return true;
}

function gardenAction(plotId: string, action: string): boolean {
  const plot = GARDEN_PLOTS.find((p) => p.id === plotId);
  if (action === 'look') {
    const p = useActivityStore.getState().garden.find((g) => g.plotId === plotId);
    useUiStore.getState().setMessage({
      sourceId: useUiStore.getState().interactTarget?.id ?? plotId,
      title: '🌻 함께 가꾸는 꽃밭',
      text: p?.plantedBy
        ? `${p.plantedByName || '이웃'} 님이 심은 꽃이에요. 물을 주면 1분 뒤에 한 단계 자라요. 누구나 물을 줄 수 있어요!`
        : '아직 아무것도 심지 않은 칸이에요.',
    });
    return true;
  }
  if (action === 'plant' && itemCount(SEED_ITEM) <= 0) {
    useUiStore.getState().setMessage({
      sourceId: useUiStore.getState().interactTarget?.id ?? plotId,
      title: '🌱 빈 칸',
      text: '꽃씨가 있으면 여기에 심을 수 있어요. 꽃밭에서 꽃을 따거나 곰돌에게 말을 걸면 꽃씨를 얻을 수 있어요.',
    });
    return true;
  }
  if (action !== 'plant' && action !== 'water' && action !== 'harvest') return false;
  if (!getVillageConnection()?.garden(plotId, action)) return offline();
  if (plot) localFacing.target = { x: plot.x, z: plot.z };
  playSfx(action === 'plant' ? 'plant' : action === 'water' ? 'water' : 'pickup');
  return true;
}
