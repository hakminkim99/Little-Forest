import { describe, expect, it } from 'vitest';
import {
  DICE_SIDES,
  RPS_PICKS,
  VISIT_GAME_COOLDOWN_MS,
  VISIT_GAME_DAILY_ACORNS_MAX,
  VISIT_GAME_INVITE_MS,
  VISIT_GAME_MAX_ROUNDS,
  VISIT_GAME_REDO_DELAY_MS,
  VISIT_GAME_REWARD,
  VISIT_GAME_REWARD_DAILY_MAX,
  VISIT_GAME_TIMEOUT_MS,
  diceOutcome,
  flipOutcome,
  isDiceValue,
  isRpsPick,
  isVisitGameKind,
  rollDie,
  rpsOutcome,
  type RpsPick,
  type VisitOutcome,
} from './visitGames';

describe('가위바위보 판정표 (9가지)', () => {
  const table: Array<[RpsPick, RpsPick, VisitOutcome]> = [
    ['scissors', 'scissors', 'draw'],
    ['scissors', 'rock', 'lose'],
    ['scissors', 'paper', 'win'],
    ['rock', 'scissors', 'win'],
    ['rock', 'rock', 'draw'],
    ['rock', 'paper', 'lose'],
    ['paper', 'scissors', 'lose'],
    ['paper', 'rock', 'win'],
    ['paper', 'paper', 'draw'],
  ];
  it.each(table)('%s 대 %s → %s', (a, b, want) => {
    expect(rpsOutcome(a, b)).toBe(want);
  });

  it('표가 9가지를 모두 덮고, 뒤집어 보면 서로 맞는다', () => {
    expect(table).toHaveLength(RPS_PICKS.length ** 2);
    for (const a of RPS_PICKS) for (const b of RPS_PICKS) expect(rpsOutcome(b, a)).toBe(flipOutcome(rpsOutcome(a, b)));
  });

  it('모르는 값은 선택으로 치지 않는다', () => {
    expect(isRpsPick('rock')).toBe(true);
    for (const v of ['', 'Rock', 'stone', 0, null, undefined, {}]) expect(isRpsPick(v)).toBe(false);
  });
});

describe('주사위', () => {
  it('큰 쪽이 이기고 같으면 비긴다 (다시)', () => {
    expect(diceOutcome(6, 1)).toBe('win');
    expect(diceOutcome(2, 5)).toBe('lose');
    expect(diceOutcome(3, 3)).toBe('draw');
    for (let a = 1; a <= DICE_SIDES; a++) for (let b = 1; b <= DICE_SIDES; b++) expect(diceOutcome(b, a)).toBe(flipOutcome(diceOutcome(a, b)));
  });

  it('난수 0 이상 1 미만이 1~6 눈이 된다 (경계 포함)', () => {
    expect(rollDie(0)).toBe(1);
    expect(rollDie(0.999999)).toBe(6);
    expect(rollDie(1)).toBe(6); // 혹시 1 이 와도 범위를 넘지 않는다
    expect(rollDie(-1)).toBe(1);
    for (let i = 0; i < 6; i++) expect(rollDie((i + 0.5) / 6)).toBe(i + 1);
  });

  it('눈 검사', () => {
    for (const v of [1, 6]) expect(isDiceValue(v)).toBe(true);
    for (const v of [0, 7, 1.5, '3', NaN, null]) expect(isDiceValue(v)).toBe(false);
  });
});

describe('놀이 종류·시간·보상 상수', () => {
  it('놀이 종류는 둘뿐', () => {
    expect(isVisitGameKind('rps')).toBe(true);
    expect(isVisitGameKind('dice')).toBe(true);
    expect(isVisitGameKind('poker')).toBe(false);
  });

  it('시간·횟수가 말이 되는 범위', () => {
    expect(VISIT_GAME_TIMEOUT_MS).toBe(15_000);
    expect(VISIT_GAME_INVITE_MS).toBeGreaterThanOrEqual(10_000);
    expect(VISIT_GAME_COOLDOWN_MS).toBe(10_000);
    expect(VISIT_GAME_MAX_ROUNDS).toBe(3);
    expect(VISIT_GAME_REDO_DELAY_MS).toBeLessThan(VISIT_GAME_TIMEOUT_MS);
  });

  it('보상은 소액이고 DB 가 받는 범위(도토리 1~10, 한도 1~20) 안, 하루 최대 수익은 15', () => {
    expect(VISIT_GAME_REWARD).toBeGreaterThanOrEqual(1);
    expect(VISIT_GAME_REWARD).toBeLessThanOrEqual(10);
    expect(VISIT_GAME_REWARD_DAILY_MAX).toBeGreaterThanOrEqual(1);
    expect(VISIT_GAME_REWARD_DAILY_MAX).toBeLessThanOrEqual(20);
    expect(VISIT_GAME_DAILY_ACORNS_MAX).toBe(VISIT_GAME_REWARD * VISIT_GAME_REWARD_DAILY_MAX);
    expect(VISIT_GAME_DAILY_ACORNS_MAX).toBe(15);
  });
});
