/**
 * 플레이 데이터 DB 작업 (7단계). 모두 supabase/migrations 의 lf_* 함수 호출.
 * 서버는 재화·아이템·장식물의 "복사본"을 오래 들고 있지 않는다: 바꿀 때마다 DB 함수가 한 트랜잭션으로
 * 처리하고, 그 결과(최신 값)를 받아 화면에 보낸다 → 게임 상태와 DB 가 어긋날 틈이 없다.
 */
import type { AvatarAppearance, PlayerProgress, PlayerSettings, VillageSettings } from '@little-forest/shared';
import type { Db } from './db';
import type { Result } from './villageRepo';

export interface SavedPosition {
  x: number;
  z: number;
  rotY: number;
  savedAt: string;
}

export interface EnterResult {
  isNew: boolean;
  character: AvatarAppearance;
  position: SavedPosition | null;
  progress: PlayerProgress;
  /** 업데이트 22-A: 입은 옷·산 옷 (예전 DB 면 없다 → 옷 없이) */
  outfit?: unknown;
  ownedOutfits?: unknown;
}

export interface PlacedDecorationRow {
  id: string;
  itemId: string;
  x: number;
  z: number;
  rotY: number;
  placedBy: string | null;
  placedByName: string;
  placedAt: string;
}

export interface VillageRow {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
  settings: VillageSettings;
  decorations: PlacedDecorationRow[];
}

export interface PositionRow {
  userId: string;
  x: number;
  z: number;
  rotY: number;
  /** 서버 시각 (ms) — DB 는 이보다 오래된 값으로 덮어쓰지 않는다 */
  at: number;
  /** 마을을 떠나며 저장 (마지막 접속 시간 기록) */
  left?: boolean;
}

export function playerRepo(db: Db) {
  return {
    saveCharacter: (userId: string, c: AvatarAppearance) =>
      db.rpc<Result<object>>('lf_save_character', { p_user: userId, p_name: c.name, p_species: c.species, p_color: c.colorId }),
    enterVillage: (userId: string, villageId: string, starter: unknown) =>
      db.rpc<Result<EnterResult>>('lf_enter_village', { p_user: userId, p_village: villageId, p_starter: starter }),
    getProgress: (userId: string) => db.rpc<Result<{ progress: PlayerProgress }>>('lf_get_progress', { p_user: userId }),
    savePositions: (villageId: string, rows: PositionRow[]) =>
      db.rpc<Result<{ saved: number }>>('lf_save_positions', { p_village: villageId, p_rows: rows }),
    saveSettings: (userId: string, settings: PlayerSettings, expectedVersion: number) =>
      db.rpc<
        | { ok: true; settings: PlayerSettings; settingsVersion: number }
        | { ok: false; code: 'conflict'; settings: PlayerSettings; settingsVersion: number }
        | { ok: false; code: string }
      >('lf_save_settings', { p_user: userId, p_settings: settings, p_expected_version: expectedVersion }),
    getVillage: (villageId: string) => db.rpc<Result<VillageRow>>('lf_get_village', { p_village: villageId }),
    updateVillage: (userId: string, villageId: string, name: string, settings: VillageSettings) =>
      db.rpc<Result<{ name: string; settings: VillageSettings; ownerId: string; createdAt: string }>>('lf_update_village', {
        p_user: userId,
        p_village: villageId,
        p_name: name,
        p_settings: settings,
      }),
    placeDecoration: (userId: string, villageId: string, itemId: string, x: number, z: number, rotY: number, max: number) =>
      db.rpc<Result<{ decoration: PlacedDecorationRow; progress: PlayerProgress }>>('lf_place_decoration', {
        p_user: userId,
        p_village: villageId,
        p_item: itemId,
        p_x: x,
        p_z: z,
        p_rot: rotY,
        p_max: max,
      }),
    removeDecoration: (userId: string, villageId: string, decorationId: string) =>
      db.rpc<Result<{ id: string; returnedTo: string | null }>>('lf_remove_decoration', {
        p_user: userId,
        p_village: villageId,
        p_decoration: decorationId,
      }),
  };
}

export type PlayerRepo = ReturnType<typeof playerRepo>;
