import { describe, expect, it } from 'vitest';
import { fitEmoteMenu } from './emoteMenuFit';

describe('감정 표현 메뉴를 화면 안에 맞추기', () => {
  it('왼쪽으로 잘리면(휴대폰 세로 화면) 잘린 만큼 오른쪽으로 민다', () => {
    // iPhone 13 세로(390px)에서 실제로 잘리던 자리: 왼쪽 -144 ~ 오른쪽 136
    expect(fitEmoteMenu({ left: -144, right: 136, top: 278, height: 176 }, 390)).toEqual({ shiftX: 152, maxHeight: null });
  });

  it('오른쪽으로 넘치면 왼쪽으로 당긴다', () => {
    expect(fitEmoteMenu({ left: 200, right: 480, top: 100, height: 176 }, 400)).toEqual({ shiftX: -88, maxHeight: null });
  });

  it('화면 안에 다 보이면 그대로 둔다 (컴퓨터·태블릿)', () => {
    expect(fitEmoteMenu({ left: 900, right: 1180, top: 400, height: 176 }, 1280)).toEqual({ shiftX: 0, maxHeight: null });
  });

  it('위로 넘치면(아주 낮은 가로 화면) 높이를 줄여 스크롤되게 한다', () => {
    expect(fitEmoteMenu({ left: 100, right: 380, top: -20, height: 176 }, 700)).toEqual({ shiftX: 0, maxHeight: 148 });
  });
});
