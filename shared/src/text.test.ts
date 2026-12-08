import { describe, expect, it } from 'vitest';
import { withJosa } from './text';

describe('withJosa', () => {
  it('받침에 따라 조사를 고른다', () => {
    expect(withJosa('송사리', '을/를')).toBe('송사리를');
    expect(withJosa('붕어', '을/를')).toBe('붕어를');
    expect(withJosa('비단잉어', '을/를')).toBe('비단잉어를');
    expect(withJosa('곰돌', '와/과')).toBe('곰돌과');
    expect(withJosa('모모', '와/과')).toBe('모모와');
    expect(withJosa('여울', '와/과')).toBe('여울과');
    expect(withJosa('여울', '이/가')).toBe('여울이');
    expect(withJosa('모모', '은/는')).toBe('모모는');
    expect(withJosa('Bob', '을/를')).toBe('Bob를');
  });
});
