import { describe, expect, it, vi } from 'vitest';
import { GATHER_SPOTS, VILLAGERS, isCircleBlocked } from '@little-forest/shared';

// 실제 서버 연결 대신 "말 걸기·채집 요청을 보냈는지"만 기록한다 (서버 검증은 server/src/rooms/activities.test.ts 에서 실제 서버로 확인)
const talk = vi.fn(() => true);
const gather = vi.fn(() => true);
vi.mock('../../net/villageConnection', () => ({ getVillageConnection: () => ({ talk, gather, buffers: new Map() }) }));
vi.mock('../../sound/soundscape', () => ({ playSfx: () => undefined }));
const memoryStorage = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
};
vi.stubGlobal('window', { location: { protocol: 'http:', hostname: 'localhost', origin: 'http://localhost' } });
vi.stubGlobal('sessionStorage', memoryStorage());
vi.stubGlobal('localStorage', memoryStorage());

const { findInteractable } = await import('./interactables');
const { useActivityStore, villagerShown } = await import('../../activity/activityStore');
const { useNetworkStore } = await import('../../net/networkStore');

useNetworkStore.setState({ status: 'connected', players: [], selfSpace: '' } as never);

/** (cx, cz) 에서 거리 r 쯤의 설 수 있는 자리 */
function standNear(cx: number, cz: number, r: number) {
  for (let a = 0; a < 32; a++) {
    const x = cx + Math.cos((a / 32) * Math.PI * 2) * r;
    const z = cz + Math.sin((a / 32) * Math.PI * 2) * r;
    if (!isCircleBlocked(x, z)) return { x, z };
  }
  throw new Error('설 자리가 없음');
}

describe('새 주민·땅 채집물 안내 버튼 (Stage 5-2)', () => {
  it('나루·보리 가까이 가면 "이야기하기", 멀면 안 보인다', () => {
    for (const [id, label] of [
      ['naru', '🐱 나루와 이야기하기'],
      ['bori', '🐿️ 보리와 이야기하기'],
    ] as const) {
      const v = VILLAGERS.find((d) => d.id === id)!;
      villagerShown.set(id, { x: v.home.x, z: v.home.z });
      const near = standNear(v.home.x, v.home.z, 1.2);
      expect(findInteractable(near.x, near.z)).toEqual({ id: `villager:${id}`, actionLabel: label });
      const far = findInteractable(v.home.x + 6, v.home.z);
      expect(far?.id ?? '').not.toBe(`villager:${id}`);
      villagerShown.delete(id);
    }
  });

  it('들꽃·버섯·나뭇가지 옆에서 각자의 버튼이 보이고, 누가 따 간 자리는 버튼이 사라진다', () => {
    for (const [kind, label] of [
      ['wildflower', '들꽃 따기'],
      ['mushroom', '버섯 따기'],
      ['branch', '나뭇가지 줍기'],
    ] as const) {
      const spot = GATHER_SPOTS.find((s) => s.kind === kind)!;
      const p = standNear(spot.x, spot.z, 0.6);
      expect(findInteractable(p.x, p.z)).toEqual({ id: `gather:${spot.id}`, actionLabel: label });
      useActivityStore.getState().setGatherDepleted(new Set([spot.id]));
      expect(findInteractable(p.x, p.z)?.id ?? '').not.toBe(`gather:${spot.id}`);
      useActivityStore.getState().setGatherDepleted(new Set());
    }
  });
});
