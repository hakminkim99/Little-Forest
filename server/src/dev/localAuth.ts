/**
 * [개발 전용] Supabase Auth(GoTrue) 의 일부를 흉내 내는 로컬 로그인 서버.
 * Supabase 프로젝트 없이도 회원가입·로그인·로그아웃·비밀번호 재설정 흐름을 끝까지 시험할 수 있게 한다.
 *  - 브라우저의 supabase-js 가 그대로 붙는 주소: http://localhost:2567/auth/v1/*
 *  - 진짜 Supabase 처럼 ES256 서명 JWT 를 발급하고 공개키(JWKS)를 공개한다 → 게임 서버는 같은 검증 코드를 쓴다
 *  - 메일 대신 서버 콘솔에 비밀번호 재설정 링크를 찍는다
 * env.ts 가 production 에서는 켜지지 않게 막는다. 실제 서비스에서는 Supabase Auth 를 쓴다.
 */
import { createHash, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import express, { type Request, type Response, type Router } from 'express';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, importJWK, type JWK, type JWTVerifyGetKey } from 'jose';
import type { PGlite } from '@electric-sql/pglite';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const ACCESS_TTL_SECONDS = 3600;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

export interface LocalAuth {
  issuer: string;
  keys: JWTVerifyGetKey;
  router: Router;
  /** 테스트용: 사용자 만들고 바로 로그인 토큰 받기 */
  createUser(email: string, password: string, displayName?: string): Promise<{ userId: string; accessToken: string }>;
  /** 테스트용: 임의 사용자 토큰 (만료 시간 지정 가능) */
  signAccessToken(userId: string, email: string, ttlSeconds?: number): Promise<string>;
}

interface UserRow {
  id: string;
  email: string;
  encrypted_password: string;
  raw_user_meta_data: Record<string, unknown>;
  email_confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

export async function createLocalAuth(options: { pg: PGlite; publicUrl: string; dataDir?: string }): Promise<LocalAuth> {
  const { pg } = options;
  const issuer = `${options.publicUrl}/auth/v1`;
  const { privateKey, publicJwk } = await loadOrCreateKey(options.dataDir);
  const keys = createLocalJWKSet({ keys: [publicJwk] });

  const hashPassword = async (password: string) => {
    const salt = randomBytes(16);
    const hash = await scrypt(password, salt, 32);
    return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
  };
  const checkPassword = async (password: string, stored: string) => {
    const [, salt, hash] = stored.split('$');
    if (!salt || !hash) return false;
    const actual = await scrypt(password, Buffer.from(salt, 'base64'), 32);
    const expected = Buffer.from(hash, 'base64');
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  };
  const sha = (s: string) => createHash('sha256').update(s).digest('hex');

  const signAccessToken = (userId: string, email: string, ttlSeconds = ACCESS_TTL_SECONDS) =>
    new SignJWT({ email, role: 'authenticated', aal: 'aal1', session_id: randomUUID() })
      .setProtectedHeader({ alg: 'ES256', kid: publicJwk.kid, typ: 'JWT' })
      .setIssuer(issuer)
      .setAudience('authenticated')
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) + ttlSeconds)
      .sign(privateKey);

  const toUser = (u: UserRow) => ({
    id: u.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: u.email,
    email_confirmed_at: u.email_confirmed_at,
    confirmed_at: u.email_confirmed_at,
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: u.raw_user_meta_data ?? {},
    identities: [],
    created_at: u.created_at,
    updated_at: u.updated_at,
  });

  const issueSession = async (u: UserRow) => {
    const refresh = randomBytes(24).toString('base64url');
    await pg.query('insert into auth.lf_local_refresh_tokens (token_hash, user_id) values ($1, $2)', [sha(refresh), u.id]);
    const access = await signAccessToken(u.id, u.email);
    return {
      access_token: access,
      token_type: 'bearer',
      expires_in: ACCESS_TTL_SECONDS,
      expires_at: Math.floor(Date.now() / 1000) + ACCESS_TTL_SECONDS,
      refresh_token: refresh,
      user: toUser(u),
    };
  };

  const findByEmail = async (email: string) =>
    (await pg.query<UserRow>('select * from auth.users where email = $1', [email.toLowerCase()])).rows[0];
  const findById = async (id: string) => (await pg.query<UserRow>('select * from auth.users where id = $1', [id])).rows[0];

  const insertUser = async (email: string, password: string, meta: Record<string, unknown>) => {
    const res = await pg.query<UserRow>(
      `insert into auth.users (email, encrypted_password, raw_user_meta_data, email_confirmed_at)
       values ($1, $2, $3, now()) returning *`,
      [email.toLowerCase(), await hashPassword(password), JSON.stringify(meta)],
    );
    return res.rows[0];
  };

  const fail = (res: Response, status: number, code: string, msg: string) =>
    res.status(status).json({ code: status, error_code: code, msg });

  /** Authorization: Bearer <access token> → 사용자 */
  const userFromRequest = async (req: Request) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    const { jwtVerify } = await import('jose');
    const { payload } = await jwtVerify(token, keys, { issuer, audience: 'authenticated' });
    return findById(String(payload.sub));
  };

  const router = express.Router();
  router.use(express.json({ limit: '16kb' }));

  router.get('/.well-known/jwks.json', (_req, res) => {
    res.json({ keys: [publicJwk] });
  });

  router.get('/settings', (_req, res) => {
    res.json({ external: { email: true }, disable_signup: false, mailer_autoconfirm: true });
  });

  router.post('/signup', async (req, res) => {
    const { email, password, data } = req.body ?? {};
    if (typeof email !== 'string' || !EMAIL.test(email)) return fail(res, 400, 'validation_failed', '이메일 형식이 올바르지 않아요.');
    if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
      return fail(res, 422, 'weak_password', 'Password should be at least 8 characters.');
    }
    if (await findByEmail(email)) return fail(res, 422, 'user_already_exists', 'User already registered');
    const meta = data && typeof data === 'object' ? { display_name: String((data as { display_name?: unknown }).display_name ?? '') } : {};
    const user = await insertUser(email, password, meta);
    console.log(`[local-auth] 회원가입: ${user.email}`);
    res.json(await issueSession(user)); // 로컬에서는 이메일 확인 없이 바로 로그인 상태
  });

  router.post('/token', async (req, res) => {
    const grant = req.query.grant_type;
    if (grant === 'password') {
      const { email, password } = req.body ?? {};
      const user = typeof email === 'string' ? await findByEmail(email) : undefined;
      if (!user || typeof password !== 'string' || !(await checkPassword(password, user.encrypted_password))) {
        return fail(res, 400, 'invalid_credentials', 'Invalid login credentials');
      }
      return res.json(await issueSession(user));
    }
    if (grant === 'refresh_token') {
      const token = req.body?.refresh_token;
      if (typeof token !== 'string') return fail(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token');
      const row = (
        await pg.query<{ user_id: string }>(
          'update auth.lf_local_refresh_tokens set revoked = true where token_hash = $1 and not revoked returning user_id',
          [sha(token)],
        )
      ).rows[0];
      const user = row && (await findById(row.user_id));
      if (!user) return fail(res, 400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
      return res.json(await issueSession(user));
    }
    return fail(res, 400, 'unsupported_grant_type', 'unsupported grant_type');
  });

  router.get('/user', async (req, res) => {
    try {
      const user = await userFromRequest(req);
      if (!user) return fail(res, 403, 'user_not_found', 'User from sub claim in JWT does not exist');
      res.json(toUser(user));
    } catch {
      fail(res, 403, 'bad_jwt', 'invalid JWT');
    }
  });

  router.put('/user', async (req, res) => {
    try {
      const user = await userFromRequest(req);
      if (!user) return fail(res, 403, 'user_not_found', 'User not found');
      const { password } = req.body ?? {};
      if (password !== undefined) {
        if (typeof password !== 'string' || password.length < 8 || password.length > 72) {
          return fail(res, 422, 'weak_password', 'Password should be at least 8 characters.');
        }
        await pg.query('update auth.users set encrypted_password = $1, updated_at = now() where id = $2', [
          await hashPassword(password),
          user.id,
        ]);
        console.log(`[local-auth] 비밀번호 변경: ${user.email}`);
      }
      res.json(toUser((await findById(user.id))!));
    } catch {
      fail(res, 403, 'bad_jwt', 'invalid JWT');
    }
  });

  router.post('/logout', async (req, res) => {
    try {
      const user = await userFromRequest(req);
      if (user) await pg.query('update auth.lf_local_refresh_tokens set revoked = true where user_id = $1', [user.id]);
    } catch {
      // 이미 만료된 토큰으로 로그아웃해도 성공으로 처리 (Supabase 와 동일)
    }
    res.status(204).end();
  });

  router.post('/recover', async (req, res) => {
    const { email } = req.body ?? {};
    const redirectTo = typeof req.query.redirect_to === 'string' ? req.query.redirect_to : options.publicUrl;
    const user = typeof email === 'string' ? await findByEmail(email) : undefined;
    if (user) {
      // 실제 Supabase 는 메일을 보낸다. 로컬에서는 서버 콘솔에 링크를 찍는다.
      const s = await issueSession(user);
      const hash = new URLSearchParams({
        access_token: s.access_token,
        expires_at: String(s.expires_at),
        expires_in: String(s.expires_in),
        refresh_token: s.refresh_token,
        token_type: 'bearer',
        type: 'recovery',
      });
      console.log(`[local-auth] 📧 ${user.email} 비밀번호 재설정 링크 (메일 대신 콘솔):\n${redirectTo}#${hash.toString()}`);
    }
    // 가입 여부를 알려 주지 않도록 항상 같은 응답
    res.json({});
  });

  return {
    issuer,
    keys,
    router,
    signAccessToken,
    async createUser(email, password, displayName) {
      const user = await insertUser(email, password, displayName ? { display_name: displayName } : {});
      return { userId: user.id, accessToken: await signAccessToken(user.id, user.email) };
    },
  };
}

/** 서명 키: 데이터 폴더에 저장해 두면 서버를 다시 켜도 로그인이 유지된다 */
async function loadOrCreateKey(dataDir?: string) {
  const file = dataDir ? join(dataDir, 'local-auth-key.json') : null;
  if (file && existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, 'utf8')) as { privateJwk: JWK; publicJwk: JWK };
    return { privateKey: await importJWK(saved.privateJwk, 'ES256'), publicJwk: saved.publicJwk };
  }
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const kid = randomUUID();
  const publicJwk = { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' };
  if (file && dataDir) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, JSON.stringify({ privateJwk: { ...(await exportJWK(privateKey)), kid, alg: 'ES256' }, publicJwk }), { mode: 0o600 });
  }
  return { privateKey, publicJwk };
}
