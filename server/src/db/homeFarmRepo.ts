/**
 * 집 발코니 개인 밭 DB 작업 (업데이트 20-A). supabase/migrations/20270103000000_home_balcony_farm.sql 의
 * lf_home_build_balcony / lf_home_plots / lf_home_plot_* 호출 (service_role 전용).
 *
 * userId 는 반드시 서버가 검증한 사용자 id 다. 집은 userId 의 집으로만 정해진다 — 집 id·소유자 id 를 받지 않는다.
 * 시각은 DB 가 "몇 ms 전" 으로 준다 → 게임 서버가 자기 시계 기준으로 바꾼다 (두 시계가 조금 달라도 괜찮게).
 */
import type { HomePlot, PlayerProgress, Reward } from '@little-forest/shared';
import type { Db } from './db';

interface RawPlot {
  plotId: string;
  seedId: string;
  cropId: string;
  waterCount: number;
  wateredAgoMs: number | null;
  fertilized?: boolean;
  /** 업데이트 22-B */
  inSeason?: boolean;
}

/** DB 칸 → 서버 시계 기준 칸 */
export function toHomePlot(raw: RawPlot, now: number): HomePlot {
  return {
    plotId: raw.plotId,
    seedId: raw.seedId,
    cropId: raw.cropId,
    waterCount: raw.waterCount,
    wateredAt: raw.wateredAgoMs === null || raw.wateredAgoMs === undefined ? 0 : now - raw.wateredAgoMs,
    ...(raw.fertilized ? { fertilized: true } : {}),
    ...(raw.inSeason ? { inSeason: true } : {}),
  };
}

export type HomeFarmFail = { ok: false; code: string };
export interface HomeDeco {
  /** 열린 밭 칸 수 (6·8·10) */
  plotCount: number;
  fence: string;
  items: { slot: number; kind: string }[];
  help: boolean;
}
export type HomePlotsResult = ({ ok: true; balconyBuilt: boolean; plots: HomePlot[] } & HomeDeco) | HomeFarmFail;
export type FenceResult = { ok: true; fence: string } | HomeFarmFail;
export type HelpSetResult = { ok: true; help: boolean } | HomeFarmFail;
export type ItemResult = { ok: true; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;
export type ExpandResult = { ok: true; plotCount: number; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;
export type HelpWaterResult = { ok: true; plot: HomePlot; rewarded: number; progress: PlayerProgress; duplicate?: boolean; neighbor?: HomePlot } | HomeFarmFail;
export type BuildBalconyResult = { ok: true; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;
export type PlantResult = { ok: true; plot: HomePlot; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;
export type FertilizeResult = { ok: true; plot: HomePlot; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;
/** neighbor: 업데이트 26-A 구리 물뿌리개로 같이 물을 준 옆 칸 */
export type WaterResult = { ok: true; plot: HomePlot; duplicate?: boolean; neighbor?: HomePlot } | HomeFarmFail;
export type HarvestResult = { ok: true; reward: Reward; newEntries: string[]; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;

type Raw<T> = ({ ok: true } & T) | { ok: false; code?: string };
const fail = (r: { code?: string }): HomeFarmFail => ({ ok: false, code: r.code ?? 'unknown' });

export function homeFarmRepo(db: Db) {
  return {
    /** 내 집 발코니 여부와 밭 칸 */
    async plots(userId: string, now: number): Promise<HomePlotsResult> {
      const r = await db.rpc<Raw<{ balconyBuilt: boolean; plots: RawPlot[]; plotCount?: number; fence?: string; help?: boolean; items?: { slot: number; kind: string }[] }>>('lf_home_plots', { p_user: userId });
      return r.ok
        ? {
            ok: true,
            balconyBuilt: r.balconyBuilt === true,
            plots: (r.plots ?? []).map((p) => toHomePlot(p, now)),
            plotCount: typeof r.plotCount === 'number' ? r.plotCount : 6,
            fence: typeof r.fence === 'string' ? r.fence : 'cream',
            items: Array.isArray(r.items) ? r.items : [],
            help: r.help === true,
          }
        : fail(r);
    },

    /** 발코니 만들기: 도토리 차감 + 열기를 한 트랜잭션에서 (한 번만, 같은 요청 id 는 한 번만) */
    async buildBalcony(userId: string, requestId: string, cost: number): Promise<BuildBalconyResult> {
      const r = await db.rpc<Raw<{ progress: PlayerProgress; duplicate?: boolean }>>('lf_home_build_balcony', { p_user: userId, p_request: requestId, p_cost: cost });
      return r.ok ? { ok: true, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) } : fail(r);
    },

    /** 심기: 씨앗 1개 차감 + 칸 기록. 작물(crop)은 게임 서버가 GARDEN_CROPS 표에서 정해 넘긴다 */
    /** 업데이트 22-B: 제철 여부(inSeason)는 게임 서버가 서버 시각으로 정해 넘긴다 (lf_home_plot_plant_season) */
    async plant(userId: string, requestId: string, plotId: string, seedId: string, crop: string, now: number, inSeason = false): Promise<PlantResult> {
      const r = await db.rpc<Raw<{ plot: RawPlot; progress: PlayerProgress; duplicate?: boolean }>>('lf_home_plot_plant_season', {
        p_user: userId, p_request: requestId, p_plot: plotId, p_seed: seedId, p_crop: crop, p_in_season: inSeason,
      });
      return r.ok ? { ok: true, plot: toHomePlot(r.plot, now), progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) } : fail(r);
    },

    /** 물 주기 (growMs 는 서버 상수 HOME_GROW_MS) */
    async water(userId: string, requestId: string, plotId: string, growMs: number, now: number): Promise<WaterResult> {
      const r = await db.rpc<Raw<{ plot: RawPlot; duplicate?: boolean }>>('lf_home_plot_water', {
        p_user: userId, p_request: requestId, p_plot: plotId, p_grow_ms: growMs,
      });
      return r.ok ? { ok: true, plot: toHomePlot(r.plot, now), ...(r.duplicate ? { duplicate: true } : {}) } : fail(r);
    },

    /** 업데이트 26-A: 구리 물뿌리개 — 고른 칸 + 옆 칸 (도구·옆 칸 상태는 DB 가 다시 확인, 안 되면 고른 칸만) */
    async waterPair(userId: string, requestId: string, plotId: string, neighborId: string, growMs: number, now: number): Promise<WaterResult> {
      const r = await db.rpc<Raw<{ plot: RawPlot; neighbor: RawPlot | null; duplicate?: boolean }>>('lf_home_plot_water_pair', {
        p_user: userId, p_request: requestId, p_plot: plotId, p_neighbor: neighborId, p_grow_ms: growMs,
      });
      return r.ok
        ? { ok: true, plot: toHomePlot(r.plot, now), ...(r.neighbor ? { neighbor: toHomePlot(r.neighbor, now) } : {}), ...(r.duplicate ? { duplicate: true } : {}) }
        : fail(r);
    },

    /** 비료 주기 (업데이트 20-B): 가방의 비료 1개를 쓰고 남은 성장 시간을 절반으로. growMs 는 서버 상수 HOME_GROW_MS */
    async fertilize(userId: string, requestId: string, plotId: string, growMs: number, now: number): Promise<FertilizeResult> {
      const r = await db.rpc<Raw<{ plot: RawPlot; progress: PlayerProgress; duplicate?: boolean }>>('lf_home_plot_fertilize', {
        p_user: userId, p_request: requestId, p_plot: plotId, p_grow_ms: growMs,
      });
      return r.ok ? { ok: true, plot: toHomePlot(r.plot, now), progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) } : fail(r);
    },

    /** 업데이트 21-A: 울타리 색 (무료) */
    async setFence(userId: string, fence: string): Promise<FenceResult> {
      const r = await db.rpc<Raw<{ fence: string }>>('lf_home_balcony_fence', { p_user: userId, p_fence: fence });
      return r.ok ? { ok: true, fence: r.fence } : fail(r);
    },

    /** 업데이트 21-A: 친구 물 주기 허용 켜기·끄기 */
    async setHelp(userId: string, on: boolean): Promise<HelpSetResult> {
      const r = await db.rpc<Raw<{ help: boolean }>>('lf_home_set_help', { p_user: userId, p_on: on });
      return r.ok ? { ok: true, help: r.help === true } : fail(r);
    },

    /** 업데이트 21-A: 가구 놓기(kind + cost: 도토리 차감) · 치우기(kind·cost 가 null) */
    async setItem(userId: string, requestId: string, slot: number, kind: string | null, cost: number | null): Promise<ItemResult> {
      const r = await db.rpc<Raw<{ progress: PlayerProgress; duplicate?: boolean }>>('lf_home_balcony_item', {
        p_user: userId, p_request: requestId, p_slot: slot, p_kind: kind, p_cost: cost,
      });
      return r.ok ? { ok: true, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) } : fail(r);
    },

    /** 업데이트 21-A: 밭 늘리기 (한 단계씩, 도토리 차감) */
    async expand(userId: string, requestId: string, to: number, cost: number): Promise<ExpandResult> {
      const r = await db.rpc<Raw<{ plotCount: number; progress: PlayerProgress; duplicate?: boolean }>>('lf_home_balcony_expand', {
        p_user: userId, p_request: requestId, p_to: to, p_cost: cost,
      });
      return r.ok ? { ok: true, plotCount: r.plotCount, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) } : fail(r);
    },

    /** 업데이트 21-A: 손님(helper)이 주인(owner) 밭에 대신 물 주기. 한도·보상 값은 게임 서버 상수 */
    async helpWater(helperId: string, ownerId: string, requestId: string, plotId: string, growMs: number, reward: number, helpCap: number, rewardCap: number, now: number): Promise<HelpWaterResult> {
      const r = await db.rpc<Raw<{ plot: RawPlot; rewarded: number; progress: PlayerProgress; duplicate?: boolean }>>('lf_home_plot_water_help', {
        p_helper: helperId, p_owner: ownerId, p_request: requestId, p_plot: plotId, p_grow_ms: growMs, p_reward: reward, p_help_cap: helpCap, p_reward_cap: rewardCap,
      });
      return r.ok ? { ok: true, plot: toHomePlot(r.plot, now), rewarded: r.rewarded ?? 0, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) } : fail(r);
    },

    /** 업데이트 26-A: 손님이 구리 물뿌리개로 두 칸. 보상·횟수는 한 번만 */
    async helpWaterPair(helperId: string, ownerId: string, requestId: string, plotId: string, neighborId: string, growMs: number, reward: number, helpCap: number, rewardCap: number, now: number): Promise<HelpWaterResult> {
      const r = await db.rpc<Raw<{ plot: RawPlot; neighbor: RawPlot | null; rewarded: number; progress: PlayerProgress; duplicate?: boolean }>>('lf_home_plot_water_help_pair', {
        p_helper: helperId, p_owner: ownerId, p_request: requestId, p_plot: plotId, p_neighbor: neighborId, p_grow_ms: growMs, p_reward: reward, p_help_cap: helpCap, p_reward_cap: rewardCap,
      });
      return r.ok
        ? { ok: true, plot: toHomePlot(r.plot, now), ...(r.neighbor ? { neighbor: toHomePlot(r.neighbor, now) } : {}), rewarded: r.rewarded ?? 0, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) }
        : fail(r);
    },

    /** 거두기: 다 자랐는지는 DB 시각으로 확인한다. 보상은 게임 서버가 뽑아 넘긴다 */
    async harvest(userId: string, requestId: string, plotId: string, reward: Reward, growMs: number): Promise<HarvestResult> {
      const r = await db.rpc<Raw<{ reward: Reward; newEntries: string[]; progress: PlayerProgress; duplicate?: boolean }>>('lf_home_plot_harvest', {
        p_user: userId, p_request: requestId, p_plot: plotId, p_reward: reward, p_grow_ms: growMs,
      });
      return r.ok
        ? { ok: true, reward: r.reward, newEntries: Array.isArray(r.newEntries) ? r.newEntries : [], progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) }
        : fail(r);
    },
  };
}

export type HomeFarmRepo = ReturnType<typeof homeFarmRepo>;
