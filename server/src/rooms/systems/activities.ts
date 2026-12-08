/**
 * 힐링 활동 처리 (8단계): 주민과 대화, 연못 낚시, 꽃·열매 채집, 텃밭.
 *
 * 공통 원칙
 *  - 거리·장소·타이밍은 서버가 가진 위치와 시계로 확인한다 (클라가 보낸 좌표는 받지 않음)
 *  - 얻는 것은 서버가 정하고, DB 함수가 저장에 성공해야만 "얻었어요" 알림과 가방이 바뀐다
 *  - 한 사람의 DB 작업은 한 번에 하나만 (연타해도 두 번 처리되지 않음)
 *  - 캐릭터 동작(낚싯대·손 뻗기·물뿌리개)은 방 상태(PlayerState.action)로 모두에게 보인다
 */
import type { Client } from '@colyseus/core';
import {
  EVENT,
  FIRST_GIFTS,
  FISHING,
  GARDEN_FLOWER,
  GARDEN_GROW_MS,
  GARDEN_PLOTS,
  GARDEN_REACH,
  GATHER_ACTION_MS,
  GATHER_INFO,
  SEED_ITEM,
  SEED_REFILL,
  SEED_REFILL_COOLDOWN_S,
  TALK_RANGE,
  canFishFrom,
  faceToPond,
  fishBiteDelay,
  gatherReward,
  getCollectible,
  getGatherSpot,
  getVillager,
  harvestReward,
  pickDialogue,
  plotNeedsWater,
  plotStage,
  rollFish,
  withJosa,
  type ActivityResultEvent,
  type FishBiteEvent,
  type GardenPlot,
  type GatherStateEvent,
  type PlayerAction,
  type PlayerProgress,
  type RejectedEvent,
  type Reward,
  type SaveStatusEvent,
  type VillagerAction,
  type VillagerId,
  type VillagerTalkEvent,
} from '@little-forest/shared';
import type { ActivityRepo } from '../../db/activityRepo';
import { GardenPlotState, type PlayerState, type VillageState } from '../schema/VillageState';
import type { VillagerSystem } from './villagerSystem';

/** 테스트에서 기다리는 시간을 줄일 수 있도록 (운영 값은 shared 의 상수) */
export interface ActivityTiming {
  fishBiteDelayMs: (random: () => number) => number;
  reelWindowMs: number;
  gardenGrowMs: number;
}

export const DEFAULT_TIMING: ActivityTiming = {
  fishBiteDelayMs: fishBiteDelay,
  reelWindowMs: FISHING.reelWindowMs,
  gardenGrowMs: GARDEN_GROW_MS,
};

export interface ActivityHost {
  villageId: string;
  state: VillageState;
  repo: ActivityRepo;
  villagers: VillagerSystem;
  timing: ActivityTiming;
  setTimeout(fn: () => void, ms: number): { clear(): void };
  now(): number;
  random(): number;
  sendToUser(userId: string, type: string, payload: unknown): void;
  sendProgress(userId: string, progress: PlayerProgress): void;
}

interface FishingSession {
  biteAt: number;
  timers: { clear(): void }[];
}

const VILLAGER_GREETING: Record<string, VillagerAction> = { rabbit: 'hop', bear: 'wave', fox: 'happy' };

const GARDEN_ERRORS: Record<string, string> = {
  not_member: '이 마을 구성원만 할 수 있어요.',
  no_seed: '꽃씨가 없어요. 텃밭의 곰돌에게 말을 걸어 보세요.',
  occupied: '이미 누군가 심은 칸이에요.',
  empty: '빈 칸이에요.',
  not_thirsty: '지금은 물이 충분해요. 조금 기다리면 자라요.',
  not_ready: '아직 꽃이 피지 않았어요.',
  not_yours: '심은 친구가 거둘 수 있어요. 대신 물을 줄 수 있어요!',
};

export class Activities {
  private fishing = new Map<string, FishingSession>();
  /** DB 작업 중인 사람 (sessionId) */
  private busy = new Set<string>();
  private actionTimers = new Map<string, { clear(): void }>();

  constructor(private host: ActivityHost) {}

  // ───────────── 방 수명주기 ─────────────

  /** 방을 만들 때: 텃밭을 DB 에서 읽는다 */
  async loadGarden(): Promise<void> {
    const r = await this.host.repo.gardenGet(this.host.villageId);
    if (!r.ok) throw new Error(`텃밭을 불러오지 못했어요: ${r.code}`);
    for (const p of r.plots) this.putPlot(p);
  }

  /** 입장할 때: 내 채집 쿨타임 */
  async sendGatherState(client: Client, userId: string): Promise<void> {
    try {
      const r = await this.host.repo.getGatherState(userId, this.host.villageId);
      if (r.ok) client.send(EVENT.GATHER_STATE, { cooldowns: r.cooldowns, serverNow: r.now } satisfies GatherStateEvent);
    } catch (e) {
      console.error(`[village ${this.host.villageId}] 채집 상태 불러오기 실패:`, e);
    }
  }

  /** 서버 틱마다: 걷기 시작하면 하던 활동을 멈춘다 */
  onTick(sessionId: string, player: PlayerState, client: Client | undefined): void {
    if (!player.moving) return;
    if (this.fishing.has(sessionId)) {
      this.stopFishing(sessionId, player);
      client?.send(EVENT.ACTIVITY_RESULT, { kind: 'fish', ok: false, message: '움직여서 낚싯대를 거뒀어요.' } satisfies ActivityResultEvent);
    } else if (player.action) {
      this.setAction(sessionId, player, '');
    }
  }

  removeSession(sessionId: string): void {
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
        r = await this.host.repo.talkVillager(player.userId, this.host.villageId, villagerId, FIRST_GIFTS[villagerId], refill);
      } catch (e) {
        console.error(`[village ${this.host.villageId}] 주민 대화 저장 실패:`, e);
        client.send(EVENT.SAVE_STATUS, { ok: false, what: 'activity', message: '대화 기록을 저장하지 못했어요. 잠시 후 다시 말을 걸어 주세요.' } satisfies SaveStatusEvent);
        client.send(EVENT.VILLAGER_TALK, { villagerId, lines: [`(${withJosa(def.name, '이/가')} 반갑게 손을 흔들어요.)`], visits: 0 } satisfies VillagerTalkEvent);
        return;
      }
      if (!r.ok) return reject(client, { action: 'talk', reason: '이 마을 구성원만 주민과 이야기할 수 있어요.' });
      const since = r.lastTalkAt ? Date.parse(r.now) - Date.parse(r.lastTalkAt) : null;
      const lines = pickDialogue(villagerId, {
        visits: r.visitsBefore,
        sinceLastTalkMs: since,
        hour,
        playerName: player.name,
        progress: r.progress,
        gotRefill: r.refill,
      });
      client.send(EVENT.VILLAGER_TALK, { villagerId, lines, gift: r.gift ?? undefined, visits: r.visitsBefore + 1 } satisfies VillagerTalkEvent);
      if (r.gift) this.host.sendProgress(player.userId, r.progress);
    } finally {
      this.end(client.sessionId);
    }
  }

  // ───────────── 낚시 ─────────────

  castLine(client: Client, player: PlayerState): void {
    const sessionId = client.sessionId;
    if (this.fishing.has(sessionId) || this.busy.has(sessionId)) return;
    if (player.moving) return reject(client, { action: 'fish', reason: '멈춰 서서 낚싯대를 던져 주세요.' });
    if (!canFishFrom(player.x, player.z)) return reject(client, { action: 'fish', reason: '연못가에 서서 낚싯대를 던져 주세요.' });
    player.rotY = faceToPond(player.x, player.z);
    this.setAction(sessionId, player, 'fishing');
    const delay = this.host.timing.fishBiteDelayMs(() => this.host.random());
    const session: FishingSession = { biteAt: this.host.now() + delay, timers: [] };
    this.fishing.set(sessionId, session);
    session.timers.push(
      this.host.setTimeout(() => {
        if (this.fishing.get(sessionId) !== session) return;
        player.action = 'fishBite';
        client.send(EVENT.FISH_BITE, { windowMs: this.host.timing.reelWindowMs } satisfies FishBiteEvent);
        session.timers.push(
          this.host.setTimeout(() => {
            if (this.fishing.get(sessionId) !== session) return;
            this.stopFishing(sessionId, player);
            client.send(EVENT.ACTIVITY_RESULT, { kind: 'fish', ok: false, message: '앗, 물고기가 도망갔어요. 다시 던져 볼까요?' } satisfies ActivityResultEvent);
          }, this.host.timing.reelWindowMs + FISHING.reelGraceMs),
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
    if (now > session.biteAt + this.host.timing.reelWindowMs + FISHING.reelGraceMs) {
      client.send(EVENT.ACTIVITY_RESULT, { kind: 'fish', ok: false, message: '조금 늦었어요. 물고기가 도망갔어요.' } satisfies ActivityResultEvent);
      return;
    }
    const fish = rollFish(() => this.host.random());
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
        message: `${withJosa(getCollectible(fish)?.name ?? fish, '을/를')} 낚았어요!`,
        reward,
        newEntries: r.newEntries,
      } satisfies ActivityResultEvent);
    } catch (e) {
      this.saveFailed(client, '잡은 물고기를 저장하지 못했어요. 다시 낚아 주세요.', e);
    } finally {
      this.end(sessionId);
    }
  }

  cancelFishing(client: Client, player: PlayerState): void {
    if (this.fishing.has(client.sessionId)) this.stopFishing(client.sessionId, player);
  }

  // ───────────── 채집 ─────────────

  async gather(client: Client, player: PlayerState, spotId: string): Promise<void> {
    const spot = getGatherSpot(spotId);
    if (!spot) return reject(client, { action: 'gather', reason: '여기에서는 딸 수 있는 게 없어요.' });
    if (Math.hypot(player.x - spot.x, player.z - spot.z) > spot.reach + 0.5) {
      return reject(client, { action: 'gather', reason: '조금 더 가까이 가 주세요.' });
    }
    if (this.fishing.has(client.sessionId) || !this.begin(client.sessionId)) return;
    try {
      player.rotY = Math.atan2(spot.x - player.x, spot.z - player.z);
      this.setAction(client.sessionId, player, 'gather', GATHER_ACTION_MS);
      const reward = gatherReward(spot, () => this.host.random());
      const info = GATHER_INFO[spot.kind];
      const r = await this.host.repo.gather(player.userId, this.host.villageId, spot.id, reward, Math.round(info.cooldownMs / 1000));
      const serverNow = this.host.now();
      if (!r.ok) {
        if (r.code === 'cooldown' && 'readyAt' in r) {
          const minutes = Math.max(1, Math.ceil((r.readyAt - serverNow) / 60_000));
          client.send(EVENT.ACTIVITY_RESULT, {
            kind: 'gather',
            ok: false,
            message: `아직 다시 자라는 중이에요. (${minutes}분쯤 뒤)`,
            cooldown: { spotId: spot.id, readyAt: r.readyAt, serverNow },
          } satisfies ActivityResultEvent);
          return;
        }
        return reject(client, { action: 'gather', reason: '이 마을 구성원만 채집할 수 있어요.' });
      }
      this.host.sendProgress(player.userId, r.progress);
      client.send(EVENT.ACTIVITY_RESULT, {
        kind: 'gather',
        ok: true,
        message: describeReward(reward),
        reward,
        newEntries: r.newEntries,
        cooldown: { spotId: spot.id, readyAt: r.readyAt, serverNow },
      } satisfies ActivityResultEvent);
    } catch (e) {
      this.saveFailed(client, '채집한 것을 저장하지 못했어요. 잠시 후 다시 해 주세요.', e);
    } finally {
      this.end(client.sessionId);
    }
  }

  // ───────────── 텃밭 ─────────────

  async garden(client: Client, player: PlayerState, plotId: string, action: 'plant' | 'water' | 'harvest'): Promise<void> {
    const def = GARDEN_PLOTS.find((p) => p.id === plotId);
    if (!def) return reject(client, { action: 'garden', reason: '텃밭 칸을 찾을 수 없어요.' });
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
        const r = await repo.gardenPlant(player.userId, villageId, plotId, SEED_ITEM, GARDEN_FLOWER);
        if (!r.ok) return this.gardenFail(client, r.code);
        this.putPlot(r.plot);
        this.host.sendProgress(player.userId, r.progress);
        this.gardenOk(client, '꽃씨를 심었어요! 물을 주면 새싹이 나요. 💧');
      } else if (action === 'water') {
        if (!current) return this.gardenFail(client, 'empty');
        if (!plotNeedsWater(plotStage(current, this.host.now(), timing.gardenGrowMs))) return this.gardenFail(client, 'not_thirsty');
        this.setAction(client.sessionId, player, 'water', 1600);
        const r = await repo.gardenWater(player.userId, villageId, plotId, timing.gardenGrowMs);
        if (!r.ok) return this.gardenFail(client, r.code);
        this.putPlot(r.plot);
        const grown = r.plot.waterCount >= 2;
        this.gardenOk(client, grown ? '물을 줬어요! 곧 꽃이 필 거예요. 🌼' : '물을 줬어요! 새싹이 쑥쑥 자라고 있어요. 🌱');
      } else {
        if (!current) return this.gardenFail(client, 'empty');
        const reward = harvestReward(() => this.host.random());
        this.setAction(client.sessionId, player, 'harvest', 1200);
        const r = await repo.gardenHarvest(player.userId, villageId, plotId, reward, timing.gardenGrowMs);
        if (!r.ok) return this.gardenFail(client, r.code);
        this.host.state.garden.delete(plotId);
        this.host.sendProgress(player.userId, r.progress);
        client.send(EVENT.ACTIVITY_RESULT, {
          kind: 'garden',
          ok: true,
          message: `해바라기가 활짝! ${describeReward(reward)}`,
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
        plantedByName: p.plantedByName ?? '',
        flowerId: p.flowerId,
        waterCount: p.waterCount,
        wateredAt: Number(p.wateredAt) || 0,
        plantedAt: Number(p.plantedAt) || 0,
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

  /** 캐릭터 동작 표시 (ms 가 있으면 그 뒤 저절로 끝남) */
  private setAction(sessionId: string, player: PlayerState, action: PlayerAction | '', ms = 0) {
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
