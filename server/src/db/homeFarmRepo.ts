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
  };
}

export type HomeFarmFail = { ok: false; code: string };
export type HomePlotsResult = { ok: true; balconyBuilt: boolean; plots: HomePlot[] } | HomeFarmFail;
export type BuildBalconyResult = { ok: true; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;
export type PlantResult = { ok: true; plot: HomePlot; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;
export type FertilizeResult = { ok: true; plot: HomePlot; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;
export type WaterResult = { ok: true; plot: HomePlot; duplicate?: boolean } | HomeFarmFail;
export type HarvestResult = { ok: true; reward: Reward; newEntries: string[]; progress: PlayerProgress; duplicate?: boolean } | HomeFarmFail;

type Raw<T> = ({ ok: true } & T) | { ok: false; code?: string };
const fail = (r: { code?: string }): HomeFarmFail => ({ ok: false, code: r.code ?? 'unknown' });

export function homeFarmRepo(db: Db) {
  return {
    /** 내 집 발코니 여부와 밭 칸 */
    async plots(userId: string, now: number): Promise<HomePlotsResult> {
      const r = await db.rpc<Raw<{ balconyBuilt: boolean; plots: RawPlot[] }>>('lf_home_plots', { p_user: userId });
      return r.ok ? { ok: true, balconyBuilt: r.balconyBuilt === true, plots: (r.plots ?? []).map((p) => toHomePlot(p, now)) } : fail(r);
    },

    /** 발코니 만들기: 도토리 차감 + 열기를 한 트랜잭션에서 (한 번만, 같은 요청 id 는 한 번만) */
    async buildBalcony(userId: string, requestId: string, cost: number): Promise<BuildBalconyResult> {
      const r = await db.rpc<Raw<{ progress: PlayerProgress; duplicate?: boolean }>>('lf_home_build_balcony', { p_user: userId, p_request: requestId, p_cost: cost });
      return r.ok ? { ok: true, progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) } : fail(r);
    },

    /** 심기: 씨앗 1개 차감 + 칸 기록. 작물(crop)은 게임 서버가 GARDEN_CROPS 표에서 정해 넘긴다 */
    async plant(userId: string, requestId: string, plotId: string, seedId: string, crop: string, now: number): Promise<PlantResult> {
      const r = await db.rpc<Raw<{ plot: RawPlot; progress: PlayerProgress; duplicate?: boolean }>>('lf_home_plot_plant', {
        p_user: userId, p_request: requestId, p_plot: plotId, p_seed: seedId, p_crop: crop,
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

    /** 비료 주기 (업데이트 20-B): 가방의 비료 1개를 쓰고 남은 성장 시간을 절반으로. growMs 는 서버 상수 HOME_GROW_MS */
    async fertilize(userId: string, requestId: string, plotId: string, growMs: number, now: number): Promise<FertilizeResult> {
      const r = await db.rpc<Raw<{ plot: RawPlot; progress: PlayerProgress; duplicate?: boolean }>>('lf_home_plot_fertilize', {
        p_user: userId, p_request: requestId, p_plot: plotId, p_grow_ms: growMs,
      });
      return r.ok ? { ok: true, plot: toHomePlot(r.plot, now), progress: r.progress, ...(r.duplicate ? { duplicate: true } : {}) } : fail(r);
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
