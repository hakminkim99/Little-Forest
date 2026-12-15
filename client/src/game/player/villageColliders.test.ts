/** 업데이트 9: 예측 이동이 서버와 같은 충돌체(주민 최신 위치 + 장식물)를 쓰는지 */
import { describe, expect, it } from 'vitest';
import { VillageColliders, WORLD_COLLIDERS, solidDecorations, stepMovement } from '@little-forest/shared';
import { villageMovementOptions } from './villageColliders';

describe('예측 이동의 마을 충돌체', () => {
  it('마을 충돌체 + 장식물 + 주민 (서버 VillageColliders 와 같은 목록)', () => {
    const villagers = [{ x: 3, z: 11 }];
    const decorations = [{ itemId: 'wood_crate', x: 5, z: 9 }];
    const opts = villageMovementOptions(villagers, decorations);
    const server = new VillageColliders();
    server.setDecorations(solidDecorations(decorations));
    server.setVillagers(villagers);
    expect(opts.colliders).toEqual(server.options().colliders);
    expect(opts.colliders!.length).toBe(WORLD_COLLIDERS.length + 2);
  });

  it('같은 입력이면 서버와 같은 위치 (주민 앞에서 멈춤)', () => {
    const villagers = [{ x: 3, z: 11 }];
    const decorations: { itemId: string; x: number; z: number }[] = [];
    const server = new VillageColliders();
    server.setVillagers(villagers);
    let a = { x: 3, z: 9 };
    let b = { x: 3, z: 9 };
    for (let i = 0; i < 40; i++) {
      a = stepMovement(a, { x: 0, z: 1 }, 1 / 30, villageMovementOptions(villagers, decorations));
      b = stepMovement(b, { x: 0, z: 1 }, 1 / 30, server.options());
    }
    expect(a).toEqual(b);
    expect(a.z).toBeLessThan(11 - 0.8);
  });

  it('주민이 움직이면 자리만 바뀐다 (규칙 객체는 그대로)', () => {
    const decorations: { itemId: string; x: number; z: number }[] = [];
    const first = villageMovementOptions([{ x: 1, z: 1 }], decorations);
    const second = villageMovementOptions([{ x: 2, z: 2 }], decorations);
    expect(second).toBe(first);
    expect(second.colliders!.find((c) => c.tag === 'villager')).toMatchObject({ x: 2, z: 2 });
  });
});
