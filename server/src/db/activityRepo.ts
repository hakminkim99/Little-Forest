/**
 * 8단계 DB 작업: 주민 대화(친밀도·선물), 채집 쿨타임, 낚시 보상, 텃밭.
 * 모두 supabase/migrations/20261210000000_villagers_activities.sql 의 lf_* 함수 호출 (service_role 전용).
 */
import type { GardenPlot, PlayerProgress, Reward } from '@little-forest/shared';
import type { Db } from './db';
import type { Result } from './villageRepo';

export interface TalkResult {
  visitsBefore: number;
  lastTalkAt: string | null;
  now: string;
  gift: Reward | null;
  refill: boolean;
  newEntries: string[];
  progress: PlayerProgress;
}

export type GatherResult =
  | { ok: true; readyAt: number; newEntries: string[]; progress: PlayerProgress }
  | { ok: false; code: 'cooldown'; readyAt: number }
  | { ok: false; code: string };

export function activityRepo(db: Db) {
  return {
    talkVillager: (
      userId: string,
      villageId: string,
      villagerId: string,
      firstGift: Reward | null,
      refill: { reward: Reward; item: string; cooldownS: number } | null,
    ) =>
      db.rpc<Result<TalkResult>>('lf_talk_villager', {
        p_user: userId,
        p_village: villageId,
        p_villager: villagerId,
        p_first_gift: firstGift,
        p_refill: refill?.reward ?? null,
        p_refill_item: refill?.item ?? null,
        p_refill_cooldown_s: refill?.cooldownS ?? 0,
      }),
    gather: (userId: string, villageId: string, spotId: string, reward: Reward, cooldownS: number) =>
      db.rpc<GatherResult>('lf_gather', { p_user: userId, p_village: villageId, p_spot: spotId, p_reward: reward, p_cooldown_s: cooldownS }),
    getGatherState: (userId: string, villageId: string) =>
      db.rpc<Result<{ now: number; cooldowns: Record<string, number> }>>('lf_get_gather_state', { p_user: userId, p_village: villageId }),
    grantCatch: (userId: string, villageId: string, reward: Reward) =>
      db.rpc<Result<{ newEntries: string[]; progress: PlayerProgress }>>('lf_grant_catch', { p_user: userId, p_village: villageId, p_reward: reward }),
    gardenGet: (villageId: string) => db.rpc<Result<{ now: number; plots: GardenPlot[] }>>('lf_garden_get', { p_village: villageId }),
    gardenPlant: (userId: string, villageId: string, plotId: string, seedItem: string, flowerId: string) =>
      db.rpc<Result<{ plot: GardenPlot; progress: PlayerProgress }>>('lf_garden_plant', {
        p_user: userId,
        p_village: villageId,
        p_plot: plotId,
        p_seed: seedItem,
        p_flower: flowerId,
      }),
    gardenWater: (userId: string, villageId: string, plotId: string, growMs: number) =>
      db.rpc<Result<{ plot: GardenPlot }>>('lf_garden_water', { p_user: userId, p_village: villageId, p_plot: plotId, p_grow_ms: Math.round(growMs) }),
    gardenHarvest: (userId: string, villageId: string, plotId: string, reward: Reward, growMs: number) =>
      db.rpc<Result<{ newEntries: string[]; progress: PlayerProgress }>>('lf_garden_harvest', {
        p_user: userId,
        p_village: villageId,
        p_plot: plotId,
        p_reward: reward,
        p_grow_ms: Math.round(growMs),
      }),
  };
}

export type ActivityRepo = ReturnType<typeof activityRepo>;
