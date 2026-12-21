/**
 * 업데이트 23-C: 수정 동굴에서 다이아몬드를 얼마나 얻을지 어림하기 (23-D 강화 비용과 맞추려고).
 *
 * 가정 (철 장비 · 혼자 · 쉬지 않고 사냥): 한 시간에 잡는 수 = CAVE_KILLS_PER_HOUR.
 *  - 강한 몬스터(푸른버섯골렘·수정거북)는 다시 나타나기까지 1~1.5분이라, 자리 수 × 약 40번이 최대다.
 *  - 실제로는 걷기·쉬기·쓰러짐이 있어 그보다 적게 잡았다.
 * 보스(수정 골렘왕)는 하루 한 번 다이아몬드 2~3 (함께 잡으면 +1). 고목왕은 30% 로 1 (함께 +1).
 */
import { BOSS_REWARD, BOSS_TOGETHER_BONUS, CRYSTAL_KING_REWARD, CRYSTAL_KING_TOGETHER_BONUS } from './boss';
import { MONSTERS, type MonsterKind } from './monsters';

export const CAVE_KILLS_PER_HOUR: Readonly<Partial<Record<MonsterKind, number>>> = {
  crystalsnail: 25,
  glowbat: 25,
  bluegolem: 40,
  crystalturtle: 30,
};

/** 한 마리를 잡을 때 다이아몬드 기대 개수 */
export function expectedDiamondsPerKill(kind: MonsterKind): number {
  return MONSTERS[kind].drops.filter((d) => d.itemId === 'diamond').reduce((sum, d) => sum + d.chance * d.quantity, 0);
}

/** 동굴에서 한 시간 사냥할 때 다이아몬드 기대 개수 (보스 빼고) */
export function expectedCaveDiamondsPerHour(kills: Readonly<Partial<Record<MonsterKind, number>>> = CAVE_KILLS_PER_HOUR): number {
  return Object.entries(kills).reduce((sum, [kind, n]) => sum + expectedDiamondsPerKill(kind as MonsterKind) * (n ?? 0), 0);
}

/** 하루 기대 개수: 동굴 hours 시간 + 두 보스 각 한 번 */
export function expectedDiamondsPerDay(hours: number, together = false): number {
  const king = (CRYSTAL_KING_REWARD.diamonds[0] + CRYSTAL_KING_REWARD.diamonds[1]) / 2 + (together ? CRYSTAL_KING_TOGETHER_BONUS.diamonds : 0);
  const oak = BOSS_REWARD.diamondChance + (together ? BOSS_TOGETHER_BONUS.diamonds : 0);
  return hours * expectedCaveDiamondsPerHour() + king + oak;
}
