/**
 * 8단계 DB 작업: 주민 대화(친밀도·선물), 채집 쿨타임, 낚시 보상, 텃밭.
 * 모두 supabase/migrations/20261210000000_villagers_activities.sql 의 lf_* 함수 호출 (service_role 전용).
 */
import { randomUUID } from 'node:crypto';
import { GARDEN_HELP_DAILY_MAX, GARDEN_HELP_REWARD, GARDEN_HELP_REWARD_DAILY_MAX, type GardenPlot, type PlayerProgress, type QuestState, type Reward } from '@little-forest/shared';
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
  /**
   * quest: 이 채집으로 퀘스트 진행도가 바뀌었으면 새 상태 (Stage 5-4)
   * duplicate: 같은 사건 id 가 이미 저장돼 있었다 — 이번에는 아무것도 지급하지 않았다 (Stage 5-6)
   */
  | { ok: true; readyAt?: number; newEntries: string[]; progress: PlayerProgress; quest?: QuestState; duplicate?: boolean }
  | { ok: false; code: 'cooldown'; readyAt: number }
  /** void: 이 사건 id 는 "지급하지 않음"으로 확정돼 있다 (Stage 5-6) */
  | { ok: false; code: string };

/**
 * 결과를 모르는 채집 시도의 최종 결과 (Stage 5-6, lf_gather_resolve).
 * saved: 지급됨 (지금 진행 상태 포함) / void: 지급되지 않았고 앞으로도 지급되지 않는다
 */
export type GatherResolveResult =
  | { ok: true; status: 'saved'; progress: PlayerProgress; quest: QuestState }
  | { ok: true; status: 'void' }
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
    // Stage 5-4: 채집과 퀘스트 진행 기록을 한 트랜잭션으로 (lf_gather 를 그대로 부르고, 성공하면 퀘스트 기록).
    // 사건 id 는 서버가 만든다 — 같은 사건이 다시 와도 진행도는 한 번만 오른다
    gather: (userId: string, villageId: string, spotId: string, reward: Reward, cooldownS: number, eventId: string = randomUUID()) =>
      db.rpc<GatherResult>('lf_gather_tracked', {
        p_user: userId,
        p_village: villageId,
        p_spot: spotId,
        p_reward: reward,
        p_cooldown_s: cooldownS,
        p_event: eventId,
      }),
    // Stage 5-6: 응답을 못 받은 채집 시도의 결과 확인. 저장되지 않았으면 그 사건 id 를 "지급하지 않음"으로 확정한다
    resolveGather: (userId: string, eventId: string, spotId: string) =>
      db.rpc<GatherResolveResult>('lf_gather_resolve', { p_user: userId, p_event: eventId, p_spot: spotId }),
    // 업데이트 2: 낚시 지급과 퀘스트 기록('fish')을 한 트랜잭션으로. 사건 id 는 서버가 만든다 (진행도는 한 번만)
    grantCatch: (userId: string, villageId: string, reward: Reward, eventId: string = randomUUID()) =>
      db.rpc<Result<{ newEntries: string[]; progress: PlayerProgress; quest?: QuestState }>>('lf_grant_catch_tracked', {
        p_user: userId,
        p_village: villageId,
        p_reward: reward,
        p_event: eventId,
      }),
    // 업데이트 22-C: 곤충 잡기 — 어떤 곤충인지·잡았는지는 게임 서버가 정하고, DB 는 사건 id 로 한 번만 가방·도감에 넣는다
    bugCatch: (userId: string, villageId: string, bugId: string, eventId: string = randomUUID()) =>
      db.rpc<Result<{ newEntries: string[]; progress: PlayerProgress; duplicate?: boolean }>>('lf_bug_catch', {
        p_user: userId,
        p_village: villageId,
        p_event: eventId,
        p_bug: bugId,
      }),
    gardenGet: (villageId: string) => db.rpc<Result<{ now: number; plots: GardenPlot[] }>>('lf_garden_get', { p_village: villageId }),
    // 업데이트 22-B: 제철 여부(inSeason)는 게임 서버가 서버 시각으로 정해 넘긴다 (lf_garden_plant_season)
    gardenPlant: (userId: string, villageId: string, plotId: string, seedItem: string, flowerId: string, inSeason = false) =>
      db.rpc<Result<{ plot: GardenPlot; progress: PlayerProgress }>>('lf_garden_plant_season', {
        p_user: userId,
        p_village: villageId,
        p_plot: plotId,
        p_seed: seedItem,
        p_flower: flowerId,
        p_in_season: inSeason,
      }),
    // 업데이트 22-B: 남이 심은 칸에 물을 주면 보상 (값·한도는 shared 상수, 최종 판단은 DB). growMs 는 기본 시간 — 제철 칸은 DB 가 절반으로 본다
    gardenWater: (userId: string, villageId: string, plotId: string, growMs: number) =>
      db.rpc<Result<{ plot: GardenPlot; rewarded: number; progress: PlayerProgress }>>('lf_garden_water_help', {
        p_user: userId,
        p_village: villageId,
        p_plot: plotId,
        p_grow_ms: Math.round(growMs),
        p_reward: GARDEN_HELP_REWARD,
        p_help_cap: GARDEN_HELP_DAILY_MAX,
        p_reward_cap: GARDEN_HELP_REWARD_DAILY_MAX,
      }),
    // 업데이트 26-A: 구리 물뿌리개 — 고른 칸 + 옆 칸을 한 트랜잭션으로. 도구가 있는지·옆 칸이 아직 목마른지는 DB 가 다시 본다 (아니면 neighbor = null)
    gardenWaterPair: (userId: string, villageId: string, plotId: string, neighborId: string, growMs: number) =>
      db.rpc<Result<{ plot: GardenPlot; neighbor: GardenPlot | null; rewarded: number; progress: PlayerProgress }>>('lf_garden_water_pair', {
        p_user: userId,
        p_village: villageId,
        p_plot: plotId,
        p_neighbor: neighborId,
        p_grow_ms: Math.round(growMs),
        p_reward: GARDEN_HELP_REWARD,
        p_help_cap: GARDEN_HELP_DAILY_MAX,
        p_reward_cap: GARDEN_HELP_REWARD_DAILY_MAX,
      }),
    gardenHarvest: (userId: string, villageId: string, plotId: string, reward: Reward, growMs: number) =>
      db.rpc<Result<{ newEntries: string[]; progress: PlayerProgress; helperNames?: string[] }>>('lf_garden_harvest', {
        p_user: userId,
        p_village: villageId,
        p_plot: plotId,
        p_reward: reward,
        p_grow_ms: Math.round(growMs),
      }),
  };
}

export type ActivityRepo = ReturnType<typeof activityRepo>;
