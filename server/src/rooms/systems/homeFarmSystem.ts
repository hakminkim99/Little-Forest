/**
 * 업데이트 20-A: 집 발코니 개인 밭 (서버 권한).
 *
 * - 밭 상태는 DB(home_plots)가 정답이고, 여기서는 "지금 집에 들어와 있는 주인의 밭" 을 메모리에 들고 있다가
 *   그 집 안에 있는 사람(주인·손님)에게만 HOME_FARM 으로 보낸다. 방 상태(schema)에는 넣지 않는다 → 다른 공간·마을에는 가지 않는다.
 * - 만들기·심기·물 주기·거두기는 집 주인이 자기 집 안에 있을 때만. 손님은 구경만 (요청이 와도 거절).
 * - 클라가 보내는 것은 요청 id·칸·씨앗 id 뿐이다. 작물(GARDEN_CROPS)·보상(harvestReward)·가격·성장 시간은 서버가 정한다.
 * - 도토리·씨앗·작물이 바뀌는 일은 DB 함수 한 번(한 트랜잭션)으로, 같은 요청 id 는 한 번만 처리된다.
 * 마을 공용 텃밭(activities.garden)과 규칙 표는 같이 쓰지만 상태는 완전히 따로다.
 */
import type { Client } from '@colyseus/core';
import {
  BALCONY_BUILD_COST,
  BALCONY_FENCE_DEFAULT,
  EVENT,
  HOME_HELP_DAILY_MAX,
  HOME_HELP_REWARD,
  HOME_HELP_REWARD_DAILY_MAX,
  getBalconyItem,
  isBalconyFenceId,
  isBalconySlot,
  isHomePlotUnlocked,
  nextHomePlotStage,
  GARDEN_CROPS,
  HOME_GROW_MS,
  HOME_PLOT_REACH,
  getCollectible,
  getHomePlot,
  harvestReward,
  hasTool,
  homePlotPoint,
  homeWaterNeighbor,
  WATERING_CAN_NOTE,
  isGardenSeed,
  isInSeason,
  gameTimeAt,
  withJosa,
  type ActivityResultEvent,
  type GardenSeedId,
  type HomeFarmEvent,
  type HomePlot,
  type PlayerProgress,
  type PlayerAction,
} from '@little-forest/shared';
import type { HomeFarmRepo } from '../../db/homeFarmRepo';
import type { PlayerState } from '../schema/VillageState';
import { describeReward, HARVEST_CHEER } from './activities';

export interface HomeFarmHost {
  repo: HomeFarmRepo;
  now(): number;
  random(): number;
  isFainted(sessionId: string): boolean;
  /** 이 사람이 "자기" 개인 집 안에 있으면 그 공간 id, 아니면 null (서버가 등록한 집·배치와 맞을 때만) */
  ownHomeSpace(player: PlayerState): string | null;
  /** 발코니를 열면 안 되는 이유 (가구가 유리문 앞을 막음 등). 없으면 null */
  balconyBlocked(userId: string): string | null;
  /** 손님이 지금 어느 집(주인 userId)에 놀러 와 있는지. 없으면 null (서버가 등록한 방문만) */
  guestOwner(player: PlayerState): string | null;
  /** 발코니가 열렸다 → 서버 실내·배치를 새로 만들고 주인 화면에 알린다 */
  onBalconyBuilt(userId: string): void;
  sendTo(sessionId: string, type: string, payload: unknown): void;
  /** 이 공간 안에 있는 사람 모두에게 (주인·손님) */
  sendToSpace(space: string, type: string, payload: unknown): void;
  sendProgress(userId: string, progress: PlayerProgress): void;
  setAction(sessionId: string, player: PlayerState, action: PlayerAction | '', ms: number): void;
}

interface Farm {
  space: string;
  balconyBuilt: boolean;
  plots: Map<string, HomePlot>;
  /** 업데이트 21-A: 열린 칸 수·울타리 색·가구·친구 물 주기 허용 */
  plotCount: number;
  fence: string;
  items: Map<number, string>;
  help: boolean;
}

/** 같은 사람의 요청 사이 최소 간격 */
export const HOME_FARM_COOLDOWN_MS = 500;
/** 칸에 손이 닿는 거리 (화면 위치가 조금 앞서 있을 수 있어 여유) */
const REACH_SLACK = 0.5;

const ERRORS: Record<string, string> = {
  no_home: '내 집 정보를 찾을 수 없어요.',
  already_built: '이미 발코니를 만들었어요.',
  not_enough: '도토리가 모자라요. (발코니 만들기 🌰 ' + BALCONY_BUILD_COST + '개)',
  no_balcony: '발코니를 먼저 만들어 주세요.',
  occupied: '이미 심어 둔 칸이에요.',
  no_seed: '그 씨앗이 가방에 없어요.',
  empty: '빈 칸이에요.',
  not_thirsty: '지금은 물이 충분해요. 조금 기다리면 자라요.',
  not_ready: '아직 다 자라지 않았어요.',
  request_conflict: '이미 다른 요청에 쓴 id 예요. 다시 시도해 주세요.',
  bad_request: '요청이 올바르지 않아요.',
  bad_reward: '보상을 확인하지 못했어요.',
  not_growing: '물을 준 뒤 자라는 중인 칸에만 비료를 줄 수 있어요.',
  already_fertilized: '이 칸에는 이미 비료를 줬어요.',
  no_fertilizer: '가방에 비료가 없어요. 포근이에게서 살 수 있어요.',
  locked: '아직 열리지 않은 칸이에요. 발코니에서 밭을 늘릴 수 있어요.',
  max_plots: '밭을 더 늘릴 수 없어요.',
  help_off: '이 집 주인이 친구 물 주기를 아직 열지 않았어요.',
  help_full: '오늘은 이 집을 충분히 도와줬어요. 내일 또 도와줘요!',
  self: '내 집 밭은 직접 돌봐요.',
  slot_taken: '그 자리에는 이미 가구가 있어요.',
};


export class HomeFarmSystem {
  /** 집 주인 userId → 지금 열려 있는 그 집의 밭 */
  private farms = new Map<string, Farm>();
  private busy = new Set<string>();
  private lastAt = new Map<string, number>();

  constructor(private host: HomeFarmHost) {}

  /** 주인이 집에 들어왔을 때: DB 에서 밭을 읽어 둔다. 못 읽으면 빈 밭(발코니 여부는 집 정보 값)으로 시작 */
  async load(userId: string, space: string, balconyBuilt: boolean): Promise<void> {
    let farm: Farm = { space, balconyBuilt, plots: new Map(), plotCount: 6, fence: BALCONY_FENCE_DEFAULT, items: new Map(), help: false };
    try {
      const r = await this.host.repo.plots(userId, this.host.now());
      if (r.ok) {
        farm = {
          space,
          balconyBuilt: r.balconyBuilt,
          plots: new Map(r.plots.map((p) => [p.plotId, p])),
          plotCount: r.plotCount,
          fence: isBalconyFenceId(r.fence) ? r.fence : BALCONY_FENCE_DEFAULT,
          items: new Map(r.items.filter((i) => isBalconySlot(i.slot) && getBalconyItem(i.kind)).map((i) => [i.slot, i.kind])),
          help: r.help,
        };
      }
      else console.error(`[homeFarm] 밭 읽기 거절 (${userId}): ${r.code}`);
    } catch (e) {
      console.error('[homeFarm] 밭 읽기 실패:', e);
    }
    this.farms.set(userId, farm);
  }

  /** 주인이 집에서 나갔다 */
  release(userId: string): void {
    this.farms.delete(userId);
    this.lastAt.delete(userId);
  }

  /** 지금 이 집 밭 (테스트·진단용) */
  farmOf(userId: string): Readonly<Farm> | null {
    return this.farms.get(userId) ?? null;
  }

  private snapshot(farm: Farm): HomeFarmEvent {
    return {
      space: farm.space,
      balconyBuilt: farm.balconyBuilt,
      plotCount: farm.plotCount,
      fence: farm.fence,
      items: [...farm.items.entries()].sort((a, b) => a[0] - b[0]).map(([slot, kind]) => ({ slot, kind })),
      help: farm.help,
      plots: [...farm.plots.values()].sort((a, b) => a.plotId.localeCompare(b.plotId)).map((p) => ({ ...p })),
      serverNow: this.host.now(),
    };
  }

  /** 이 연결에만 (집에 막 들어온 주인·손님) */
  sendTo(sessionId: string, ownerUserId: string): void {
    const farm = this.farms.get(ownerUserId);
    if (farm) this.host.sendTo(sessionId, EVENT.HOME_FARM, this.snapshot(farm));
  }

  private broadcast(farm: Farm): void {
    this.host.sendToSpace(farm.space, EVENT.HOME_FARM, this.snapshot(farm));
  }

  // ───────────── 공통 검사 ─────────────

  private ok(client: Client, message: string, extra: Partial<ActivityResultEvent> = {}): void {
    client.send(EVENT.ACTIVITY_RESULT, { kind: 'garden', ok: true, message, ...extra } satisfies ActivityResultEvent);
  }

  private no(client: Client, message: string): void {
    client.send(EVENT.ACTIVITY_RESULT, { kind: 'garden', ok: false, message } satisfies ActivityResultEvent);
  }

  private fail(client: Client, code: string): void {
    this.no(client, ERRORS[code] ?? '지금은 할 수 없어요.');
  }

  /** 주인이 자기 집 안에서 할 수 있는 상태인지. 통과하면 그 집 밭, 아니면 null (안내는 이미 보냈다) */
  private guard(client: Client, player: PlayerState): Farm | null {
    const space = this.host.ownHomeSpace(player);
    const farm = this.farms.get(player.userId);
    if (!space || !farm || farm.space !== space) {
      this.no(client, '내 집 발코니에서만 할 수 있어요. 친구 집의 밭은 구경만 할 수 있어요.');
      return null;
    }
    if (player.hp <= 0 || this.host.isFainted(client.sessionId)) {
      this.no(client, '기절한 동안에는 할 수 없어요.');
      return null;
    }
    if (player.furnitureAction || (player.action && player.action !== '')) {
      this.no(client, '하던 일을 먼저 마쳐 주세요.');
      return null;
    }
    const now = this.host.now();
    if (now - (this.lastAt.get(player.userId) ?? -Infinity) < HOME_FARM_COOLDOWN_MS) {
      this.no(client, '조금만 천천히 해 주세요.');
      return null;
    }
    return farm;
  }

  private begin(userId: string): boolean {
    if (this.busy.has(userId)) return false;
    this.busy.add(userId);
    this.lastAt.set(userId, this.host.now());
    return true;
  }

  // ───────────── 발코니 만들기 ─────────────

  async build(client: Client, player: PlayerState, requestId: string): Promise<void> {
    const farm = this.guard(client, player);
    if (!farm) return;
    if (farm.balconyBuilt) return this.fail(client, 'already_built');
    const blocked = this.host.balconyBlocked(player.userId);
    if (blocked) return this.no(client, blocked);
    if (!this.begin(player.userId)) return;
    try {
      const r = await this.host.repo.buildBalcony(player.userId, requestId, BALCONY_BUILD_COST);
      if (!r.ok) return this.fail(client, r.code);
      this.host.sendProgress(player.userId, r.progress);
      // 집을 나갔다 오는 동안 사라졌을 수 있다 (DB 에는 저장됐으니 다음 입장 때 열려 있다)
      const now = this.farms.get(player.userId);
      if (!now) return;
      now.balconyBuilt = true;
      this.host.onBalconyBuilt(player.userId);
      this.broadcast(now);
      this.ok(client, '발코니가 완성됐어요! 🌱 유리문을 열고 나가 씨앗을 심어 보세요. 뒤쪽 난간 앞에서는 🎨 꾸미기도 할 수 있어요.');
    } catch (e) {
      console.error('[homeFarm] 발코니 만들기 실패:', e);
      this.no(client, '발코니를 저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }

  // ───────────── 밭 ─────────────

  /** 칸·거리 검사까지 통과한 칸 정의 */
  private plotGuard(client: Client, player: PlayerState, plotId: string): { farm: Farm; x: number; z: number } | null {
    const def = getHomePlot(plotId);
    if (!def) {
      this.no(client, '밭 칸을 찾을 수 없어요.');
      return null;
    }
    const farm = this.guard(client, player);
    if (!farm) return null;
    if (!farm.balconyBuilt) {
      this.fail(client, 'no_balcony');
      return null;
    }
    if (!isHomePlotUnlocked(plotId, farm.plotCount)) {
      this.fail(client, 'locked');
      return null;
    }
    const at = homePlotPoint(def);
    if (Math.hypot(player.x - at.x, player.z - at.z) > HOME_PLOT_REACH + REACH_SLACK) {
      this.no(client, '밭에 조금 더 가까이 가 주세요.');
      return null;
    }
    return { farm, x: at.x, z: at.z };
  }

  async plant(client: Client, player: PlayerState, msg: { requestId: string; plotId: string; seedId: string }): Promise<void> {
    if (!isGardenSeed(msg.seedId)) return this.no(client, '밭에 심을 수 없는 거예요.');
    const g = this.plotGuard(client, player, msg.plotId);
    if (!g) return;
    if (g.farm.plots.has(msg.plotId)) return this.fail(client, 'occupied');
    if (!this.begin(player.userId)) return;
    try {
      const seed = msg.seedId as GardenSeedId;
      player.rotY = Math.atan2(g.x - player.x, g.z - player.z);
      this.host.setAction(client.sessionId, player, 'plant', 1400);
      // 업데이트 22-B: 제철인지는 서버 시각의 계절로 서버가 정한다
      const inSeason = isInSeason(seed, gameTimeAt(this.host.now()).season);
      const r = await this.host.repo.plant(player.userId, msg.requestId, msg.plotId, seed, GARDEN_CROPS[seed].crop, this.host.now(), inSeason);
      if (!r.ok) return this.fail(client, r.code);
      this.host.sendProgress(player.userId, r.progress);
      const farm = this.farms.get(player.userId);
      if (farm) {
        farm.plots.set(r.plot.plotId, r.plot);
        this.broadcast(farm);
      }
      this.ok(client, `${withJosa(getCollectible(seed)?.name ?? '씨앗', '을/를')} 심었어요! 물을 주면 새싹이 나요. 💧${inSeason ? ' 🌸 지금 제철이라 더 빨리 자라요!' : ''}`);
    } catch (e) {
      console.error('[homeFarm] 심기 실패:', e);
      this.no(client, '밭을 저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }

  /** 업데이트 26-A: 구리 물뿌리개가 있으면 같이 물을 줄 옆 칸 (서버가 고른다, 없으면 null) */
  private waterNeighbor(player: PlayerState, farm: Farm, plotId: string): string | null {
    if (!hasTool(player.tools, 'copper_watering_can')) return null;
    return homeWaterNeighbor(plotId, farm.plots.values(), farm.plotCount, this.host.now());
  }

  async water(client: Client, player: PlayerState, msg: { requestId: string; plotId: string }): Promise<void> {
    const g = this.plotGuard(client, player, msg.plotId);
    if (!g) return;
    if (!g.farm.plots.has(msg.plotId)) return this.fail(client, 'empty');
    if (!this.begin(player.userId)) return;
    try {
      player.rotY = Math.atan2(g.x - player.x, g.z - player.z);
      this.host.setAction(client.sessionId, player, 'water', 1600);
      const neighborId = this.waterNeighbor(player, g.farm, msg.plotId);
      const r = neighborId
        ? await this.host.repo.waterPair(player.userId, msg.requestId, msg.plotId, neighborId, HOME_GROW_MS, this.host.now())
        : await this.host.repo.water(player.userId, msg.requestId, msg.plotId, HOME_GROW_MS, this.host.now());
      if (!r.ok) return this.fail(client, r.code);
      const farm = this.farms.get(player.userId);
      if (farm) {
        farm.plots.set(r.plot.plotId, r.plot);
        // 같은 요청이 다시 온 것이면 옆 칸은 그대로 둔다 (예전 결과로 되돌리지 않게)
        if (r.neighbor && !r.duplicate) farm.plots.set(r.neighbor.plotId, r.neighbor);
        this.broadcast(farm);
      }
      const watered = r.plot.waterCount >= 2 ? '물을 줬어요! 시간이 지나면 다 자라요. 🌼' : '물을 줬어요! 새싹이 쑥쑥 자라고 있어요. 🌱';
      this.ok(client, r.neighbor ? `${watered} ${WATERING_CAN_NOTE}` : watered);
    } catch (e) {
      console.error('[homeFarm] 물 주기 실패:', e);
      this.no(client, '밭을 저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }

  /** 업데이트 20-B: 비료 주기. 남은 시간 절반·칸마다 한 번·가방의 비료 1개는 DB(lf_home_plot_fertilize)가 정한다 */
  async fertilize(client: Client, player: PlayerState, msg: { requestId: string; plotId: string }): Promise<void> {
    const g = this.plotGuard(client, player, msg.plotId);
    if (!g) return;
    if (!g.farm.plots.has(msg.plotId)) return this.fail(client, 'empty');
    if (!this.begin(player.userId)) return;
    try {
      player.rotY = Math.atan2(g.x - player.x, g.z - player.z);
      const r = await this.host.repo.fertilize(player.userId, msg.requestId, msg.plotId, HOME_GROW_MS, this.host.now());
      if (!r.ok) return this.fail(client, r.code);
      this.host.sendProgress(player.userId, r.progress);
      const farm = this.farms.get(player.userId);
      if (farm) {
        farm.plots.set(r.plot.plotId, r.plot);
        this.broadcast(farm);
      }
      this.ok(client, '비료를 줬어요! 자라는 시간이 절반으로 줄었어요. 🌿');
    } catch (e) {
      console.error('[homeFarm] 비료 주기 실패:', e);
      this.no(client, '밭을 저장하지 못했어요. 비료는 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }

  // ───────────── 업데이트 21-A: 꾸미기·밭 늘리기·친구 물 주기 ─────────────

  /** 발코니가 열린 내 집에서 주인만 하는 일의 공통 검사 (유리문 건너편이든 방 안이든 집 안이면 된다) */
  private ownerGuard(client: Client, player: PlayerState): Farm | null {
    const farm = this.guard(client, player);
    if (!farm) return null;
    if (!farm.balconyBuilt) {
      this.fail(client, 'no_balcony');
      return null;
    }
    return farm;
  }

  /** 울타리 색 (무료) */
  async setFence(client: Client, player: PlayerState, colorId: string): Promise<void> {
    if (!isBalconyFenceId(colorId)) return this.no(client, '그 색은 고를 수 없어요.');
    const farm = this.ownerGuard(client, player);
    if (!farm) return;
    if (!this.begin(player.userId)) return;
    try {
      const r = await this.host.repo.setFence(player.userId, colorId);
      if (!r.ok) return this.fail(client, r.code);
      const now = this.farms.get(player.userId);
      if (now) {
        now.fence = r.fence;
        this.broadcast(now);
      }
      this.ok(client, '울타리 색을 바꿨어요! 🎨');
    } catch (e) {
      console.error('[homeFarm] 울타리 색 실패:', e);
      this.no(client, '저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }

  /** 친구 물 주기 허용 켜기·끄기 */
  async setHelp(client: Client, player: PlayerState, on: boolean): Promise<void> {
    const farm = this.ownerGuard(client, player);
    if (!farm) return;
    if (!this.begin(player.userId)) return;
    try {
      const r = await this.host.repo.setHelp(player.userId, on);
      if (!r.ok) return this.fail(client, r.code);
      const now = this.farms.get(player.userId);
      if (now) {
        now.help = r.help;
        this.broadcast(now);
      }
      this.ok(client, r.help ? '친구가 밭에 물을 줘도 돼요! 🤝 (심기·거두기는 나만 해요)' : '이제 물 주기는 나만 해요.');
    } catch (e) {
      console.error('[homeFarm] 친구 물 주기 설정 실패:', e);
      this.no(client, '저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }

  /** 가구 놓기(kind 가 있으면 사서 놓기, 값은 서버 표에서) · 치우기(kind 가 null) */
  async setItem(client: Client, player: PlayerState, msg: { requestId: string; slot: number; kind: string | null }): Promise<void> {
    if (!isBalconySlot(msg.slot)) return this.no(client, '그 자리에는 놓을 수 없어요.');
    const def = msg.kind === null ? null : getBalconyItem(msg.kind);
    if (msg.kind !== null && !def) return this.no(client, '그 가구는 살 수 없어요.');
    const farm = this.ownerGuard(client, player);
    if (!farm) return;
    if (def && farm.items.has(msg.slot)) return this.fail(client, 'slot_taken');
    if (!this.begin(player.userId)) return;
    try {
      const r = await this.host.repo.setItem(player.userId, msg.requestId, msg.slot, def ? def.id : null, def ? def.price : null);
      if (!r.ok) return this.fail(client, r.code);
      this.host.sendProgress(player.userId, r.progress);
      const now = this.farms.get(player.userId);
      if (now) {
        if (def) now.items.set(msg.slot, def.id);
        else now.items.delete(msg.slot);
        this.broadcast(now);
      }
      this.ok(client, def ? `${def.emoji} ${def.name}을(를) 놓았어요!` : '가구를 치웠어요.');
    } catch (e) {
      console.error('[homeFarm] 가구 실패:', e);
      this.no(client, '저장하지 못했어요. 도토리는 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }

  /** 밭 늘리기 (한 단계씩, 값은 서버 표) */
  async expand(client: Client, player: PlayerState, requestId: string): Promise<void> {
    const farm = this.ownerGuard(client, player);
    if (!farm) return;
    const next = nextHomePlotStage(farm.plotCount);
    if (!next) return this.fail(client, 'max_plots');
    if (!this.begin(player.userId)) return;
    try {
      const r = await this.host.repo.expand(player.userId, requestId, next.count, next.cost);
      if (!r.ok) return this.fail(client, r.code);
      this.host.sendProgress(player.userId, r.progress);
      const now = this.farms.get(player.userId);
      if (now) {
        now.plotCount = r.plotCount;
        this.broadcast(now);
      }
      this.ok(client, `밭이 ${r.plotCount}칸이 됐어요! 🌱`);
    } catch (e) {
      console.error('[homeFarm] 밭 늘리기 실패:', e);
      this.no(client, '저장하지 못했어요. 도토리는 그대로예요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }

  /** 손님이 대신 물 주기: 놀러 온 집의 주인 밭에 물만. 허용·한도·보상은 DB 가 확인한다 */
  async helpWater(client: Client, player: PlayerState, msg: { requestId: string; plotId: string }): Promise<void> {
    const ownerId = this.host.guestOwner(player);
    const farm = ownerId ? this.farms.get(ownerId) : undefined;
    const def = getHomePlot(msg.plotId);
    if (!ownerId || !farm || farm.space !== player.space || !def) {
      return this.no(client, '친구 집 발코니에서만 할 수 있어요.');
    }
    if (player.hp <= 0 || this.host.isFainted(client.sessionId)) return this.no(client, '기절한 동안에는 할 수 없어요.');
    if (player.furnitureAction || (player.action && player.action !== '')) return this.no(client, '하던 일을 먼저 마쳐 주세요.');
    if (!farm.balconyBuilt) return this.fail(client, 'no_balcony');
    if (!farm.help) return this.fail(client, 'help_off');
    if (!isHomePlotUnlocked(msg.plotId, farm.plotCount)) return this.fail(client, 'locked');
    if (!farm.plots.has(msg.plotId)) return this.fail(client, 'empty');
    const at = homePlotPoint(def);
    if (Math.hypot(player.x - at.x, player.z - at.z) > HOME_PLOT_REACH + REACH_SLACK) return this.no(client, '밭에 조금 더 가까이 가 주세요.');
    const now0 = this.host.now();
    if (now0 - (this.lastAt.get(player.userId) ?? -Infinity) < HOME_FARM_COOLDOWN_MS) return this.no(client, '조금만 천천히 해 주세요.');
    if (!this.begin(player.userId)) return;
    try {
      player.rotY = Math.atan2(at.x - player.x, at.z - player.z);
      this.host.setAction(client.sessionId, player, 'water', 1600);
      const neighborId = this.waterNeighbor(player, farm, msg.plotId);
      const r = neighborId
        ? await this.host.repo.helpWaterPair(
            player.userId, ownerId, msg.requestId, msg.plotId, neighborId, HOME_GROW_MS, HOME_HELP_REWARD, HOME_HELP_DAILY_MAX, HOME_HELP_REWARD_DAILY_MAX, this.host.now(),
          )
        : await this.host.repo.helpWater(
            player.userId, ownerId, msg.requestId, msg.plotId, HOME_GROW_MS, HOME_HELP_REWARD, HOME_HELP_DAILY_MAX, HOME_HELP_REWARD_DAILY_MAX, this.host.now(),
          );
      if (!r.ok) return this.fail(client, r.code);
      this.host.sendProgress(player.userId, r.progress);
      const live = this.farms.get(ownerId);
      if (live) {
        live.plots.set(r.plot.plotId, r.plot);
        if (r.neighbor && !r.duplicate) live.plots.set(r.neighbor.plotId, r.neighbor);
        this.broadcast(live);
      }
      const helped = r.rewarded > 0 ? `친구 밭에 물을 줬어요! 🤝 고마워서 🌰 ${r.rewarded}개를 받았어요.` : '친구 밭에 물을 줬어요! 🤝 (오늘 받을 수 있는 도토리는 다 받았어요)';
      this.ok(client, r.neighbor ? `${helped} ${WATERING_CAN_NOTE}` : helped);
    } catch (e) {
      console.error('[homeFarm] 친구 물 주기 실패:', e);
      this.no(client, '저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }

  async harvest(client: Client, player: PlayerState, msg: { requestId: string; plotId: string }): Promise<void> {
    const g = this.plotGuard(client, player, msg.plotId);
    if (!g) return;
    const plot = g.farm.plots.get(msg.plotId);
    if (!plot) return this.fail(client, 'empty');
    if (!isGardenSeed(plot.seedId)) return this.fail(client, 'bad_reward');
    if (!this.begin(player.userId)) return;
    try {
      const seed = plot.seedId as GardenSeedId;
      // 보상은 서버가 보상표에서 뽑는다 (다 자랐는지는 DB 시각으로 확인된다)
      const reward = harvestReward(seed, () => this.host.random(), plot.inSeason === true);
      player.rotY = Math.atan2(g.x - player.x, g.z - player.z);
      this.host.setAction(client.sessionId, player, 'harvest', 1200);
      const r = await this.host.repo.harvest(player.userId, msg.requestId, msg.plotId, reward, HOME_GROW_MS);
      if (!r.ok) return this.fail(client, r.code);
      this.host.sendProgress(player.userId, r.progress);
      const farm = this.farms.get(player.userId);
      if (farm) {
        farm.plots.delete(msg.plotId);
        this.broadcast(farm);
      }
      this.ok(client, `${HARVEST_CHEER[seed]} ${describeReward(r.reward)}`, { reward: r.reward, newEntries: r.newEntries });
    } catch (e) {
      console.error('[homeFarm] 거두기 실패:', e);
      this.no(client, '밭을 저장하지 못했어요. 잠시 후 다시 해 주세요.');
    } finally {
      this.busy.delete(player.userId);
    }
  }
}
