/**
 * [개발·테스트 전용] PGlite(브라우저·Node 에서 도는 진짜 Postgres)로 Supabase 를 대신한다.
 * - supabaseStub.sql (Supabase 가 원래 갖고 있는 auth 스키마·역할 흉내) 적용
 * - supabase/migrations/*.sql 을 이름 순서대로 그대로 적용 → 실제 배포할 SQL 을 그대로 검사
 * 운영(production)에서는 쓰지 않는다 (env.ts 가 막음).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { RPC_NAME, type Db } from './db';

const here = dirname(fileURLToPath(import.meta.url));
const STUB_SQL = join(here, '../dev/supabaseStub.sql');
const MIGRATIONS_DIR = join(here, '../../../supabase/migrations');

export interface LocalDatabase {
  pg: PGlite;
  db: Db;
}

export async function openLocalDatabase(dataDir?: string): Promise<LocalDatabase> {
  const pg = dataDir ? new PGlite(dataDir) : new PGlite();
  await pg.waitReady;
  await pg.exec(`create table if not exists public._lf_local_migrations (name text primary key, applied_at timestamptz default now());`);
  const applied = new Set((await pg.query<{ name: string }>('select name from public._lf_local_migrations')).rows.map((r) => r.name));
  // _lf_local_migrations 자체는 브라우저 역할이 못 보게 (stub 의 기본 권한보다 먼저 만들어짐)
  if (!applied.has('_stub')) {
    await pg.exec(readFileSync(STUB_SQL, 'utf8'));
    await pg.query(`insert into public._lf_local_migrations (name) values ('_stub')`);
  }
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    await pg.transaction(async (tx) => {
      await tx.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
      await tx.query('insert into public._lf_local_migrations (name) values ($1)', [file]);
    });
  }
  return { pg, db: pgliteDb(pg) };
}

/** Supabase 의 rpc 와 똑같이: 이름 붙은 인자로 함수를 부르고 jsonb 결과를 돌려준다 (service_role 로 실행) */
function pgliteDb(pg: PGlite): Db {
  return {
    async rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
      if (!RPC_NAME.test(fn)) throw new Error(`허용되지 않은 함수 이름: ${fn}`);
      const names = Object.keys(args);
      for (const n of names) if (!/^p_[a-z_]+$/.test(n)) throw new Error(`잘못된 인자 이름: ${n}`);
      const call = `select public.${fn}(${names.map((n, i) => `${n} => $${i + 1}`).join(', ')}) as r`;
      return pg.transaction(async (tx) => {
        await tx.exec('set local role service_role');
        const res = await tx.query<{ r: T }>(call, names.map((n) => args[n]));
        return res.rows[0].r;
      });
    },
  };
}
