import { describe, expect, it } from 'vitest';
import { CLOSE_CODES } from './protocol';

describe('CLOSE_CODES', () => {
  it('Colyseus 내장 종료 코드(4000~4010)와 겹치지 않는다', () => {
    // 겹치면 "서버 재시작 후 재접속 실패(4003)"가 "권한 해제"로, "서버 종료(4001)"가 "다른 창 접속"으로 보였다
    for (const code of Object.values(CLOSE_CODES)) {
      expect(code).toBeGreaterThan(4010);
      expect(code).toBeLessThan(5000);
    }
  });
});
