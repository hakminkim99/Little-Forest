/**
 * 캐릭터 외형 규칙. 선택 가능한 동물·색과 이름 규칙을 클라이언트와 서버가 함께 쓴다.
 * (서버는 4단계부터 이 규칙으로 클라이언트가 보낸 외형을 검증한다)
 */
export const SPECIES = ['rabbit', 'bear', 'cat'] as const;
export type Species = (typeof SPECIES)[number];

export const SPECIES_INFO: Record<Species, { name: string; emoji: string; description: string }> = {
  rabbit: { name: '토끼', emoji: '🐰', description: '쫑긋한 긴 귀와 솜뭉치 꼬리' },
  bear: { name: '곰', emoji: '🐻', description: '동글동글 귀와 넉넉한 주둥이' },
  cat: { name: '고양이', emoji: '🐱', description: '뾰족 귀와 수염, 살랑이는 꼬리' },
};

export interface AvatarColor {
  id: string;
  name: string;
  /** 몸 색 */
  main: string;
  /** 배·주둥이 색 */
  belly: string;
  /** 발·코 등 포인트 색 */
  accent: string;
  /** (고양이) 머리 무늬 색 */
  patch?: string;
}

export const AVATAR_COLORS: Record<Species, readonly AvatarColor[]> = {
  rabbit: [
    { id: 'snow', name: '눈송이', main: '#f8f4ee', belly: '#fffdf9', accent: '#f2b8c2' },
    { id: 'cream', name: '크림', main: '#f3dec2', belly: '#fff6ea', accent: '#e8a7a0' },
    { id: 'gray', name: '구름', main: '#cfcbd3', belly: '#f4f2f6', accent: '#e9a9b8' },
    { id: 'cocoa', name: '코코아', main: '#a9806a', belly: '#f1dfcf', accent: '#7a5546' },
    { id: 'blossom', name: '벚꽃', main: '#f7d3da', belly: '#fff3f5', accent: '#ea97aa' },
  ],
  bear: [
    { id: 'brown', name: '갈색', main: '#bb7649', belly: '#ebc79e', accent: '#5c3a2a' },
    { id: 'honey', name: '꿀', main: '#dda35e', belly: '#f7deb6', accent: '#6b4630' },
    { id: 'choco', name: '초코', main: '#80594a', belly: '#d9b99d', accent: '#3d2a22' },
    { id: 'polar', name: '북극', main: '#f3eee6', belly: '#fffdf8', accent: '#4a4048' },
    { id: 'berry', name: '딸기우유', main: '#eab3a7', belly: '#fbe3dc', accent: '#7a4a48' },
  ],
  cat: [
    { id: 'cheese', name: '치즈', main: '#f2a65d', belly: '#fff3e2', accent: '#f19aa6' },
    { id: 'calico', name: '삼색', main: '#fbf6ef', belly: '#fffdf9', accent: '#f19aa6', patch: '#7d5b4c' },
    { id: 'silver', name: '은빛', main: '#aeacb8', belly: '#eeedf2', accent: '#ef9fae' },
    { id: 'night', name: '까망', main: '#4f4955', belly: '#efe9e3', accent: '#f0a0ae' },
    { id: 'mint', name: '민트', main: '#bfe5d6', belly: '#f4fbf8', accent: '#f19aa6' },
  ],
};

export interface AvatarAppearance {
  species: Species;
  colorId: string;
  name: string;
}

export const NAME_MAX_LENGTH = 10;

/** 앞뒤 공백 제거 + 연속 공백 하나로 */
export function normalizeName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

export type NameCheck = { ok: true; name: string } | { ok: false; reason: string };

export function validateName(raw: string): NameCheck {
  const name = normalizeName(raw);
  if (name.length === 0) return { ok: false, reason: '이름을 입력해 주세요' };
  if (Array.from(name).length > NAME_MAX_LENGTH) return { ok: false, reason: `${NAME_MAX_LENGTH}글자까지 쓸 수 있어요` };
  if (!/^[\p{L}\p{N} _-]+$/u.test(name)) return { ok: false, reason: '글자, 숫자, 띄어쓰기, _ - 만 쓸 수 있어요' };
  return { ok: true, name };
}

export function isSpecies(value: unknown): value is Species {
  return typeof value === 'string' && (SPECIES as readonly string[]).includes(value);
}

export function getAvatarColor(species: Species, colorId: string): AvatarColor {
  const list = AVATAR_COLORS[species];
  return list.find((c) => c.id === colorId) ?? list[0];
}

/** 외부(저장소·네트워크)에서 온 값이 올바른 외형인지 검사 */
export function isValidAppearance(value: unknown): value is AvatarAppearance {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  if (!isSpecies(v.species)) return false;
  if (typeof v.colorId !== 'string' || !AVATAR_COLORS[v.species].some((c) => c.id === v.colorId)) return false;
  if (typeof v.name !== 'string') return false;
  const check = validateName(v.name);
  return check.ok && check.name === v.name;
}
