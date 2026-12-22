/**
 * 힐링 활동 처리 (8단계): 주민과 대화, 연못 낚시, 꽃·열매 채집, 텃밭.
 *
 * 공통 원칙
 *  - 거리·장소·타이밍은 서버가 가진 위치와 시계로 확인한다 (클라가 보낸 좌표는 받지 않음)
 *  - 얻는 것은 서버가 정하고, DB 함수가 저장에 성공해야만 "얻었어요" 알림과 가방이 바뀐다
 *  - 한 사람의 DB 작업은 한 번에 하나만 (연타해도 두 번 처리되지 않음)
 *  - 캐릭터 동작(낚싯대·손 뻗기·물뿌리개)은 방 상태(PlayerState.action)로 모두에게 보인다
 *  - 채집 장소는 마을 공유 (Stage 5-1, GatherSystem): 한 번 나와 있을 때 한 사람만 딸 수 있다
 */
import { randomUUID } from 'node:crypto';
import type { Client } from '@colyseus/core';
import {
  EVENT,
  FIRST_GIFTS,
  FISHING,
  GARDEN_CROPS,
  GARDEN_GROW_MS,
  GARDEN_PLOTS,
  GARDEN_REACH,
  gatherActionFor,
  CHOP_ACTION_MS,
  rollRespawnMsFor,
  type GatherKind,
  SEED_ITEM,
  SEED_REFILL,
  SEED_REFILL_COOLDOWN_S,
  TALK_RANGE,
  SHOP_KEEPER_INSIDE,
  SHOP_SPACE,
  fishingWaterAt,
  faceToWater,
  rollFishAt,
  FISHING_WATER_INFO,
  type FishingWater,
  BUG_CATCH_GRACE,
  BUG_CATCH_MS,
  BUG_CATCH_REACH,
  VILLAGE_SPACE,
  bugPositionAt,
  fishBiteDelay,
  FLOWER_PICK_COOLDOWN_MS,
  gatherReward,
  getCollectible,
  getGatherSpot,
  gatherSpotSpace,
  getVillager,
  harvestReward,
  isGardenSeed,
  isInSeason,
  gardenPlotGrowMs,
  gardenWaterNeighbor,
  hasTool,
  WATERING_CAN_NOTE,
  cropSeason,
  SEASON_INFO,
  CROP_LOOK_WORDS,
  seedForCrop,
  type GardenSeedId,
  pickDialogue,
  gameTimeAt,
  weatherAt,
  plotNeedsWater,
  plotStage,
  withJosa,
  type ActivityResultEvent,
  type FishBiteEvent,
  type GardenPlot,
  type GatherStateEvent,
  type PlayerAction,
  type QuestStateEvent,
  type PlayerProgress,
  type Random,
  type RejectedEvent,
  type Reward,
  type SaveStatusEvent,
  type VillagerAction,
  type VillagerId,
  type VillagerTalkEvent,
  villageOnlyReason,
  isOreRockKind,
  MINE_ACTION_MS,
  mineActionMsFor,
  reelWindowMsFor,
  MINE_MOVE_TOLERANCE,
  MINE_SPACE,
  MINE2_SPACE,
} from '@little-forest/shared';
import type { ActivityRepo, GatherResolveResult, GatherResult } from '../../db/activityRepo';
import type { FriendTalkOutcome } from './friendshipSystem';
import type { WishRepo } from '../../db/wishRepo';
import { GardenPlotState, type PlayerState, type VillageState } from '../schema/VillageState';
import { GatherSystem } from './gatherSystem';
import { BugSystem } from './bugSystem';
import { WishSystem } from './wishSystem';
import { safeCharacterName } from '../../safety/profanity';
import type { VillagerSystem } from './villagerSystem';

/** 테스트에서 기다리는 시간을 줄일 수 있도록 (운영 값은 shared 의 상수) */
export interface ActivityTiming {
  fishBiteDelayMs: (random: () => number) => number;
  reelWindowMs: number;
  gardenGrowMs: number;
  /** 채집 장소가 다시 나타나기까지 (장소 종류별) */
  gatherRespawnMs: (random: Random, kind: GatherKind) => number;
  /** 채집 저장 응답을 기다리는 최대 시간 (Stage 5-6, 없으면 GATHER_SAVE_TIMEOUT_MS) */
  gatherSaveTimeoutMs?: number;
  /** 저장 결과를 모를 때 n 번째 재확인까지 기다리는 시간 (Stage 5-6, 없으면 gatherRecheckDelayMs) */
  gatherRecheckMs?: (attempt: number) => number;
  /** 광석 바위 한 번 캐는 시간 (업데이트 3-B, 없으면 MINE_ACTION_MS) */
  mineActionMs?: number;
  /** 나무 한 그루 베는 시간 (없으면 CHOP_ACTION_MS) */
  chopActionMs?: number;
  /** 업데이트 22-C: 곤충 잡는 동작 시간 (없으면 BUG_CATCH_MS) */
  bugCatchMs?: number;
  /** 업데이트 22-C: 곤충 수명·자리가 다시 채워지는 시간 (없으면 shared 기본값) */
  bugLifetimeMs?: (random: Random) => number;
  bugRespawnMs?: (random: Random) => number;
}

/** 광석 캐기·나무 베기 기다림이 끝난 이유: 시간이 다 됨 / 걷기 시작함 / 방을 떠남 */
type MineWaitEnd = 'done' | 'moved' | 'left';

/** 채집 저장 응답을 이만큼 기다려도 안 오면 "결과를 모름"으로 본다 */
export const GATHER_SAVE_TIMEOUT_MS = 10_000;

/** 결과 재확인 간격: 2초, 4초, 8초 … 최대 60초 (서버 틱에서 시각이 된 것만 확인한다 — 장소마다 타이머를 만들지 않음) */
export function gatherRecheckDelayMs(attempt: number): number {
  return Math.min(2_000 * 2 ** Math.max(0, attempt), 60_000);
}

/** 저장 결과를 모르는 채집 시도 (Stage 5-6) */
interface UnresolvedGather {
  userId: string;
  spotId: string;
  reward: Reward;
  attempt: number;
  nextAt: number;
  checking: boolean;
}

export const DEFAULT_TIMING: ActivityTiming = {
  fishBiteDelayMs: fishBiteDelay,
  reelWindowMs: FISHING.reelWindowMs,
  gardenGrowMs: GARDEN_GROW_MS,
  gatherRespawnMs: (random, kind) => rollRespawnMsFor(kind, random),
};

/**
 * 채집 보상 저장(lf_gather)에 넘기는 사람별 쿨타임 (초).
 * 다시 나타나는 시각은 GatherSystem(마을 공유)이 정한다. DB 쪽은 같은 요청이 겹쳐 두 번 저장되는 것만 막는 마지막 안전장치다.
 */
const GATHER_DB_GUARD_S = 1;

export interface ActivityHost {
  villageId: string;
  state: VillageState;
  repo: ActivityRepo;
  /** 업데이트 1: 분수에 은색 동전 던지기 (없으면 던질 수 없다) */
  wishRepo?: WishRepo | null;
  villagers: VillagerSystem;
  timing: ActivityTiming;
  setTimeout(fn: () => void, ms: number): { clear(): void };
  now(): number;
  random(): number;
  sendToUser(userId: string, type: string, payload: unknown): void;
  sendProgress(userId: string, progress: PlayerProgress): void;
  /** 업데이트 8-2: 퀘스트 사건(채집·판매·낚시·소원·사냥)이 저장된 뒤 — 오늘의 부탁 상태를 다시 보낼지 정한다 */
  afterTrackedEvent?(userId: string): void;
  /** 업데이트 21-B: 마을 이벤트 점수가 오르는 활동이 저장된 뒤 (낚시 성공·꽃 채집·꽃 거두기). 이벤트인지는 받는 쪽이 서버 시계로 본다 */
  onEventActivity?(userId: string, activity: 'fish' | 'flower'): void;
  /** 업데이트 21-B: 마을 이벤트가 열려 있으면 주민이 인사 뒤에 하는 한 마디 (없으면 null) */
  eventLine?(): string | null;
  /** 업데이트 22-C: 곤충이 생기거나 사라졌을 때 (마을 공간 사람의 view 를 다시 맞춘다) */
  onBugsChanged?(): void;
  /** 업데이트 26-B: 대화가 저장된 뒤 친밀도 점수·단계 보상 (못 하면 null — 대화는 예전처럼) */
  friendTalk?(userId: string, villagerId: VillagerId): Promise<FriendTalkOutcome | null>;
}

interface FishingSession {
  biteAt: number;
  /** 업데이트 25-B: 이번에 당길 수 있는 시간 (낚싯대에 따라) */
  windowMs: number;
  /** 업데이트 22-C: 던진 물가 (던질 때 서버 위치로 정한다) */
  water: FishingWater;
  timers: { clear(): void }[];
}

const VILLAGER_GREETING: Record<string, VillagerAction> = { rabbit: 'hop', bear: 'wave', fox: 'happy', cat: 'wave', squirrel: 'hop' };

const GARDEN_ERRORS: Record<string, string> = {
  not_member: '이 마을 구성원만 할 수 있어요.',
  no_seed: '꽃씨가 없어요. 텃밭의 곰돌에게 말을 걸어 보세요.',
  occupied: '이미 누군가 심은 칸이에요.',
  empty: '빈 칸이에요.',
  not_thirsty: '지금은 물이 충분해요. 조금 기다리면 자라요.',
  not_ready: '아직 꽃이 피지 않았어요.',
  not_yours: '심은 친구가 거둘 수 있어요. 대신 물을 줄 수 있어요!',
  // 업데이트 8-4
  no_seed_kind: '그 씨앗이 가방에 없어요. 포근이 상점에서 구할 수 있어요.',
};

/** 업데이트 8-4: 거둘 때 첫마디 (작물별) */
export const HARVEST_CHEER: Record<GardenSeedId, string> = {
  flower_seed: '해바라기가 활짝!',
  peach_seed: '복숭아가 주렁주렁! 🍑',
  lemon_seed: '노란 레몬이 데굴데굴! 🍋',
  // 업데이트 22-B
  carrot_seed: '쑥! 당근이 뽑혔어요! 🥕',
  tomato_seed: '빨간 토마토가 탐스러워요! 🍅',
  pumpkin_seed: '커다란 호박이 데굴! 🎃',
  cabbage_seed: '속이 꽉 찬 배추예요! 🥬',
};

/** 업데이트 22-B: 거둘 때 함께 물을 준 친구 한 줄 ("💧 모모 님이 물을 줬어요", 여럿이면 "모모 님 외 1명") */
export function helperLine(names: readonly string[] | undefined): string {
  // 23-B: 저장된 이름에 쓸 수 없는 말이 있으면 "숲 친구"
  const list = (names ?? []).filter((n) => n).map(safeCharacterName);
  if (list.length === 0) return '';
  return list.length === 1 ? `💧 ${list[0]} 님이 물을 줬어요.` : `💧 ${list[0]} 님 외 ${list.length - 1}명이 물을 줬어요.`;
}

export class Activities {
  private fishing = new Map<string, FishingSession>();
  /** 사용자별 마지막으로 꽃밭 꽃을 딴 서버 시각 (FLOWER_PICK_COOLDOWN_MS 동안 다음 꽃을 딸 수 없다) */
  private flowerPickAt = new Map<string, number>();
  /** DB 작업 중인 사람 (sessionId) */
  private busy = new Set<string>();
  /** 업데이트 11: 주민이 플레이어에게 지난번에 한 첫 마디 ("userId:villagerId" → 대사). 메모리에만 (서버가 다시 켜지면 잊어도 괜찮음) */
  private lastGreeting = new Map<string, string>();
  private actionTimers = new Map<string, { clear(): void }>();
  /** 광석 캐는 중인 세션 → 끝나는 타이머와 기다리는 쪽 (업데이트 3-B) */
  private mining = new Map<string, { timer: { clear(): void }; resolve: (how: MineWaitEnd) => void }>();
  /** 마을 공유 채집 장소 (Stage 5-1) */
  readonly gatherNodes: GatherSystem;
  /** 업데이트 22-C: 마을 곤충 */
  readonly bugs: BugSystem;
  /** 업데이트 1: 분수에 은색 동전 던지기 (같은 사람 잠금·동작 표시를 함께 쓴다) */
  readonly wish: WishSystem;
  /**
   * 저장 결과를 모르는 채집 (사건 id → 시도). 그 장소는 결과가 확인될 때까지 사라진 채로 둔다 (Stage 5-6).
   * 서버 메모리에만 둔다: 방이 닫히거나 서버가 다시 켜지면 모든 장소가 다시 나오는 기존 규칙 그대로.
   */
  private unresolved = new Map<string, UnresolvedGather>();
  private disposed = false;

  constructor(private host: ActivityHost) {
    this.gatherNodes = new GatherSystem(host.state.gatherDepleted, {
      now: () => host.now(),
      random: () => host.random(),
      respawnMs: (random, spot) => host.timing.gatherRespawnMs(random, spot.kind),
    });
    this.bugs = new BugSystem(host.state.bugs, {
      now: () => host.now(),
      random: () => host.random(),
      lifetimeMs: host.timing.bugLifetimeMs,
      respawnMs: host.timing.bugRespawnMs,
      onChange: () => host.onBugsChanged?.(),
    });
    this.wish = new WishSystem({
      villageId: host.villageId,
      repo: host.wishRepo ?? null,
      now: () => host.now(),
      random: () => host.random(),
      isFishing: (sessionId) => this.fishing.has(sessionId),
      begin: (sessionId) => this.begin(sessionId),
      end: (sessionId) => this.end(sessionId),
      setAction: (sessionId, player, action, ms) => this.setAction(sessionId, player, action, ms),
      sendProgress: (userId, progress) => host.sendProgress(userId, progress),
      afterTrackedEvent: (userId) => host.afterTrackedEvent?.(userId),
      saveFailed: (client, message, e) => this.saveFailed(client, message, e),
    });
  }

  // ───────────── 방 수명주기 ─────────────

  /** 방을 만들 때: 텃밭을 DB 에서 읽는다 */
  async loadGarden(): Promise<void> {
    const r = await this.host.repo.gardenGet(this.host.villageId);
    if (!r.ok) throw new Error(`텃밭을 불러오지 못했어요: ${r.code}`);
    for (const p of r.plots) this.putPlot(p);
  }

  /** 입장할 때: 서버 시각 (채집 장소 상태는 방 상태 gatherDepleted 로 따로 간다) */
  sendGatherState(client: Client): void {
    client.send(EVENT.GATHER_STATE, { serverNow: this.host.now() } satisfies GatherStateEvent);
  }

  /** 서버 틱마다 한 번: 시각이 지난 채집 장소를 다시 나타나게 하고, 결과를 모르는 채집을 재확인한다 */
  stepWorld(): void {
    const now = this.host.now();
    this.gatherNodes.step(now);
    this.bugs.step(now);
    if (this.unresolved.size > 0) this.recheckGathers(now);
  }

  /** 방을 닫을 때 */
  dispose(): void {
    this.disposed = true;
    this.unresolved.clear();
    this.gatherNodes.dispose();
    this.bugs.dispose();
  }

  /** 테스트·로그용: 저장 결과를 확인 중인 채집 수 */
  get unresolvedGatherCount(): number {
    return this.unresolved.size;
  }

  /** 서버 틱마다: 걷기 시작하면 하던 활동을 멈춘다 */
  onTick(sessionId: string, player: PlayerState, client: Client | undefined): void {
    if (!player.moving) return;
    // 광석 캐기·나무 베기 중이면 멈춘다 (결과 알림은 gather 가 보낸다)
    this.finishMining(sessionId, 'moved');
    if (this.fishing.has(sessionId)) {
      this.stopFishing(sessionId, player);
      client?.send(EVENT.ACTIVITY_RESULT, { kind: 'fish', ok: false, message: '움직여서 낚싯대를 거뒀어요.' } satisfies ActivityResultEvent);
    } else if (player.action) {
      this.setAction(sessionId, player, '');
    }
  }

  removeSession(sessionId: string): void {
    this.finishMining(sessionId, 'left');
    const s = this.fishing.get(sessionId);
    s?.timers.forEach((t) => t.clear());
    this.fishing.delete(sessionId);
    this.actionTimers.get(sessionId)?.clear();
    this.actionTimers.delete(sessionId);
    this.busy.delete(sessionId);
  }

  // ───────────── 주민과 대화 ─────────────

  async talk(client: Client, player: PlayerState, villagerId: VillagerId, hour: number): Promise<void> {
    const def = getVillager(villagerId);
    const pos = this.host.villagers.position(villagerId);
    if (!def || !pos) return reject(client, { action: 'talk', reason: '그 주민을 찾을 수 없어요.' });
    // 업데이트 25-C: 같은 공간의 주민에게만 (상점 안 포근이에게 마을에서 말을 걸 수 없다)
    if (player.space !== (def.space ?? '')) return reject(client, { action: 'talk', reason: def.space === SHOP_SPACE ? SHOP_KEEPER_INSIDE : `${def.name}에게 조금 더 가까이 가 주세요.` });
    if (Math.hypot(player.x - pos.x, player.z - pos.z) > TALK_RANGE + 0.6) {
      return reject(client, { action: 'talk', reason: `${def.name}에게 조금 더 가까이 가 주세요.` });
    }
    if (!this.begin(client.sessionId)) return;
    try {
      this.host.villagers.talk(villagerId, player, this.host.now(), VILLAGER_GREETING[def.species] ?? 'wave');
      player.rotY = Math.atan2(pos.x - player.x, pos.z - player.z);
      const refill = villagerId === 'gomdol' ? { reward: SEED_REFILL, item: SEED_ITEM, cooldownS: SEED_REFILL_COOLDOWN_S } : null;
      let r;
      try {
        r = await this.host.repo.talkVillager(player.userId, this.host.villageId, villagerId, FIRST_GIFTS[villagerId] ?? null, refill);
      } catch (e) {
        console.error(`[village ${this.host.villageId}] 주민 대화 저장 실패:`, e);
        client.send(EVENT.SAVE_STATUS, { ok: false, what: 'activity', message: '대화 기록을 저장하지 못했어요. 잠시 후 다시 말을 걸어 주세요.' } satisfies SaveStatusEvent);
        client.send(EVENT.VILLAGER_TALK, { villagerId, lines: [`(${withJosa(def.name, '이/가')} 반갑게 손을 흔들어요.)`], visits: 0 } satisfies VillagerTalkEvent);
        return;
      }
      if (!r.ok) return reject(client, { action: 'talk', reason: '이 마을 구성원만 주민과 이야기할 수 있어요.' });
      const since = r.lastTalkAt ? Date.parse(r.now) - Date.parse(r.lastTalkAt) : null;
      // 업데이트 11: 계절·날씨는 숲의 시계(서버 시각)로 정한다 — 화면에 보이는 날씨와 같다
      const nowMs = Date.parse(r.now);
      const clockMs = Number.isFinite(nowMs) ? nowMs : Date.now();
      const greetKey = `${player.userId}:${villagerId}`;
      const friend = (await this.host.friendTalk?.(player.userId, villagerId)) ?? null;
      const lines = pickDialogue(villagerId, {
        visits: r.visitsBefore,
        sinceLastTalkMs: since,
        hour,
        playerName: player.name,
        progress: r.progress,
        gotRefill: r.refill,
        season: gameTimeAt(clockMs).season,
        weather: weatherAt(clockMs),
        lastGreeting: this.lastGreeting.get(greetKey) ?? null,
        random: () => this.host.random(),
        eventLine: this.host.eventLine?.() ?? null,
        friendLevel: friend?.level,
        newFriendLevels: friend?.unlocked.map((u) => u.level),
      });
      if (r.visitsBefore > 0 && lines[0]) this.lastGreeting.set(greetKey, lines[0]);
      client.send(EVENT.VILLAGER_TALK, {
        villagerId,
        lines,
        gift: r.gift ?? undefined,
        visits: r.visitsBefore + 1,
        ...(friend && (friend.gained > 0 || friend.unlocked.length > 0) ? { friend: { gained: friend.gained, unlocked: friend.unlocked } } : {}),
      } satisfies VillagerTalkEvent);
      // 단계 보상까지 받았으면 그 뒤의 값이 최신이다 (첫 선물도 들어 있다)
      const progress = friend?.progress ?? (r.gift ? r.progress : null);
      if (progress) this.host.sendProgress(player.userId, progress);
    } finally {
      this.end(client.sessionId);
    }
  }

  // ───────────── 낚시 ─────────────

  castLine(client: Client, player: PlayerState): void {
    const sessionId = client.sessionId;
    if (this.fishing.has(sessionId) || this.busy.has(sessionId)) return;
    if (player.moving) return reject(client, { action: 'fish', reason: '멈춰 서서 낚싯대를 던져 주세요.' });
    // 업데이트 22-C: 연못·강·바다 — 어느 물가인지는 서버 위치로 정한다 (마을 공간에서만)
    const water = player.space === VILLAGE_SPACE ? fishingWaterAt(player.x, player.z) : null;
    if (!water) return reject(client, { action: 'fish', reason: '물가(연못·강·바다)에 서서 낚싯대를 던져 주세요.' });
    player.rotY = faceToWater(player.x, player.z, water);
    this.setAction(sessionId, player, 'fishing');
    const delay = this.host.timing.fishBiteDelayMs(() => this.host.random());
    // 업데이트 25-B: 튼튼한 낚싯대가 있으면 당길 시간이 길다 (던질 때 정해 두고 끝까지 같은 값)
    const windowMs = reelWindowMsFor(this.host.timing.reelWindowMs, player.tools);
    const session: FishingSession = { biteAt: this.host.now() + delay, water, windowMs, timers: [] };
    this.fishing.set(sessionId, session);
    session.timers.push(
      this.host.setTimeout(() => {
        if (this.fishing.get(sessionId) !== session) return;
        player.action = 'fishBite';
        client.send(EVENT.FISH_BITE, { windowMs } satisfies FishBiteEvent);
        session.timers.push(
          this.host.setTimeout(() => {
            if (this.fishing.get(sessionId) !== session) return;
            this.stopFishing(sessionId, player);
            client.send(EVENT.ACTIVITY_RESULT, { kind: 'fish', ok: false, message: '앗, 물고기가 도망갔어요. 다시 던져 볼까요?' } satisfies ActivityResultEvent);
          }, windowMs + FISHING.reelGraceMs),
        );
      }, delay),
    );
  }

  async reel(client: Client, player: PlayerState): Promise<void> {
    const sessionId = client.sessionId;
    const session = this.fishing.get(sessionId);
    if (!session) return;
    const now = this.host.now();
    this.stopFishing(sessionId, player);
    if (now < session.biteAt) {
      client.send(EVENT.ACTIVITY_RESULT, { kind: 'fish', ok: false, message: '너무 일찍 당겼어요! 찌가 쏙 들어갈 때 당겨 주세요.' } satisfies ActivityResultEvent);
      return;
    }
    if (now > session.biteAt + session.windowMs + FISHING.reelGraceMs) {
      client.send(EVENT.ACTIVITY_RESULT, { kind: 'fish', ok: false, message: '조금 늦었어요. 물고기가 도망갔어요.' } satisfies ActivityResultEvent);
      return;
    }
    // 업데이트 22-C: 어떤 물고기인지는 물가 + 서버 시각(계절·시각·날씨)으로 서버가 정한다
    const fish = rollFishAt(() => this.host.random(), session.water, gameTimeAt(now), weatherAt(now));
    const reward: Reward = { items: [{ itemId: fish, quantity: 1 }], currency: 0 };
    if (!this.begin(sessionId)) return;
    try {
      const r = await this.host.repo.grantCatch(player.userId, this.host.villageId, reward);
      if (!r.ok) return reject(client, { action: 'fish', reason: '이 마을 구성원만 낚시할 수 있어요.' });
      this.host.sendProgress(player.userId, r.progress);
      this.setAction(sessionId, player, 'harvest', 1200);
      client.send(EVENT.ACTIVITY_RESULT, {
        kind: 'fish',
        ok: true,
        // 연못은 예전 문구 그대로, 강·바다는 어디서 낚았는지 붙인다
        message: `${session.water === 'pond' ? '' : `${FISHING_WATER_INFO[session.water].name}에서 `}${withJosa(getCollectible(fish)?.name ?? fish, '을/를')} 낚았어요!`,
        reward,
        newEntries: r.newEntries,
      } satisfies ActivityResultEvent);
      // 업데이트 2: 여울의 "연못의 비밀 친구" 진행도 (나에게만)
      if (r.quest) client.send(EVENT.QUEST_STATE, { state: r.quest } satisfies QuestStateEvent);
      this.host.afterTrackedEvent?.(player.userId);
      this.host.onEventActivity?.(player.userId, 'fish');
    } catch (e) {
      this.saveFailed(client, '잡은 물고기를 저장하지 못했어요. 다시 낚아 주세요.', e);
    } finally {
      this.end(sessionId);
    }
  }

  // ───────────── 곤충 (업데이트 22-C) ─────────────

  /**
   * 곤충 잡기. 클라가 보내는 것은 곤충 id 뿐이다.
   * 확인: 마을 공간인가 → 앉거나 누워 있지 않은가 → 하던 활동이 없는가 → 아직 있는가 →
   *      그 시각 곤충 위치(bugPositionAt)에서 손이 닿는가 → 1초 동작(움직이면 취소) → 아직 있으면 먼저 끝낸 한 사람만 가져간다.
   */
  async catchBug(client: Client, player: PlayerState, bugId: string): Promise<void> {
    const sessionId = client.sessionId;
    if (player.space !== VILLAGE_SPACE) return reject(client, { action: 'bug', reason: '곤충은 마을에서만 잡을 수 있어요.' });
    if (player.furnitureAction) return reject(client, { action: 'bug', reason: '앉거나 누운 채로는 잡을 수 없어요. 먼저 일어나 주세요.' });
    if (player.moving) return reject(client, { action: 'bug', reason: '멈춰 서서 살금살금 잡아 주세요.' });
    const bug = this.bugs.get(bugId);
    const pose = bug ? bugPositionAt(bug, this.host.now()) : null;
    if (!bug || !pose) {
      client.send(EVENT.ACTIVITY_RESULT, { kind: 'bug', ok: false, message: '앗, 곤충이 날아가 버렸어요.' } satisfies ActivityResultEvent);
      return;
    }
    if (Math.hypot(player.x - pose.x, player.z - pose.z) > BUG_CATCH_REACH + BUG_CATCH_GRACE) {
      return reject(client, { action: 'bug', reason: '조금 더 가까이 가 주세요.' });
    }
    if (this.fishing.has(sessionId) || !this.begin(sessionId)) return;
    const name = getCollectible(bug.bugId)?.name ?? bug.bugId;
    let taken = false;
    let saved = false;
    try {
      player.rotY = Math.atan2(pose.x - player.x, pose.z - player.z);
      const ms = this.host.timing.bugCatchMs ?? BUG_CATCH_MS;
      this.setAction(sessionId, player, 'gather', ms);
      const start = { x: player.x, z: player.z };
      const how = await this.waitTimedAction(sessionId, ms);
      const stayed =
        how === 'done' && player.connected && player.space === VILLAGE_SPACE && Math.hypot(player.x - start.x, player.z - start.z) <= MINE_MOVE_TOLERANCE;
      if (!stayed) {
        if (player.action === 'gather') this.setAction(sessionId, player, '');
        if (how !== 'left') client.send(EVENT.ACTIVITY_RESULT, { kind: 'bug', ok: false, message: '움직여서 곤충이 놀라 달아났어요. 다시 살금살금!' } satisfies ActivityResultEvent);
        return;
      }
      // 먼저 끝낸 한 사람만 (동기)
      if (!this.bugs.take(bugId)) {
        client.send(EVENT.ACTIVITY_RESULT, { kind: 'bug', ok: false, message: `앗, ${withJosa(name, '이/가')} 먼저 잡혔거나 날아갔어요.` } satisfies ActivityResultEvent);
        return;
      }
      taken = true;
      const r = await this.host.repo.bugCatch(player.userId, this.host.villageId, bug.bugId, randomUUID());
      if (!r.ok) return reject(client, { action: 'bug', reason: '이 마을 구성원만 곤충을 잡을 수 있어요.' });
      saved = true;
      this.bugs.confirm(bugId);
      this.host.sendProgress(player.userId, r.progress);
      this.setAction(sessionId, player, 'harvest', 1200);
      client.send(EVENT.ACTIVITY_RESULT, {
        kind: 'bug',
        ok: true,
        message: `${withJosa(name, '을/를')} 잡았어요! 도감에 기록했어요.`,
        reward: { items: [{ itemId: bug.bugId as Reward['items'][number]['itemId'], quantity: 1 }], currency: 0 },
        newEntries: r.newEntries,
      } satisfies ActivityResultEvent);
    } catch (e) {
      this.saveFailed(client, '잡은 곤충을 저장하지 못했어요. 다시 잡아 주세요.', e);
    } finally {
      if (taken && !saved) this.bugs.restore(bugId);
      this.end(sessionId);
    }
  }

  cancelFishing(client: Client, player: PlayerState): void {
    if (this.fishing.has(client.sessionId)) this.stopFishing(client.sessionId, player);
  }

  // ───────────── 채집 ─────────────

  /**
   * 채집 요청 (Stage 5-1). 클라가 보내는 것은 장소 id 뿐이고, 나머지는 모두 서버가 확인·결정한다.
   * 확인: 공용 정의에 있는 장소인가 → 그 장소가 있는 공간에 지금 있는가(업데이트 1: 집 안 동전은 그 집 안에서만,
   *      마을 채집물은 마을에서만) → 앉거나 누워 있지 않은가 → 서버 위치로 손이 닿는가
   *      → 하던 활동(낚시·다른 저장)이 없는가 → 지금 나와 있는가(마을 공유).
   */
  async gather(client: Client, player: PlayerState, spotId: string): Promise<void> {
    const spot = getGatherSpot(spotId);
    if (!spot) return reject(client, { action: 'gather', reason: '여기에서는 딸 수 있는 게 없어요.' });
    const spotSpace = gatherSpotSpace(spot);
    if (spotSpace !== player.space) {
      return reject(client, {
        action: 'gather',
        reason:
          spotSpace === '' ? villageOnlyReason(player.space) : spotSpace === MINE_SPACE
              ? '광산 안에서만 캘 수 있어요.'
              : spotSpace === MINE2_SPACE
                ? '깊은 광산 안에서만 캘 수 있어요.'
                : '여기에서는 주울 수 있는 게 없어요.',
      });
    }
    if (player.furnitureAction) return reject(client, { action: 'gather', reason: '앉거나 누운 채로는 딸 수 없어요. 먼저 일어나 주세요.' });
    if (Math.hypot(player.x - spot.x, player.z - spot.z) > spot.reach + 0.5) {
      return reject(client, { action: 'gather', reason: '조금 더 가까이 가 주세요.' });
    }
    if (this.fishing.has(client.sessionId) || !this.begin(client.sessionId)) return;
    // 꽃밭 꽃: 사람별 대기 시간 (서버 시계)
    const isFlower = spot.kind === 'flower';
    const prevFlowerAt = isFlower ? this.flowerPickAt.get(player.userId) : undefined;
    if (prevFlowerAt !== undefined) {
      const left = prevFlowerAt + FLOWER_PICK_COOLDOWN_MS - this.host.now();
      if (left > 0) {
        this.end(client.sessionId);
        client.send(EVENT.ACTIVITY_RESULT, {
          kind: 'gather',
          ok: false,
          message: `꽃은 ${Math.ceil(left / 1000)}초 뒤에 다시 딸 수 있어요.`,
        } satisfies ActivityResultEvent);
        return;
      }
    }
    // 같은 장소를 여럿이 동시에 요청해도 claim 은 동기라서 한 명만 통과한다
    // 나무는 다 벨 때까지 모두의 화면에 서 있어야 해서 화면에는 아직 알리지 않는다 (다 베면 showDepleted)
    const isChop = spot.kind === 'chopTree';
    if (!this.gatherNodes.claim(spot.id, !isChop)) {
      this.end(client.sessionId);
      client.send(EVENT.ACTIVITY_RESULT, {
        kind: 'gather',
        ok: false,
        message: isOreRockKind(spot.kind)
          ? '누군가 먼저 캐고 있거나 이미 캤어요. 조금 지나면 다시 생겨요.'
          : isChop
            ? '누군가 이 나무를 베고 있거나 이미 베었어요.'
            : '누군가 먼저 따 갔어요. 조금 지나면 다시 자라요.',
      } satisfies ActivityResultEvent);
      return;
    }
    // released: 저장되지 않음이 확실 → 장소를 되돌린다 / confirmed: 저장됨 / unknown: 결과를 확인할 때까지 사라진 채로
    let outcome: 'released' | 'confirmed' | 'unknown' = 'released';
    if (isFlower) this.flowerPickAt.set(player.userId, this.host.now());
    try {
      player.rotY = Math.atan2(spot.x - player.x, spot.z - player.z);
      // 나무 베기는 도끼질(2초), 나머지는 손 뻗기
      const ore = isOreRockKind(spot.kind);
      const base = gatherActionFor(spot.kind);
      // 업데이트 25-B: 철 곡괭이가 있으면 곡괭이질이 짧다 (서버가 가진 도구로 정한다)
      const oreMs = mineActionMsFor(this.host.timing.mineActionMs ?? MINE_ACTION_MS, player.tools);
      const motion = ore ? { ...base, ms: mineActionMsFor(base.ms, player.tools) } : base;
      this.setAction(client.sessionId, player, motion.action, motion.ms);
      const reward = gatherReward(spot, () => this.host.random());
      // 업데이트 3-B: 광석 바위는 곡괭이질이 끝날 때까지(서버 시계) 기다린 뒤에만 보상을 준다.
      // 나무 베기도 같다: 도끼질(CHOP_ACTION_MS)이 끝나야 나뭇가지를 주고 나무가 쓰러진다.
      // 바위·나무는 위의 claim 으로 맡아 두었으므로 그동안 다른 사람이 캘·벨 수 없다. 걷거나 떠나면 멈추고 그대로 남는다.
      if (ore || isChop) {
        const start = { x: player.x, z: player.z };
        const ms = ore ? oreMs : (this.host.timing.chopActionMs ?? CHOP_ACTION_MS);
        const how = await this.waitTimedAction(client.sessionId, ms);
        const ok =
          how === 'done' &&
          player.connected &&
          player.space === spotSpace &&
          Math.hypot(player.x - start.x, player.z - start.z) <= MINE_MOVE_TOLERANCE &&
          Math.hypot(player.x - spot.x, player.z - spot.z) <= spot.reach + 0.5;
        if (!ok) {
          if (player.action === motion.action) this.setAction(client.sessionId, player, '');
          if (how !== 'left') {
            client.send(EVENT.ACTIVITY_RESULT, {
              kind: 'gather',
              ok: false,
              message: ore ? '움직여서 캐기를 멈췄어요. 바위는 그대로 있어요.' : '움직여서 나무 베기를 멈췄어요. 나무는 그대로 있어요.',
            } satisfies ActivityResultEvent);
          }
          return; // outcome = 'released' → finally 에서 바위·나무를 되돌린다
        }
        // 다 벴다: 이제 모두의 화면에서 나무가 쓰러진다 (저장이 실패하면 finally 의 release 가 다시 세운다)
        if (isChop) this.gatherNodes.showDepleted(spot.id);
      }
      // 이 채집 시도 하나의 사건 id (서버가 만든다). 재확인도 같은 id 로 한다
      const eventId = randomUUID();
      let r: GatherResult;
      try {
        r = await this.withTimeout(
          this.host.repo.gather(player.userId, this.host.villageId, spot.id, reward, GATHER_DB_GUARD_S, eventId),
          this.host.timing.gatherSaveTimeoutMs ?? GATHER_SAVE_TIMEOUT_MS,
        );
      } catch (e) {
        // 시간 초과·연결 끊김·DB 오류: 저장됐는지 알 수 없다. 장소를 바로 되돌리지 않고 결과를 확인한다
        outcome = 'unknown';
        this.unresolved.set(eventId, {
          userId: player.userId,
          spotId: spot.id,
          reward,
          attempt: 0,
          nextAt: this.host.now() + this.recheckMs(0),
          checking: false,
        });
        // "얻었어요"는 알리지 않는다. 저장이 확인되면 그때 알린다
        this.saveFailed(client, '채집한 것을 저장했는지 확인하고 있어요. 저장됐다면 곧 가방에 들어가요.', e);
        return;
      }
      if (!r.ok) {
        if (r.code === 'cooldown') {
          client.send(EVENT.ACTIVITY_RESULT, {
            kind: 'gather',
            ok: false,
            message: '아직 다시 자라는 중이에요. 조금 뒤에 다시 와 주세요.',
          } satisfies ActivityResultEvent);
          return;
        }
        return reject(client, { action: 'gather', reason: '이 마을 구성원만 채집할 수 있어요.' });
      }
      // 저장에 성공한 뒤에만 확정: 다시 나타날 시각은 서버가 정하고 클라에는 보내지 않는다
      this.gatherNodes.confirm(spot.id);
      outcome = 'confirmed';
      this.host.sendProgress(player.userId, r.progress);
      // Stage 5-4: 이 채집으로 퀘스트 진행도가 바뀌었으면 (같은 트랜잭션에서 저장됨) 나에게만
      if (r.quest) client.send(EVENT.QUEST_STATE, { state: r.quest } satisfies QuestStateEvent);
      this.host.afterTrackedEvent?.(player.userId);
      if (spot.kind === 'flower' || spot.kind === 'wildflower') this.host.onEventActivity?.(player.userId, 'flower');
      client.send(EVENT.ACTIVITY_RESULT, {
        kind: 'gather',
        ok: true,
        message: describeReward(reward),
        reward,
        newEntries: r.newEntries,
      } satisfies ActivityResultEvent);
    } catch (e) {
      this.saveFailed(client, '채집한 것을 저장하지 못했어요. 잠시 후 다시 해 주세요.', e);
    } finally {
      // 저장되지 않음이 확실할 때만 장소를 바로 되돌린다 (아무도 얻지 못했으니 모두에게 다시 보인다)
      if (outcome === 'released') {
        this.gatherNodes.release(spot.id);
        // 꽃을 얻지 못했으면 대기 시간도 되돌린다
        if (isFlower) {
          if (prevFlowerAt === undefined) this.flowerPickAt.delete(player.userId);
          else this.flowerPickAt.set(player.userId, prevFlowerAt);
        }
      }
      this.end(client.sessionId);
    }
  }

  // ───────────── 채집 저장 결과 재확인 (Stage 5-6) ─────────────

  private recheckMs(attempt: number): number {
    return (this.host.timing.gatherRecheckMs ?? gatherRecheckDelayMs)(attempt);
  }

  /** 서버 틱에서: 재확인 시각이 된 것만 하나씩 확인한다 (같은 시도를 동시에 두 번 확인하지 않음) */
  private recheckGathers(now: number): void {
    for (const [eventId, u] of this.unresolved) {
      if (u.checking || u.nextAt > now) continue;
      u.checking = true;
      void this.recheckGather(eventId, u);
    }
  }

  /**
   * 같은 사건 id 로 DB 에 최종 결과를 묻는다 (lf_gather_resolve).
   * saved → 채집 성공으로 확정 (지금부터 정상 재생성 시간) / void → 저장되지 않음 확정 → 장소를 되돌린다
   * 확인도 실패 → 사라진 채로 두고 점점 길게 기다렸다가 다시 확인한다
   */
  private async recheckGather(eventId: string, u: UnresolvedGather): Promise<void> {
    let r: GatherResolveResult | null = null;
    try {
      r = await this.withTimeout(this.host.repo.resolveGather(u.userId, eventId, u.spotId), this.host.timing.gatherSaveTimeoutMs ?? GATHER_SAVE_TIMEOUT_MS);
    } catch (e) {
      console.warn(`[village ${this.host.villageId}] 채집 결과 확인 실패 (${u.attempt + 1}번째, ${u.spotId}):`, e);
    }
    if (this.disposed || this.unresolved.get(eventId) !== u) return;
    if (r?.ok && r.status === 'saved') {
      this.unresolved.delete(eventId);
      this.gatherNodes.confirm(u.spotId);
      // 접속해 있으면 가방·퀘스트를 맞춘다 (나가 있으면 다음 입장 때 DB 에서 받는다)
      this.host.sendProgress(u.userId, r.progress);
      this.host.sendToUser(u.userId, EVENT.QUEST_STATE, { state: r.quest } satisfies QuestStateEvent);
      this.host.afterTrackedEvent?.(u.userId);
      const savedKind = getGatherSpot(u.spotId)?.kind;
      if (savedKind === 'flower' || savedKind === 'wildflower') this.host.onEventActivity?.(u.userId, 'flower');
      this.host.sendToUser(u.userId, EVENT.ACTIVITY_RESULT, {
        kind: 'gather',
        ok: true,
        message: describeReward(u.reward),
        reward: u.reward,
        newEntries: [],
      } satisfies ActivityResultEvent);
      return;
    }
    if (r?.ok && r.status === 'void') {
      this.unresolved.delete(eventId);
      this.gatherNodes.release(u.spotId);
      return;
    }
    if (r && !r.ok) console.warn(`[village ${this.host.villageId}] 채집 결과 확인 거절 (${u.spotId}): ${r.code}`);
    u.attempt += 1;
    u.nextAt = this.host.now() + this.recheckMs(u.attempt);
    u.checking = false;
  }

  /** DB 응답을 ms 까지만 기다린다. 늦게 온 응답·오류는 버린다 (결과는 재확인으로 정한다) */
  private withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const t = this.host.setTimeout(() => reject(new Error(`DB 응답 시간 초과 (${ms}ms)`)), ms);
      p.then(
        (v) => {
          t.clear();
          resolve(v);
        },
        (e) => {
          t.clear();
          reject(e);
        },
      );
    });
  }

  // ───────────── 텃밭 ─────────────

  /**
   * 텃밭 심기·물 주기·거두기. 업데이트 8-4: 심을 씨앗(seedId, 없으면 꽃씨)은 GARDEN_CROPS 에 있어야 하고
   * 자랄 작물은 서버가 표에서 정한다. 거둘 때는 저장된 작물(flowerId)로 씨앗·보상을 정한다.
   */
  async garden(client: Client, player: PlayerState, plotId: string, action: 'plant' | 'water' | 'harvest', seedId?: string): Promise<void> {
    const def = GARDEN_PLOTS.find((p) => p.id === plotId);
    if (!def) return reject(client, { action: 'garden', reason: '텃밭 칸을 찾을 수 없어요.' });
    const seed = seedId ?? SEED_ITEM;
    if (action === 'plant' && !isGardenSeed(seed)) return reject(client, { action: 'garden', reason: '텃밭에 심을 수 없는 거예요.' });
    if (Math.hypot(player.x - def.x, player.z - def.z) > GARDEN_REACH + 0.5) {
      return reject(client, { action: 'garden', reason: '텃밭에 조금 더 가까이 가 주세요.' });
    }
    if (this.fishing.has(client.sessionId) || !this.begin(client.sessionId)) return;
    const { villageId, repo, timing } = this.host;
    try {
      player.rotY = Math.atan2(def.x - player.x, def.z - player.z);
      const current = this.host.state.garden.get(plotId);
      if (action === 'plant') {
        if (current) return this.gardenFail(client, 'occupied');
        this.setAction(client.sessionId, player, 'plant', 1400);
        const plantSeed = seed as GardenSeedId;
        // 업데이트 22-B: 제철인지는 서버 시각의 계절로 서버가 정한다 (클라가 보낸 계절은 없다)
        const inSeason = isInSeason(plantSeed, gameTimeAt(this.host.now()).season);
        const r = await repo.gardenPlant(player.userId, villageId, plotId, plantSeed, GARDEN_CROPS[plantSeed].crop, inSeason);
        if (!r.ok) return this.gardenFail(client, r.code === 'no_seed' && plantSeed !== SEED_ITEM ? 'no_seed_kind' : r.code);
        this.putPlot(r.plot);
        this.host.sendProgress(player.userId, r.progress);
        const season = cropSeason(plantSeed);
        const seasonNote = inSeason && season ? ` ${SEASON_INFO[season].emoji} 지금 제철이라 더 빨리 자라고 하나 더 거둬요!` : '';
        this.gardenOk(client, `${withJosa(getCollectible(plantSeed)?.name ?? '씨앗', '을/를')} 심었어요! 물을 주면 새싹이 나요. 💧${seasonNote}`);
      } else if (action === 'water') {
        if (!current) return this.gardenFail(client, 'empty');
        if (!plotNeedsWater(plotStage(current, this.host.now(), gardenPlotGrowMs(current, timing.gardenGrowMs)))) return this.gardenFail(client, 'not_thirsty');
        this.setAction(client.sessionId, player, 'water', 1600);
        // 업데이트 26-A: 구리 물뿌리개가 있으면 옆 칸 하나에도 같이 (옆 칸은 서버가 고르고, DB 가 한 번 더 확인한다)
        const neighborId = hasTool(player.tools, 'copper_watering_can')
          ? gardenWaterNeighbor(plotId, this.host.state.garden.values(), this.host.now(), timing.gardenGrowMs)
          : null;
        const r = neighborId
          ? await repo.gardenWaterPair(player.userId, villageId, plotId, neighborId, timing.gardenGrowMs)
          : { neighbor: null, ...(await repo.gardenWater(player.userId, villageId, plotId, timing.gardenGrowMs)) };
        if (!r.ok) return this.gardenFail(client, r.code);
        this.putPlot(r.plot);
        if (r.neighbor) this.putPlot(r.neighbor);
        // 업데이트 22-B: 남의 칸에 물을 주면 받은 도토리 (DB 가 한도 안에서 정한다)
        const rewarded = Number(r.rewarded) || 0;
        if (rewarded > 0 && r.progress) this.host.sendProgress(player.userId, r.progress);
        const grown = r.plot.waterCount >= 2;
        const words = CROP_LOOK_WORDS[GARDEN_CROPS[seedForCrop(r.plot.flowerId)].look];
        const thanks = rewarded > 0 ? ` 함께 가꿔 줘서 고마워요! 🌰 ${rewarded}` : '';
        this.gardenOk(client, `${grown ? words.grownWater : '물을 줬어요! 새싹이 쑥쑥 자라고 있어요. 🌱'}${r.neighbor ? ` ${WATERING_CAN_NOTE}` : ''}${thanks}`);
      } else {
        if (!current) return this.gardenFail(client, 'empty');
        const cropSeed = seedForCrop(current.flowerId);
        const reward = harvestReward(cropSeed, () => this.host.random(), current.inSeason);
        this.setAction(client.sessionId, player, 'harvest', 1200);
        const r = await repo.gardenHarvest(player.userId, villageId, plotId, reward, timing.gardenGrowMs);
        if (!r.ok) return this.gardenFail(client, r.code);
        this.host.state.garden.delete(plotId);
        this.host.sendProgress(player.userId, r.progress);
        if (cropSeed === 'flower_seed') this.host.onEventActivity?.(player.userId, 'flower');
        client.send(EVENT.ACTIVITY_RESULT, {
          kind: 'garden',
          ok: true,
          message: [`${HARVEST_CHEER[cropSeed]} ${describeReward(reward)}`, helperLine(r.helperNames)].filter(Boolean).join(' '),
          reward,
          newEntries: r.newEntries,
        } satisfies ActivityResultEvent);
      }
    } catch (e) {
      this.saveFailed(client, '텃밭을 저장하지 못했어요. 잠시 후 다시 해 주세요.', e);
    } finally {
      this.end(client.sessionId);
    }
  }

  // ───────────── 도우미 ─────────────

  private putPlot(p: GardenPlot) {
    this.host.state.garden.set(
      p.plotId,
      new GardenPlotState({
        plotId: p.plotId,
        plantedBy: p.plantedBy ?? '',
        plantedByName: safeCharacterName(p.plantedByName ?? ''),
        flowerId: p.flowerId,
        waterCount: p.waterCount,
        wateredAt: Number(p.wateredAt) || 0,
        plantedAt: Number(p.plantedAt) || 0,
        inSeason: p.inSeason === true,
      }),
    );
  }

  private gardenOk(client: Client, message: string) {
    client.send(EVENT.ACTIVITY_RESULT, { kind: 'garden', ok: true, message } satisfies ActivityResultEvent);
  }

  private gardenFail(client: Client, code: string) {
    client.send(EVENT.ACTIVITY_RESULT, { kind: 'garden', ok: false, message: GARDEN_ERRORS[code] ?? '지금은 할 수 없어요.' } satisfies ActivityResultEvent);
  }

  private stopFishing(sessionId: string, player: PlayerState) {
    const s = this.fishing.get(sessionId);
    s?.timers.forEach((t) => t.clear());
    this.fishing.delete(sessionId);
    if (player.action === 'fishing' || player.action === 'fishBite') this.setAction(sessionId, player, '');
  }

  /** 광석 캐기·나무 베기: 정해진 시간이 지나거나(done), 걷기 시작하거나(moved), 방을 떠나면(left) 끝난다 */
  private waitTimedAction(sessionId: string, ms: number): Promise<MineWaitEnd> {
    return new Promise((resolve) => {
      const timer = this.host.setTimeout(() => this.finishMining(sessionId, 'done'), ms);
      this.mining.set(sessionId, { timer, resolve });
    });
  }

  private finishMining(sessionId: string, how: MineWaitEnd): void {
    const m = this.mining.get(sessionId);
    if (!m) return;
    this.mining.delete(sessionId);
    m.timer.clear();
    m.resolve(how);
  }

  /** 캐릭터 동작 표시 (ms 가 있으면 그 뒤 저절로 끝남). 업데이트 8-4: 먹기 동작(ConsumableSystem)도 여기로 */
  setAction(sessionId: string, player: PlayerState, action: PlayerAction | '', ms = 0) {
    this.actionTimers.get(sessionId)?.clear();
    this.actionTimers.delete(sessionId);
    player.action = action;
    if (action && ms > 0) {
      this.actionTimers.set(
        sessionId,
        this.host.setTimeout(() => {
          if (player.action === action) player.action = '';
          this.actionTimers.delete(sessionId);
        }, ms),
      );
    }
  }

  private begin(sessionId: string): boolean {
    if (this.busy.has(sessionId)) return false;
    this.busy.add(sessionId);
    return true;
  }

  private end(sessionId: string) {
    this.busy.delete(sessionId);
  }

  private saveFailed(client: Client, message: string, e: unknown) {
    console.error(`[village ${this.host.villageId}] 활동 저장 실패:`, e);
    client.send(EVENT.SAVE_STATUS, { ok: false, what: 'activity', message } satisfies SaveStatusEvent);
  }
}

function reject(client: Client, event: RejectedEvent) {
  client.send(EVENT.REJECTED, event);
}

/** "사과 2개, 도토리 3개를 얻었어요!" */
export function describeReward(reward: Reward): string {
  const parts = reward.items.map((it) => `${getCollectible(it.itemId)?.name ?? it.itemId} ${it.quantity}개`);
  if (reward.currency > 0) parts.push(`도토리 ${reward.currency}개`);
  return parts.length ? `${parts.join(', ')}를 얻었어요!` : '아무것도 없었어요.';
}
