import { describe, expect, it } from 'vitest';
import { FURNITURE_PRICES, SELL_PRICES } from './shop';
import {
  PETS,
  PET_INTERACT_RANGE,
  PET_KINDS,
  PET_PRICES,
  PET_SCALE,
  PET_SPEED,
  isPetKind,
  parseMyPets,
  petKindFromProductId,
  petProductId,
} from './pets';
import { MOVE_SPEED } from '../constants';

describe('반려동물 정의 (업데이트 6-1A)', () => {
  it('5종: 강아지·아기 고양이·병아리·햄스터·아기 오리, 가격은 지시서 값', () => {
    expect(PET_KINDS).toEqual(['puppy', 'kitten', 'chick', 'hamster', 'duckling']);
    expect(PET_PRICES).toEqual({ puppy: 200, kitten: 200, chick: 120, hamster: 150, duckling: 180 });
    for (const k of PET_KINDS) {
      expect(PETS[k].kind).toBe(k);
      expect(PETS[k].name.length).toBeGreaterThan(0);
      expect(PETS[k].emoji.length).toBeGreaterThan(0);
      expect(PETS[k].description.length).toBeGreaterThan(5);
    }
  });

  it('상품 id 는 pet_ 접두사라 가구·채집물 상품과 겹치지 않는다', () => {
    for (const k of PET_KINDS) {
      const id = petProductId(k);
      expect(id).toBe(`pet_${k}`);
      expect(id).toMatch(/^[A-Za-z0-9_]{1,40}$/);
      expect(Object.hasOwn(FURNITURE_PRICES, id) || Object.hasOwn(SELL_PRICES, id)).toBe(false);
      expect(petKindFromProductId(id)).toBe(k);
    }
    expect(petKindFromProductId('bed')).toBeNull();
    expect(petKindFromProductId('pet_dragon')).toBeNull();
    expect(isPetKind('puppy')).toBe(true);
    expect(isPetKind('cat')).toBe(false);
    expect(isPetKind(null)).toBe(false);
  });

  it('작게(플레이어의 약 0.45배), 따라올 때는 플레이어보다 조금 빠르게', () => {
    expect(PET_SCALE).toBeCloseTo(0.45);
    expect(PET_SPEED).toBeGreaterThan(MOVE_SPEED);
    expect(PET_INTERACT_RANGE).toBeGreaterThan(1);
  });

  it('parseMyPets: 모르는 종류는 버리고, 가지지 않은 반려동물은 데리고 다닐 수 없다', () => {
    expect(parseMyPets(null)).toEqual({ pets: [], activePet: null });
    expect(
      parseMyPets({
        pets: [
          { kind: 'hamster', nickname: null, acquiredAt: '2026-12-14T00:00:00Z' },
          { kind: 'dragon' },
          { kind: 'puppy', nickname: '바둑이', acquiredAt: '2026-12-13T00:00:00Z' },
        ],
        activePet: 'hamster',
      }),
    ).toEqual({
      pets: [
        { kind: 'puppy', nickname: '바둑이', acquiredAt: '2026-12-13T00:00:00Z', affinity: 0, treatsToday: 0, touchToday: 0, playsToday: 0, digsToday: 0 },
        { kind: 'hamster', nickname: null, acquiredAt: '2026-12-14T00:00:00Z', affinity: 0, treatsToday: 0, touchToday: 0, playsToday: 0, digsToday: 0 },
      ],
      activePet: 'hamster',
    });
    expect(parseMyPets({ pets: [{ kind: 'puppy' }], activePet: 'kitten' }).activePet).toBeNull();
  });
});

describe('쓰다듬기 반응 (업데이트 6-1C)', () => {
  it('종류별 울음소리, 하트는 💕, 서버 허용 거리는 쓰다듬기 거리 + 따라오는 거리보다 넉넉하다', async () => {
    const { PET_SOUNDS, PET_REACTIONS, PET_INTERACT_SERVER_RANGE, PET_FOLLOW_DISTANCE, petReactionLine, isPetReaction } = await import('./pets');
    expect(PET_SOUNDS).toEqual({ puppy: '멍멍!', kitten: '야옹~', chick: '삐약!', hamster: '찍찍!', duckling: '꽥꽥!' });
    expect(PET_REACTIONS).toEqual(['heart', 'hop', 'wag', 'sound']);
    expect(petReactionLine('kitten', 'heart')).toBe('💕');
    expect(petReactionLine('kitten', 'hop')).toBe('야옹~');
    expect(isPetReaction('wag')).toBe(true);
    expect(isPetReaction('bite')).toBe(false);
    expect(PET_INTERACT_SERVER_RANGE).toBeGreaterThan(PET_INTERACT_RANGE + PET_FOLLOW_DISTANCE);
  });
});
