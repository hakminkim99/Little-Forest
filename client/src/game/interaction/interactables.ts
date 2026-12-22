import {
  DECOR,
  FOUNTAIN,
  NO_COIN_MESSAGE,
  SILVER_COIN_ITEM,
  DECORATION_REMOVE_RANGE,
  GARDEN_PLOTS,
  GATHER_INFO,
  GATHER_SPOTS,
  GREET_PROMPT_RANGE,
  HOUSE_INTERIORS,
  SHOP_ENTER_MESSAGE,
  SHOP_INTERIOR,
  SHOP_SPACE,
  POND,
  TALK_RANGE,
  VILLAGERS,
  fishingWaterAt,
  bugPositionAt,
  canThrowCoinFrom,
  formatWishWait,
  gatherSpotSpace,
  flowerItemFor,
  getCollectible,
  getDecoration,
  getHouseInterior,
  homeGatePoint,
  houseDoorPoint,
  isAtHomeGate,
  isAtHouseDoor,
  isAtMineEntrance,
  isAtMineExit,
  isMineSpace,
  isOreRockKind,
  MINE_ENTER_MESSAGE,
  mineEntrancePoint,
  ADVENTURE_ENTER_MESSAGE,
  BOSS_ID,
  bossEnterNotice,
  adventureGatePoint,
  isAdventureSpace,
  isAtAdventureExit,
  isAtAdventurePortal,
  isAtCaveExit,
  isAtMinePortal,
  isAtDeepMineExit,
  isDeepMineSpace,
  MINE2_ENTER_MESSAGE,
  isCaveSpace,
  isAtAdventureGate,
  isAtInteriorDoor,
  nearestGardenPlot,
  gardenPlotGrowMs,
  GARDEN_HELP_DAILY_MAX,
  isHomeSpace,
  isHomePlotId,
  isAtBalconyDoor,
  isOnBalcony,
  BALCONY_DECO_Z,
  nearestHomePlot,
  getHomePlot,
  homePlotPoint,
  HOME_ORIGIN,
  plotStage,
  withJosa,
  PETS,
  PET_INTERACT_RANGE,
  gameTimeAt,
  isNearKitchen,
  kitchenPotPoint,
  NOTICE_BOARD,
  BOARD_READ_RANGE,
  HIDE_PAVILION,
  hidePavilionGatePoint,
  isAtHideGate,
  isAtHideExit,
  isHideSeekSpace,
  nearestHideSpot,
  type GardenSeedId,
  type VillagerId,
  petDisplayName,
} from '@little-forest/shared';
import { claimTreasure } from '../../pets/petCareActions';
import { usePetStore } from '../../pets/petStore';
import { reachableTreasure, usePetTreasureStore } from '../../pets/petTreasureStore';
import { cropWords, ownedSeeds, plantChoice, plotActionLabel } from './gardenSeeds';
import { useHomeStore } from '../../net/homeStore';
import { useGuestHomeStore } from '../../net/guestHomeStore';
import { useHomeFarmStore } from '../homeFarm/homeFarmStore';
import { balconyDoorView, homePlotView } from '../homeFarm/homeFarmModel';
import { startLocalMining } from '../world/mine/miningState';
import { useActivityStore, villagerShown } from '../../activity/activityStore';
import { playSfx } from '../../sound/soundscape';
import { useProgressStore } from '../../progress/progressStore';
import type { InteractTarget } from '../../store/uiStore';
import { useUiStore } from '../../store/uiStore';
import { useNetworkStore } from '../../net/networkStore';
import { getVillageConnection } from '../../net/villageConnection';
import { useSocialStore } from '../../social/socialStore';
import { useCavePortalStore } from '../cave/cavePortal';
import { isSpaceTransitioning, runSpaceTransition } from '../space/spaceTransition';
import { FURNITURE_PREFIX, STAND_TARGET, furnitureTarget, parseFurnitureTarget, type TakenSeat } from './furnitureTargets';
import { isFurniturePending, markFurniturePending } from './furniturePending';
import { petPoses } from '../pets/ownerPoses';
import { monsterTargets } from '../monsters/monsterTargets';
import { openKitchen } from '../../cooking/cookingActions';
import { openBoard } from '../../friends/friendsActions';
import { serverNow } from '../environment/gameClock';
import { fishCastLabel, nearestBugTarget } from './fishBugTargets';
import { useBugStore } from '../bugs/bugStore';
import { useHideSeekStore } from '../../hideseek/hideSeekStore';
import { enterHideSeek } from '../../hideseek/hideSeekActions';
import { canGreetInForest, isHideFrozen, spotAction } from '../../hideseek/hideSeekModel';

/** 업데이트 10: 모닥불 부엌 솥 */
const KITCHEN_TARGET = 'kitchen:pot';
/** 업데이트 18: 광장의 마을 게시판 */
const BOARD_TARGET = 'board:village';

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
  // 업데이트 12: 넓어진 바깥 땅
  'sign-pine-hill': '솔숲 언덕 표지판',
  'sign-orchard': '사과 과수원 표지판',
  'sign-stones': '징검다리 표지판',
  'sign-meadow': '들꽃 언덕 표지판',
  lighthouse: '바닷가 등대',
};

/** 표지판 + (업데이트 12) 등대: 다가가서 글을 읽을 수 있다 */
const INTERACTABLES: Interactable[] = DECOR.filter((d) => (d.kind === 'signpost' || d.kind === 'lighthouse') && d.label).map((d) => ({
  id: d.id,
  x: d.x,
  z: d.z,
  // 등대는 몸통이 굵어서(반지름 1.25) 조금 더 멀리서도 읽힌다
  range: d.kind === 'lighthouse' ? 2.6 : 1.9,
  actionLabel: d.kind === 'lighthouse' ? '등대 살펴보기' : '표지판 읽기',
  interact: () =>
    useUiStore.getState().setMessage({ sourceId: d.id, title: SIGN_NAMES[d.id] ?? '표지판', text: d.label ?? '' }),
}));

const PLAYER_PREFIX = 'player:';
const DECORATION_PREFIX = 'decoration:';
const VILLAGER_PREFIX = 'villager:';
const GATHER_PREFIX = 'gather:';
const GARDEN_PREFIX = 'garden:';
const FISH_PREFIX = 'fish:';
/** 업데이트 22-C: 곤충 잡기 ("bug:<곤충 id>") */
const BUG_PREFIX = 'bug:';
/** 업데이트 1: 광장 분수에 은색 동전 던지기 ("wish:<가진 개수>" — 개수가 바뀌면 버튼 글자도 바뀐다) */
const WISH_PREFIX = 'wish:';
/** 업데이트 24-C: 분수 쿨타임 중 버튼 (wish:wait:0:42) */
const WISH_WAIT = 'wait:';
/** 집 현관문: "door:enter:<건물 id>" (마을에서) / "door:home" (개인 집 입구) / "door:exit" (집 안에서)
 *  광산(업데이트 3-A): "door:mine" (마을의 광산 입구) / "door:mine-exit" (동굴 안 출구) */
const DOOR_PREFIX = 'door:';
/** 업데이트 6-1C: 반려동물 쓰다듬기 ("pet:<주인 sessionId>") */
const PET_PREFIX = 'pet:';
const TREASURE_PREFIX = 'treasure:';
/** 업데이트 20-A: 집 발코니 — "balcony:build" (유리문, 주인만) / "balcony:plot:<칸 id>:<할 일>:<단계>" (밭 칸) */
const BALCONY_PREFIX = 'balcony:';
/** 업데이트 20-C: 숨바꼭질 숲 안 — "hide:hide:<자리 id>" / "hide:unhide" / "hide:search:<자리 id>" */
const HIDE_PREFIX = 'hide:';
/** 문은 같은 거리의 표지판·장식물보다 먼저 */
const DOOR_PRIORITY = 1.0;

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

/**
 * 업데이트 18: 선물할 수 있을 만큼 가까운 친구들 (같은 공간, 연결된 친구, 화면에 그려진 위치 기준 — 가까운 순).
 * 실제로 건넬 수 있는지는 서버가 자기가 아는 위치로 다시 확인한다.
 */
export function nearbyFriends(range: number): { sessionId: string; name: string; dist: number }[] {
  const { status, players, selfSpace } = useNetworkStore.getState();
  if (status !== 'connected') return [];
  const out: { sessionId: string; name: string; dist: number }[] = [];
  for (const p of players) {
    if (p.isSelf || !p.connected || p.space !== selfSpace) continue;
    const pos = remotePosition(p.sessionId);
    if (!pos) continue;
    const dist = Math.hypot(localPose.x - pos.x, localPose.z - pos.z);
    if (dist <= range) out.push({ sessionId: p.sessionId, name: p.name, dist });
  }
  return out.sort((a, b) => a.dist - b.dist);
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

/** 텃밭 칸에 지금 할 수 있는 일 (업데이트 8-4: 씨앗·작물별 문구) */
function gardenTarget(plotId: string): InteractTarget {
  const { garden, clockOffset } = useActivityStore.getState();
  const plot = garden.find((p) => p.plotId === plotId);
  const no = Number(plotId.split('-')[1]) + 1;
  if (!plot?.plantedBy) {
    const seeds = ownedSeeds(useProgressStore.getState().progress?.inventory ?? []);
    const choice = plantChoice(seeds);
    const key = seeds.map((s) => `${s.seedId}${s.count}`).join('+') || 'none';
    const label =
      choice.kind === 'none'
        ? `${no}번 칸 살펴보기`
        : choice.kind === 'direct'
          ? `${no}번 칸에 ${withJosa(choice.seed.name, '을/를')} 심기 (🌱 ${choice.seed.count})`
          : `${no}번 칸에 씨앗 심기 (고르기)`;
    return { id: `${GARDEN_PREFIX}${plotId}:plant:${key}`, actionLabel: label };
  }
  const stage = plotStage(plot, Date.now() - clockOffset, gardenPlotGrowMs(plot));
  const mine = plot.plantedBy === useProgressStore.getState().userId;
  const who = mine ? '내' : `${plot.plantedByName || '이웃'}의`;
  const label = plotActionLabel(plot.flowerId, stage, who, mine);
  switch (stage) {
    case 'seed':
    case 'sprout':
      return { id: `${GARDEN_PREFIX}${plotId}:water:${stage}`, actionLabel: label };
    case 'growingSprout':
    case 'growingBloom':
      return { id: `${GARDEN_PREFIX}${plotId}:look:${stage}`, actionLabel: label };
    case 'bloom':
      return mine ? { id: `${GARDEN_PREFIX}${plotId}:harvest`, actionLabel: label } : { id: `${GARDEN_PREFIX}${plotId}:look:bloom`, actionLabel: label };
  }
}

/** 업데이트 20-A: 유리문 앞(주인만 공사)·발코니 밭 칸 (손님은 버튼 없이 구경만) */
function balconyTarget(interior: { id: string; balcony?: boolean }, x: number, z: number): InteractTarget | null {
  if (!isHomeSpace(interior.id)) return null;
  const owner = useHomeStore.getState().interior?.id === interior.id;
  if (!interior.balcony) {
    const door = balconyDoorView(false, owner);
    if (door.kind === 'closed-owner' && isAtBalconyDoor(HOME_ORIGIN, x, z)) return { id: `${BALCONY_PREFIX}build`, actionLabel: door.label };
    return null;
  }
  const farm = useHomeFarmStore.getState();
  if (farm.space !== interior.id) return null;
  // 업데이트 21-A: 뒤 난간 앞에서는 (주인만) 🎨 발코니 꾸미기
  if (owner && z <= HOME_ORIGIN.z + BALCONY_DECO_Z && isOnBalcony(HOME_ORIGIN, x, z)) return { id: `${BALCONY_PREFIX}deco`, actionLabel: '🎨 발코니 꾸미기' };
  const def = nearestHomePlot(x, z, undefined, undefined, farm.plotCount);
  if (!def) return null;
  const plot = farm.plots.find((p) => p.plotId === def.id) ?? null;
  const seeds = ownedSeeds(useProgressStore.getState().progress?.inventory ?? []);
  const ownerName = useGuestHomeStore.getState().ownerName || '이웃';
  const hasFertilizer = (useProgressStore.getState().progress?.inventory.find((i) => i.itemId === 'fertilizer')?.quantity ?? 0) > 0;
  const view = homePlotView(plot, Date.now() - farm.clockOffset, owner, ownerName, seeds.length > 0, hasFertilizer, farm.help);
  // 손님은 (주인이 허용한 물 주기 말고는) 버튼 없이 이름표("○○네 밭 · 자라는 중")만 — 누르면 구경 안내
  if (!owner && view.action === 'help') return { id: `${BALCONY_PREFIX}plot:${def.id}:help:g${plot ? plot.waterCount : 'e'}`, actionLabel: view.label };
  if (!owner) return { id: `${BALCONY_PREFIX}plot:${def.id}:look:g${plot ? plot.waterCount : 'e'}`, actionLabel: view.tag };
  // 남은 시간은 단계가 바뀔 때만 id 가 바뀌게 (매 프레임 새 버튼으로 보이지 않게) 분 단위로 둔다
  const key = plot ? `${plot.waterCount}:${Math.floor((Date.now() - farm.clockOffset - plot.wateredAt) / 60000)}${plot.fertilized ? 'f' : ''}` : 'e';
  return { id: `${BALCONY_PREFIX}plot:${def.id}:${view.action}:${key}`, actionLabel: view.label || view.tag };
}

/** (x, z)에서 손이 닿는 가장 가까운 대상 */
export function findInteractable(x: number, z: number): InteractTarget | null {
  // 낚시 중이면 낚시가 먼저
  const phase = fishingPhase();
  if (phase === 'bite') return { id: `${FISH_PREFIX}reel`, actionLabel: '지금 당기기!' };
  if (phase === 'waiting') return { id: `${FISH_PREFIX}wait`, actionLabel: '기다리는 중… (누르면 거두기)' };

  // 집 안: 현관문으로 나가기 + 가구에 앉기·눕기(업데이트 4단계) + 같은 집에 있는 친구에게 인사하기
  const net = useNetworkStore.getState();
  // 광산(업데이트 3-A): 출구로 나가기 + 같은 광산 안 친구에게 인사하기
  if (isMineSpace(net.selfSpace)) {
    if (isAtMineExit(x, z)) return { id: `${DOOR_PREFIX}mine-exit`, actionLabel: '마을로 나가기', keyboardLabel: 'E 키를 눌러 마을로 나가기' };
    // 업데이트 24-B: 가장 깊은 곳 포탈 → 깊은 광산 (몬스터가 없어서 확인창 없이)
    if (isAtMinePortal(x, z)) return { id: `${DOOR_PREFIX}deep-mine`, actionLabel: '💎 깊은 광산으로', keyboardLabel: 'E 키를 눌러 깊은 광산으로' };
    // 3-B: 손이 닿는 광석 바위 (친구가 바위보다 확실히 가까우면 인사)
    const rock = net.status === 'connected' ? nearestSpaceSpot(net.selfSpace, x, z) : null;
    const friend = nearestFriend(x, z, net.selfSpace, rock ? rock.dist : Infinity);
    return friend?.target ?? rock?.target ?? nearestPet(x, z, net.selfSpace);
  }
  // 깊은 광산(업데이트 24-B): 출구 포탈로 1층에 돌아가기 + 광석 바위 + 같은 곳 친구에게 인사하기
  if (isDeepMineSpace(net.selfSpace)) {
    if (isAtDeepMineExit(x, z)) return { id: `${DOOR_PREFIX}deep-mine-exit`, actionLabel: '광산으로 돌아가기', keyboardLabel: 'E 키를 눌러 광산으로 돌아가기' };
    const rock = net.status === 'connected' ? nearestSpaceSpot(net.selfSpace, x, z) : null;
    const friend = nearestFriend(x, z, net.selfSpace, rock ? rock.dist : Infinity);
    return friend?.target ?? rock?.target ?? nearestPet(x, z, net.selfSpace);
  }
  // 모험의 숲(업데이트 8-3A): 출구로 나가기 + 같은 숲 안 친구에게 인사하기 (싸우기는 3-B)
  if (isAdventureSpace(net.selfSpace)) {
    if (isAtAdventureExit(x, z)) return { id: `${DOOR_PREFIX}adventure-exit`, actionLabel: '마을로 나가기', keyboardLabel: 'E 키를 눌러 마을로 나가기' };
    // 업데이트 23-C: 깊은 숲 포탈 → 확인창 → 수정 동굴
    if (isAtAdventurePortal(x, z)) return { id: `${DOOR_PREFIX}cave`, actionLabel: '🔮 수정 동굴로', keyboardLabel: 'E 키를 눌러 수정 동굴로' };
    const friend = nearestFriend(x, z, net.selfSpace, Infinity);
    return friend?.target ?? nearestPet(x, z, net.selfSpace);
  }
  // 수정 동굴(업데이트 23-C): 출구 포탈로 숲에 나가기 + 같은 동굴 안 친구에게 인사하기
  if (isCaveSpace(net.selfSpace)) {
    if (isAtCaveExit(x, z)) return { id: `${DOOR_PREFIX}cave-exit`, actionLabel: '숲으로 나가기', keyboardLabel: 'E 키를 눌러 숲으로 나가기' };
    const friend = nearestFriend(x, z, net.selfSpace, Infinity);
    return friend?.target ?? nearestPet(x, z, net.selfSpace);
  }
  // 숨바꼭질 숲(업데이트 20-C): 숨는 자리 앞 행동 · 출구 · 대기·결과 때만 친구 인사
  if (isHideSeekSpace(net.selfSpace)) {
    const hs = useHideSeekStore.getState().state;
    const nearSpot = nearestHideSpot(x, z);
    const act = spotAction(hs, !!nearSpot);
    if (act) {
      const id = act.kind === 'unhide' ? `${HIDE_PREFIX}unhide` : `${HIDE_PREFIX}${act.kind}:${nearSpot!.id}`;
      return { id, actionLabel: act.label, keyboardLabel: act.keyboardLabel };
    }
    // 숨어 있거나 세는 중인 술래는 움직일 수 없으니 다른 건 없다
    if (isHideFrozen(hs)) return null;
    if (isAtHideExit(x, z)) return { id: `${DOOR_PREFIX}hide-exit`, actionLabel: '마을로 나가기', keyboardLabel: 'E 키를 눌러 마을로 나가기' };
    return canGreetInForest(hs) ? nearestFriend(x, z, net.selfSpace, Infinity)?.target ?? null : null;
  }
  const interior = getHouseInterior(net.selfSpace);
  if (interior) {
    // 앉거나 누워 있으면 "일어나기"만 (문·다른 가구·인사보다 먼저)
    if (net.players.find((p) => p.isSelf)?.furnitureAction) return STAND_TARGET;
    // 캐릭터끼리는 겹칠 수 있어서 친구가 문보다 가까울 수 있다 → 문 범위 안이면 문이 먼저
    if (isAtInteriorDoor(interior, x, z)) return { id: `${DOOR_PREFIX}exit`, actionLabel: '마을로 나가기', keyboardLabel: 'E 키를 눌러 마을로 나가기' };
    // 업데이트 25-C: 이 공간에 사는 주민 (포근이네 상점의 포근이) — 말을 걸 수 있는 거리면 가장 먼저
    const resident = nearestVillagerIn(interior.id, x, z, Infinity);
    if (resident) return resident.target;
    const taken: TakenSeat[] = net.players.filter((p) => !p.isSelf && p.space === interior.id && p.furnitureAction);
    const connected = net.status === 'connected';
    const seat = connected ? furnitureTarget(interior.id, x, z, taken) : null;
    // 업데이트 1: 이 집 바닥의 은색 동전 (누가 주워 사라진 동전은 빼고)
    const coin = connected ? nearestSpaceSpot(interior.id, x, z) : null;
    // 친구가 가구·동전보다 확실히 가까우면 인사, 아니면 더 가까운 쪽 (같으면 동전)
    const friend = nearestFriend(x, z, interior.id, Math.min(seat ? seat.dist : Infinity, coin ? coin.dist : Infinity));
    if (friend) return friend.target;
    // 업데이트 20-A: 내 집(또는 놀러 간 집)의 유리문·발코니 밭
    const balcony = connected ? balconyTarget(interior, x, z) : null;
    if (balcony) return balcony;
    if (coin && (!seat || coin.dist <= seat.dist)) return coin.target;
    return seat?.target ?? nearestPet(x, z, interior.id);
  }

  // 마을: 광장 벤치에 앉아 있으면 "일어나기"만
  if (net.players.find((p) => p.isSelf)?.furnitureAction) return STAND_TARGET;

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
    // 꽃·열매 (누가 따서 사라진 곳은 다시 나타날 때까지 제외 — 마을 공유)
    const { gatherDepleted } = useActivityStore.getState();
    for (const spot of GATHER_SPOTS) {
      if (spot.space || Math.abs(spot.x - x) > 3 || Math.abs(spot.z - z) > 3) continue;
      const d = Math.hypot(x - spot.x, z - spot.z);
      if (d > spot.reach || d >= bestDist || gatherDepleted.has(spot.id)) continue;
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

    // 업데이트 22-C: 돌아다니는 곤충 (지금 위치 = 서버와 같은 계산). 손이 닿으면 "🫙 노랑나비 잡기"
    const bugTarget = nearestBugTarget(x, z, serverNow());
    if (bugTarget && bugTarget.distance < bestDist) {
      best = { id: BUG_PREFIX + bugTarget.id, actionLabel: bugTarget.label };
      bestDist = bugTarget.distance;
    }

    // 물가(연못·강·바다): 낚싯대 던지기 (다른 게 더 가까우면 그것 먼저)
    const water = fishingWaterAt(x, z);
    if (!best && water) best = { id: `${FISH_PREFIX}cast`, actionLabel: fishCastLabel(water) };

    // 업데이트 1: 광장 분수 둘레 → 은색 동전 던지기 (벤치·주민·친구가 아주 가까우면 그쪽이 먼저)
    if (canThrowCoinFrom(x, z) && WISH_PRIORITY_DIST < bestDist) {
      const coins = itemCount(SILVER_COIN_ITEM);
      // 업데이트 24-C: 1분 쿨타임 중이면 남은 시간 (id 가 초마다 바뀌어 글자가 새로 그려진다)
      const wait = useActivityStore.getState().wishReadyAt - Date.now();
      best =
        wait > 0
          ? { id: `${WISH_PREFIX}${WISH_WAIT}${formatWishWait(wait)}`, actionLabel: `🪙 ${formatWishWait(wait)} 기다리는 중…` }
          : { id: `${WISH_PREFIX}${coins}`, actionLabel: `은색 동전 던지기 🪙 (${coins}개)` };
      bestDist = WISH_PRIORITY_DIST;
    }

    // 업데이트 10: 모닥불 부엌 솥 앞 → 요리하기
    if (isNearKitchen(x, z)) {
      const p = kitchenPotPoint();
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < bestDist) {
        best = { id: KITCHEN_TARGET, actionLabel: '요리하기 🍳' };
        bestDist = d;
      }
    }

    // 업데이트 18: 마을 게시판 앞 → 쪽지 보기
    {
      const d = Math.hypot(x - NOTICE_BOARD.x, z - NOTICE_BOARD.z);
      if (d <= BOARD_READ_RANGE && d < bestDist) {
        best = { id: BOARD_TARGET, actionLabel: '📌 게시판 보기' };
        bestDist = d;
      }
    }

    // 주민 (가장 우선 — 말을 걸 수 있는 거리면)
    const villager = nearestVillagerIn('', x, z, bestDist);
    if (villager) {
      best = villager.target;
      bestDist = villager.dist;
    }

    // 광장 벤치 (다른 사람이 앉은 자리는 빼고)
    const taken: TakenSeat[] = net.players.filter((p) => !p.isSelf && p.space === '' && p.furnitureAction);
    const seat = furnitureTarget('', x, z, taken);
    if (seat && seat.dist < bestDist) {
      best = seat.target;
      bestDist = seat.dist;
    }
  }

  // 가까이 있는 친구 (마을에 있는 친구만)
  const friend = nearestFriend(x, z, '', bestDist);
  if (friend) {
    best = friend.target;
    bestDist = friend.dist;
  }

  // 집 현관문: 캐릭터끼리는 겹칠 수 있어서 친구가 문보다 가까울 수 있다 → 친구 인사보다 항상 먼저
  if (online) {
    for (const h of HOUSE_INTERIORS) {
      if (!isAtHouseDoor(h.building, x, z)) continue;
      const door = houseDoorPoint(h.building);
      const d = Math.hypot(x - door.x, z - door.z) - DOOR_PRIORITY;
      if (d < bestDist || best?.id.startsWith(PLAYER_PREFIX)) {
        best = { id: `${DOOR_PREFIX}enter:${h.id}`, actionLabel: '집에 들어가기', keyboardLabel: 'E 키를 눌러 집에 들어가기' };
        bestDist = d;
      }
    }
    // 업데이트 25-C: 작은 상점 문 → 포근이네 상점 (집 문과 같은 방식, 서버는 집 드나들기와 같은 확인)
    if (isAtHouseDoor(SHOP_INTERIOR.building, x, z)) {
      const door = houseDoorPoint(SHOP_INTERIOR.building);
      const d = Math.hypot(x - door.x, z - door.z) - DOOR_PRIORITY;
      if (d < bestDist || best?.id.startsWith(PLAYER_PREFIX)) {
        best = { id: `${DOOR_PREFIX}enter:${SHOP_SPACE}`, actionLabel: '🛒 상점에 들어가기', keyboardLabel: 'E 키를 눌러 상점에 들어가기' };
        bestDist = d;
      }
    }
    // 개인 집 입구 (개인 집 시스템 3단계): 누구에게나 보이지만 들어가면 "내 집"으로 (어느 집인지는 서버가 정한다)
    if (isAtHomeGate(x, z)) {
      const gate = homeGatePoint();
      const d = Math.hypot(x - gate.x, z - gate.z) - DOOR_PRIORITY;
      if (d < bestDist || best?.id.startsWith(PLAYER_PREFIX)) {
        best = { id: `${DOOR_PREFIX}home`, actionLabel: '🏠 내 집에 들어가기', keyboardLabel: 'E 키를 눌러 내 집에 들어가기' };
        bestDist = d;
      }
    }
    // 모험의 숲 입구 (업데이트 8-3A): 친구 인사보다 먼저
    if (isAtAdventureGate(x, z)) {
      const gate = adventureGatePoint();
      const d = Math.hypot(x - gate.x, z - gate.z) - DOOR_PRIORITY;
      if (d < bestDist || best?.id.startsWith(PLAYER_PREFIX)) {
        best = { id: `${DOOR_PREFIX}adventure`, actionLabel: '⚔️ 모험의 숲에 들어가기', keyboardLabel: 'E 키를 눌러 모험의 숲에 들어가기' };
        bestDist = d;
      }
    }
    // 숨바꼭질 정자 (업데이트 20-C): 친구 인사보다 먼저
    if (isAtHideGate(x, z)) {
      const gate = hidePavilionGatePoint();
      const d = Math.hypot(x - gate.x, z - gate.z) - DOOR_PRIORITY;
      if (d < bestDist || best?.id.startsWith(PLAYER_PREFIX)) {
        best = { id: `${DOOR_PREFIX}hide`, actionLabel: `${HIDE_PAVILION.label}에 놀러 들어가기`, keyboardLabel: 'E 키를 눌러 숨바꼭질 숲에 들어가기' };
        bestDist = d;
      }
    }
    // 광산 입구 (업데이트 3-A): 친구 인사보다 먼저
    if (isAtMineEntrance(x, z)) {
      const hole = mineEntrancePoint();
      const d = Math.hypot(x - hole.x, z - hole.z) - DOOR_PRIORITY;
      if (d < bestDist || best?.id.startsWith(PLAYER_PREFIX)) {
        best = { id: `${DOOR_PREFIX}mine`, actionLabel: '⛏️ 광산에 들어가기', keyboardLabel: 'E 키를 눌러 광산에 들어가기' };
        bestDist = d;
      }
    }
  }
  // 업데이트 6-1C: 반려동물은 다른 대상이 하나도 없을 때만 (내 반려동물은 늘 곁에 있어서 "가장 가까운 것" 이면
  // 낚시·분수·문·벤치·주민 대화를 계속 가로막는다)
  return best ?? nearestPet(x, z, '');
}

/**
 * 업데이트 6-1C: 손이 닿는 가장 가까운 반려동물 (같은 공간, 화면에 그려진 위치 기준). 다른 대상이 없을 때만 쓴다.
 * 쓰다듬어도 되는지(거리·쿨다운)는 서버가 다시 확인한다.
 */
export function nearestPet(x: number, z: number, space: string): InteractTarget | null {
  const { status, players } = useNetworkStore.getState();
  if (status !== 'connected') return null;
  // 업데이트 19-B: 내 반려동물이 찾은 보물이 손에 닿으면 쓰다듬기보다 먼저 (다른 대상이 없을 때만 여기까지 온다)
  const treasure = space === '' ? reachableTreasure(usePetTreasureStore.getState().spot, x, z, Date.now()) : null;
  if (treasure) {
    const mine = usePetStore.getState();
    const pet = mine.pets.find((p) => p.kind === mine.activePet);
    const name = pet ? petDisplayName(pet.kind, pet.nickname) : '반려동물';
    return { id: TREASURE_PREFIX + treasure.spotId, actionLabel: `✨ ${withJosa(name, '이/가')} 찾은 것 확인하기` };
  }
  let found: InteractTarget | null = null;
  let best = PET_INTERACT_RANGE;
  for (const p of players) {
    if (!p.pet || p.space !== space) continue;
    const pos = petPoses.get(p.sessionId);
    if (!pos) continue;
    const d = Math.hypot(x - pos.x, z - pos.z);
    if (d > best) continue;
    const def = PETS[p.pet];
    const whose = p.isSelf ? '' : `${p.name}의 `;
    found = { id: PET_PREFIX + p.sessionId, actionLabel: `${whose}${def.emoji} ${def.name} 쓰다듬기` };
    best = d;
  }
  return found;
}

/** 분수 버튼의 우선순위 거리: 분수 둘레 어디에 서 있어도 같다 (이보다 가까운 벤치·주민·친구가 먼저) */
const WISH_PRIORITY_DIST = 0.9;

/** 이 공간(집·광산) 안에서 손이 닿는 가장 가까운 채집 장소 — 집 안 은색 동전(업데이트 1), 광산 광석 바위(3-B) */
function nearestSpaceSpot(space: string, x: number, z: number): { target: InteractTarget; dist: number } | null {
  const { gatherDepleted } = useActivityStore.getState();
  let found: { target: InteractTarget; dist: number } | null = null;
  for (const spot of GATHER_SPOTS) {
    if (gatherSpotSpace(spot) !== space || gatherDepleted.has(spot.id)) continue;
    const d = Math.hypot(x - spot.x, z - spot.z);
    if (d > spot.reach || (found && d >= found.dist)) continue;
    found = { target: { id: GATHER_PREFIX + spot.id, actionLabel: GATHER_INFO[spot.kind].label }, dist: d };
  }
  return found;
}

/** 업데이트 25-C: 이 공간(마을 '')에 사는 주민 중 말을 걸 수 있는 가장 가까운 주민 (주민은 다른 것보다 0.8 먼저) */
function nearestVillagerIn(space: string, x: number, z: number, bestDist: number): { target: InteractTarget; dist: number } | null {
  let found: { target: InteractTarget; dist: number } | null = null;
  for (const v of VILLAGERS) {
    if ((v.space ?? '') !== space) continue;
    const pos = villagerShown.get(v.id);
    if (!pos) continue;
    const d = Math.hypot(x - pos.x, z - pos.z);
    if (d <= TALK_RANGE && d - 0.8 < (found ? found.dist : bestDist)) {
      found = { target: { id: VILLAGER_PREFIX + v.id, actionLabel: `${v.emoji} ${withJosa(v.name, '와/과')} 이야기하기` }, dist: d - 0.8 };
    }
  }
  return found;
}

/** 같은 공간(space)에 있는 가장 가까운 친구 — 인사 대상 (연결이 잠깐 끊긴 친구는 제외) */
function nearestFriend(x: number, z: number, space: string, bestDist: number): { target: InteractTarget; dist: number } | null {
  const { status, players } = useNetworkStore.getState();
  if (status !== 'connected') return null;
  let found: { target: InteractTarget; dist: number } | null = null;
  for (const p of players) {
    if (p.isSelf || !p.connected || p.space !== space) continue;
    const pos = remotePosition(p.sessionId);
    if (!pos) continue;
    const d = Math.hypot(x - pos.x, z - pos.z);
    // 친구가 표지판보다 조금 더 우선 (같은 거리면 인사)
    if (d <= GREET_PROMPT_RANGE && d - 0.3 < bestDist) {
      found = { target: { id: PLAYER_PREFIX + p.sessionId, actionLabel: `${p.name}에게 인사하기` }, dist: d - 0.3 };
      bestDist = d - 0.3;
    }
  }
  return found;
}

/** 지금 대상과 상호작용 (E 키 또는 버튼) */
export function interactWithCurrentTarget(): boolean {
  // 집에 들어가거나 나오는 화면 전환 중에는 아무것도 하지 않는다
  if (isSpaceTransitioning()) return false;
  const target = useUiStore.getState().interactTarget;
  if (!target) return false;
  if (target.id.startsWith(DOOR_PREFIX)) return openDoor(target.id.slice(DOOR_PREFIX.length));
  if (target.id.startsWith(HIDE_PREFIX)) return hideSeekAction(target.id.slice(HIDE_PREFIX.length));
  if (target.id.startsWith(FURNITURE_PREFIX)) return useFurniture(target.id);
  if (target.id.startsWith(PLAYER_PREFIX)) return greet(target.id.slice(PLAYER_PREFIX.length));
  if (target.id.startsWith(TREASURE_PREFIX)) return claimTreasure(target.id.slice(TREASURE_PREFIX.length));
  if (target.id.startsWith(PET_PREFIX)) return petPet(target.id.slice(PET_PREFIX.length));
  if (target.id.startsWith(DECORATION_PREFIX)) return handleDecoration(target.id.slice(DECORATION_PREFIX.length), target.id);
  if (target.id.startsWith(VILLAGER_PREFIX)) return talkTo(target.id.slice(VILLAGER_PREFIX.length) as VillagerId);
  if (target.id.startsWith(FISH_PREFIX)) return fish(target.id.slice(FISH_PREFIX.length));
  if (target.id.startsWith(GATHER_PREFIX)) return gather(target.id.slice(GATHER_PREFIX.length));
  if (target.id.startsWith(BUG_PREFIX)) return catchBug(target.id.slice(BUG_PREFIX.length));
  if (target.id.startsWith(WISH_PREFIX)) return throwCoin(target.id);
  if (target.id === KITCHEN_TARGET) return openKitchen();
  if (target.id === BOARD_TARGET) return openBoard();
  if (target.id.startsWith(BALCONY_PREFIX)) return balconyAction(target.id.slice(BALCONY_PREFIX.length));
  if (target.id.startsWith(GARDEN_PREFIX)) {
    const [plotId, action] = target.id.slice(GARDEN_PREFIX.length).split(':');
    return gardenAction(plotId, action);
  }
  const it = INTERACTABLES.find((i) => i.id === target.id);
  it?.interact();
  return Boolean(it);
}

/** 현관문: 화면을 어둡게 한 뒤 서버에 입장·퇴장 요청 (문 앞인지·어떤 집인지는 서버가 다시 확인) */
function openDoor(what: string): boolean {
  const connection = getVillageConnection();
  if (!connection) {
    useSocialStore.getState().toast('마을 서버와 연결되어 있을 때만 드나들 수 있어요.', 'warn');
    return false;
  }
  if (what === 'exit') {
    void runSpaceTransition(() => connection.exitHouse());
    return true;
  }
  if (what === 'mine') {
    // 3-C: 들어가면(서버 승인 + 공간이 바뀐 뒤) 나에게만 안내
    void runSpaceTransition(() => connection.enterMine()).then((ok) => {
      if (ok) useSocialStore.getState().toast(MINE_ENTER_MESSAGE);
    });
    return true;
  }
  if (what === 'mine-exit') {
    void runSpaceTransition(() => connection.exitMine());
    return true;
  }
  // 업데이트 24-B: 깊은 광산 (포탈 소리 + 들어가면 나에게만 안내)
  if (what === 'deep-mine') {
    playSfx('portal');
    void runSpaceTransition(() => connection.enterDeepMine()).then((ok) => {
      if (ok) useSocialStore.getState().toast(MINE2_ENTER_MESSAGE);
    });
    return true;
  }
  if (what === 'deep-mine-exit') {
    playSfx('portal');
    void runSpaceTransition(() => connection.exitDeepMine());
    return true;
  }
  // 업데이트 8-3A: 모험의 숲 (들어가면 나에게만 안내)
  if (what === 'adventure') {
    void runSpaceTransition(() => connection.enterAdventure()).then((ok) => {
      if (!ok) return;
      useSocialStore.getState().toast(ADVENTURE_ENTER_MESSAGE);
      // 업데이트 17: 오늘 보스가 깨어 있는지 (서버가 보낸 몬스터 상태로)
      const boss = monsterTargets.get(BOSS_ID);
      if (boss) useSocialStore.getState().toast(bossEnterNotice(boss.state !== 'dead'));
    });
    return true;
  }
  // 업데이트 20-C: 숨바꼭질 숲 (들어가면 나에게만 안내)
  if (what === 'hide') return enterHideSeek();
  if (what === 'hide-exit') {
    void runSpaceTransition(() => connection.hideLeave());
    return true;
  }
  if (what === 'adventure-exit') {
    void runSpaceTransition(() => connection.exitAdventure());
    return true;
  }
  // 업데이트 23-C: 숲 포탈은 확인창부터 (들어가기는 확인창이 보낸다)
  if (what === 'cave') {
    useCavePortalStore.getState().setOpen(true);
    return true;
  }
  if (what === 'cave-exit') {
    playSfx('portal');
    void runSpaceTransition(() => connection.exitCave());
    return true;
  }
  if (what === 'home') {
    void runSpaceTransition(() => connection.enterHome());
    return true;
  }
  if (what.startsWith('enter:')) {
    const buildingId = what.slice('enter:'.length);
    // 업데이트 25-C: 상점이면 들어간 뒤 나에게만 안내
    void runSpaceTransition(() => connection.enterHouse(buildingId)).then((ok) => {
      if (ok && buildingId === SHOP_SPACE) useSocialStore.getState().toast(SHOP_ENTER_MESSAGE);
    });
    return true;
  }
  return false;
}

/** 숨는 자리 앞 행동 (의도만 보낸다 — 거리·단계·결과는 서버가 정한다) */
function hideSeekAction(what: string): boolean {
  const connection = getVillageConnection();
  if (!connection) return false;
  if (what === 'unhide') return connection.hideUnhide();
  const [kind, spotId] = what.split(':');
  if (!spotId) return false;
  if (kind === 'hide') return connection.hideHide(spotId);
  if (kind === 'search') return connection.hideSearch(spotId);
  return false;
}

/** 가구: 앉기·눕기·일어나기 요청 (위치·방향·자리 예약은 서버가 정하고, 결과는 상태 동기화로 모두에게 보인다) */
function useFurniture(id: string): boolean {
  const action = parseFurnitureTarget(id);
  if (!action) return false;
  if (action.kind === 'busy') {
    useSocialStore.getState().toast('이미 사용 중이에요. 다른 자리를 찾아보세요.', 'info');
    return true;
  }
  // 답을 기다리는 중에 또 누르면 무시 (같은 요청이 여러 번 가지 않게)
  if (isFurniturePending()) return true;
  const connection = getVillageConnection();
  const sent = action.kind === 'stand' ? connection?.leaveFurniture() : connection?.useFurniture(action.furnitureId, action.spot);
  if (!sent) return offline();
  markFurniturePending();
  return true;
}

/** 업데이트 6-1C: 반려동물 쓰다듬기 — 서버로 보내고 내 캐릭터는 반려동물 쪽으로 돌아선다 (반응은 서버가 모두에게) */
function petPet(ownerSessionId: string): boolean {
  if (!getVillageConnection()?.petInteract(ownerSessionId)) {
    useSocialStore.getState().toast('마을 서버와 연결되어 있을 때만 쓰다듬을 수 있어요.', 'warn');
    return false;
  }
  const pos = petPoses.get(ownerSessionId);
  if (pos) localFacing.target = { x: pos.x, z: pos.z };
  return true;
}

/** 업데이트 26-0: 내 반려동물 쓰다듬기 (휴대폰의 반려동물 단추에서). 거리·쿨다운은 서버가 확인한다 */
export function strokeMyPet(): boolean {
  const self = useNetworkStore.getState().selfSessionId;
  return self ? petPet(self) : false;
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
  // 업데이트 10: 아침·저녁 인사는 숲의 시계로
  if (!getVillageConnection()?.talk(villagerId, Math.floor(gameTimeAt(serverNow()).hour) % 24)) return offline();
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

/** 업데이트 22-C: 곤충 잡기 — 의도(곤충 id)만 보낸다. 1초 동안 멈춰 있어야 하고, 결과는 서버가 정한다 */
function catchBug(bugId: string): boolean {
  if (!getVillageConnection()?.catchBug(bugId)) return offline();
  const bug = useBugStore.getState().bugs.find((b) => b.id === bugId);
  const pose = bug ? bugPositionAt(bug, serverNow()) : null;
  if (pose) localFacing.target = { x: pose.x, z: pose.z };
  return true;
}

function gather(spotId: string): boolean {
  if (!getVillageConnection()?.gather(spotId)) return offline();
  const spot = GATHER_SPOTS.find((s) => s.id === spotId);
  if (spot) localFacing.target = { x: spot.x, z: spot.z };
  // 3-B: 광석 바위는 금이 가는 표시를 그리려고 어느 바위를 언제부터 캐는지 기억한다 (성공 여부는 서버가 정한다)
  if (spot && isOreRockKind(spot.kind)) startLocalMining(spot.id);
  return true;
}

/** 분수에 은색 동전 던지기 (업데이트 1). 동전이 없으면 안내만 — 실제 개수·거리는 서버가 다시 확인한다 */
function throwCoin(sourceId: string): boolean {
  const wait = useActivityStore.getState().wishReadyAt - Date.now();
  if (wait > 0) {
    useUiStore.getState().setMessage({ sourceId, title: '⛲ 광장 분수', text: `동전이 가라앉을 때까지 기다려 주세요. (${formatWishWait(wait)} 남음)` });
    return true;
  }
  if (itemCount(SILVER_COIN_ITEM) <= 0) {
    useUiStore.getState().setMessage({ sourceId, title: '⛲ 광장 분수', text: NO_COIN_MESSAGE });
    return true;
  }
  if (!getVillageConnection()?.throwCoin()) return offline();
  localFacing.target = { x: FOUNTAIN.x, z: FOUNTAIN.z };
  return true;
}

function gardenAction(plotId: string, action: string): boolean {
  if (action === 'look') {
    const p = useActivityStore.getState().garden.find((g) => g.plotId === plotId);
    const w = p ? cropWords(p.flowerId) : null;
    const what = w ? (w.tree ? `${w.crop} 나무` : w.look === 'flower' ? '꽃' : w.crop) : '';
    const wait = p?.inSeason ? '30초' : '1분';
    useUiStore.getState().setMessage({
      sourceId: useUiStore.getState().interactTarget?.id ?? plotId,
      title: '🌻 함께 가꾸는 텃밭',
      text: p?.plantedBy
        ? `${p.plantedByName || '이웃'} 님이 심은 ${what}예요.${p.inSeason ? ' 🌸 제철에 심어서 빨리 자라요.' : ''} 물을 주면 ${wait} 뒤에 한 단계 자라요. 누구나 물을 줄 수 있고, 이웃의 칸에 물을 주면 도토리를 조금 받아요 (하루 ${GARDEN_HELP_DAILY_MAX}번)!`
        : '아직 아무것도 심지 않은 칸이에요.',
    });
    return true;
  }
  if (action === 'plant') {
    // 업데이트 8-4: 씨앗이 한 종류면 바로, 여러 종류면 고르는 창
    const choice = plantChoice(ownedSeeds(useProgressStore.getState().progress?.inventory ?? []));
    if (choice.kind === 'none') {
      useUiStore.getState().setMessage({
        sourceId: useUiStore.getState().interactTarget?.id ?? plotId,
        title: '🌱 빈 칸',
        text: '씨앗이 있으면 여기에 심을 수 있어요. 곰돌에게 말을 걸면 꽃씨를, 포근이 상점 농사 탭에서는 채소 씨앗을, 포근이 잡화점에서는 복숭아·레몬 씨앗을 얻을 수 있어요.',
      });
      return true;
    }
    if (choice.kind === 'pick') {
      useUiStore.getState().setSeedPickerPlot(plotId);
      return true;
    }
    return plantSeed(plotId, choice.seed.seedId);
  }
  if (action !== 'plant' && action !== 'water' && action !== 'harvest') return false;
  if (!getVillageConnection()?.garden(plotId, action)) return offline();
  const plot = GARDEN_PLOTS.find((p) => p.id === plotId);
  if (plot) localFacing.target = { x: plot.x, z: plot.z };
  playSfx(action === 'water' ? 'water' : 'pickup');
  return true;
}

/** 업데이트 20-A: 유리문·발코니 밭 동작 ("build" / "plot:<칸>:<할 일>:…") */
function balconyAction(what: string): boolean {
  const connection = getVillageConnection();
  if (what === 'build') {
    if (!connection?.homeBalconyBuild()) return offline();
    return true;
  }
  if (what === 'deco') {
    useHomeFarmStore.getState().setDecoOpen(true);
    return true;
  }
  const [, plotId, action] = what.split(':');
  const ui = useUiStore.getState();
  if (action === 'look') {
    const mine = useHomeStore.getState().interior !== null && useHomeStore.getState().interior?.id === getHouseInterior(useNetworkStore.getState().selfSpace)?.id;
    ui.setMessage({
      sourceId: ui.interactTarget?.id ?? plotId,
      title: mine ? '🌿 내 발코니 밭' : '🌿 발코니 밭 구경',
      text: mine ? '물을 주고 나면 접속을 꺼도 시간이 지나면 자라요. 다 자라면 거둘 수 있어요!' : '친구의 밭이에요. 구경만 할 수 있어요. 🌱',
    });
    return true;
  }
  if (action === 'plant') {
    const choice = plantChoice(ownedSeeds(useProgressStore.getState().progress?.inventory ?? []));
    if (choice.kind === 'none') {
      ui.setMessage({ sourceId: ui.interactTarget?.id ?? plotId, title: '🌱 빈 칸', text: '씨앗이 있으면 여기에 심을 수 있어요. 곰돌에게 말을 걸면 꽃씨를, 포근이 상점 농사 탭에서는 채소 씨앗을, 포근이 잡화점에서는 복숭아·레몬 씨앗을 얻을 수 있어요.' });
      return true;
    }
    if (choice.kind === 'pick') {
      ui.setSeedPickerPlot(plotId);
      return true;
    }
    return plantSeed(plotId, choice.seed.seedId);
  }
  if (action === 'help') {
    if (!connection?.homeHelpWater(plotId)) return offline();
    const def = getHomePlot(plotId);
    if (def) localFacing.target = homePlotPoint(def);
    playSfx('water');
    return true;
  }
  if (action !== 'water' && action !== 'harvest' && action !== 'fertilize') return false;
  if (!connection?.homePlot(action, plotId)) return offline();
  const def = getHomePlot(plotId);
  if (def) localFacing.target = homePlotPoint(def);
  playSfx(action === 'water' || action === 'fertilize' ? 'water' : 'pickup');
  return true;
}

/** 업데이트 8-4: 고른 씨앗 심기 (씨앗 고르기 창도 여기로). 작물은 서버가 정한다. 업데이트 20-A: 발코니 칸(hp-N)이면 내 집 밭에 심는다 */
export function plantSeed(plotId: string, seedId: GardenSeedId): boolean {
  if (isHomePlotId(plotId)) {
    if (!getVillageConnection()?.homePlot('plant', plotId, seedId)) return offline();
    const def = getHomePlot(plotId);
    if (def) localFacing.target = homePlotPoint(def);
    playSfx('plant');
    return true;
  }
  if (!getVillageConnection()?.garden(plotId, 'plant', seedId)) return offline();
  const plot = GARDEN_PLOTS.find((p) => p.id === plotId);
  if (plot) localFacing.target = { x: plot.x, z: plot.z };
  playSfx('plant');
  return true;
}
