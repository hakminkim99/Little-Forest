/**
 * 업데이트 9 작업 3: supabase/check_migrations.sql (운영 DB 에 어떤 마이그레이션까지 들어갔는지 ✅/❌)
 * - 목록이 supabase/migrations/ 파일과 1:1 인지 (새 마이그레이션을 추가하고 여기를 잊으면 실패)
 * - 읽기만 하는 SQL 인지
 * - 실제 마이그레이션을 모두 적용한 PGlite 에서 모두 ✅, 일부만 적용하면 그 뒤부터 ❌
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { openLocalDatabase } from './pgliteDb';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, '../../..');
const MIGRATIONS_DIR = join(ROOT, 'supabase/migrations');
const CHECK_SQL = readFileSync(join(ROOT, 'supabase/check_migrations.sql'), 'utf8');
const STUB_SQL = readFileSync(join(here, '../dev/supabaseStub.sql'), 'utf8');
const migrations = readdirSync(MIGRATIONS_DIR)
  .filter((f) => f.endsWith('.sql'))
  .sort();

interface Row {
  순서: number;
  '마이그레이션 파일': string;
  '확인한 것': string;
  결과: string;
}

/** 주석을 뺀 SQL 본문 */
const body = CHECK_SQL.split('\n')
  .map((l) => l.replace(/--.*$/, ''))
  .join('\n');

describe('check_migrations.sql', () => {
  it('목록이 supabase/migrations/ 파일과 이름·순서까지 1:1 이다', () => {
    const listed = [...body.matchAll(/'(\d{14}_[a-z0-9_]+\.sql)'/g)].map((m) => m[1]);
    expect(listed).toEqual(migrations);
    expect(migrations.length).toBeGreaterThanOrEqual(21);
  });

  it('읽기만 한다 (DB 를 바꾸는 명령이 없다)', () => {
    expect(body).not.toMatch(/\b(insert|update|delete|create|drop|alter|truncate|grant|revoke)\b/i);
    expect(body.trim().toLowerCase().startsWith('select')).toBe(true);
    // 문장 하나뿐 (마지막 ; 하나)
    expect(body.split(';').filter((s) => s.trim()).length).toBe(1);
  });

  it('마이그레이션을 모두 적용한 DB 에서는 모두 ✅', async () => {
    const { pg } = await openLocalDatabase();
    const { rows } = await pg.query<Row>(CHECK_SQL);
    expect(rows.map((r) => r['마이그레이션 파일'])).toEqual(migrations);
    const bad = rows.filter((r) => r.결과 !== '✅');
    expect(bad, JSON.stringify(bad)).toEqual([]);
    await pg.close();
  }, 120_000);

  it('일부만 적용한 DB 에서는 적용하지 않은 파일부터 ❌ (표가 없어도 오류 없이)', async () => {
    const pg = new PGlite();
    await pg.waitReady;
    await pg.exec(STUB_SQL);
    const appliedCount = 10;
    for (const f of migrations.slice(0, appliedCount)) await pg.exec(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
    const { rows } = await pg.query<Row>(CHECK_SQL);
    expect(rows.slice(0, appliedCount).every((r) => r.결과 === '✅')).toBe(true);
    expect(rows.slice(appliedCount).every((r) => r.결과 === '❌')).toBe(true);
    await pg.close();
  }, 120_000);
});
