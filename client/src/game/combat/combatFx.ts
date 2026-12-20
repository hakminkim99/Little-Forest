/**
 * 업데이트 8-3B: 전투 연출 상태 (매 프레임 읽는 값이라 React 상태가 아니라 모듈 변수).
 * 서버 이벤트(COMBAT_HIT·PLAYER_HURT·MONSTER_REWARD)를 받아 채우고, 그리는 쪽(아바타·몬스터·CombatEffects)이 읽는다.
 * 데미지 숫자·보상 개수는 모두 서버가 보낸 값 그대로다.
 */
import type { BossSlamEvent, CombatHitEvent, CombatMove, MonsterRewardEvent, PlayerHurtEvent } from '@little-forest/shared';
import { monsterShown } from '../monsters/monsterTargets';
import { SELF_POSE_KEY, ownerPoses } from '../pets/ownerPoses';

/** sessionId → 마지막으로 휘두른 시각(performance.now)과 동작 */
export const swings = new Map<string, { at: number; move: CombatMove }>();
/** 몬스터 id → 맞은 시각 (하얗게 번쩍) */
export const monsterFlash = new Map<string, number>();
/** 몬스터 id → 마지막으로 맞은 자리 (사라진 뒤 "퐁!"·🪙 팝업 자리) */
const lastHitPos = new Map<string, { x: number; z: number }>();
/** 내가 마지막으로 쓴 시각 (쿨다운 표시·연타 막기, 진짜 확인은 서버) */
export const lastLocalUse: Partial<Record<CombatMove, number>> = {};

/** heal·mana: 업데이트 8-4 복숭아·레몬을 먹었을 때 머리 위 💗/💙 반짝 */
export type PopupKind = 'damage' | 'hurt' | 'coin' | 'poof' | 'heal' | 'mana';
export interface Popup {
  id: number;
  kind: PopupKind;
  text: string;
  x: number;
  y: number;
  z: number;
  at: number;
}

/** 떠 있는 팝업 (오래된 것은 그리는 쪽이 지운다) */
export const popups: Popup[] = [];
export const POPUP_SECONDS = { damage: 0.9, hurt: 1.0, coin: 1.6, poof: 0.7, heal: 1.3, mana: 1.3 } as const;
const MAX_POPUPS = 40;
let popupSeq = 0;

function pushPopup(kind: PopupKind, text: string, x: number, y: number, z: number, now: number): void {
  popups.push({ id: ++popupSeq, kind, text, x, y, z, at: now });
  if (popups.length > MAX_POPUPS) popups.splice(0, popups.length - MAX_POPUPS);
}

export function removeExpiredPopups(now: number): void {
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    if (now - p.at > POPUP_SECONDS[p.kind] * 1000) popups.splice(i, 1);
  }
}

/** 내 휘두르기는 누르는 순간 바로 그린다 (서버 결과를 기다리지 않음) */
export function markLocalSwing(selfSessionId: string | null, move: CombatMove, now: number): void {
  lastLocalUse[move] = now;
  swings.set(selfSessionId ?? SELF_POSE_KEY, { at: now, move });
}

/** 누군가 공격했다: 휘두르는 모습 + 맞은 몬스터 번쩍 + 숫자, 사라지면 "퐁!" */
export function receiveHit(event: CombatHitEvent, selfSessionId: string | null, now: number): void {
  // 내 공격은 이미 누를 때 그렸다
  if (event.attacker !== selfSessionId) swings.set(event.attacker, { at: now, move: event.move });
  for (const t of event.targets) {
    const pos = monsterShown.get(t.monsterId) ?? lastHitPos.get(t.monsterId);
    monsterFlash.set(t.monsterId, now);
    if (!pos) continue;
    lastHitPos.set(t.monsterId, { x: pos.x, z: pos.z });
    pushPopup('damage', `${t.damage}`, pos.x, 1.1, pos.z, now);
    if (t.killed) pushPopup('poof', '퐁!', pos.x, 0.6, pos.z, now);
  }
}

/** 몬스터가 누군가를 때렸다: 맞은 사람 머리 위 빨간 숫자 */
export function receiveHurt(event: PlayerHurtEvent, selfSessionId: string | null, now: number): void {
  const pose = ownerPoses.get(event.sessionId === selfSessionId ? SELF_POSE_KEY : event.sessionId);
  if (pose) pushPopup('hurt', `-${event.damage}`, pose.x, pose.y + 1.7, pose.z, now);
}

/** 내가 받은 보상: 몬스터가 사라진 자리에 🪙 +n */
export function receiveReward(event: MonsterRewardEvent, now: number): void {
  const pos = lastHitPos.get(event.monsterId) ?? monsterShown.get(event.monsterId);
  if (pos) pushPopup('coin', `🪙 +${event.coins}`, pos.x, 1.4, pos.z, now);
}

/** 업데이트 8-4: 내가 먹었다 — 머리 위 💗 +40 / 💙 +25 (서버가 정한 회복량 그대로) */
export function showEatSparkle(gainedHp: number, gainedMp: number, now: number): void {
  const pose = ownerPoses.get(SELF_POSE_KEY);
  if (!pose) return;
  if (gainedHp > 0) pushPopup('heal', `💗 +${gainedHp}`, pose.x, pose.y + 1.7, pose.z, now);
  if (gainedMp > 0) pushPopup('mana', `💙 +${gainedMp}`, pose.x, pose.y + (gainedHp > 0 ? 2.0 : 1.7), pose.z, now);
}

/** 업데이트 17: 보스 땅 쿵 — 바닥 빨간 원 (at = 받은 시각, 쿵 = at + windupMs) */
export interface Slam {
  x: number;
  z: number;
  radius: number;
  at: number;
  windupMs: number;
}
export const slams: Slam[] = [];
/** 쿵 뒤 원이 번쩍하고 사라지는 시간 */
export const SLAM_FADE_MS = 400;

/** 업데이트 23-C: 한 번에 보일 수 있는 경고 원 (수정 비 원 여러 개 + 땅 울림) */
export const SLAM_MAX = 8;

export function receiveSlam(event: BossSlamEvent, now: number): void {
  // 업데이트 23-C: 수정 비 — 작은 원 여러 개, 떨어질 때 "와르르!"
  if (event.circles && event.circles.length > 0) {
    for (const c of event.circles) slams.push({ x: c.x, z: c.z, radius: c.radius, at: now, windupMs: event.windupMs });
    if (slams.length > SLAM_MAX) slams.splice(0, slams.length - SLAM_MAX);
    const first = event.circles[0]!;
    setTimeout(() => pushPopup('poof', '와르르!', first.x, 0.8, first.z, performance.now()), event.windupMs);
    return;
  }
  slams.push({ x: event.x, z: event.z, radius: event.radius, at: now, windupMs: event.windupMs });
  if (slams.length > SLAM_MAX) slams.splice(0, slams.length - SLAM_MAX);
  setTimeout(() => pushPopup('poof', '쿵!', event.x, 0.8, event.z, performance.now()), event.windupMs);
}

export function removeExpiredSlams(now: number): void {
  for (let i = slams.length - 1; i >= 0; i--) {
    const s = slams[i];
    if (now - s.at > s.windupMs + SLAM_FADE_MS) slams.splice(i, 1);
  }
}

export function clearCombatFx(): void {
  slams.length = 0;
  swings.clear();
  monsterFlash.clear();
  lastHitPos.clear();
  popups.length = 0;
  delete lastLocalUse.attack;
  delete lastLocalUse.whirl;
}
