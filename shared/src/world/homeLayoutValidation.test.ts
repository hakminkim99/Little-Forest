/**
 * 공통 가구 배치 검사 (개인 집 시스템 4-2단계).
 * 대부분의 경우는 빈 방에 가구 몇 개만 놓아 그 규칙 하나만 걸리게 만든다.
 */
import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS } from '../constants';
import { HOME_MAX_FURNITURE, homeFurniturePiece, homeRotStepOf, type HomeFurniture, type HomeFurnitureKind } from './homeFurniture';
import {
  HOME_GRID,
  TABLETOP_KINDS,
  UNDERLAY_KINDS,
  WALL_MOUNTED_KINDS,
  applyHomeLayoutEdit,
  checkHomeLayout,
  checkInteriorLayout,
  findFurnitureOverlaps,
  isFloorPiece,
  layoutFootprint,
  mayOverlap,
  normalizeHomePlacement,
  snapHomeCoord,
  walkableRegions,
  type LayoutCheck,
} from './homeLayoutValidation';
import { DEFAULT_HOME_TEMPLATE_ID, getHomeTemplate } from './homeTemplates';
import { FURNITURE_SPECS, HOUSE_FURNITURE, INTERIOR_OPENINGS, furnitureFor, getHouseInterior } from './interior';

const template = getHomeTemplate(DEFAULT_HOME_TEMPLATE_ID)!;
const templateRows: HomeFurniture[] = template.furniture.map((f, i) => ({ ...f, id: `t-${i}`, variant: f.variant ?? null }));

let seq = 0;
/** 가구 한 줄 (회전은 단계 0~3) */
function row(kind: HomeFurnitureKind, x: number, z: number, step: 0 | 1 | 2 | 3 = 0, id = `f-${++seq}`): HomeFurniture {
  return { id, kind, x, z, rotY: [0, Math.PI / 2, Math.PI, -Math.PI / 2][step], variant: null };
}
const code = (r: LayoutCheck) => (r.ok ? 'ok' : r.code);
const ids = (r: LayoutCheck) => (r.ok ? [] : r.furnitureIds);

/** 모든 숫자를 DB(real = float32) 에 저장했다 읽은 값으로 */
const viaFloat32 = (list: readonly HomeFurniture[]) => list.map((f) => ({ ...f, x: Math.fround(f.x), z: Math.fround(f.z), rotY: Math.fround(f.rotY) }));

/** 책상(1.1×0.55, 높이 0.75 — 창문 아래라 창문을 가리지 않음)을 z 줄에 x 구간마다 빈틈없이 놓는다 */
function deskLine(z: number, fromX: number, count: number): HomeFurniture[] {
  return Array.from({ length: count }, (_, i) => row('desk', fromX + 0.55 + i * 1.1, z));
}

describe('지금 있는 세 집은 모두 통과', () => {
  it('개인 집 기본 템플릿 cozy-basic (17개)', () => {
    expect(templateRows).toHaveLength(17);
    expect(checkHomeLayout(templateRows)).toEqual({ ok: true });
  });

  for (const id of ['house-sky', 'house-peach']) {
    it(`공용 집 ${id} (배치·크기는 그대로)`, () => {
      expect(checkInteriorLayout(furnitureFor(id))).toEqual({ ok: true });
      expect(checkInteriorLayout(getHouseInterior(id)!.furniture)).toEqual({ ok: true });
    });
  }

  it('공용 집 데이터는 바뀌지 않았다 (개수·첫 줄)', () => {
    expect(HOUSE_FURNITURE['house-sky']).toHaveLength(20);
    expect(HOUSE_FURNITURE['house-peach']).toHaveLength(21);
    expect(HOUSE_FURNITURE['house-sky'][0]).toEqual({ kind: 'bed', x: -3.9, z: -3.0 });
  });

  it('빈 방도 통과 (가구 0개)', () => {
    expect(checkHomeLayout([])).toEqual({ ok: true });
  });

  it('DB(float32)에 저장했다 읽은 값으로도 같은 결과', () => {
    expect(checkHomeLayout(viaFloat32(templateRows))).toEqual({ ok: true });
  });
});

describe('가구끼리 겹침', () => {
  it('의자를 식탁 위로 옮기면 겹침 (두 가구 id 를 알려 줌)', () => {
    const table = templateRows.find((f) => f.kind === 'diningTable')!;
    const chair = templateRows.find((f) => f.kind === 'chair')!;
    const moved = templateRows.map((f) => (f.id === chair.id ? { ...f, x: table.x, z: table.z } : f));
    const r = checkHomeLayout(moved);
    expect(code(r)).toBe('overlap');
    expect(ids(r).sort()).toEqual([chair.id, table.id].sort());
  });

  it('딱 맞닿으면 겹침이 아니다 (의자 0.46 간격), 조금이라도 파고들면 겹침', () => {
    expect(code(checkHomeLayout([row('chair', 0, -2), row('chair', 0.46, -2)]))).toBe('ok');
    expect(code(checkHomeLayout([row('chair', 0, -2), row('chair', 0.45, -2)]))).toBe('overlap');
    // 모서리만 맞닿음
    expect(code(checkHomeLayout([row('chair', 0, -2), row('chair', 0.46, -2.46)]))).toBe('ok');
  });

  it('DB(float32) 오차로 맞닿은 가구가 겹침으로 바뀌지 않고, 겹친 가구가 괜찮음으로 바뀌지 않는다', () => {
    const touching = [row('desk', -0.45, -2.5), row('desk', 0.65, -2.5), row('nightstand', 1.44, -2.5)];
    expect(code(checkHomeLayout(touching))).toBe('ok');
    expect(code(checkHomeLayout(viaFloat32(touching)))).toBe('ok');
    const overlapping = [row('desk', -0.45, -2.5), row('desk', 0.6, -2.5)];
    expect(code(checkHomeLayout(viaFloat32(overlapping)))).toBe('overlap');
  });

  it('회전에 맞춰 바닥 크기가 바뀐다: 침대 옆 의자는 단계 0·2 는 괜찮고 1·3 은 겹침', () => {
    for (const [step, want] of [[0, 'ok'], [1, 'overlap'], [2, 'ok'], [3, 'overlap']] as const) {
      expect(code(checkHomeLayout([row('bed', 0, -2), row('chair', 1.0, -2)].map((f, i) => (i === 0 ? { ...f, rotY: row('bed', 0, 0, step).rotY } : f)))), `단계 ${step}`).toBe(want);
    }
    const fp = layoutFootprint({ ...homeFurniturePiece(row('bed', 0, 0, 3)) })!;
    expect([fp.maxX - fp.minX, fp.maxZ - fp.minZ]).toEqual([2.0, 1.2]);
  });

  it('둥근 가구(화분·스탠드 조명)도 사각형으로 넉넉히 본다', () => {
    expect(code(checkHomeLayout([row('plant', 0, -2), row('floorLamp', 0.44, -2)]))).toBe('overlap');
    expect(code(checkHomeLayout([row('plant', 0, -2), row('floorLamp', 0.45, -2)]))).toBe('ok');
  });
});

describe('러그·벽걸이·탁자 위 소품 예외 (종류별로 적어 둔 것만)', () => {
  it('예외 목록은 이름이 정해져 있다: 깔개 = 러그, 벽걸이 = 시계·선반, 탁자 위 = 작은 화분·꽃병·탁상 조명', () => {
    expect(UNDERLAY_KINDS).toEqual(['rug']);
    expect(WALL_MOUNTED_KINDS).toEqual(['wallClock', 'wallShelf']);
    expect(TABLETOP_KINDS).toEqual(['smallPlant', 'vase', 'tableLamp']);
    // 러그만 충돌체가 없는 바닥 가구다 (개인 집 종류 중)
    expect(Object.entries(FURNITURE_SPECS).filter(([k, s]) => !s.solid && isFloorPiece({ kind: k as never })).map(([k]) => k)).toEqual(['rug']);
  });

  it('러그 위에 소파·탁자·의자를 놓을 수 있다', () => {
    // 러그(1.4×1.0, z −2~−1) 위에 소파(z −2.4~−1.6)와 커피 테이블(z −1.275~−0.725)이 걸쳐 있다
    const list = [row('rug', 0, -1.5), row('sofa', 0, -2), row('coffeeTable', 0, -1.0)];
    expect(code(checkHomeLayout(list))).toBe('ok');
    expect(findFurnitureOverlaps(list.map(homeFurniturePiece))).toEqual([]);
    expect(mayOverlap({ kind: 'rug' }, { kind: 'sofa' })).toBe(true);
    expect(mayOverlap({ kind: 'sofa' }, { kind: 'rug' })).toBe(true);
  });

  it('러그끼리는 겹칠 수 없다 (같은 높이라 깜빡임), 맞닿는 건 괜찮다', () => {
    expect(mayOverlap({ kind: 'rug' }, { kind: 'rug' })).toBe(false);
    expect(code(checkHomeLayout([row('rug', 0, -2), row('rug', 1.0, -2)]))).toBe('overlap');
    expect(code(checkHomeLayout([row('rug', 0, -2), row('rug', 1.4, -2)]))).toBe('ok');
  });

  it('러그는 부딪히지 않으므로 현관 앞·들어온 자리에 깔아도 된다', () => {
    expect(code(checkHomeLayout([row('rug', 0, 3.4), row('rug', 0, 2.1, 0), row('rug', 2.2, 2.1)]))).toBe('ok');
  });

  it('공용 집의 탁자 위 소품·벽걸이는 바닥 가구와 겹쳐도 된다 (탁상 조명 ↔ 협탁)', () => {
    const sky = furnitureFor('house-sky');
    expect(findFurnitureOverlaps(sky)).toEqual([]);
    const lamp = sky.find((f) => f.kind === 'tableLamp')!;
    const stand = sky.find((f) => f.kind === 'nightstand')!;
    expect([lamp.x, lamp.z]).toEqual([stand.x, stand.z]);
  });

  it('러그가 아닌 낮은 가구(커피 테이블)는 예외가 아니다', () => {
    expect(code(checkHomeLayout([row('coffeeTable', 0, -2), row('chair', 0.3, -2)]))).toBe('overlap');
  });
});

describe('방 범위', () => {
  it('방 벽에 딱 붙은 건 되고, 조금이라도 튀어나오면 invalid_position', () => {
    // 침대 1.2×2.0: x 4.4 → 오른쪽 끝 5.0 (z 1.2: 옆 벽 창문(z −1.15~−0.05)은 비켜서)
    expect(code(checkHomeLayout([row('bed', 4.4, 1.2)]))).toBe('ok');
    expect(code(checkHomeLayout([row('bed', 4.45, 1.2)]))).toBe('invalid_position');
    // 돌리면 폭 2.0 → x 4.0 이 끝
    expect(code(checkHomeLayout([row('bed', 4.0, 1.2, 1)]))).toBe('ok');
    expect(code(checkHomeLayout([row('bed', 4.05, 1.2, 1)]))).toBe('invalid_position');
    // 뒤 벽에 딱 붙음 (z −4)
    expect(code(checkHomeLayout([row('chair', 0.8, -3.77)]))).toBe('ok');
    expect(code(checkHomeLayout([row('chair', 0, -3.8)]))).toBe('invalid_position');
    expect(code(checkHomeLayout([row('chair', -9, 0)]))).toBe('invalid_position');
  });
});

describe('현관과 들어온 자리', () => {
  it('현관문 앞(나가기 범위 + 여유)에 부딪히는 가구가 있으면 door_blocked', () => {
    expect(code(checkHomeLayout([row('plant', 0, 3.6)]))).toBe('door_blocked');
    expect(code(checkHomeLayout([row('plant', 1.5, 3.6)]))).toBe('door_blocked');
    expect(ids(checkHomeLayout([row('plant', 1.5, 3.6, 0, 'p1')]))).toEqual(['p1']);
    // 현관에서 충분히 떨어진 앞 벽 구석은 괜찮다
    expect(code(checkHomeLayout([row('plant', 4.45, 3.5)]))).toBe('ok');
  });

  it('들어온 자리 5곳 중 하나라도 가구에 막히면 spawn_blocked', () => {
    expect(code(checkHomeLayout([row('chair', 2.2, 2.1)]))).toBe('spawn_blocked');
    expect(code(checkHomeLayout([row('chair', -1.1, 1.5)]))).toBe('spawn_blocked');
    expect(code(checkHomeLayout([row('chair', -2.2, 1.45)]))).toBe('spawn_blocked');
    // 몸 반지름(0.45) + 의자 반 폭(0.23) 보다 멀면 괜찮다
    expect(code(checkHomeLayout([row('chair', -2.2, 1.4)]))).toBe('ok');
  });

  it('공용 집 현관 좌표를 쓰지 않는다: 개인 집 실내 현관 = 방 로컬 (0, 4)', () => {
    const r = checkHomeLayout([row('plant', 0, 3.6)]);
    expect(code(r)).toBe('door_blocked');
  });
});

describe('창문 가림', () => {
  it('키 큰 옷장을 뒤 벽 창문 앞에 두면 window_blocked, 창문 옆(딱 맞닿음)은 괜찮다', () => {
    const win = INTERIOR_OPENINGS.find((o) => o.wall === 'back' && o.kind === 'window' && o.x < 0)!;
    expect(code(checkHomeLayout([row('wardrobe', win.x, -3.7)]))).toBe('window_blocked');
    // 옷장 폭 1.1: 창문 오른쪽 끝(−2.05)에 왼쪽 끝을 맞춤
    expect(code(checkHomeLayout([row('wardrobe', -1.5, -3.7)]))).toBe('ok');
    expect(code(checkHomeLayout([row('wardrobe', -1.55, -3.7)]))).toBe('window_blocked');
  });

  it('옆 벽 창문: 돌려서 벽에 붙인 책장은 가리고, 벽에서 떨어져 있으면 괜찮다', () => {
    expect(code(checkHomeLayout([row('bookshelf', 4.8, -0.6, 3)]))).toBe('window_blocked');
    expect(code(checkHomeLayout([row('bookshelf', 4.0, -0.6, 3)]))).toBe('ok');
  });

  it('창문 아래까지만 오는 낮은 가구(책상·커피 테이블·러그)는 창문 앞에도 놓을 수 있다', () => {
    expect(code(checkHomeLayout([row('desk', -2.6, -3.725)]))).toBe('ok');
    expect(code(checkHomeLayout([row('coffeeTable', 2.6, -3.725)]))).toBe('ok');
    expect(code(checkHomeLayout([row('rug', -2.6, -3.5)]))).toBe('ok');
  });

  it('액자도 가리면 안 된다 (뒤 벽 가운데 액자 앞 책장)', () => {
    expect(code(checkHomeLayout([row('bookshelf', 0, -3.8)]))).toBe('window_blocked');
  });
});

describe('걸을 수 있는 바닥', () => {
  it('책상으로 방을 가로막아 뒤쪽 반이 끊기면 walkway_blocked', () => {
    // 9개 = 9.9 m → 오른쪽에 0.1 m 틈만 남는다 (몸 지름 0.9 보다 훨씬 좁음)
    expect(code(checkHomeLayout(deskLine(-1, -5, 9)))).toBe('walkway_blocked');
  });

  it('몸보다 좁은 틈(0.85 m)은 통로가 아니다, 넉넉한 틈(1.0 m)은 통로다', () => {
    const withGap = (gap: number) => [...deskLine(-1, -5, 4), ...deskLine(-1, -0.6 + gap, 4)];
    expect(code(checkHomeLayout(withGap(0.85)))).toBe('walkway_blocked');
    expect(code(checkHomeLayout(withGap(1.0)))).toBe('ok');
    // 같은 배치를 가운데 점만 보면 통과하겠지만, 몸 반지름으로 칸을 보기 때문에 막힌다
    expect(walkableRegions(withGap(0.85).map(homeFurniturePiece))).toHaveLength(2);
  });

  it('현관·들어온 자리를 둘러싸 집 안쪽으로 갈 수 없게 막아도 walkway_blocked (자리 자체는 비어 있어도)', () => {
    // 앞: z 0.6 에 책상 7개 (x −3.85~3.85). 옆: 주방 선반(z 0.875~2.475) + 돌린 책상(z 2.475~3.575), 앞 벽까지 0.425 m 틈
    const side = (x: number) => [row('kitchenShelf', x, 1.675, 1), row('desk', x, 3.025, 1)];
    const fence = [...deskLine(0.6, -3.85, 7), ...side(-3.6), ...side(3.6)];
    expect(findFurnitureOverlaps(fence.map(homeFurniturePiece))).toEqual([]);
    expect(code(checkHomeLayout(fence))).toBe('walkway_blocked');
  });

  it('가구로 둘러싸인 작은 구석(사람이 설 수 있는 크기)이 생겨도 walkway_blocked', () => {
    // 왼쪽 뒤 구석(x −5~−3.9, z −4~−2.9)을 책상 두 개로 막아 1.1×1.1 빈 곳을 가둔다
    const pocket = [row('desk', -4.45, -2.625), row('desk', -3.625, -3.45, 1)];
    expect(code(checkHomeLayout(pocket))).toBe('walkway_blocked');
    expect(walkableRegions(pocket.map(homeFurniturePiece))).toHaveLength(2);
    // 한쪽을 몸이 지나갈 만큼(1.0 m) 띄우면 구석도 이어진다
    expect(code(checkHomeLayout([row('desk', -4.45, -1.6), row('desk', -3.625, -3.45, 1)]))).toBe('ok');
  });
});

describe('개수·종류·숫자', () => {
  it(`가구가 ${HOME_MAX_FURNITURE}개를 넘으면 layout_limit`, () => {
    const many = Array.from({ length: HOME_MAX_FURNITURE + 1 }, (_, i) => row('rug', 0, 0, 0, `r-${i}`));
    expect(code(checkHomeLayout(many))).toBe('layout_limit');
  });

  it('모르는 종류·개인 집에 없는 종류·같은 id 두 번·이상한 외형 이름은 invalid_furniture', () => {
    for (const kind of ['throne', 'wallClock', 'vase', '', 'BED']) {
      expect(code(checkHomeLayout([{ ...row('chair', 0, -2), kind: kind as never }])), kind).toBe('invalid_furniture');
    }
    expect(code(checkHomeLayout([row('chair', 0, -2, 0, 'same'), row('chair', 2, -2, 0, 'same')]))).toBe('invalid_furniture');
    expect(code(checkHomeLayout([{ ...row('chair', 0, -2), variant: 'Bad!' }]))).toBe('invalid_furniture');
    expect(code(checkHomeLayout([{ ...row('chair', 0, -2), id: '' }]))).toBe('invalid_furniture');
  });

  it('NaN·Infinity 는 invalid_position, 90° 단위가 아니거나 범위 밖 회전은 invalid_rotation', () => {
    for (const bad of [{ x: Number.NaN }, { z: Number.POSITIVE_INFINITY }, { x: Number.NEGATIVE_INFINITY }, { x: '1' as never }]) {
      expect(code(checkHomeLayout([{ ...row('chair', 0, -2), ...bad }])), JSON.stringify(bad)).toBe('invalid_position');
    }
    for (const rotY of [0.3, Math.PI / 4, 1, Number.NaN, Number.POSITIVE_INFINITY, (3 * Math.PI) / 2]) {
      expect(code(checkHomeLayout([{ ...row('chair', 0, -2), rotY }])), String(rotY)).toBe('invalid_rotation');
    }
  });

  it('배열이 아니면 invalid_furniture (서버가 이상한 값을 넘겨도 터지지 않음)', () => {
    expect(code(checkHomeLayout(null as never))).toBe('invalid_furniture');
    expect(code(checkHomeLayout([null as never]))).toBe('invalid_furniture');
  });
});

describe('좌표·회전 정규화', () => {
  it('0.05 m 격자에 맞춘다 (−0 은 0), 이미 맞춘 값은 그대로', () => {
    expect(HOME_GRID).toBe(0.05);
    expect(snapHomeCoord(1.234)).toBe(1.25);
    expect(snapHomeCoord(1.224)).toBe(1.2);
    expect(snapHomeCoord(-3.776)).toBe(-3.8);
    expect(Object.is(snapHomeCoord(-0.01), 0)).toBe(true);
    expect(snapHomeCoord(4.725)).toBe(4.75);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, '1', null, undefined]) expect(snapHomeCoord(bad)).toBeNull();
    for (let v = -5; v <= 5; v += 0.0137) {
      const s = snapHomeCoord(v)!;
      expect(snapHomeCoord(s)).toBe(s);
      expect(Math.abs(s * 20 - Math.round(s * 20))).toBeLessThan(1e-9);
      expect(Math.abs(s - v)).toBeLessThanOrEqual(0.025 + 1e-9);
    }
  });

  it('회전은 단계 0~3 만, 라디안은 기존 변환 그대로', () => {
    expect(normalizeHomePlacement({ x: 0.01, z: -0.02, rotStep: 3 })).toEqual({ ok: true, x: 0, z: 0, rotStep: 3, rotY: -Math.PI / 2 });
    for (const rotStep of [4, -1, 1.5, '1', null, Math.PI / 2]) {
      expect(normalizeHomePlacement({ x: 0, z: 0, rotStep })).toEqual({ ok: false, code: 'invalid_rotation' });
    }
    expect(normalizeHomePlacement({ x: Number.NaN, z: 0, rotStep: 0 })).toEqual({ ok: false, code: 'invalid_position' });
    for (const step of [0, 1, 2, 3] as const) {
      const n = normalizeHomePlacement({ x: 0, z: 0, rotStep: step });
      expect(n.ok && homeRotStepOf(n.rotY)).toBe(step);
    }
  });

  it('격자에 맞추다 방 밖으로 밀리면 거부, 다른 가구와 겹치게 되면 거부', () => {
    const base = [row('chair', 0, -2, 0, 'a'), row('chair', 3, -2, 0, 'b')];
    // 침대 x 4.43 → 4.45 로 맞춰지면 오른쪽 끝이 5.05
    const bed = applyHomeLayoutEdit([], { type: 'place', id: 'bed', kind: 'bed', x: 4.43, z: 0.3, rotStep: 0 });
    expect(bed.ok && code(checkHomeLayout(bed.furniture))).toBe('invalid_position');
    // 의자 0.47 → 0.45 로 맞춰지면 옆 의자(0)와 겹침, 0.48 → 0.5 는 괜찮다
    for (const [x, want] of [[0.47, 'overlap'], [0.48, 'ok']] as const) {
      const r = applyHomeLayoutEdit(base, { type: 'move', id: 'b', x, z: -2, rotStep: 0 });
      expect(r.ok && code(checkHomeLayout(r.furniture)), String(x)).toBe(want);
    }
  });

  it('정규화 전·후, 저장(float32) 전·후의 검사 결과가 같다', () => {
    const cases: [number, number, 0 | 1 | 2 | 3][] = [[0.48, -2, 0], [4.4, 0.3, 0], [4.02, 0.3, 1], [-1.5, -3.7, 0], [0, 3.6, 0], [2.2, 2.1, 2]];
    for (const [x, z, step] of cases) {
      const kind: HomeFurnitureKind = x === -1.5 ? 'wardrobe' : x > 4 ? 'bed' : 'chair';
      const applied = applyHomeLayoutEdit(templateRows.slice(0, 3), { type: 'place', id: 'new', kind, x, z, rotStep: step });
      expect(applied.ok).toBe(true);
      if (!applied.ok) continue;
      const once = checkHomeLayout(applied.furniture);
      const again = applyHomeLayoutEdit(applied.furniture, { type: 'move', id: 'new', x: applied.furniture.at(-1)!.x, z: applied.furniture.at(-1)!.z, rotStep: step });
      expect(again.ok && checkHomeLayout(again.furniture), `${x},${z}`).toEqual(once);
      expect(checkHomeLayout(viaFloat32(applied.furniture)), `${x},${z} float32`).toEqual(once);
    }
  });

  it('편집 적용: 넣기·없는 가구·이미 있는 id 로 놓기', () => {
    expect(applyHomeLayoutEdit(templateRows, { type: 'remove', id: 't-0' })).toEqual({ ok: true, furniture: templateRows.slice(1) });
    expect(applyHomeLayoutEdit(templateRows, { type: 'remove', id: 'nope' })).toEqual({ ok: false, code: 'not_found' });
    expect(applyHomeLayoutEdit(templateRows, { type: 'move', id: 'nope', x: 0, z: 0, rotStep: 0 })).toEqual({ ok: false, code: 'not_found' });
    expect(applyHomeLayoutEdit(templateRows, { type: 'place', id: 't-1', kind: 'chair', x: 0, z: 0, rotStep: 0 })).toEqual({ ok: false, code: 'invalid_furniture' });
    expect(applyHomeLayoutEdit(templateRows, { type: 'place', id: 'x', kind: 'throne' as never, x: 0, z: 0, rotStep: 0 })).toEqual({ ok: false, code: 'invalid_furniture' });
    const moved = applyHomeLayoutEdit(templateRows, { type: 'move', id: 't-3', x: 0.012, z: -0.987, rotStep: 1 });
    expect(moved.ok && moved.furniture[3]).toMatchObject({ id: 't-3', kind: templateRows[3].kind, x: 0, z: -1, rotY: Math.PI / 2 });
  });
});

describe('순수 함수', () => {
  it('입력 배열·객체를 바꾸지 않는다 (얼려 둔 입력으로도 동작)', () => {
    const frozen = Object.freeze(templateRows.map((f) => Object.freeze({ ...f })));
    const before = JSON.stringify(frozen);
    expect(checkHomeLayout(frozen)).toEqual({ ok: true });
    applyHomeLayoutEdit(frozen, { type: 'move', id: 't-2', x: 0, z: 0, rotStep: 0 });
    applyHomeLayoutEdit(frozen, { type: 'remove', id: 't-2' });
    applyHomeLayoutEdit(frozen, { type: 'place', id: 'n', kind: 'plant', x: 0, z: 0, rotStep: 0 });
    checkInteriorLayout(frozen.map(homeFurniturePiece));
    expect(JSON.stringify(frozen)).toBe(before);
  });

  it('같은 입력은 언제나 같은 결과 (복사본·여러 번·순서 상관없이 같은 판정)', () => {
    const layouts = [templateRows, deskLine(-1, -5, 9), [row('chair', 2.2, 2.1, 0, 'c')], [row('chair', 0, -2, 0, 'a'), row('chair', 0.45, -2, 0, 'b')]];
    for (const l of layouts) {
      const first = checkHomeLayout(l);
      for (let i = 0; i < 3; i++) expect(checkHomeLayout(JSON.parse(JSON.stringify(l)) as HomeFurniture[])).toEqual(first);
      expect(code(checkHomeLayout([...l].reverse()))).toBe(code(first));
    }
  });

  it('40개 배치도 가볍게 검사한다 (모든 쌍 780개 + 칸 200×160)', () => {
    // 뒤쪽 네 줄에 의자 40개 (높이 0.9 = 창문 아래 끝과 같아 가리지 않음)
    const forty = Array.from({ length: 40 }, (_, i) => row('chair', -4.5 + (i % 10), -3.5 + Math.floor(i / 10), 0, `c-${i}`));
    expect(checkHomeLayout(forty)).toEqual({ ok: true });
    const start = Date.now();
    for (let i = 0; i < 20; i++) checkHomeLayout(forty);
    const ms = (Date.now() - start) / 20;
    expect(ms).toBeLessThan(25);
  });

  it('몸 반지름이 커지면 좁은 통로부터 막힌다 (반지름을 실제로 쓴다)', () => {
    const gap = [...deskLine(-1, -5, 4), ...deskLine(-1, -0.6 + 1.0, 4)].map(homeFurniturePiece);
    expect(walkableRegions(gap, PLAYER_RADIUS)).toHaveLength(1);
    expect(walkableRegions(gap, PLAYER_RADIUS + 0.1)).toHaveLength(2);
  });
});
