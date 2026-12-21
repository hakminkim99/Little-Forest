/**
 * 업데이트 8-3B: 모험의 숲 전투 — 플레이어 능력치, 공격·기술, 데미지, 회복, 기절.
 * 수치와 판정은 모두 여기 한 곳에 두고 서버(판정)와 클라(쿨다운 표시·안내)가 같이 쓴다.
 * 데미지·대상은 언제나 서버가 자기가 아는 위치·방향으로 계산한다 (클라가 보낸 값은 쓰지 않음).
 */
import { PLAYER_RADIUS } from '../constants';
import { isCircleBlocked } from '../world/colliders';
import { FOUNTAIN, WISH } from './wish';
import { combatStats } from './equipment';
import { MAGIC_SWORD_WHIRL_SCALE, isMagicSword } from './enhance';

/** 플레이어 기본 능력치 (맨손·갑옷 없음). 3-C 부터 장비 능력치는 equipment.ts 의 combatStats */
export const PLAYER_BASE = { maxHp: 100, maxMp: 40, attack: 2, defense: 0 } as const;

export interface CombatStats {
  attack: number;
  maxHp: number;
  maxMp: number;
  defense: number;
}

/** 지금 능력치 = 장비 등급으로 계산 (업데이트 8-3C). 등급 0·0 이면 PLAYER_BASE 와 같다 */
export function combatStatsFor(weaponTier = 0, armorTier = 0, weaponPlus = 0): CombatStats {
  return combatStats(weaponTier, armorTier, weaponPlus);
}

/** 기본 공격: 앞쪽 부채꼴 안 가장 가까운 몬스터 하나 */
export const BASIC_ATTACK = { arcDeg: 100, range: 1.9, cooldownMs: 600 } as const;

/** 기술 "회오리 베기": 내 둘레 몬스터 모두 */
export const WHIRL = { id: 'whirl', name: '회오리 베기', mpCost: 10, radius: 2.6, multiplier: 1.8, cooldownMs: 3000 } as const;
export const SKILL_IDS = ['whirl'] as const;

/** 23-D: 회오리 베기 범위 — 마검(+10)이면 조금 넓다. 그 밖에는 WHIRL.radius 그대로 */
export function whirlRadiusFor(weaponTier = 0, weaponPlus = 0): number {
  return isMagicSword(weaponTier, weaponPlus) ? WHIRL.radius * MAGIC_SWORD_WHIRL_SCALE : WHIRL.radius;
}
export type SkillId = (typeof SKILL_IDS)[number];
export type CombatMove = 'attack' | SkillId;

/** 마을(집·광산 포함)에 있을 때만: 이 간격마다 최대치의 ratio 만큼 찬다. 모험의 숲에선 자동 회복 없음 */
export const REGEN = { intervalMs: 3000, ratio: 0.03 } as const;

/** 기절: 이만큼 뒤 분수 옆에서 최대치의 reviveRatio 로 깨어난다. 아이템·동전은 잃지 않는다 */
export const FAINT = { reviveDelayMs: 3000, reviveRatio: 0.5 } as const;

/** 휘두르는 동작 시간 (화면 연출) */
export const SWING_MS = 360;

export const MP_SHORT_MESSAGE = 'MP 가 부족해요. 레몬을 먹어 볼까요? 🍋';
export const FAINT_MESSAGE = '💫 너무 힘들었나 봐요. 분수 옆에서 잠깐 쉬었어요.';
export const COMBAT_OUTSIDE_MESSAGE = '싸움은 모험의 숲에서만 할 수 있어요.';
export const COMBAT_FAINTED_MESSAGE = '어질어질… 조금만 쉬었다가 다시 해요. 💫';
export const COMBAT_SEATED_MESSAGE = '앉거나 누운 채로는 싸울 수 없어요. 먼저 일어나 주세요.';

export interface CombatPose {
  x: number;
  z: number;
  /** 바라보는 방향 (Three.js rotation.y 기준: 앞 = (sin, cos)) */
  rotY: number;
}

export interface CombatTarget {
  id: string;
  x: number;
  z: number;
  radius: number;
  hp: number;
}

/**
 * 이번 공격에 맞는 몬스터 id (가까운 순).
 * - attack: 몸 가장자리까지 거리 ≤ range 이고 앞쪽 부채꼴(arcDeg) 안인 몬스터 중 가장 가까운 하나.
 *   몸이 겹칠 만큼 붙어 있으면 방향과 상관없이 맞는다.
 * - whirl: 몸 가장자리까지 거리 ≤ radius 인 몬스터 모두.
 * hp 가 0 인(사라진) 몬스터는 맞지 않는다.
 */
export function attackTargets(pose: CombatPose, monsters: readonly CombatTarget[], move: CombatMove, whirlRadius: number = WHIRL.radius): string[] {
  const live = monsters
    .filter((m) => m.hp > 0)
    .map((m) => ({ m, d: Math.hypot(m.x - pose.x, m.z - pose.z) }))
    .sort((a, b) => a.d - b.d);
  if (move === 'whirl') return live.filter(({ m, d }) => d - m.radius <= whirlRadius).map(({ m }) => m.id);
  const fx = Math.sin(pose.rotY);
  const fz = Math.cos(pose.rotY);
  const halfArc = ((BASIC_ATTACK.arcDeg / 2) * Math.PI) / 180;
  for (const { m, d } of live) {
    if (d - m.radius > BASIC_ATTACK.range) break;
    if (d <= m.radius + PLAYER_RADIUS) return [m.id];
    const cos = ((m.x - pose.x) * fx + (m.z - pose.z) * fz) / d;
    if (Math.acos(Math.max(-1, Math.min(1, cos))) <= halfArc) return [m.id];
  }
  return [];
}

/** 주는 데미지 = 공격력 × 배율 × (0.9~1.1 무작위), 최소 1 */
export function damageRoll(attack: number, random: () => number = Math.random, multiplier = 1): number {
  return Math.max(1, Math.round(attack * multiplier * (0.9 + random() * 0.2)));
}

/** 받는 데미지 = 몬스터 공격력 − 방어력 (최소 1) */
export function incomingDamage(monsterAttack: number, defense: number): number {
  return Math.max(1, Math.round(monsterAttack - defense));
}

/** 회복 한 번 (최대치의 REGEN.ratio, 최소 1). 이미 가득이면 그대로 */
export function regenTick(current: number, max: number): number {
  if (current >= max) return max;
  return Math.min(max, current + Math.max(1, Math.round(max * REGEN.ratio)));
}

/** 기절에서 깨어날 때의 값 */
export function reviveValue(max: number): number {
  return Math.max(1, Math.round(max * FAINT.reviveRatio));
}

/** 깨어날 자리를 고르는 둘레 (분수 둘레, 동전을 던지는 자리보다 살짝 바깥) */
const REVIVE_RING = WISH.maxDist + 0.6;
const REVIVE_ANGLES = 16;

/**
 * 기절에서 깨어날 "분수 옆" 자리. 분수 둘레를 돌며 막히지 않고 다른 사람과 겹치지 않는 첫 자리를 고른다.
 * 바라보는 방향은 분수 반대쪽 (분수를 등지고 마을을 본다).
 */
export function fountainRevivePoint(occupied: readonly { x: number; z: number }[] = []): CombatPose {
  let fallback: CombatPose | null = null;
  for (let i = 0; i < REVIVE_ANGLES; i++) {
    // 남쪽(광장 입구 쪽)부터 양옆으로 번갈아
    const k = i === 0 ? 0 : (i % 2 === 1 ? 1 : -1) * Math.ceil(i / 2);
    const a = (k * 2 * Math.PI) / REVIVE_ANGLES;
    const x = FOUNTAIN.x + Math.sin(a) * REVIVE_RING;
    const z = FOUNTAIN.z + Math.cos(a) * REVIVE_RING;
    if (isCircleBlocked(x, z, PLAYER_RADIUS)) continue;
    const pose = { x, z, rotY: a };
    if (!fallback) fallback = pose;
    if (occupied.every((p) => Math.hypot(p.x - x, p.z - z) > PLAYER_RADIUS * 2 + 0.2)) return pose;
  }
  return fallback ?? { x: FOUNTAIN.x, z: FOUNTAIN.z + REVIVE_RING, rotY: 0 };
}
