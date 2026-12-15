import { describe, expect, it } from 'vitest';
import { COLLECTIBLES, DECORATIONS, STARTER_KIT, isCollectibleId, isDecorationId } from './items';
import {
  DECORATION_MIN_SPACING,
  DECORATION_PLACE_RANGE,
  MAX_MUTED_USERS,
  MAX_PLACED_DECORATIONS,
  WELCOME_MESSAGE_MAX_LENGTH,
  checkDecorationSpot,
  resolveMinimapOn,
  sanitizePlayerSettings,
  sanitizeVillageSettings,
} from './progress';

const UID = '11111111-1111-4111-8111-111111111111';

describe('아이템 정의', () => {
  it('id 는 DB 형식(소문자·숫자·_)이고 겹치지 않는다, 선물은 정의된 것만', () => {
    const ids = [...COLLECTIBLES, ...DECORATIONS].map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9_]{1,40}$/);
    expect(STARTER_KIT.items.every((i) => isCollectibleId(i.itemId))).toBe(true);
    expect(STARTER_KIT.decorations.every((d) => isDecorationId(d.itemId))).toBe(true);
    expect(isDecorationId('clover')).toBe(false);
  });
});

describe('개인 설정 검사', () => {
  it('정상 값은 정리해서 통과, 모르는 칸은 버린다', () => {
    expect(sanitizePlayerSettings({ mutedUserIds: [UID, UID], chatOpen: false, isAdmin: true })).toEqual({ mutedUserIds: [UID], chatOpen: false, soundOn: true });
    expect(sanitizePlayerSettings({})).toEqual({ mutedUserIds: [], chatOpen: true, soundOn: true });
  });
  it('잘못된 값은 거부', () => {
    expect(sanitizePlayerSettings(null)).toBeNull();
    expect(sanitizePlayerSettings([])).toBeNull();
    expect(sanitizePlayerSettings({ mutedUserIds: ['x'] })).toBeNull();
    expect(sanitizePlayerSettings({ chatOpen: 'yes' })).toBeNull();
    expect(sanitizePlayerSettings({ mutedUserIds: Array(MAX_MUTED_USERS + 1).fill(UID) })).toBeNull();
  });
});

describe('미니맵 보기 설정 (업데이트 8-1)', () => {
  it('저장한 적이 없으면 켜짐, 저장하면 그 값을 남긴다', () => {
    expect(resolveMinimapOn({})).toBe(true);
    expect(sanitizePlayerSettings({})).not.toHaveProperty('minimapOn');
    const off = sanitizePlayerSettings({ minimapOn: false })!;
    expect(off.minimapOn).toBe(false);
    expect(resolveMinimapOn(off)).toBe(false);
    expect(resolveMinimapOn(sanitizePlayerSettings({ minimapOn: true })!)).toBe(true);
  });

  it('true/false 가 아니면 거절', () => {
    expect(sanitizePlayerSettings({ minimapOn: 'yes' })).toBeNull();
    expect(sanitizePlayerSettings({ minimapOn: 1 })).toBeNull();
  });
});

describe('마을 설정 검사', () => {
  it('인사말은 제어 문자를 빼고 길이 제한', () => {
    expect(sanitizeVillageSettings({ welcomeMessage: ' 안녕\n하세요​ ', membersCanDecorate: false })).toEqual({
      welcomeMessage: '안녕 하세요',
      membersCanDecorate: false,
    });
    expect(sanitizeVillageSettings({ welcomeMessage: 'x'.repeat(WELCOME_MESSAGE_MAX_LENGTH + 1) })).toBeNull();
    expect(sanitizeVillageSettings({ membersCanDecorate: 'no' })).toBeNull();
  });
});

describe('장식물 놓을 자리', () => {
  const from = { x: 0, z: 9 };
  const near = { x: 2, z: 9 };
  it('가까운 빈 땅은 가능 (길 옆 풀밭)', () => {
    expect(checkDecorationSpot(3, 9, near, []).ok).toBe(true);
  });
  it('멀거나, 분수 위거나, 다른 장식물과 붙어 있거나, 가득 차면 불가', () => {
    expect(checkDecorationSpot(0, 9 + DECORATION_PLACE_RANGE + 0.1, from, []).ok).toBe(false);
    expect(checkDecorationSpot(0, 0, { x: 0, z: 1.5 }, []).ok).toBe(false); // 분수
    expect(checkDecorationSpot(3, 9, near, [{ x: 3 + DECORATION_MIN_SPACING / 2, z: 9 }]).ok).toBe(false);
    const full = Array.from({ length: MAX_PLACED_DECORATIONS }, (_, i) => ({ x: 100 + i, z: 100 }));
    expect(checkDecorationSpot(3, 9, near, full).ok).toBe(false);
    expect(checkDecorationSpot(NaN, 9, from, []).ok).toBe(false);
  });
});
