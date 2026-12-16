import { describe, expect, it } from 'vitest';
import {
  AFFINITY_LEVELS,
  MAX_AFFINITY_LEVEL,
  PETS,
  PET_CARE_REACTIONS,
  PET_KINDS,
  PET_REACTIONS,
  PET_TOUCH_DAILY_MAX,
  PET_TREATS,
  PET_TREAT_DAILY_MAX,
  PET_TREAT_GAIN,
  PET_TREAT_ITEMS,
  affinityLevel,
  affinityProgress,
  getCollectible,
  heartsText,
  isPetReaction,
  isPetTreatItem,
  parseMyPets,
  petDisplayName,
  petLevelUpMessage,
  petNotTreatMessage,
  petReactionLine,
  petTouchReactions,
  petTreatMessage,
  treatTaste,
  validatePetName,
} from '../index';

describe('간식 표 (업데이트 19-A)', () => {
  it('모든 종류에 좋아하는 간식이 하나 이상 있고, 간식은 모두 실제 아이템이다', () => {
    for (const kind of PET_KINDS) {
      expect(PET_TREATS[kind].love.length).toBeGreaterThanOrEqual(1);
      for (const id of [...PET_TREATS[kind].love, ...PET_TREATS[kind].ok]) expect(getCollectible(id), `${kind}:${id}`).toBeDefined();
    }
  });

  it('한 종류 안에서 좋아함과 보통이 겹치지 않는다', () => {
    for (const kind of PET_KINDS) {
      const love = new Set<string>(PET_TREATS[kind].love);
      for (const id of PET_TREATS[kind].ok) expect(love.has(id), `${kind}:${id}`).toBe(false);
    }
  });

  it('레몬·비단잉어·요리는 간식이 아니다. 간식 목록은 정렬된 중복 없는 목록', () => {
    for (const id of ['lemon', 'koi', 'grilled_fish', 'silver_coin']) expect(isPetTreatItem(id)).toBe(false);
    expect(PET_TREAT_ITEMS).toEqual(['apple', 'crucian', 'minnow', 'peach', 'raspberry', 'sunflower']);
    expect(new Set(PET_TREAT_ITEMS).size).toBe(PET_TREAT_ITEMS.length);
  });

  it('종류마다 좋아함·보통·별로를 가른다 (햄스터는 해바라기를 좋아하고 레몬은 간식이 아니다)', () => {
    expect(treatTaste('hamster', 'sunflower')).toBe('love');
    expect(treatTaste('hamster', 'raspberry')).toBe('ok');
    expect(treatTaste('hamster', 'minnow')).toBeNull();
    expect(treatTaste('kitten', 'minnow')).toBe('love');
    expect(treatTaste('puppy', 'lemon')).toBeNull();
  });

  it('점수와 하루 한도', () => {
    expect(PET_TREAT_GAIN).toEqual({ love: 4, ok: 2 });
    expect(PET_TREAT_DAILY_MAX).toBe(5);
    expect(PET_TOUCH_DAILY_MAX).toBe(10);
  });
});

describe('친밀도 단계', () => {
  it('경계값: 19·20, 59·60, 149·150, 299·300', () => {
    expect([0, 19, 20, 59, 60, 149, 150, 299, 300, 99999].map(affinityLevel)).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(AFFINITY_LEVELS).toHaveLength(MAX_AFFINITY_LEVEL);
  });

  it('다음 단계까지의 진행도, 마지막 단계는 가득', () => {
    expect(affinityProgress(0)).toEqual({ level: 1, current: 0, needed: 20, ratio: 0 });
    expect(affinityProgress(30)).toEqual({ level: 2, current: 10, needed: 40, ratio: 0.25 });
    expect(affinityProgress(300)).toEqual({ level: 5, current: 0, needed: null, ratio: 1 });
  });

  it('하트 글자', () => {
    expect(heartsText(1)).toBe('♥♡♡♡♡');
    expect(heartsText(5)).toBe('♥♥♥♥♥');
    expect(heartsText(99)).toBe('♥♥♥♥♥');
  });

  it('쓰다듬기 반응은 단계마다 하나씩 늘어난다 (기본 4개 + ♥2 빙글 · ♥3 앉기 · ♥4 하트 샤워 · ♥5 한마디)', () => {
    expect(petTouchReactions(1)).toEqual([...PET_REACTIONS]);
    expect(petTouchReactions(2)).toEqual([...PET_REACTIONS, 'spin']);
    expect(petTouchReactions(5)).toEqual([...PET_REACTIONS, 'spin', 'sit', 'shower', 'special']);
    // 간식 전용 반응(eat·love)은 쓰다듬기에서 나오지 않는다
    expect(petTouchReactions(5)).not.toContain('eat');
    expect(petTouchReactions(5)).not.toContain('love');
  });
});

describe('반응 글자', () => {
  it('새 반응도 알아본다. 모르는 값은 거른다', () => {
    for (const r of PET_CARE_REACTIONS) expect(isPetReaction(r)).toBe(true);
    expect(isPetReaction('bite')).toBe(false);
  });

  it('반응마다 말풍선 글자가 있다', () => {
    expect(petReactionLine('puppy', 'eat')).toBe('😋💕');
    expect(petReactionLine('puppy', 'love')).toBe('💖');
    expect(petReactionLine('puppy', 'shower')).toBe('💕💕💕');
    expect(petReactionLine('hamster', 'special')).toContain('찍찍');
    for (const kind of PET_KINDS) for (const r of PET_CARE_REACTIONS) expect(petReactionLine(kind, r).length).toBeGreaterThan(0);
  });
});

describe('이름', () => {
  it('캐릭터 이름과 같은 규칙: 앞뒤 공백 제거, 10글자까지, 글자·숫자·띄어쓰기·_ - 만', () => {
    expect(validatePetName('  몽이  ')).toEqual({ ok: true, name: '몽이' });
    expect(validatePetName('가나다라마바사아자차')).toEqual({ ok: true, name: '가나다라마바사아자차' });
    expect(validatePetName('가나다라마바사아자차카')).toMatchObject({ ok: false });
    expect(validatePetName('<b>몽이</b>')).toMatchObject({ ok: false });
    expect(validatePetName('몽이\u0000')).toMatchObject({ ok: false });
    expect(validatePetName('몽이\u200b')).toMatchObject({ ok: false });
    // 줄바꿈·탭은 띄어쓰기 하나로 바뀐다 (제어 문자가 이름에 남지 않는다)
    expect(validatePetName('몽이\n멍')).toEqual({ ok: true, name: '몽이 멍' });
    expect(validatePetName(42)).toMatchObject({ ok: false });
  });

  it('비우면 이름을 지운다 (null)', () => {
    expect(validatePetName('')).toEqual({ ok: true, name: null });
    expect(validatePetName('   ')).toEqual({ ok: true, name: null });
  });

  it('이름이 없으면 종류 이름', () => {
    expect(petDisplayName('puppy', null)).toBe(PETS.puppy.name);
    expect(petDisplayName('puppy', '')).toBe(PETS.puppy.name);
    expect(petDisplayName('puppy', '몽이')).toBe('몽이');
  });
});

describe('글자', () => {
  it('간식·단계 알림 문구', () => {
    expect(petTreatMessage('hamster', '밤톨', '사과', '🍎', 'love', 4)).toContain('밤톨에게 사과 (좋아해요!)');
    expect(petTreatMessage('hamster', null, '산딸기', '🍓', 'ok', 2)).toContain('햄스터에게 산딸기 줬어요');
    expect(petLevelUpMessage('puppy', '몽이', 2)).toBe('✨ 몽이와 더 가까워졌어요! ♥♥♡♡♡');
    expect(petLevelUpMessage('puppy', null, 3)).toContain('강아지와');
    expect(petNotTreatMessage('kitten', null)).toBe('아기 고양이는 그건 별로 안 좋아해요.');
  });
});

describe('MyPets 읽기 (친밀도 칸)', () => {
  it('예전 서버가 보낸 값(친밀도 칸 없음)도 0 으로 읽는다', () => {
    const r = parseMyPets({ pets: [{ kind: 'puppy', nickname: null, acquiredAt: 'x' }], activePet: 'puppy' });
    expect(r.pets[0]).toMatchObject({ kind: 'puppy', affinity: 0, treatsToday: 0, touchToday: 0 });
  });

  it('새 칸을 읽고 이상한 값은 0 이나 상한으로', () => {
    const r = parseMyPets({
      pets: [{ kind: 'kitten', nickname: '냥이', acquiredAt: 'x', affinity: 42.9, treatsToday: -3, touchToday: 'a' }],
      activePet: null,
    });
    expect(r.pets[0]).toMatchObject({ affinity: 42, treatsToday: 0, touchToday: 0 });
    expect(parseMyPets({ pets: [{ kind: 'kitten', affinity: 1e9 }] }).pets[0].affinity).toBe(100000);
  });
});

// ───────────── 업데이트 19-B ─────────────
import { COLLECTIBLES as TREASURE_ITEMS_CHECK } from './items';
import {
  FETCH_FLIGHT_S,
  FETCH_ROLL_S,
  PET_TREASURE_TABLE,
  TREASURE_DAILY_CAP,
  ballAt,
  fetchPlan,
  fetchPoints,
  rollTreasure,
  seededRandom,
  treasureChance,
  treasureDailyCap,
  treasureRewardLabel,
} from './petCare';

describe('보물 찾기 표 (19-B)', () => {
  it('보상은 모두 실제 아이템이고 가중치가 있다', () => {
    const ids = new Set((TREASURE_ITEMS_CHECK as readonly { id: string }[]).map((i) => i.id));
    let total = 0;
    for (const e of PET_TREASURE_TABLE) {
      total += e.weight;
      expect(e.weight).toBeGreaterThan(0);
      for (const id of e.items ?? []) expect(ids.has(id)).toBe(true);
    }
    expect(total).toBe(100);
  });

  it('줍기 한도 표는 ♥ 5단계와 길이가 같고 단계가 오를수록 줄지 않는다', () => {
    expect(TREASURE_DAILY_CAP).toHaveLength(MAX_AFFINITY_LEVEL);
    for (let i = 1; i < TREASURE_DAILY_CAP.length; i++) expect(TREASURE_DAILY_CAP[i]).toBeGreaterThanOrEqual(TREASURE_DAILY_CAP[i - 1]);
    expect(treasureDailyCap(1)).toBe(3);
    expect(treasureDailyCap(5)).toBe(6);
    expect(treasureDailyCap(99)).toBe(6);
  });

  it('발견 확률은 0.30 + 0.05 × (♥ - 1)', () => {
    expect(treasureChance(1)).toBeCloseTo(0.3);
    expect(treasureChance(3)).toBeCloseTo(0.4);
    expect(treasureChance(5)).toBeCloseTo(0.5);
  });

  it('rollTreasure: 난수에 따라 표의 보상이 나온다 (도토리 · 씨앗 · 선물 · 은색 동전 · 클로버)', () => {
    expect(rollTreasure(() => 0)).toEqual({ items: [], currency: 10 });
    const acorn = rollTreasure(() => 0.4999);
    expect(acorn.items).toEqual([]);
    expect(acorn.currency).toBeGreaterThanOrEqual(10);
    expect(acorn.currency).toBeLessThanOrEqual(30);
    // 가중치 50 + 20 구간 = 씨앗
    const seq = (...v: number[]) => {
      let i = 0;
      return () => v[Math.min(i++, v.length - 1)];
    };
    expect(rollTreasure(seq(0.55, 0)).items[0].itemId).toBe('flower_seed');
    expect(rollTreasure(seq(0.75, 0.99)).items[0].itemId).toBe('maple_leaf');
    const coin = rollTreasure(seq(0.9, 0, 0.99));
    expect(coin.items[0]).toEqual({ itemId: 'silver_coin', quantity: 2 });
    expect(rollTreasure(seq(0.995, 0)).items[0]).toEqual({ itemId: 'clover', quantity: 1 });
    // 아주 많이 굴려도 항상 올바른 모양
    const r = seededRandom(7);
    for (let i = 0; i < 500; i++) {
      const t = rollTreasure(r);
      expect(t.items.length === 1 || t.currency > 0).toBe(true);
      expect(t.currency).toBeLessThanOrEqual(30);
    }
  });

  it('보상 글자', () => {
    expect(treasureRewardLabel({ items: [], currency: 12 })).toContain('12');
    expect(treasureRewardLabel({ items: [{ itemId: 'silver_coin', quantity: 2 }], currency: 0 })).toContain('×2');
  });
});

describe('공놀이 계획 (19-B)', () => {
  it('같은 종류·seed 면 어느 화면에서나 같다', () => {
    expect(fetchPlan('puppy', 12345)).toEqual(fetchPlan('puppy', 12345));
    expect(fetchPlan('puppy', 1)).not.toEqual(fetchPlan('puppy', 2));
    const owner = { x: 3, z: -2, rotY: 1 };
    expect(fetchPoints(fetchPlan('kitten', 9), owner)).toEqual(fetchPoints(fetchPlan('kitten', 9), owner));
  });

  it('공은 던진 자리에서 떨어지는 자리로 날아가 굴러서 멈춘다', () => {
    const plan = fetchPlan('puppy', 42);
    const pts = fetchPoints(plan, { x: 0, z: 0, rotY: 0 });
    expect(ballAt(pts, 0)).toMatchObject({ x: pts.start.x, z: pts.start.z });
    const land = ballAt(pts, FETCH_FLIGHT_S);
    expect(land.x).toBeCloseTo(pts.landing.x);
    expect(land.z).toBeCloseTo(pts.landing.z);
    const end = ballAt(pts, FETCH_FLIGHT_S + FETCH_ROLL_S);
    expect(end.x).toBeCloseTo(pts.final.x);
    expect(end.z).toBeCloseTo(pts.final.z);
    expect(ballAt(pts, 99).y).toBeGreaterThan(0);
    // 던진 방향은 주인이 보는 쪽 (rotY 0 = +z)
    expect(pts.final.z).toBeGreaterThan(pts.start.z + 3);
  });

  it('고양이만 가끔 딴짓을 한다', () => {
    for (let s = 0; s < 40; s++) {
      expect(fetchPlan('puppy', s).dawdle).toBe(0);
      expect(fetchPlan('chick', s).dawdle).toBe(0);
    }
    expect([...Array(40).keys()].some((s) => fetchPlan('kitten', s).dawdle > 0)).toBe(true);
  });

  it('새 반응(dig·fetch)을 알고, 모르는 반응은 여전히 거른다', () => {
    expect(isPetReaction('dig')).toBe(true);
    expect(isPetReaction('fetch')).toBe(true);
    expect(isPetReaction('explode')).toBe(false);
  });

  it('예전 서버가 보낸 값에 playsToday·digsToday 가 없으면 0', () => {
    const r = parseMyPets({ pets: [{ kind: 'puppy', nickname: null, acquiredAt: 'x', affinity: 1 }], activePet: null });
    expect(r.pets[0]).toMatchObject({ playsToday: 0, digsToday: 0 });
  });
});
