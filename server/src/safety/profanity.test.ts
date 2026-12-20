/**
 * 업데이트 23-B: 욕 거르기 — 바꾸기 · 우회 · 허용 낱말 · 평범한 말 · 길이 · 속도 · 목록이 브라우저로 내려가지 않음.
 * 거를 말은 목록(profanityWords.ts)에서 꺼내 쓴다 (이 파일에 직접 적지 않는다).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHAT_MAX_LENGTH, PETS, PROFANITY_REPLACEMENTS, SAFE_NAME } from '@little-forest/shared';
import { containsProfanity, filterProfanity, safeCharacterName, safePetName } from './profanity';
import { ALLOW, EN_PREFIXES, KO_PARTS } from './profanityWords';

const BAD = KO_PARTS[0]!;
const [B1, B2] = Array.from(BAD);
const EN = EN_PREFIXES[0]!;
const first = { random: () => 0 };
const W0 = PROFANITY_REPLACEMENTS[0];
const isWord = (s: string) => (PROFANITY_REPLACEMENTS as readonly string[]).includes(s);

describe('바꾸기', () => {
  it('욕이 든 낱말을 숲 낱말 하나로 바꾼다', () => {
    expect(filterProfanity(`아 ${BAD} 짜증나`, first)).toEqual({ text: `아 ${W0} 짜증나`, changed: true });
    expect(filterProfanity(`${BAD}아 왜그래`, first).text).toBe(`${W0} 왜그래`);
  });

  it('바꿀 말은 무작위 — random 에 따라 목록의 어느 낱말이든 나온다', () => {
    const seen = new Set<string>();
    PROFANITY_REPLACEMENTS.forEach((w, i) => {
      const r = filterProfanity(BAD, { random: () => (i + 0.5) / PROFANITY_REPLACEMENTS.length });
      expect(r.text).toBe(w);
      seen.add(r.text);
    });
    expect(seen.size).toBe(PROFANITY_REPLACEMENTS.length);
    expect(isWord(filterProfanity(BAD).text)).toBe(true);
    // 이상한 random 값도 목록 안
    expect(isWord(filterProfanity(BAD, { random: () => 1 }).text)).toBe(true);
    expect(isWord(filterProfanity(BAD, { random: () => Number.NaN }).text)).toBe(true);
  });

  it('여러 개면 각각 바꾼다', () => {
    let i = 0;
    const r = filterProfanity(`${BAD} 하고 또 ${KO_PARTS[1]} 그리고 ${EN}`, { random: () => (i++ * 5 + 0.1) / 20 });
    expect(r.text).toBe(`${PROFANITY_REPLACEMENTS[0]} 하고 또 ${PROFANITY_REPLACEMENTS[5]} 그리고 ${PROFANITY_REPLACEMENTS[10]}`);
  });

  it('목록의 모든 한글·영어 항목이 걸린다', () => {
    for (const w of KO_PARTS) expect(containsProfanity(w), w.length.toString()).toBe(true);
    for (const w of EN_PREFIXES) expect(containsProfanity(`${w}er`)).toBe(true);
  });
});

describe('흔한 우회', () => {
  const variants = [
    `${B1} ${B2}`, // 띄어쓰기
    `${B1}.${B2}`, // 기호
    `${B1}*_*${B2}`,
    `${B1}1${B2}`, // 숫자
    `${B1}${B1}${B2}${B2}${B2}`, // 반복
    `${B1}~~~${B2}!!`,
    `ㅅㅂ`, // 초성
    `ㅅ ㅂ`,
    `C${B2}`, // 비슷한 모양
    EN.toUpperCase(), // 대소문자
    Array.from(EN).join(' '), // 한 글자씩 띄우기
    EN.replace('i', '1').replace('o', '0'),
    `${EN[0]}${EN[1]}${EN[1]}${EN[1]}${EN.slice(2)}`,
  ];
  it.each(variants.map((v, i) => [i, v] as const))('우회 %i 를 잡는다', (_i, v) => {
    expect(containsProfanity(v)).toBe(true);
    const r = filterProfanity(`야 ${v} 진짜`, first);
    expect(r.changed).toBe(true);
    expect(r.text).toBe(`야 ${W0} 진짜`);
  });
});

describe('잘못 거르지 않기', () => {
  it('허용 낱말은 그대로', () => {
    for (const w of ALLOW) {
      expect(filterProfanity(`${w} 좋아`, first), w).toEqual({ text: `${w} 좋아`, changed: false });
    }
  });

  const plain = [
    '안녕! 오늘 날씨 정말 좋다',
    '사과 3개 팔았어요 🍎',
    '나는 시 발표했어',
    '개 새로운 장난감 샀어',
    '시베리아 허스키 귀여워',
    '십자수 배우는 중이야',
    '병원 다녀왔어',
    '존경하는 촌장님',
    '지난번 고마웠어',
    '미친 듯이 재밌다 ㅋㅋㅋ',
    '나 지금 낚시하러 가',
    '같이 고목왕 잡을래?',
    '오늘 수박 키웠어',
    '개구리 잡았다!',
    '새끼 고양이 너무 귀여워',
    '시발점 근처에서 만나',
    '좋아요 ㅎㅎ',
    'ㅋㅋㅋㅋㅋ',
    '강아지 이름 지어줬어',
    'class is fun',
    'I passed the test',
    'what a classic glass bass',
    'scunthorpe united',
    'cocktail party',
    'assassin creed',
    'Hello friends!',
    'gg wp',
    '1234 5678',
    '!!!???',
    '모두 화이팅 💪',
  ];
  it.each(plain)('평범한 말 "%s" 은 그대로', (text) => {
    expect(filterProfanity(text, first)).toEqual({ text, changed: false });
    expect(containsProfanity(text)).toBe(false);
  });

  it('빈 문자열·이모지만', () => {
    expect(filterProfanity('')).toEqual({ text: '', changed: false });
    expect(filterProfanity('🌸🐰✨')).toEqual({ text: '🌸🐰✨', changed: false });
    expect(containsProfanity('')).toBe(false);
    expect(filterProfanity(`🌸 ${BAD} 🌸`, first).text).toBe(`🌸 ${W0} 🌸`);
  });
});

describe('길이 · 속도', () => {
  it('바꾼 뒤 길이 제한을 넘으면 자른다', () => {
    const text = `${'가'.repeat(CHAT_MAX_LENGTH - 1 - Array.from(BAD).length)} ${BAD}`;
    const r = filterProfanity(text, { random: () => 0.999, maxLength: CHAT_MAX_LENGTH });
    expect(Array.from(r.text).length).toBeLessThanOrEqual(CHAT_MAX_LENGTH);
    expect(r.text).not.toContain(BAD);
  });

  it('80자 글 1000개를 빠르게', () => {
    const texts = Array.from({ length: 1000 }, (_, i) =>
      (i % 3 === 0 ? `오늘 ${BAD} 날씨 ${i} ` : `오늘은 정말 좋은 날이에요 ${i} hello friends `).repeat(8).slice(0, 80),
    );
    const start = performance.now();
    for (const t of texts) filterProfanity(t);
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe('이름', () => {
  it('저장된 캐릭터 이름에 욕이 있으면 "숲 친구"', () => {
    expect(safeCharacterName(`${BAD}왕`)).toBe(SAFE_NAME);
    expect(safeCharacterName('토끼')).toBe('토끼');
  });
  it('저장된 반려동물 이름에 욕이 있으면 종류 이름', () => {
    expect(safePetName(`${BAD}`, 'puppy')).toBe(PETS.puppy.name);
    expect(safePetName('초코', 'puppy')).toBe('초코');
  });
});

describe('욕 목록은 브라우저로 내려가지 않는다', () => {
  const root = resolve(__dirname, '../../..');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      if (f === 'node_modules' || f === 'dist') return [];
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|js|json|css|html)$/.test(f) ? [p] : [];
    });
  it('shared/src · client/src 어디에도 목록의 한글 항목이 없다', () => {
    const ko = KO_PARTS.filter((w) => /[\uAC00-\uD7A3]/u.test(w) && Array.from(w).length >= 2);
    const hits: string[] = [];
    for (const f of [...files(join(root, 'shared/src')), ...files(join(root, 'client/src'))]) {
      const s = readFileSync(f, 'utf8');
      if (ko.some((w) => s.includes(w))) hits.push(f);
    }
    expect(hits).toEqual([]);
  });
});
