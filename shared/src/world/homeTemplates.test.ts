/**
 * 개인 집 기본 템플릿·가구 한 줄 규칙 (개인 집 시스템 2단계).
 * 템플릿 배치는 공용 집 배치와 같은 기준(방 안·겹침 없음·창문·현관 통로·갇히는 곳 없음)으로 검사한다.
 */
import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import {
  HOME_FURNITURE_KINDS,
  HOME_MAX_FURNITURE,
  checkHomeFurniture,
  homeFurniturePiece,
  isHomeFurnitureKind,
  parseHomeFurniture,
  type HomeFurniture,
} from './homeFurniture';
import {
  checkHomeLayout,
  findBlockedOpenings,
  findBlockedSpawns,
  findDoorBlockers,
  findFurnitureOverlaps,
  layoutSpawnPoints,
  walkableRegions,
} from './homeLayoutValidation';
import { DEFAULT_HOME_TEMPLATE_ID, HOME_TEMPLATES, HOME_TEMPLATE_ID_PATTERN, getHomeTemplate } from './homeTemplates';
import { FURNITURE_SPECS, HOUSE_FURNITURE, furnitureFor, type FurnitureKind, type FurniturePiece } from './interior';

// 배치 규칙(겹침·창문·현관·들어온 자리·통로)은 shared 의 homeLayoutValidation 을 그대로 쓴다
// (예전에는 이 파일 안의 보조 함수였다 — 서버·클라가 같은 함수를 쓰도록 옮김, 4-2단계)
const template = getHomeTemplate(DEFAULT_HOME_TEMPLATE_ID)!;
const rows: HomeFurniture[] = template.furniture.map((f, i) => ({ ...f, id: `t-${i}`, variant: f.variant ?? null }));
/** 템플릿 → 가구 (방 원점 = 0,0) */
const pieces: FurniturePiece[] = rows.map(homeFurniturePiece);

describe('개인 집 기본 템플릿 cozy-basic', () => {
  it('기본 템플릿 id·버전·형식', () => {
    expect(DEFAULT_HOME_TEMPLATE_ID).toBe('cozy-basic');
    expect(template.version).toBeGreaterThanOrEqual(1);
    expect(Number.isInteger(template.version)).toBe(true);
    for (const id of Object.keys(HOME_TEMPLATES)) expect(id).toMatch(HOME_TEMPLATE_ID_PATTERN);
    expect(getHomeTemplate('nope')).toBeNull();
    expect(getHomeTemplate('toString')).toBeNull();
  });

  it('필요한 가구가 다 있다: 침대·협탁·소파·커피 테이블·식탁·의자 2·책장·책상·옷장·화분·장식', () => {
    const count = (k: FurnitureKind) => template.furniture.filter((f) => f.kind === k).length;
    expect(count('bed')).toBe(1);
    expect(count('nightstand')).toBeGreaterThanOrEqual(1);
    expect(count('sofa')).toBe(1);
    expect(count('coffeeTable')).toBe(1);
    expect(count('diningTable')).toBe(1);
    expect(count('chair')).toBeGreaterThanOrEqual(2);
    expect(count('bookshelf')).toBe(1);
    expect(count('desk')).toBe(1);
    expect(count('wardrobe')).toBe(1);
    expect(count('plant')).toBeGreaterThanOrEqual(1);
    expect(count('rug') + count('floorLamp')).toBeGreaterThanOrEqual(1);
  });

  it('모든 줄이 개인 집 규칙을 지킨다 (허용 종류·방 안·회전 범위·90° 단위) + 최대 개수 이하', () => {
    expect(template.furniture.length).toBeLessThanOrEqual(HOME_MAX_FURNITURE);
    for (const f of template.furniture) {
      expect(checkHomeFurniture(f), `${f.kind}@${f.x},${f.z}`).toEqual({ ok: true });
      expect(Math.abs(f.rotY / (Math.PI / 2) - Math.round(f.rotY / (Math.PI / 2)))).toBeLessThan(1e-9);
    }
  });

  it('공통 배치 검사(checkHomeLayout)를 통과한다', () => {
    expect(checkHomeLayout(rows)).toEqual({ ok: true });
  });

  it('부딪히는 가구끼리 서로 파고들지 않는다', () => {
    expect(findFurnitureOverlaps(pieces).map(([a, b]) => `${a.kind}@${a.x},${a.z} ↔ ${b.kind}@${b.x},${b.z}`)).toEqual([]);
  });

  it('키 큰 가구는 창문·액자를 가리지 않는다', () => {
    expect(findBlockedOpenings(pieces).map(({ piece, opening }) => `${piece.kind}@${piece.x},${piece.z} 가 ${opening.wall} 벽 ${opening.kind} 를 가림`)).toEqual([]);
  });

  it('현관문 앞과 들어온 자리들은 비어 있다', () => {
    expect(findDoorBlockers(pieces)).toEqual([]);
    expect(layoutSpawnPoints()).toHaveLength(5);
    expect(findBlockedSpawns(pieces)).toEqual([]);
  });

  it('걸어 다닐 수 있는 곳이 한 덩어리 (갇히는 곳 없음), 몸이 조금 커도 한 덩어리, 넉넉한 넓이', () => {
    const normal = walkableRegions(pieces, PLAYER_RADIUS);
    expect(normal).toHaveLength(1);
    expect(normal[0]).toBeGreaterThan(40);
    expect(walkableRegions(pieces, PLAYER_RADIUS + 0.1)).toHaveLength(1);
  });

  it('공용 집 배치와 따로다: 어느 공용 집과도 같지 않고, 공용 집 데이터에 개인 집이 섞이지 않는다', () => {
    const key = (list: readonly { kind: string; x: number; z: number; rotY?: number }[]) =>
      list.map((f) => `${f.kind}@${f.x},${f.z},${(f.rotY ?? 0).toFixed(2)}`).join(';');
    expect(Object.keys(HOUSE_FURNITURE).sort()).toEqual(['house-peach', 'house-sky']);
    for (const id of Object.keys(HOUSE_FURNITURE)) expect(key(HOUSE_FURNITURE[id])).not.toBe(key(template.furniture));
    expect(HOUSE_FURNITURE['cozy-basic']).toBeUndefined();
  });

  it('공용 집 배치는 그대로다 (개수·첫 가구·id 형식)', () => {
    expect(HOUSE_FURNITURE['house-sky']).toHaveLength(20);
    expect(HOUSE_FURNITURE['house-peach']).toHaveLength(21);
    expect(HOUSE_FURNITURE['house-sky'][0]).toEqual({ kind: 'bed', x: -3.9, z: -3.0 });
    expect(HOUSE_FURNITURE['house-peach'][0]).toEqual({ kind: 'bed', x: 4.0, z: -2.95, rotY: -Math.PI / 2 });
    expect(furnitureFor('house-sky').map((f) => f.id)).toContain('house-sky:chair-3');
  });
});

describe('개인 집 가구 한 줄 규칙', () => {
  const ok: HomeFurniture = { id: '00000000-0000-4000-8000-000000000001', kind: 'chair', x: 0, z: 0, rotY: 0, variant: null };

  it('허용 종류: 바닥에 놓는 공용 가구 종류만 (벽걸이·탁자 위 소품·없는 종류는 안 됨)', () => {
    for (const k of HOME_FURNITURE_KINDS) expect(FURNITURE_SPECS[k]).toBeDefined();
    for (const k of ['wallClock', 'wallShelf', 'tableLamp', 'smallPlant', 'vase', 'throne', '', 42]) {
      expect(isHomeFurnitureKind(k)).toBe(false);
      expect(checkHomeFurniture({ ...ok, kind: k as never }).ok).toBe(false);
    }
  });

  it('NaN·Infinity·범위 밖 회전·방 밖으로 튀어나온 가구는 거부', () => {
    expect(checkHomeFurniture(ok)).toEqual({ ok: true });
    for (const bad of [{ x: NaN }, { z: Infinity }, { rotY: -Infinity }, { rotY: 4 }, { x: 5 }, { z: -3.9 }, { kind: 'bed' as const, x: 4.7 }]) {
      expect(checkHomeFurniture({ ...ok, ...bad }).ok, JSON.stringify(bad)).toBe(false);
    }
    // 회전하면 바닥 크기도 돌아간다: 침대(1.2×2.0)를 90° 돌리면 x 쪽이 2.0
    expect(checkHomeFurniture({ ...ok, kind: 'bed', x: 4.3, z: 0, rotY: 0 }).ok).toBe(true);
    expect(checkHomeFurniture({ ...ok, kind: 'bed', x: 4.3, z: 0, rotY: Math.PI / 2 }).ok).toBe(false);
  });

  it('외형 이름은 소문자·숫자·- 만', () => {
    expect(checkHomeFurniture({ ...ok, variant: 'peach-2' }).ok).toBe(true);
    expect(checkHomeFurniture({ ...ok, variant: 'Peach' }).ok).toBe(false);
    expect(checkHomeFurniture({ ...ok, variant: '<b>' }).ok).toBe(false);
  });

  it('DB 값 읽기: 이상한 줄은 버리고, 크기는 언제나 공용 크기표에서', () => {
    expect(parseHomeFurniture({ ...ok, width: 99 })).toEqual(ok);
    expect(parseHomeFurniture({ ...ok, id: 'x' })).toBeNull();
    expect(parseHomeFurniture({ ...ok, kind: 'throne' })).toBeNull();
    expect(parseHomeFurniture(null)).toBeNull();
    const piece = homeFurniturePiece({ ...ok, kind: 'sofa' });
    expect([piece.width, piece.depth, piece.solid]).toEqual([FURNITURE_SPECS.sofa.width, FURNITURE_SPECS.sofa.depth, true]);
  });

  it('실제 Supabase 처럼 real 값이 유효숫자 6자리로 와도 기본 가구가 하나도 빠지지 않고, 회전은 정확한 90° 값이 된다', () => {
    // Supabase(PostgREST)는 real(float4) 을 6자리로 돌려준다: −π/2 → −1.5708, π → 3.14159 (로컬 PGlite 는 −1.5707964)
    const six = (v: number) => Number(Math.fround(v).toPrecision(6));
    const raw = template.furniture.map((f, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      kind: f.kind,
      x: six(f.x),
      z: six(f.z),
      rotY: six(f.rotY),
      variant: null,
    }));
    // 반올림된 회전으로는 벽에 붙은 가구(책상·주방 선반)가 방 밖으로 계산된다 — 이 테스트가 지키는 상황
    expect(raw.filter((r) => !checkHomeFurniture(r).ok).map((r) => r.kind).sort()).toEqual(['desk', 'kitchenShelf']);
    const parsed = raw.map(parseHomeFurniture);
    expect(parsed.every((p) => p !== null)).toBe(true);
    expect(parsed).toHaveLength(template.furniture.length);
    // 템플릿과 똑같은 회전값으로 돌아온다
    expect(parsed.map((p) => p!.rotY)).toEqual(template.furniture.map((f) => f.rotY));
    expect(checkHomeLayout(parsed as HomeFurniture[]).ok).toBe(true);
  });

  it('DB 회전값 맞추기: π 와 −π 는 부호를 지키고, 90° 단계가 아닌 값은 그대로 둔다', () => {
    const at = (rotY: number) => parseHomeFurniture({ ...ok, x: 0, z: 0, rotY })?.rotY;
    expect(at(3.14159)).toBe(Math.PI);
    expect(at(-3.14159)).toBe(-Math.PI);
    expect(at(1.5708)).toBe(Math.PI / 2);
    expect(at(-1.5708)).toBe(-Math.PI / 2);
    expect(at(0.000001)).toBe(0);
    expect(at(0.3)).toBe(0.3);
    // 범위 밖은 여전히 버린다
    expect(at(3.2)).toBeUndefined();
  });
});
