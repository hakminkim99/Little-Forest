import { describe, expect, it } from 'vitest';
import { BUG_SPOTS, bugPositionAt } from '@little-forest/shared';
import { catchHint, collectionCell, collectionCellFor } from './catchHints';
import { nowAppearingView } from './nowAppearingModel';
import { fishCastLabel, nearestBugTarget } from '../game/interaction/fishBugTargets';

describe('업데이트 22-C: 낚시·곤충 버튼 글자', () => {
  it('연못은 예전 글자 그대로, 강·바다는 어디서 던지는지', () => {
    expect(fishCastLabel('pond')).toBe('낚싯대 던지기 🎣');
    expect(fishCastLabel('river')).toBe('강에서 낚싯대 던지기 🎣');
    expect(fishCastLabel('sea')).toBe('바다에서 낚싯대 던지기 🎣');
  });

  it('돌아다니는 곤충의 지금 위치에서 1.5m 안이면 "🫙 노랑나비 잡기", 더 멀면 없음', () => {
    const spot = BUG_SPOTS.find((s) => s.kind === 'flower')!;
    const bug = { id: 'bug1', spotId: spot.id, bugId: 'yellow_butterfly', seed: 9, spawnedAt: 1_000_000 };
    const at = 1_030_000;
    const p = bugPositionAt(bug, at)!;
    expect(nearestBugTarget(p.x + 1, p.z, at, [bug])).toMatchObject({ id: 'bug1', label: '🫙 노랑나비 잡기' });
    expect(nearestBugTarget(p.x + 3, p.z, at, [bug])).toBeNull();
    // 곤충이 움직이면 같은 자리에서도 대상이 바뀐다
    const later = bugPositionAt(bug, at + 20_000)!;
    expect(Math.hypot(later.x - p.x, later.z - p.z)).toBeGreaterThan(0.01);
  });
});

describe('업데이트 22-C: 도감 칸', () => {
  it('물고기·곤충은 나오는 때·곳을 보여 주고, 못 잡았으면 회색 그림자 + "??"', () => {
    expect(catchHint('rainbow_fish')).toBe('🌧️ 비 오는 날 · 🌊 바다');
    expect(catchHint('apple')).toBe('');
    expect(collectionCellFor('firefly', false)).toMatchObject({ emoji: '✨', name: '??', shadow: true });
    expect(collectionCellFor('firefly', false)!.hint).toContain('물가');
    expect(collectionCellFor('firefly', true)).toMatchObject({ name: '반딧불이', shadow: false });
    // 다른 수집품은 예전 그대로
    expect(collectionCellFor('apple', false)).toMatchObject({ emoji: '❔', name: '???', hint: '' });
    expect(collectionCell({ id: 'apple', name: '사과', emoji: '🍎', description: 'd', category: 'fruit' }, true)).toMatchObject({ emoji: '🍎', name: '사과', title: 'd' });
  });

  it('"지금 나오는 것"은 잡아 본 것만 이름을 보여 주고 나머지는 수만', () => {
    const v = nowAppearingView({ season: 'summer', hour: 22 }, 'clear', ['firefly', 'minnow', 'apple']);
    expect(v.bugs.map((b) => b.id)).toEqual(['firefly']);
    expect(v.bugs[0].label).toBe('✨ 반딧불이');
    expect(v.fish.map((f) => f.id)).toEqual(['minnow']);
    expect(v.unseenBugs).toBeGreaterThan(0);
    expect(v.unseenFish).toBeGreaterThan(0);
    const autumnDay = nowAppearingView({ season: 'autumn', hour: 12 }, 'clear', []);
    expect(autumnDay.bugs).toEqual([]);
    expect(autumnDay.unseenBugs).toBe(1); // 가을 낮에는 잠자리만
  });
});
