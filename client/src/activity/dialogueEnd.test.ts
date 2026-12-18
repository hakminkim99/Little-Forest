import { describe, expect, it } from 'vitest';
import { dialogueEndChoice } from './dialogueEnd';

describe('대화 마지막 줄 버튼 (업데이트 13)', () => {
  it('뚝딱에게 받을 부탁이 있으면 큰 버튼은 부탁, 옆 버튼은 대장간', () => {
    expect(dialogueEndChoice({ quest: false, daily: 'offer', place: 'smith' })).toEqual({ primary: 'daily', secondary: 'smith' });
  });
  it('보고할 부탁도 대장간보다 먼저', () => {
    expect(dialogueEndChoice({ quest: false, daily: 'claim', place: 'smith' })).toEqual({ primary: 'daily', secondary: 'smith' });
  });
  it('부탁이 진행 중이면 대장간이 먼저, 부탁은 옆 버튼', () => {
    expect(dialogueEndChoice({ quest: false, daily: 'progress', place: 'smith' })).toEqual({ primary: 'smith', secondary: 'daily' });
  });
  it('부탁을 끝냈거나 없으면 대장간만', () => {
    expect(dialogueEndChoice({ quest: false, daily: 'done', place: 'smith' })).toEqual({ primary: 'smith', secondary: null });
    expect(dialogueEndChoice({ quest: false, daily: null, place: 'smith' })).toEqual({ primary: 'smith', secondary: null });
  });
  it('포근이 상점도 같은 규칙', () => {
    expect(dialogueEndChoice({ quest: false, daily: 'offer', place: 'shop' })).toEqual({ primary: 'daily', secondary: 'shop' });
  });
  it('연속 퀘스트가 가장 먼저', () => {
    expect(dialogueEndChoice({ quest: true, daily: 'offer', place: 'smith' })).toEqual({ primary: 'quest', secondary: 'daily' });
    expect(dialogueEndChoice({ quest: true, daily: null, place: null })).toEqual({ primary: 'quest', secondary: null });
  });
  it('아무것도 없으면 고마워', () => {
    expect(dialogueEndChoice({ quest: false, daily: null, place: null })).toEqual({ primary: 'thanks', secondary: null });
    expect(dialogueEndChoice({ quest: false, daily: 'progress', place: null })).toEqual({ primary: 'daily', secondary: null });
  });
  it('두리(숨바꼭질)는 놀러 들어가기가 큰 버튼, 규칙 듣기가 옆 버튼', () => {
    expect(dialogueEndChoice({ quest: false, daily: null, place: 'hide' })).toEqual({ primary: 'hide', secondary: 'hideRules' });
    // 받을 부탁이 있는 주민이 아니므로 연속 퀘스트가 있으면 그게 먼저
    expect(dialogueEndChoice({ quest: true, daily: null, place: 'hide' })).toEqual({ primary: 'quest', secondary: 'hide' });
  });
});
