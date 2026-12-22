/**
 * 업데이트 26-B: 친밀도 계산 (반려동물 petCare.ts · 주민 villagerFriendship.ts 가 같이 쓴다).
 * 단계표 = 이 점수 이상이면 그 단계 (첫 값은 0, 오름차순). 단계는 1부터.
 */
export interface AffinityProgress {
  level: number;
  /** 이 단계에서 쌓은 점수 */
  current: number;
  /** 다음 단계까지 필요한 점수 (마지막 단계면 null) */
  needed: number | null;
  /** 0~1 (마지막 단계는 1) */
  ratio: number;
}

export function levelOf(levels: readonly number[], points: number): number {
  let level = 1;
  for (let i = 0; i < levels.length; i++) if (points >= levels[i]) level = i + 1;
  return level;
}

export function progressOf(levels: readonly number[], points: number): AffinityProgress {
  const level = levelOf(levels, points);
  const from = levels[level - 1];
  const to = level < levels.length ? levels[level] : null;
  if (to === null) return { level, current: points - from, needed: null, ratio: 1 };
  return { level, current: points - from, needed: to - from, ratio: Math.min(1, (points - from) / (to - from)) };
}

/** "♥♥♡♡♡" */
export function heartsOf(level: number, max: number): string {
  const n = Math.min(max, Math.max(1, level));
  return '♥'.repeat(n) + '♡'.repeat(max - n);
}
