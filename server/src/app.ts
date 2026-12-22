/**
 * 게임 서버 구성 (방 정의 + REST API). 실행은 index.ts, 테스트는 이 함수를 직접 쓴다.
 */
import { defineRoom, defineServer, matchMaker } from '@colyseus/core';
import { WebSocketTransport } from '@colyseus/ws-transport';
import type { Application } from 'express';
import { MAX_PLAYERS, ROOM_NAME } from '@little-forest/shared';
import type { ServerEnv } from './config/env';
import { createApiRouter } from './http/api';
import { buildInfo } from './http/buildInfo';
import { VillageRoom } from './rooms/VillageRoom';
import type { Services } from './services';

/**
 * CORS: Colyseus 는 Express 보다 먼저 모든 HTTP 요청(OPTIONS 포함)에 CORS 헤더를 붙인다.
 * 기본값은 "요청한 사이트를 그대로 허용"이라, 여기서 허용 목록(CLIENT_ORIGINS)만 허용하도록 바꾼다.
 * (API 는 쿠키가 아니라 Authorization 헤더 토큰을 쓰므로 CORS 는 추가 방어선이다)
 */
function restrictCors(origins: string[]) {
  matchMaker.controller.DEFAULT_CORS_HEADERS = {
    'Access-Control-Allow-Headers':
      'Origin, X-Requested-With, Content-Type, Accept, Authorization, apikey, x-client-info, x-supabase-api-version, x-retry-count',
    'Access-Control-Allow-Methods': 'GET,HEAD,PUT,PATCH,POST,DELETE',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
    // 기본값의 Allow-Origin '*' 은 넣지 않는다. Credentials 는 허용된 주소에만 아래에서 붙인다
  } as unknown as typeof matchMaker.controller.DEFAULT_CORS_HEADERS;
  matchMaker.controller.getCorsHeaders = (headers: Headers) => {
    const origin = headers.get('origin');
    const out: Record<string, string> = {};
    if (origin && origins.includes(origin)) {
      out['Access-Control-Allow-Origin'] = origin;
      // Colyseus 클라이언트는 matchmake 요청을 credentials:'include' 로 보낸다.
      // 쿠키 인증은 쓰지 않지만, 브라우저가 응답을 읽으려면 허용된 주소에 한해 필요하다.
      out['Access-Control-Allow-Credentials'] = 'true';
    }
    return out;
  };
}

export function createGameServer(env: ServerEnv, services: Services) {
  VillageRoom.verifier = services.verifyAccess;
  VillageRoom.playerRepo = services.players;
  VillageRoom.activityRepo = services.activities;
  VillageRoom.homeRepo = services.homes;
  VillageRoom.homeFarmRepo = services.homeFarm;
  VillageRoom.shopRepo = services.shops;
  VillageRoom.wishRepo = services.wishes;
  VillageRoom.questRepo = services.quests;
  VillageRoom.dailyQuestRepo = services.dailyQuests;
  VillageRoom.petRepo = services.pets;
  VillageRoom.monsterRepo = services.monsters;
  VillageRoom.smithRepo = services.smiths;
  VillageRoom.consumableRepo = services.consumables;
  VillageRoom.cookingRepo = services.cooking;
  VillageRoom.collectionRepo = services.collection;
  VillageRoom.friendsRepo = services.friends;
  VillageRoom.hideSeekRepo = services.hideSeek;
  VillageRoom.visitGameRepo = services.visitGames;
  VillageRoom.eventRepo = services.events;
  VillageRoom.outfitRepo = services.outfits;
  VillageRoom.friendshipRepo = services.friendship;
  restrictCors(env.CLIENT_ORIGINS);

  /** 권한이 해제된 사용자가 지금 마을에 있으면 바로 내보낸다 */
  const kickFromVillage = async (villageId: string, userId: string) => {
    const rooms = await matchMaker.query({ name: ROOM_NAME, villageId } as Parameters<typeof matchMaker.query>[0]);
    await Promise.all(rooms.map((r) => matchMaker.remoteRoomCall(r.roomId, 'kickUser', [userId]).catch(() => undefined)));
  };

  const villageRooms = (villageId?: string) =>
    matchMaker.query((villageId ? { name: ROOM_NAME, villageId } : { name: ROOM_NAME }) as Parameters<typeof matchMaker.query>[0]);
  /** 관리자가 마을 설정을 바꾸면 지금 접속한 사람들에게도 바로 */
  const onVillageUpdated = async (villageId: string, info: unknown) => {
    const rooms = await villageRooms(villageId);
    await Promise.all(rooms.map((r) => matchMaker.remoteRoomCall(r.roomId, 'applyVillageInfo', [info]).catch(() => undefined)));
  };
  /** 내 데이터가 방 밖(REST)에서 바뀌면, 게임 중인 내 창에도 최신 값을 보내 준다 */
  const onProgressChanged = async (userId: string) => {
    const rooms = await villageRooms();
    await Promise.all(rooms.map((r) => matchMaker.remoteRoomCall(r.roomId, 'refreshProgress', [userId]).catch(() => undefined)));
  };

  return defineServer({
    transport: new WebSocketTransport({ pingInterval: 3000, pingMaxRetries: 2 }),
    greet: false,
    rooms: {
      // 같은 villageId 를 가진 사람끼리만 같은 방으로 모인다
      [ROOM_NAME]: defineRoom(VillageRoom).filterBy(['villageId']),
    },
    express: (app: Application) => {
      app.disable('x-powered-by');
      // 호스팅의 HTTPS 프록시 뒤: 진짜 접속 IP 를 X-Forwarded-For 에서 (정해진 단계만큼만) 읽는다
      if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY);
      app.get('/api/health', async (_req, res) => {
        const rooms = await matchMaker.query({ name: ROOM_NAME });
        res.json({
          ok: true,
          rooms: rooms.length,
          players: rooms.reduce((sum, r) => sum + r.clients, 0),
          maxPlayersPerVillage: MAX_PLAYERS,
          auth: services.mode,
          // 업데이트 9: 지금 배포된 버전 (package.json 버전 + Render 커밋 앞 7글자, 없으면 "local")
          ...buildInfo(),
        });
      });
      app.use(
        '/api',
        createApiRouter({
          verifyToken: services.verifyToken,
          repo: services.repo,
          players: services.players,
          onVillageUpdated,
          onProgressChanged,
          publicClientUrl: env.PUBLIC_CLIENT_URL,
          villageCreatorEmails: env.VILLAGE_CREATOR_EMAILS,
          onMemberRemoved: kickFromVillage,
          inviteRateLimitPerMinute: env.INVITE_RATE_LIMIT_PER_MINUTE,
        }),
      );
      // [개발 전용] Supabase Auth 흉내 — 브라우저의 supabase-js 가 http://localhost:PORT/auth/v1 로 붙는다
      if (services.localAuth) app.use('/auth/v1', services.localAuth.router);
    },
  });
}
