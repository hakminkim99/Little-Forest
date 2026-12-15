/**
 * 저장되는 플레이 데이터의 모양과 규칙 (서버·클라 공용).
 * 실제 저장은 게임 서버가 DB 함수로만 한다. 클라는 이 모양으로 "받아서 보여 주기"만 한다.
 */
import { isCircleBlocked } from '../world/colliders';
import { DECORATION_OCCUPIED_REASON, decorationColliderRadius, decorationPathBlockReason, isDecorationSpotOccupied } from '../world/dynamicColliders';
import type { CollectibleId, DecorationId } from './items';

// ───────────── 개인 설정 ─────────────

export interface PlayerSettings {
  /** 채팅을 숨긴 친구의 사용자 ID */
  mutedUserIds: string[];
  /** 채팅창을 펼쳐 둘지 */
  chatOpen: boolean;
  /** 자연 소리·효과음 (8단계) */
  soundOn: boolean;
  /**
   * 배경음악 켜기 (업데이트 5단계). 자연 소리·효과음(soundOn)과 따로 켜고 끈다.
   * 없으면(이전에 저장된 설정) soundOn 을 따른다 → 소리를 꺼 둔 사람에게 갑자기 음악이 나오지 않는다.
   */
  musicOn?: boolean;
  /** 배경음악 크기 0..1 (없으면 DEFAULT_MUSIC_VOLUME) */
  musicVolume?: number;
  /** 미니맵 보기 (업데이트 8-1). 없으면 켜짐 */
  minimapOn?: boolean;
}

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = { mutedUserIds: [], chatOpen: true, soundOn: true };
export const MAX_MUTED_USERS = 100;
/** 처음 쓰는 사람의 배경음악 설정 */
export const DEFAULT_MUSIC_ON = true;
export const DEFAULT_MUSIC_VOLUME = 0.2;

/** 배경음악 크기를 0..1 안으로 (0.01 단위로 반올림, 숫자가 아니면 기본값) */
export function clampMusicVolume(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return DEFAULT_MUSIC_VOLUME;
  return Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;
}

/** 저장된 설정에서 실제로 쓸 배경음악 값 (빠진 칸은 기본값, 이전 설정은 soundOn 을 따름) */
export function resolveMusicSettings(s: Partial<PlayerSettings>): { musicOn: boolean; musicVolume: number } {
  return {
    musicOn: typeof s.musicOn === 'boolean' ? s.musicOn : s.soundOn === false ? false : DEFAULT_MUSIC_ON,
    musicVolume: s.musicVolume === undefined ? DEFAULT_MUSIC_VOLUME : clampMusicVolume(s.musicVolume),
  };
}

/** 미니맵을 보여 줄지 (저장한 적이 없으면 켜짐) */
export function resolveMinimapOn(s: Partial<PlayerSettings>): boolean {
  return s.minimapOn !== false;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 저장해도 되는 설정인지 검사하고 정리한 값을 돌려준다 (모르는 칸은 버림) */
export function sanitizePlayerSettings(value: unknown): PlayerSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const muted = v.mutedUserIds ?? [];
  const chatOpen = v.chatOpen ?? true;
  // 7단계에 저장된 설정에는 soundOn 이 없다 → 켜짐으로 본다
  const soundOn = v.soundOn ?? true;
  if (!Array.isArray(muted) || muted.length > MAX_MUTED_USERS) return null;
  if (!muted.every((id) => typeof id === 'string' && UUID.test(id))) return null;
  if (typeof chatOpen !== 'boolean' || typeof soundOn !== 'boolean') return null;
  const out: PlayerSettings = { mutedUserIds: [...new Set(muted as string[])], chatOpen, soundOn };
  // 배경음악 (5단계): 저장된 적이 있을 때만 남긴다 (이전 설정은 모양 그대로). 크기는 0..1 로 맞춘다
  if (v.musicOn !== undefined) {
    if (typeof v.musicOn !== 'boolean') return null;
    out.musicOn = v.musicOn;
  }
  if (v.musicVolume !== undefined) {
    if (typeof v.musicVolume !== 'number' || !Number.isFinite(v.musicVolume)) return null;
    out.musicVolume = clampMusicVolume(v.musicVolume);
  }
  // 미니맵 (업데이트 8-1): 저장된 적이 있을 때만 남긴다
  if (v.minimapOn !== undefined) {
    if (typeof v.minimapOn !== 'boolean') return null;
    out.minimapOn = v.minimapOn;
  }
  return out;
}

// ───────────── 마을 설정 ─────────────

export interface VillageSettings {
  /** 들어올 때 보여 줄 인사말 */
  welcomeMessage: string;
  /** 주민(관리자 아닌 사람)도 장식물을 놓을 수 있는지 */
  membersCanDecorate: boolean;
}

export const DEFAULT_VILLAGE_SETTINGS: VillageSettings = { welcomeMessage: '', membersCanDecorate: true };
export const WELCOME_MESSAGE_MAX_LENGTH = 60;
export const VILLAGE_NAME_MAX_LENGTH = 20;

export function sanitizeVillageSettings(value: unknown): VillageSettings | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  const welcome = v.welcomeMessage ?? '';
  const members = v.membersCanDecorate ?? true;
  if (typeof welcome !== 'string' || typeof members !== 'boolean') return null;
  // 보이지 않는 제어 문자는 빼고, 줄바꿈은 띄어쓰기로
  const clean = welcome.replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim();
  if ([...clean].length > WELCOME_MESSAGE_MAX_LENGTH) return null;
  return { welcomeMessage: clean, membersCanDecorate: members };
}

// ───────────── 저장된 플레이 데이터 (서버 → 나에게만) ─────────────

export interface ItemStack<Id extends string = string> {
  itemId: Id;
  quantity: number;
}

export interface CollectionEntry {
  itemId: CollectibleId | string;
  firstCollectedAt: string;
}

export interface PlayerProgress {
  currency: number;
  inventory: ItemStack<CollectibleId | string>[];
  collection: CollectionEntry[];
  /** 가지고 있는(아직 놓지 않은) 장식물 */
  decorations: ItemStack<DecorationId | string>[];
  settings: PlayerSettings;
  /** 설정 저장 번호 — 여러 창에서 동시에 바꿀 때 오래된 값이 덮어쓰지 않도록 */
  settingsVersion: number;
}

// ───────────── 장식물 놓기 규칙 ─────────────

/** 내 캐릭터에서 이 거리 안에만 놓을 수 있다 */
export const DECORATION_PLACE_RANGE = 3;
/** 장식물끼리 최소 간격 */
export const DECORATION_MIN_SPACING = 0.9;
/** 장식물 하나가 차지하는 기본 반지름 (종류별 값은 world/dynamicColliders.ts 의 DECORATION_COLLIDER_RADIUS — 업데이트 9 부터 부딪힌다) */
export const DECORATION_RADIUS = 0.35;
/** 마을 하나에 놓을 수 있는 장식물 수 */
export const MAX_PLACED_DECORATIONS = 60;
/** 장식물을 치울 수 있는 거리 */
export const DECORATION_REMOVE_RANGE = 2.2;

export type PlaceCheck = { ok: true } | { ok: false; reason: string };

/**
 * (x, z)에 장식물을 놓을 수 있는지 (서버가 최종 확인, 클라는 미리 안내용).
 * 업데이트 9: 장식물은 부딪히므로 지나다니는 곳(문 앞·다리·길·분수 둘레·광산/모험의 숲 입구)과
 * 지금 누가(사람·주민) 서 있는 자리에는 놓지 않는다. itemId 를 주면 그 종류의 반지름으로 검사한다.
 */
export function checkDecorationSpot(
  x: number,
  z: number,
  from: { x: number; z: number },
  placed: readonly { x: number; z: number }[],
  more: { itemId?: string; occupants?: readonly { x: number; z: number; radius?: number }[] } = {},
): PlaceCheck {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, reason: '놓을 자리가 올바르지 않아요.' };
  const r = more.itemId ? decorationColliderRadius(more.itemId) : DECORATION_RADIUS;
  if (Math.hypot(x - from.x, z - from.z) > DECORATION_PLACE_RANGE) return { ok: false, reason: '조금 더 가까운 곳에 놓아 주세요.' };
  if (isCircleBlocked(x, z, r)) return { ok: false, reason: '여기에는 놓을 수 없어요. (건물·나무·물가 등)' };
  const path = decorationPathBlockReason(x, z, r);
  if (path) return { ok: false, reason: path };
  if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < DECORATION_MIN_SPACING)) {
    return { ok: false, reason: '다른 장식물과 너무 가까워요.' };
  }
  if (more.occupants && isDecorationSpotOccupied(x, z, r, more.occupants)) return { ok: false, reason: DECORATION_OCCUPIED_REASON };
  if (placed.length >= MAX_PLACED_DECORATIONS) return { ok: false, reason: `마을에는 장식물을 ${MAX_PLACED_DECORATIONS}개까지 놓을 수 있어요.` };
  return { ok: true };
}

// ───────────── 위치 저장 ─────────────

/** 서버가 위치를 DB 에 저장하는 간격 (움직인 사람만) */
export const POSITION_SAVE_INTERVAL_MS = 60_000;
/** 이만큼은 움직여야 "바뀜"으로 본다 */
export const POSITION_SAVE_MIN_DISTANCE = 0.5;
