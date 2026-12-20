/**
 * REST API — 로그인한 사용자 정보, 마을 만들기, 초대 확인·사용, 관리자(마을 소유자) 기능.
 * 모든 권한 판단은 여기(토큰 검증)와 DB 함수(소유자·구성원·초대 유효성)에서 한다. 화면은 결과만 보여 준다.
 */
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import {
  VILLAGE_NAME_MAX_LENGTH,
  BAD_NAME_TEXT,
  isValidAppearance,
  sanitizePlayerSettings,
  sanitizeVillageSettings,
  validateName,
  type VillageInfoEvent,
} from '@little-forest/shared';
import { containsProfanity } from '../safety/profanity';
import { UUID_PATTERN } from '../auth/accessVerifier';
import { INVITE_TOKEN_PATTERN, generateInviteToken, hashInviteToken } from '../auth/inviteToken';
import { InvalidTokenError, type TokenVerifier, type VerifiedUser } from '../auth/tokenVerifier';
import type { PlayerRepo } from '../db/playerRepo';
import type { Fail, VillageRepo } from '../db/villageRepo';
import { rateLimit } from './rateLimit';

export interface ApiDeps {
  verifyToken: TokenVerifier;
  repo: VillageRepo;
  /** 7단계: 캐릭터·설정 저장 */
  players?: PlayerRepo;
  /** 마을 이름·설정이 바뀌면 지금 열린 마을 방에 알리기 */
  onVillageUpdated?: (villageId: string, info: VillageInfoEvent) => Promise<void> | void;
  /** 내 저장 데이터가 바뀌면 게임 중인 내 창에 최신 값 보내기 */
  onProgressChanged?: (userId: string) => Promise<void> | void;
  /** 초대 링크 앞부분 (예: https://little-forest.vercel.app) */
  publicClientUrl: string;
  /** 이 이메일 사용자는 마을을 새로 만들 수 있다 (비어 있으면 최초 1명만) */
  villageCreatorEmails: string[];
  /** 구성원 권한을 해제했을 때 지금 접속 중이면 내보내기 */
  onMemberRemoved?: (villageId: string, userId: string) => Promise<void> | void;
  /** IP 당 1분에 초대 확인·사용 요청 수 (토큰 무차별 대입 방지) */
  inviteRateLimitPerMinute?: number;
}

type AuthedRequest = Request & { user: VerifiedUser };

const MESSAGES: Record<string, [number, string]> = {
  forbidden: [403, '마을 관리자만 할 수 있어요.'],
  not_found: [404, '찾을 수 없어요.'],
  no_profile: [403, '사용자 프로필이 없어요. 다시 로그인해 주세요.'],
  already_owner: [409, '이미 내 마을이 있어요.'],
  invalid_name: [400, '마을 이름은 1~20글자로 해 주세요.'],
  invalid_expiry: [400, '유효 기간은 1시간~30일 사이로 정해 주세요.'],
  invalid_max_uses: [400, '사용 횟수는 1~100회로 정해 주세요.'],
  too_many_invites: [409, '사용 중인 초대 링크가 너무 많아요. 안 쓰는 링크를 먼저 폐기해 주세요.'],
  cannot_remove_owner: [400, '마을 관리자는 자기 자신을 내보낼 수 없어요.'],
  invite_not_found: [404, '올바르지 않은 초대 링크예요.'],
  expired: [410, '유효 기간이 지난 초대 링크예요.'],
  revoked: [410, '관리자가 취소한 초대 링크예요.'],
  used_up: [410, '사용 횟수를 모두 쓴 초대 링크예요.'],
  no_progress: [409, '아직 저장된 진행 정보가 없어요. 마을에 한 번 들어가면 만들어져요.'],
  invalid_character: [400, '캐릭터 정보가 올바르지 않아요.'],
  invalid_settings: [400, '설정 값이 올바르지 않아요.'],
  // 23-B: 이름·마을 이름·초대 메모에 쓸 수 없는 말
  bad_name: [400, BAD_NAME_TEXT],
};

function sendFail(res: Response, fail: Fail, overrideCode?: string) {
  const code = overrideCode ?? fail.code;
  const [status, message] = MESSAGES[code] ?? [400, '요청을 처리할 수 없어요.'];
  res.status(status).json({ error: message, code });
}

const CreateVillageSchema = z.object({ name: z.string().max(40) });
const CharacterSchema = z.object({ name: z.string().max(40), species: z.string().max(20), colorId: z.string().max(20) });
const SettingsSchema = z.object({ settings: z.unknown(), version: z.number().int().min(1).max(2 ** 31) });
const VillageUpdateSchema = z.object({ name: z.string().max(40), settings: z.unknown() });
const TokenSchema = z.object({ token: z.string().regex(INVITE_TOKEN_PATTERN) });
const CreateInviteSchema = z.object({
  label: z.string().max(30).default(''),
  expiresInHours: z.number().int().min(1).max(24 * 30),
  maxUses: z.number().int().min(1).max(100),
});

export function createApiRouter(deps: ApiDeps): Router {
  const router = express.Router();
  router.use(express.json({ limit: '8kb' }));
  // 응답에 개인 정보가 있으므로 캐시하지 않는다
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  const inviteLimiter = rateLimit({ windowMs: 60_000, max: deps.inviteRateLimitPerMinute ?? 20 });
  const apiLimiter = rateLimit({ windowMs: 60_000, max: 120 });
  router.use(apiLimiter);

  /** 로그인 필수: Authorization: Bearer <Supabase access token> */
  const requireUser = async (req: Request, res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : undefined;
    try {
      (req as AuthedRequest).user = await deps.verifyToken(token);
      next();
    } catch (e) {
      if (e instanceof InvalidTokenError) res.status(401).json({ error: e.message, code: 'unauthorized' });
      else next(e);
    }
  };

  const villageParam = (req: Request, res: Response): string | null => {
    const id = String(req.params.villageId ?? '');
    if (!UUID_PATTERN.test(id)) {
      res.status(400).json({ error: '마을 주소가 올바르지 않아요.', code: 'bad_request' });
      return null;
    }
    return id;
  };

  const parse = <T>(schema: z.ZodType<T>, req: Request, res: Response): T | null => {
    const r = schema.safeParse(req.body);
    if (!r.success) {
      res.status(400).json({ error: '요청 형식이 올바르지 않아요.', code: 'bad_request' });
      return null;
    }
    return r.data;
  };

  const canCreate = (user: VerifiedUser) =>
    Boolean(user.email && deps.villageCreatorEmails.includes(user.email.toLowerCase()));

  // ── 내 정보 ──
  router.get('/me', requireUser, async (req, res) => {
    const user = (req as AuthedRequest).user;
    const me = await deps.repo.getMe(user.userId, canCreate(user));
    if (!me.ok) return sendFail(res, me);
    res.json({ ...me, email: user.email });
  });

  const players = () => {
    if (!deps.players) throw new Error('players 저장소가 설정되지 않았어요.');
    return deps.players;
  };

  // ── 내 캐릭터 저장 (이름·종·색). 검사는 여기서, 저장은 DB 함수 ──
  router.put('/me/character', requireUser, async (req, res) => {
    const body = parse(CharacterSchema, req, res);
    if (!body) return;
    const name = validateName(body.name);
    const character = { name: name.ok ? name.name : '', species: body.species, colorId: body.colorId };
    if (!name.ok || !isValidAppearance(character)) return sendFail(res, { ok: false, code: 'invalid_character' });
    if (containsProfanity(character.name)) return sendFail(res, { ok: false, code: 'bad_name' });
    const r = await players().saveCharacter((req as AuthedRequest).user.userId, character);
    if (!r.ok) return sendFail(res, r);
    res.json({ character });
  });

  // ── 내 개인 설정 저장: 마지막으로 받은 번호(version)가 최신일 때만. 아니면 409 + 최신 값 ──
  router.put('/me/settings', requireUser, async (req, res) => {
    const body = parse(SettingsSchema, req, res);
    if (!body) return;
    const settings = sanitizePlayerSettings(body.settings);
    if (!settings) return sendFail(res, { ok: false, code: 'invalid_settings' });
    const userId = (req as AuthedRequest).user.userId;
    const r = await players().saveSettings(userId, settings, body.version);
    if (!r.ok) {
      if ('settings' in r) {
        return res.status(409).json({
          error: '다른 창에서 설정이 먼저 바뀌었어요. 최신 설정으로 맞췄어요.',
          code: 'conflict',
          settings: r.settings,
          settingsVersion: r.settingsVersion,
        });
      }
      return sendFail(res, r);
    }
    res.json({ settings: r.settings, settingsVersion: r.settingsVersion });
    void Promise.resolve(deps.onProgressChanged?.(userId)).catch(() => undefined);
  });

  // ── 마을 이름·설정 바꾸기 (소유자만 — DB 함수가 확인) ──
  router.patch('/villages/:villageId', requireUser, async (req, res) => {
    const villageId = villageParam(req, res);
    if (!villageId) return;
    const body = parse(VillageUpdateSchema, req, res);
    if (!body) return;
    const settings = sanitizeVillageSettings(body.settings);
    const name = body.name.trim();
    if (!settings) return sendFail(res, { ok: false, code: 'invalid_settings' });
    if (name.length < 1 || [...name].length > VILLAGE_NAME_MAX_LENGTH) return sendFail(res, { ok: false, code: 'invalid_name' });
    if (containsProfanity(name)) return sendFail(res, { ok: false, code: 'bad_name' });
    const r = await players().updateVillage((req as AuthedRequest).user.userId, villageId, name, settings);
    if (!r.ok) return sendFail(res, r);
    const info: VillageInfoEvent = { name: r.name, settings: r.settings, ownerId: r.ownerId, createdAt: r.createdAt };
    res.json(info);
    void Promise.resolve(deps.onVillageUpdated?.(villageId, info)).catch(() => undefined);
  });

  // ── 마을 만들기 (최초 사용자 또는 허용된 이메일만) ──
  router.post('/villages', requireUser, async (req, res) => {
    const body = parse(CreateVillageSchema, req, res);
    if (!body) return;
    if (containsProfanity(body.name)) return sendFail(res, { ok: false, code: 'bad_name' });
    const user = (req as AuthedRequest).user;
    const r = await deps.repo.createVillage(user.userId, body.name, canCreate(user));
    if (!r.ok) return sendFail(res, r);
    res.status(201).json({ villageId: r.villageId, name: r.name });
  });

  // ── 초대 미리 보기 (로그인 전에도 마을 이름·상태 안내. 최종 판단은 redeem 에서 다시) ──
  router.post('/invites/peek', inviteLimiter, async (req, res) => {
    const body = TokenSchema.safeParse(req.body);
    if (!body.success) return sendFail(res, { ok: false, code: 'invite_not_found' });
    const r = await deps.repo.peekInvite(hashInviteToken(body.data.token));
    if (!r.ok) return sendFail(res, r, 'invite_not_found');
    res.json({ villageName: r.villageName, status: r.status, expiresAt: r.expiresAt, remainingUses: r.remainingUses });
  });

  // ── 초대 사용: 서버가 토큰·만료·횟수를 검증하고 구성원으로 등록 ──
  router.post('/invites/redeem', inviteLimiter, requireUser, async (req, res) => {
    const r0 = TokenSchema.safeParse(req.body);
    if (!r0.success) return sendFail(res, { ok: false, code: 'invite_not_found' });
    const user = (req as AuthedRequest).user;
    const r = await deps.repo.redeemInvite(user.userId, hashInviteToken(r0.data.token));
    if (!r.ok) return sendFail(res, r, r.code === 'not_found' ? 'invite_not_found' : undefined);
    res.json({ villageId: r.villageId, villageName: r.villageName, alreadyMember: r.alreadyMember });
  });

  // ── 관리자(마을 소유자) 기능: 소유자 확인은 DB 함수가 한다 ──
  router.get('/villages/:villageId/invites', requireUser, async (req, res) => {
    const villageId = villageParam(req, res);
    if (!villageId) return;
    const r = await deps.repo.listInvites((req as AuthedRequest).user.userId, villageId);
    if (!r.ok) return sendFail(res, r);
    res.json({ invites: r.invites });
  });

  router.post('/villages/:villageId/invites', requireUser, async (req, res) => {
    const villageId = villageParam(req, res);
    if (!villageId) return;
    const body = parse(CreateInviteSchema, req, res);
    if (!body) return;
    if (containsProfanity(body.label)) return sendFail(res, { ok: false, code: 'bad_name' });
    const { token, hash } = generateInviteToken();
    const expiresAt = new Date(Date.now() + body.expiresInHours * 3600_000);
    const r = await deps.repo.createInvite((req as AuthedRequest).user.userId, villageId, hash, body.label, expiresAt, body.maxUses);
    if (!r.ok) return sendFail(res, r);
    // 원문 토큰은 지금 한 번만 돌려준다 (DB 에는 해시만 있음)
    res.status(201).json({
      inviteId: r.inviteId,
      url: `${deps.publicClientUrl.replace(/\/$/, '')}/invite/${token}`,
      expiresAt: r.expiresAt,
      maxUses: r.maxUses,
    });
  });

  router.delete('/villages/:villageId/invites/:inviteId', requireUser, async (req, res) => {
    const villageId = villageParam(req, res);
    if (!villageId) return;
    const inviteId = String(req.params.inviteId);
    if (!UUID_PATTERN.test(inviteId)) return sendFail(res, { ok: false, code: 'not_found' });
    const r = await deps.repo.revokeInvite((req as AuthedRequest).user.userId, villageId, inviteId);
    if (!r.ok) return sendFail(res, r);
    res.json({ ok: true });
  });

  router.get('/villages/:villageId/members', requireUser, async (req, res) => {
    const villageId = villageParam(req, res);
    if (!villageId) return;
    const r = await deps.repo.listMembers((req as AuthedRequest).user.userId, villageId);
    if (!r.ok) return sendFail(res, r);
    res.json({ members: r.members });
  });

  router.delete('/villages/:villageId/members/:userId', requireUser, async (req, res) => {
    const villageId = villageParam(req, res);
    if (!villageId) return;
    const target = String(req.params.userId);
    if (!UUID_PATTERN.test(target)) return sendFail(res, { ok: false, code: 'not_found' });
    const r = await deps.repo.removeMember((req as AuthedRequest).user.userId, villageId, target);
    if (!r.ok) return sendFail(res, r);
    await deps.onMemberRemoved?.(villageId, target);
    res.json({ ok: true });
  });

  router.use((_req, res) => {
    res.status(404).json({ error: '없는 주소예요.', code: 'not_found' });
  });
  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[api]', err);
    res.status(500).json({ error: '서버 오류가 났어요. 잠시 후 다시 시도해 주세요.', code: 'server_error' });
  });

  return router;
}
