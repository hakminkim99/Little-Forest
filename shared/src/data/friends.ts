/**
 * 업데이트 18: 친구와 함께 — 선물 주고받기 · 마을 게시판 · (사진 찍기는 클라 전용).
 * 클라(미리 검사·화면)와 서버(최종 판단)가 같은 규칙을 쓴다. DB 함수도 같은 숫자를 다시 확인한다
 * (supabase/migrations/20261231000000_friends_gifts_board.sql — 숫자를 바꾸면 SQL 도 함께 바꾼다).
 */
import { getCollectible, isCollectibleId, type CollectibleId } from './items';

// ───────────── 선물 ─────────────

/** 선물할 수 있는 거리 (서버 기준). 클라는 조금 더 가까울 때 친구 목록에 보여 준다 */
export const GIFT_RANGE = 4;
export const GIFT_PROMPT_RANGE = 3.5;
/** 한 번에 줄 수 있는 개수 */
export const GIFT_MAX_QUANTITY = 10;
/** 하루(최근 24시간)에 보낼 수 있는 선물 횟수 — DB 가 센다 */
export const GIFT_DAILY_LIMIT = 20;
/** 선물에 붙이는 짧은 쪽지 글자 수 */
export const GIFT_NOTE_MAX_LENGTH = 40;
/** 같은 사람이 연달아 선물할 때 최소 간격 */
export const GIFT_COOLDOWN_MS = 1500;

/** 선물할 수 있는 아이템인지 (가방에 들어가는 모을거리만. 장식물·가구·반려동물·장비는 안 된다) */
export function isGiftableItem(itemId: unknown): itemId is CollectibleId {
  return isCollectibleId(itemId);
}

/** 선물 이름 한 줄 ("🍑 복숭아 2개") */
export function giftLabel(itemId: string, quantity: number): string {
  const def = getCollectible(itemId);
  return `${def?.emoji ?? '🎁'} ${def?.name ?? itemId}${quantity > 1 ? ` ${quantity}개` : ''}`;
}

// ───────────── 마을 게시판 ─────────────

/** 쪽지 한 장 글자 수 */
export const BOARD_TEXT_MAX_LENGTH = 80;
/** 한 사람이 최근 24시간에 붙일 수 있는 쪽지 수 — DB 가 센다 */
export const BOARD_DAILY_LIMIT = 5;
/** 게시판에 보이는 쪽지 수 (더 오래된 것은 DB 가 지운다) */
export const BOARD_MAX_POSTS = 40;
/** 게시판 쓰기(붙이기·떼기·하트) 사이 최소 간격 (같은 사람) */
export const BOARD_COOLDOWN_MS = 1200;
/** 게시판 앞에서 읽을 수 있는 거리 (어디서든 메뉴로도 열 수 있다 — 이 거리는 E 버튼용) */
export const BOARD_READ_RANGE = 2.2;

/** 쪽지 색 (종이 색) */
export const BOARD_COLORS = ['yellow', 'pink', 'mint', 'sky', 'lilac'] as const;
export type BoardColor = (typeof BOARD_COLORS)[number];
export const BOARD_COLOR_INFO: Record<BoardColor, { name: string; paper: string; ink: string }> = {
  yellow: { name: '노랑', paper: '#fff3b8', ink: '#6b5a1e' },
  pink: { name: '분홍', paper: '#ffd9e2', ink: '#7a3546' },
  mint: { name: '민트', paper: '#d4f3e2', ink: '#2f5e48' },
  sky: { name: '하늘', paper: '#d6ebff', ink: '#2e4d70' },
  lilac: { name: '보라', paper: '#e7dcff', ink: '#4c3a7a' },
};

export function isBoardColor(value: unknown): value is BoardColor {
  return typeof value === 'string' && (BOARD_COLORS as readonly string[]).includes(value);
}

/** 게시판 쪽지 한 장 (서버 → 클라) */
export interface BoardPost {
  id: string;
  userId: string;
  /** 붙인 사람의 게임 속 이름 */
  name: string;
  text: string;
  color: BoardColor;
  /** 붙인 시각 (ms) */
  createdAt: number;
  /** 하트를 누른 사람들의 사용자 id */
  hearts: string[];
}

/** "방금 전", "5분 전", "3시간 전", "2일 전" */
export function boardTimeAgo(createdAt: number, now: number): string {
  const s = Math.max(0, Math.floor((now - createdAt) / 1000));
  if (s < 60) return '방금 전';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

/** 새 쪽지가 있는지: 마지막으로 본 시각 이후에 다른 사람이 붙인 쪽지 */
export function hasUnreadPosts(posts: readonly BoardPost[], lastSeenAt: number, selfUserId: string | null): boolean {
  return posts.some((p) => p.createdAt > lastSeenAt && p.userId !== selfUserId);
}
