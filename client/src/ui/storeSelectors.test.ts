/**
 * 저장소 선택 함수가 매번 새 배열·객체를 돌려주면 zustand 5 에서 끝없이 다시 그려 화면이 하얘진다 (React #185).
 * 업데이트 22 배포 때 "🔎 지금 나오는 것" 버튼의 `s.progress?.collection ?? []` 때문에 실제로 생겼다.
 * 화면 코드 전체에서 `useXxxStore((s) => ... ?? [])` / `?? {}` 꼴을 찾는다 → 고정 빈 값(progressStore 의 NO_*)을 쓴다.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');
const FRESH_FALLBACK = /use[A-Za-z]*Store\(\s*\(?[a-z]+\)?\s*=>[^;]*\?\?\s*(\[\]|\{\})\s*\)/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('저장소 선택 함수', () => {
  it('매번 새 빈 배열·객체를 돌려주지 않는다', () => {
    const bad: string[] = [];
    for (const file of sourceFiles(SRC)) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (FRESH_FALLBACK.test(line)) bad.push(`${relative(SRC, file)}:${i + 1}`);
        });
    }
    expect(bad).toEqual([]);
  });

  it('검사 패턴이 실제로 그 꼴을 잡는다', () => {
    expect(FRESH_FALLBACK.test('const c = useProgressStore((s) => s.progress?.collection ?? []);')).toBe(true);
    expect(FRESH_FALLBACK.test('const c = useProgressStore((s) => s.progress?.collection ?? NO_COLLECTION);')).toBe(false);
  });
});
