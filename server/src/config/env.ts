/**
 * 서버 환경변수 읽기·검사. 값은 server/.env (커밋 금지) 또는 호스팅의 환경변수에서 온다.
 * 잘못된 값이면 서버가 아예 시작하지 않는다 (조용히 잘못 동작하는 것보다 안전).
 */
import { z } from 'zod';

const boolString = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(2567),
  /** CORS 허용 주소 (쉼표 구분) */
  CLIENT_ORIGINS: z.string().default('http://localhost:5173'),
  /** 초대 링크를 만들 때 쓰는 게임 화면 주소 */
  PUBLIC_CLIENT_URL: z.url().default('http://localhost:5173'),

  /** 실제 Supabase 프로젝트 */
  SUPABASE_URL: z.url().optional().or(z.literal('').transform(() => undefined)),
  /** 서버 전용 비밀 키 (sb_secret_… 또는 예전 service_role). 절대 프런트엔드에 넣지 않는다 */
  SUPABASE_SECRET_KEY: z.string().optional(),

  /**
   * [개발 전용] Supabase 없이 로컬에서 실행: 로그인 흉내 + PGlite 데이터베이스.
   * production 에서는 켤 수 없다.
   */
  LOCAL_SUPABASE: boolString,
  LOCAL_DATA_DIR: z.string().default('./.local-data'),

  /** IP 당 1분에 초대 확인·사용 요청 수 */
  INVITE_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(20),
  /** 새 마을을 만들 수 있는 이메일 (쉼표 구분). 비워 두면 "아직 마을이 하나도 없을 때 최초 1명"만 만들 수 있다 */
  VILLAGE_CREATOR_EMAILS: z.string().default(''),
  /**
   * 앞단 프록시(Render·Fly 등 호스팅의 HTTPS 처리기) 몇 단계를 믿을지.
   * 0 이면 접속 IP 를 그대로 쓴다. 호스팅 뒤에서는 1 — 안 그러면 모든 사람이 프록시 IP 하나로 보여
   * 초대 확인 요청 제한(IP 당)이 모두에게 한꺼번에 걸린다.
   */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
});

type Parsed = z.infer<typeof EnvSchema>;
export type ServerEnv = Omit<Parsed, 'CLIENT_ORIGINS' | 'VILLAGE_CREATOR_EMAILS'> & {
  CLIENT_ORIGINS: string[];
  VILLAGE_CREATOR_EMAILS: string[];
};

const splitList = (s: string) =>
  s
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);

export function loadEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`환경변수가 올바르지 않아요:\n${z.prettifyError(parsed.error)}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production' && env.LOCAL_SUPABASE) {
    throw new Error('production 에서는 LOCAL_SUPABASE 를 켤 수 없어요. (가짜 로그인이 켜지게 됨)');
  }
  if (!env.LOCAL_SUPABASE && (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY)) {
    throw new Error(
      'SUPABASE_URL 과 SUPABASE_SECRET_KEY 가 필요해요. (Supabase 없이 개발하려면 server/.env 에 LOCAL_SUPABASE=true)',
    );
  }
  const origins = splitList(env.CLIENT_ORIGINS);
  if (env.NODE_ENV === 'production') {
    const local = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/;
    const bad = [...origins, env.PUBLIC_CLIENT_URL].filter((u) => !u.startsWith('https://') || local.test(u));
    if (bad.length > 0) {
      throw new Error(`production 에서는 CLIENT_ORIGINS·PUBLIC_CLIENT_URL 이 https:// 실제 주소여야 해요: ${bad.join(', ')}`);
    }
    if (origins.some((o) => o.endsWith('/'))) throw new Error('CLIENT_ORIGINS 주소 끝에 / 를 붙이지 마세요 (브라우저 Origin 과 달라져요)');
  }
  return {
    ...env,
    CLIENT_ORIGINS: origins,
    VILLAGE_CREATOR_EMAILS: splitList(env.VILLAGE_CREATOR_EMAILS).map((e) => e.toLowerCase()),
  };
}
