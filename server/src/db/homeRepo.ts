/**
 * 개인 집 DB 작업 (개인 집 시스템 2단계). 모두 supabase/migrations/20261211000000_personal_homes.sql 의
 * lf_home_* 함수 호출 (service_role 전용 — 비밀 키는 db.ts 안에만 있다).
 *
 * userId 는 반드시 서버가 검증한 사용자 id (VillageRoom 의 client.auth.userId) 를 넘긴다.
 * 클라이언트 메시지에서 온 값을 넘기지 않는다 — 이 파일의 함수는 메시지 내용을 받지 않는다.
 */
import {
  DEFAULT_HOME_TEMPLATE_ID,
  getHomeTemplate,
  parseHomeFurniture,
  parseHomeStorage,
  type HomeEditCode,
  type HomeFurniture,
  type HomeFurnitureKind,
  type HomeRotStep,
  type HomeStorageItem,
  type MyHome,
} from '@little-forest/shared';
import type { Db } from './db';
import type { Result } from './villageRepo';

/** DB 가 돌려주는 집 한 채 (lf_home_layout_json) */
interface HomeRow {
  homeId: string;
  template: string;
  templateVersion: number;
  name: string | null;
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** 업데이트 20-A (옛 DB 함수에는 없을 수 있다) */
  balconyBuilt?: boolean;
  furniture: unknown[];
}

/**
 * DB 행 → 클라에 보낼 MyHome.
 * DB check 를 이미 지난 값이지만, 서버도 공용 규칙(parseHomeFurniture)으로 한 번 더 걸러 이상한 줄은 보내지 않는다.
 */
export function toMyHome(row: HomeRow): MyHome {
  const furniture: HomeFurniture[] = [];
  for (const raw of Array.isArray(row.furniture) ? row.furniture : []) {
    const f = parseHomeFurniture(raw);
    if (f) furniture.push(f);
  }
  return {
    homeId: row.homeId,
    template: row.template,
    templateVersion: row.templateVersion,
    name: row.name ?? null,
    revision: row.revision,
    furniture,
    balconyBuilt: row.balconyBuilt === true,
  };
}

/**
 * 가구 편집 결과 (4-1단계).
 * 성공: 새 revision 이 담긴 최신 배치 + 같은 트랜잭션의 보관함 + 이번에 다룬 가구 id.
 * 실패: 코드 (conflict 면 지금 DB 의 revision 도).
 */
export type HomeEditResult =
  | { ok: true; home: MyHome; storage: HomeStorageItem[]; furnitureId: string }
  | { ok: false; code: HomeEditCode; revision?: number };

const EDIT_CODES: ReadonlySet<string> = new Set<HomeEditCode>([
  'not_found', 'not_owner', 'insufficient_quantity', 'invalid_furniture', 'invalid_position', 'invalid_rotation',
  'layout_limit', 'conflict', 'inventory_limit', 'invalid_state', 'internal_error',
]);

type EditRow = { ok: true; home: HomeRow; storage?: unknown; furnitureId: string } | { ok: false; code: string; revision?: number };

/**
 * 편집 함수 부르기. DB 가 예외를 던지면(연결 끊김·예상 못 한 제약 위반 등) 트랜잭션은 통째로 취소되고,
 * 여기서는 internal_error 로만 바꾼다 — SQL·내부 정보는 서버 로그에만 남기고 밖으로 보내지 않는다.
 */
async function callEdit(db: Db, fn: string, args: Record<string, unknown>): Promise<HomeEditResult> {
  let r: EditRow;
  try {
    r = await db.rpc<EditRow>(fn, args);
  } catch (e) {
    console.error(`[home] ${fn} 실패:`, e instanceof Error ? e.message : e);
    return { ok: false, code: 'internal_error' };
  }
  if (!r || typeof r !== 'object') return { ok: false, code: 'internal_error' };
  if (r.ok) return { ok: true, home: toMyHome(r.home), storage: parseHomeStorage(r.storage), furnitureId: String(r.furnitureId) };
  const code = EDIT_CODES.has(r.code) ? (r.code as HomeEditCode) : 'internal_error';
  return typeof r.revision === 'number' ? { ok: false, code, revision: r.revision } : { ok: false, code };
}

export function homeRepo(db: Db) {
  return {
    /** 내 개인 집 (없으면 기본 템플릿으로 만든다). created = 이번에 처음 만들었는지 */
    async getOrCreateHome(userId: string): Promise<Result<{ created: boolean; home: MyHome }>> {
      const template = getHomeTemplate(DEFAULT_HOME_TEMPLATE_ID)!;
      const r = await db.rpc<Result<{ created: boolean; home: HomeRow }>>('lf_home_get_or_create', {
        p_user: userId,
        p_template: template.id,
        p_template_version: template.version,
        p_furniture: template.furniture.map(({ kind, x, z, rotY, variant }) => ({ kind, x, z, rotY, variant: variant ?? null })),
      });
      return r.ok ? { ok: true, created: r.created, home: toMyHome(r.home) } : r;
    },

    /** 이 집 배치 (지금은 소유자만 — 남의 집·없는 집은 not_found) */
    async getHomeLayout(userId: string, homeId: string): Promise<Result<{ home: MyHome }>> {
      const r = await db.rpc<Result<{ home: HomeRow }>>('lf_home_layout', { p_user: userId, p_home: homeId });
      return r.ok ? { ok: true, home: toMyHome(r.home) } : r;
    },

    /** 내 가구 보관함 (수량 1 이상). 4-3단계 — 소유자 = 서버가 인증한 userId */
    async getStorage(userId: string): Promise<Result<{ storage: HomeStorageItem[] }>> {
      const r = await db.rpc<Result<{ storage: unknown }>>('lf_home_storage', { p_user: userId });
      return r.ok ? { ok: true, storage: parseHomeStorage(r.storage) } : r;
    },

    // ───── 가구 편집 (4-1단계). 집은 userId 의 집으로만 정해진다 — 집 id·소유자 id 는 받지 않는다 ─────
    // expectedRevision: 서버가 알고 있는 이 집의 revision. 다르면 conflict (아무것도 바뀌지 않음)

    /** 보관함에서 꺼내 놓기 (보관함 −1). 성공하면 furnitureId = DB 가 새로 만든 id */
    placeFurniture(userId: string, expectedRevision: number, kind: HomeFurnitureKind, x: number, z: number, rotStep: HomeRotStep) {
      return callEdit(db, 'lf_home_place_furniture', {
        p_user: userId, p_expected_revision: expectedRevision, p_kind: kind, p_x: x, p_z: z, p_rot_step: rotStep,
      });
    },

    /** 내 집 가구 옮기기·돌리기 (수량 그대로). 종류는 DB 값을 쓴다 */
    moveFurniture(userId: string, expectedRevision: number, furnitureId: string, x: number, z: number, rotStep: HomeRotStep) {
      return callEdit(db, 'lf_home_move_furniture', {
        p_user: userId, p_expected_revision: expectedRevision, p_furniture: furnitureId, p_x: x, p_z: z, p_rot_step: rotStep,
      });
    },

    /** 내 집 가구를 보관함에 넣기 (보관함 +1, 999 를 넘으면 inventory_limit 로 거부) */
    removeFurniture(userId: string, expectedRevision: number, furnitureId: string) {
      return callEdit(db, 'lf_home_remove_furniture', { p_user: userId, p_expected_revision: expectedRevision, p_furniture: furnitureId });
    },
  };
}

export type HomeRepo = ReturnType<typeof homeRepo>;
