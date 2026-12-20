/**
 * 업데이트 23-B: 욕 거르기 — 서버에서만 한다 (목록은 `profanityWords.ts`, 서버에만 있다).
 *
 * - filterProfanity: 욕이 든 낱말(띄어쓰기 단위)을 귀여운 숲 낱말(`PROFANITY_REPLACEMENTS`) 하나로 바꾼다.
 *   바꿀 곳마다 무작위로 고른다 (`random` 을 넣으면 테스트에서 정할 수 있다).
 * - containsProfanity: 이름 검사용.
 *
 * 정규화: NFC → 소문자 → 한글(음절·자모)만 이은 줄과 영어 낱말을 따로 본다.
 *  - 한글: 띄어쓰기·기호·숫자·이모지를 빼고 잇고, 같은 글자가 이어지면 하나로 (`시1발`·`시.발`·`ㅅ ㅂ`·반복).
 *    `C발` 처럼 한글 앞의 c 는 '시' 로 본다.
 *  - 영어: 낱말마다 글자만 (0→o, 1/!→i, @/4→a, $/5→s, 3→e, 7→t — 영어 글자 사이에 있을 때만), 반복 글자도 하나로 본 꼴과 둘 다.
 *    `f u c k` 처럼 한두 글자씩 띄운 낱말들은 이어서 본다.
 *  - 여러 낱말에 걸친 한글 일치는 가운데 낱말은 통째로, 처음·끝 낱말은 통째로이거나 2글자 이상 걸칠 때만 (평범한 말을 잘못 거르지 않게).
 *  - 허용 낱말(`ALLOW`) 안에 든 일치는 무시한다.
 */
import { PETS, PROFANITY_REPLACEMENTS, SAFE_NAME, type PetKind } from '@little-forest/shared';
import { ALLOW, EN_PREFIXES, EN_WORDS, KO_PARTS } from './profanityWords';

export interface FilterOptions {
  /** 0 이상 1 미만 (기본 Math.random) */
  random?: () => number;
  /** 바꾼 뒤 글자 수 상한 (이모지 1개 = 1글자). 넘으면 자른다 */
  maxLength?: number;
}

export interface FilterResult {
  text: string;
  changed: boolean;
}

const isHangul = (c: string) => /^[\uAC00-\uD7A3\u3131-\u318E]$/u.test(c);
const isLatin = (c: string) => /^[a-z]$/.test(c);
const isSpace = (c: string) => /^\s$/u.test(c);
const LOOKALIKE: Record<string, string> = { '0': 'o', '1': 'i', '!': 'i', '|': 'i', '@': 'a', '4': 'a', $: 's', '5': 's', '3': 'e', '7': 't', '+': 't' };

/** 같은 글자가 이어지면 하나로 */
const collapse = (s: string) => s.replace(/(.)\1+/gu, '$1');
const koKey = (s: string) => collapse(Array.from(s.normalize('NFC').toLowerCase()).filter(isHangul).join(''));
const enKey = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');

const KO = [...new Set(KO_PARTS.map(koKey).filter(Boolean))];
const KO_ALLOW = [...new Set(ALLOW.map(koKey).filter(Boolean))];
const EN_ALLOW = ALLOW.map(enKey).filter((s) => s.length > 0 && !/[\uAC00-\uD7A3]/u.test(s));
const EN_EXACT = new Set(EN_WORDS.map(enKey).flatMap((w) => [w, collapse(w)]));
const EN_PREFIX = [...new Set(EN_PREFIXES.map(enKey).flatMap((w) => [w, collapse(w)]))];

interface Span {
  /** 원문(글자 배열) 위치 [from, to) */
  from: number;
  to: number;
}

interface Token {
  from: number;
  to: number;
}

/** 원문에서 거를 곳들 (원문 글자 배열 위치) */
function detect(chars: string[]): Span[] {
  const lower = chars.map((c) => c.toLowerCase());
  // 낱말 (띄어쓰기 단위)
  const tokens: Token[] = [];
  const wordOf: number[] = new Array(chars.length).fill(-1);
  for (let i = 0; i < chars.length; ) {
    if (isSpace(chars[i]!)) {
      i++;
      continue;
    }
    const from = i;
    while (i < chars.length && !isSpace(chars[i]!)) wordOf[i++] = tokens.length;
    tokens.push({ from, to: i });
  }
  const spans: Span[] = [];

  // ── 한글 줄 ──
  const ko: string[] = [];
  const koFrom: number[] = [];
  const koTo: number[] = [];
  for (let i = 0; i < chars.length; i++) {
    let c = lower[i]!;
    if (c === 'c') {
      // `C발` → '시발' 로 본다 (다음 보이는 글자가 한글일 때)
      let j = i + 1;
      while (j < chars.length && !isHangul(lower[j]!) && !isLatin(lower[j]!) && !isSpace(lower[j]!)) j++;
      if (j < chars.length && isHangul(lower[j]!) && (i === 0 || !isLatin(lower[i - 1]!))) c = '시';
    }
    if (!isHangul(c)) continue;
    if (ko.length > 0 && ko[ko.length - 1] === c) {
      koTo[ko.length - 1] = i + 1;
      continue;
    }
    ko.push(c);
    koFrom.push(i);
    koTo.push(i + 1);
  }
  if (ko.length > 0) {
    const line = ko.join('');
    const allowed: Array<[number, number]> = [];
    for (const a of KO_ALLOW) for (let k = line.indexOf(a); k >= 0; k = line.indexOf(a, k + 1)) allowed.push([k, k + a.length]);
    // 낱말마다 한글 글자 수 (걸침 규칙)
    const koCount = new Map<number, number>();
    for (let k = 0; k < ko.length; k++) {
      const w = wordOf[koFrom[k]!]!;
      koCount.set(w, (koCount.get(w) ?? 0) + 1);
    }
    for (const part of KO) {
      for (let k = line.indexOf(part); k >= 0; k = line.indexOf(part, k + 1)) {
        const end = k + part.length;
        if (allowed.some(([a, b]) => a <= k && end <= b)) continue;
        const covered = new Map<number, number>();
        for (let m = k; m < end; m++) {
          const w = wordOf[koFrom[m]!]!;
          covered.set(w, (covered.get(w) ?? 0) + 1);
        }
        const words = [...covered.keys()];
        if (words.length > 1) {
          const ok = words.every((w, idx) => {
            const full = covered.get(w) === koCount.get(w);
            if (idx === 0 || idx === words.length - 1) return full || covered.get(w)! >= 2;
            return full;
          });
          if (!ok) continue;
        }
        spans.push({ from: koFrom[k]!, to: koTo[end - 1]! });
      }
    }
  }

  // ── 영어 낱말 ──
  const letters = tokens.map((t) => {
    let s = '';
    for (let i = t.from; i < t.to; i++) {
      const c = lower[i]!;
      if (isLatin(c)) s += c;
      else if (LOOKALIKE[c] && (isLatin(lower[i - 1] ?? '') || isLatin(lower[i + 1] ?? ''))) s += LOOKALIKE[c];
    }
    return s;
  });
  const badEnglish = (s: string) => {
    if (!s || EN_ALLOW.some((a) => s.startsWith(a))) return false;
    const c = collapse(s);
    return EN_EXACT.has(s) || EN_EXACT.has(c) || EN_PREFIX.some((p) => s.startsWith(p) || c.startsWith(p));
  };
  for (let w = 0; w < tokens.length; w++) {
    if (badEnglish(letters[w]!)) spans.push({ from: tokens[w]!.from, to: tokens[w]!.to });
  }
  // 한두 글자씩 띄운 영어 낱말들을 이어서
  for (let w = 0; w < tokens.length; ) {
    const short = (x: number) => letters[x]!.length >= 1 && letters[x]!.length <= 2 && enKey(chars.slice(tokens[x]!.from, tokens[x]!.to).join('')).length <= 2;
    if (!short(w)) {
      w++;
      continue;
    }
    let end = w;
    while (end < tokens.length && short(end)) end++;
    if (end - w >= 2) {
      // 이어진 낱말들 안의 모든 구간 [a, b)
      for (let a = w; a < end; a++) {
        let s = '';
        for (let b = a; b < end; b++) {
          s += letters[b]!;
          if (b > a && badEnglish(s)) spans.push({ from: tokens[a]!.from, to: tokens[b]!.to });
        }
      }
    }
    w = end;
  }
  return spans;
}

/** 욕이 들어 있는지 (이름 검사용) */
export function containsProfanity(text: string): boolean {
  if (typeof text !== 'string' || text.length === 0) return false;
  return detect(Array.from(text.normalize('NFC'))).length > 0;
}

/** 욕이 든 낱말을 숲 낱말로 바꾼다 */
export function filterProfanity(text: string, options: FilterOptions = {}): FilterResult {
  if (typeof text !== 'string' || text.length === 0) return { text: typeof text === 'string' ? text : '', changed: false };
  const random = options.random ?? Math.random;
  const chars = Array.from(text.normalize('NFC'));
  const spans = detect(chars);
  if (spans.length === 0) return { text: limit(text, options.maxLength), changed: false };

  // 걸친 낱말 전체로 넓히고 겹치면 합친다
  const wide = spans
    .map(({ from, to }) => {
      let a = from;
      let b = to;
      while (a > 0 && !isSpace(chars[a - 1]!)) a--;
      while (b < chars.length && !isSpace(chars[b]!)) b++;
      return { from: a, to: b };
    })
    .sort((x, y) => x.from - y.from);
  const merged: Span[] = [];
  for (const s of wide) {
    const last = merged[merged.length - 1];
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to);
    else merged.push({ ...s });
  }
  let out = '';
  let at = 0;
  for (const s of merged) {
    out += chars.slice(at, s.from).join('') + pickReplacement(random);
    at = s.to;
  }
  out += chars.slice(at).join('');
  return { text: limit(out, options.maxLength), changed: true };
}

function pickReplacement(random: () => number): string {
  const r = random();
  const i = Math.min(PROFANITY_REPLACEMENTS.length - 1, Math.max(0, Math.floor((Number.isFinite(r) ? r : 0) * PROFANITY_REPLACEMENTS.length)));
  return PROFANITY_REPLACEMENTS[i]!;
}

function limit(text: string, max: number | undefined): string {
  if (max === undefined) return text;
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('').trimEnd() : text;
}

/** 저장된 캐릭터 이름 — 다른 사람에게 보낼 때 욕이 있으면 "숲 친구" */
export function safeCharacterName(name: string): string {
  return containsProfanity(name) ? SAFE_NAME : name;
}

/** 저장된 반려동물 이름 — 욕이 있으면 종류 이름 ("강아지") */
export function safePetName(name: string, kind: PetKind | string): string {
  if (!containsProfanity(name)) return name;
  return (PETS as Record<string, { name: string } | undefined>)[kind]?.name ?? '';
}
