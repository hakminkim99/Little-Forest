/**
 * 업데이트 10 DB 작업: 도감 보상과 칭호.
 * supabase/migrations/20261229000000_cooking_collection_titles.sql 의
 * lf_collection_state · lf_collection_claim · lf_set_title 호출 (service_role 전용).
 * 조건(도감 종류 수)·중복·받은 칭호인지는 DB 가 확인한다. userId 는 게임 서버가 인증한 사용자 id 만 넣는다.
 */
import { isCollectionRewardId, type CollectionStateEvent, type PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

interface RawState {
  claimed?: unknown;
  activeTitle?: unknown;
}

export function parseCollectionState(raw: RawState | null | undefined): CollectionStateEvent {
  const claimed = Array.isArray(raw?.claimed) ? raw.claimed.filter(isCollectionRewardId) : [];
  const active = raw?.activeTitle;
  return { claimed, activeTitle: isCollectionRewardId(active) && claimed.includes(active) ? active : null };
}

export type CollectionClaimResult =
  | { ok: true; rewardId: string; newEntries: string[]; state: CollectionStateEvent; progress: PlayerProgress; duplicate?: boolean }
  | { ok: false; code: string };

export type SetTitleResult = { ok: true; state: CollectionStateEvent } | { ok: false; code: string };

interface RawClaim {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  rewardId?: string;
  newEntries?: string[];
  state?: RawState;
  progress?: PlayerProgress;
}

export function collectionRepo(db: Db) {
  return {
    state: async (userId: string): Promise<CollectionStateEvent> => parseCollectionState(await db.rpc<RawState>('lf_collection_state', { p_user: userId })),
    claim: async (userId: string, villageId: string, rewardId: string): Promise<CollectionClaimResult> => {
      const r = await db.rpc<RawClaim>('lf_collection_claim', { p_user: userId, p_village: villageId, p_reward: rewardId });
      if (!r.ok || !r.rewardId || !r.progress) return { ok: false, code: r.code ?? 'unknown' };
      return {
        ok: true,
        rewardId: r.rewardId,
        newEntries: Array.isArray(r.newEntries) ? r.newEntries : [],
        state: parseCollectionState(r.state),
        progress: r.progress,
        ...(r.duplicate ? { duplicate: true } : {}),
      };
    },
    setTitle: async (userId: string, titleId: string | null): Promise<SetTitleResult> => {
      const r = await db.rpc<{ ok: boolean; code?: string; state?: RawState }>('lf_set_title', { p_user: userId, p_title: titleId });
      if (!r.ok) return { ok: false, code: r.code ?? 'unknown' };
      return { ok: true, state: parseCollectionState(r.state) };
    },
  };
}

export type CollectionRepo = ReturnType<typeof collectionRepo>;
