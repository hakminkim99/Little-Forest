import { describe, expect, it } from 'vitest';
import { AVATAR_COLORS, getAvatarColor, isValidAppearance, SPECIES, validateName } from './avatar';

describe('validateName', () => {
  it('accepts Korean, English, numbers and trims spaces', () => {
    expect(validateName('  토끼  1호 ')).toEqual({ ok: true, name: '토끼 1호' });
    expect(validateName('Momo_02')).toEqual({ ok: true, name: 'Momo_02' });
  });
  it('rejects empty, too long and symbol names', () => {
    expect(validateName('   ').ok).toBe(false);
    expect(validateName('가나다라마바사아자차카').ok).toBe(false);
    expect(validateName('<script>').ok).toBe(false);
  });
});

describe('appearance', () => {
  it('every species has 5 distinct colors', () => {
    for (const s of SPECIES) {
      const ids = AVATAR_COLORS[s].map((c) => c.id);
      expect(new Set(ids).size).toBe(5);
    }
  });
  it('falls back to the first color for unknown ids', () => {
    expect(getAvatarColor('bear', 'nope').id).toBe('brown');
  });
  it('validates stored appearance data', () => {
    expect(isValidAppearance({ species: 'cat', colorId: 'calico', name: '나비' })).toBe(true);
    expect(isValidAppearance({ species: 'dog', colorId: 'calico', name: '나비' })).toBe(false);
    expect(isValidAppearance({ species: 'cat', colorId: 'brown', name: '나비' })).toBe(false);
    expect(isValidAppearance({ species: 'cat', colorId: 'calico', name: ' 나비 ' })).toBe(false);
    expect(isValidAppearance(null)).toBe(false);
  });
});
