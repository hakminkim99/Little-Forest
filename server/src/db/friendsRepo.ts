/**
 * 업데이트 18 DB 작업: 선물 주고받기 · 마을 게시판.
 * supabase/migrations/20261231000000_friends_gifts_board.sql 의 lf_send_gift · lf_board_* 호출 (service_role 전용).
 * userId 는 게임 서버가 인증한 사용자 id 만 넣는다. 받는 사람도 서버가 실제 연결로 정한 사용자다.
 */
import type { BoardPost, PlayerProgress } from '@little-forest/shared';
import type { Db } from './db';

export type SendGiftResult =
  | {
      ok: true;
      newEntries: string[];
      giftsToday: number;
      senderProgress: PlayerProgress;
      receiverProgress: PlayerProgress | null;
      /** 같은 요청 id 가 이미 처리돼 있었다 — 이번에는 아무것도 옮기지 않았다 */
      duplicate?: boolean;
    }
  /** bad_request · self_gift · not_member · request_conflict · daily_limit · not_enough_items */
  | { ok: false; code: string };

export type BoardResult =
  | { ok: true; posts: BoardPost[]; duplicate?: boolean; hearted?: boolean }
  /** posts: not_found 일 때 지금 목록 (화면을 맞추는 데 쓴다) */
  | { ok: false; code: string; posts?: BoardPost[] };

interface RawGift {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  newEntries?: string[];
  giftsToday?: number;
  senderProgress?: PlayerProgress;
  receiverProgress?: PlayerProgress | null;
}

interface RawBoard {
  ok: boolean;
  code?: string;
  duplicate?: boolean;
  hearted?: boolean;
  posts?: BoardPost[];
}

function board(r: RawBoard): BoardResult {
  const posts = Array.isArray(r.posts) ? r.posts.map(normalizePost) : undefined;
  if (!r.ok || !posts) return { ok: false, code: r.code ?? 'unknown', ...(posts ? { posts } : {}) };
  return { ok: true, posts, ...(r.duplicate ? { duplicate: true } : {}), ...(typeof r.hearted === 'boolean' ? { hearted: r.hearted } : {}) };
}

/** createdAt 은 bigint 라 문자열로 올 수 있다 */
function normalizePost(p: BoardPost): BoardPost {
  return { ...p, createdAt: Number(p.createdAt), hearts: Array.isArray(p.hearts) ? p.hearts : [] };
}

export function friendsRepo(db: Db) {
  return {
    sendGift: async (
      fromUserId: string,
      toUserId: string,
      villageId: string,
      requestId: string,
      itemId: string,
      quantity: number,
      note: string,
    ): Promise<SendGiftResult> => {
      const r = await db.rpc<RawGift>('lf_send_gift', {
        p_from: fromUserId,
        p_to: toUserId,
        p_village: villageId,
        p_request: requestId,
        p_item: itemId,
        p_qty: quantity,
        p_note: note,
      });
      if (!r.ok || !r.senderProgress) return { ok: false, code: r.code ?? 'unknown' };
      return {
        ok: true,
        newEntries: Array.isArray(r.newEntries) ? r.newEntries : [],
        giftsToday: Number(r.giftsToday ?? 0),
        senderProgress: r.senderProgress,
        receiverProgress: r.receiverProgress ?? null,
        ...(r.duplicate ? { duplicate: true } : {}),
      };
    },
    boardList: async (userId: string, villageId: string) => board(await db.rpc<RawBoard>('lf_board_list', { p_user: userId, p_village: villageId })),
    boardPost: async (userId: string, villageId: string, requestId: string, text: string, color: string) =>
      board(await db.rpc<RawBoard>('lf_board_post', { p_user: userId, p_village: villageId, p_request: requestId, p_body: text, p_color: color })),
    boardDelete: async (userId: string, villageId: string, postId: string) =>
      board(await db.rpc<RawBoard>('lf_board_delete', { p_user: userId, p_village: villageId, p_post: postId })),
    boardHeart: async (userId: string, villageId: string, postId: string) =>
      board(await db.rpc<RawBoard>('lf_board_heart', { p_user: userId, p_village: villageId, p_post: postId })),
  };
}

export type FriendsRepo = ReturnType<typeof friendsRepo>;
