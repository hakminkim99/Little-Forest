/**
 * 마을 방 — 마을(villageId) 하나에 방 하나. 같은 villageId 로 들어온 사람은 모두 이 방에서 만난다.
 * 이 파일은 "수명주기 연결"만 한다: 입장 검사 → 입장 → 끊김/재접속 → 퇴장.
 * 실제 규칙은 systems/ 아래(이동·채팅 제한)와 shared/(충돌·속도·채팅 규칙)에 있다.
 *
 * 소셜 이벤트(채팅·인사·감정 표현·입장/퇴장 알림)는 모두 이 방을 통해서만 오간다.
 * 방 = 마을 하나이므로 같은 마을 사람에게만 전달된다.
 *
 * 저장(7단계):
 *  - 방을 만들 때 마을 정보·놓인 장식물을 DB 에서 읽는다
 *  - 입장할 때 캐릭터·마지막 위치·진행 상황을 DB 에서 읽는다 (처음이면 DB 가 새로 만들고 선물 지급)
 *  - 위치는 60초마다 움직인 사람만 + 떠날 때 저장 (systems/positionSaver.ts)
 *  - 장식물 놓기/치우기는 DB 함수가 먼저 성공해야 방 상태에 반영 → 게임 상태와 DB 가 어긋나지 않는다
 *
 * 주민·힐링 활동(8단계):
 *  - 동물 주민 3명을 서버가 움직인다 (systems/villagerSystem.ts) → 모두에게 같은 자리로 보인다
 *  - 대화·낚시·채집·텃밭은 systems/activities.ts 가 처리 (거리·타이밍 확인 → DB 저장 → 결과 알림)
 */
import { Room, ServerError, ErrorCode, matchMaker, validate, type AuthContext, type Client, type Deferred } from '@colyseus/core';
import { z } from 'zod';
import {
  CLOSE_CODES,
  EMOTE_COOLDOWN_MS,
  EMOTE_INFO,
  EMOTES,
  EVENT,
  GREET_COOLDOWN_MS,
  GREET_RANGE,
  MAX_MESSAGES_PER_SECOND,
  MAX_PLAYERS,
  MESSAGE,
  PATCH_INTERVAL_MS,
  RECONNECT_GRACE_SECONDS,
  ROOM_NAME,
  SERVER_TICK_HZ,
  SPAWN_POINTS,
  DECORATION_REMOVE_RANGE,
  MAX_PLACED_DECORATIONS,
  POSITION_SAVE_INTERVAL_MS,
  STARTER_KIT,
  VILLAGER_IDS,
  checkDecorationSpot,
  isDecorationId,
  normalizeName,
  resolveCollisions,
  sanitizeChatText,
  type Emote,
  type JoinOptions,
  type PlayerDataEvent,
  type PlayerProgress,
  type RejectedEvent,
  type SaveStatusEvent,
  type SocialEvent,
  type VillageInfoEvent,
} from '@little-forest/shared';
import { AccessDeniedError, type AccessVerifier, type VerifiedAccess } from '../auth/accessVerifier';
import type { ActivityRepo } from '../db/activityRepo';
import type { PlacedDecorationRow, PlayerRepo } from '../db/playerRepo';
import { DecorationState, PlayerState, VillageState } from './schema/VillageState';
import { MovementSystem } from './systems/movementSystem';
import { JumpSystem } from './systems/jumpSystem';
import { Activities, DEFAULT_TIMING, type ActivityTiming } from './systems/activities';
import { PositionSaver } from './systems/positionSaver';
import { VillagerSystem } from './systems/villagerSystem';
import { ChatRateLimiter, SocialHistory } from './systems/socialSystem';

const InputSchema = z.object({
  seq: z.number().int().min(1).max(2 ** 31),
  dx: z.number().finite().min(-1.001).max(1.001),
  dz: z.number().finite().min(-1.001).max(1.001),
});
const EmoteSchema = z.object({ emote: z.enum(EMOTES) });
// 글자 수 검사는 sanitizeChatText 가 한다. 여기서는 터무니없이 긴 입력만 먼저 걸러 낸다.
const ChatSchema = z.object({ text: z.string().max(1000) });
const GreetSchema = z.object({ targetSessionId: z.string().min(1).max(64) });
const PlaceDecorationSchema = z.object({
  itemId: z.string().max(40),
  x: z.number().finite(),
  z: z.number().finite(),
  rotY: z.number().finite().min(-10).max(10),
});
const RemoveDecorationSchema = z.object({ id: z.string().uuid() });
const TalkSchema = z.object({ villagerId: z.enum(VILLAGER_IDS), hour: z.number().int().min(0).max(23) });
const GatherSchema = z.object({ spotId: z.string().min(1).max(40) });
const GardenSchema = z.object({ plotId: z.string().min(1).max(12), action: z.enum(['plant', 'water', 'harvest']) });
const EmptySchema = z.object({}).passthrough();

/** DB 함수가 돌려준 실패 코드 → 사용자에게 보여 줄 말 */
const DECORATION_ERRORS: Record<string, string> = {
  not_member: '이 마을 구성원만 할 수 있어요.',
  decorating_disabled: '이 마을은 관리자만 장식물을 놓을 수 있어요.',
  too_many_decorations: `마을에는 장식물을 ${MAX_PLACED_DECORATIONS}개까지 놓을 수 있어요.`,
  not_owned: '가방에 그 장식물이 없어요.',
  not_found: '이미 치워진 장식물이에요.',
  forbidden: '내가 놓은 장식물만 치울 수 있어요. (관리자는 모두 가능)',
};

type VillageClient = Client & { auth: VerifiedAccess };

export class VillageRoom extends Room<{ state: VillageState }> {
  /** 서버 시작 시 app.ts 에서 넣어 준다 */
  static verifier: AccessVerifier | null = null;
  static playerRepo: PlayerRepo | null = null;
  static activityRepo: ActivityRepo | null = null;
  /** 낚시 입질·텃밭 자라는 시간 (테스트에서 짧게 바꿀 수 있음) */
  static timing: ActivityTiming = DEFAULT_TIMING;

  /**
   * 입장 검사 (방을 찾거나 만들기 "전"에 실행).
   * 여기서 거부되면 방이 만들어지지도, 자리가 잡히지도 않는다.
   */
  static async onAuth(token: string, options: Partial<JoinOptions>, _context: AuthContext): Promise<VerifiedAccess> {
    if (!VillageRoom.verifier) throw new ServerError(ErrorCode.AUTH_FAILED, '서버 설정이 끝나지 않았어요.');
    let access: VerifiedAccess;
    try {
      access = await VillageRoom.verifier({ token, villageId: options?.villageId });
    } catch (e) {
      const message = e instanceof AccessDeniedError ? e.message : '입장 확인 중 오류가 났어요.';
      if (!(e instanceof AccessDeniedError)) console.error('[auth]', e);
      throw new ServerError(ErrorCode.AUTH_FAILED, message);
    }
    // 마을 = 방 하나. 가득 찼을 때 joinOrCreate 가 같은 마을의 방을 하나 더 만들지 않도록 여기서 막는다
    const existing = await VillageRoom.findVillageRooms(access.villageId);
    if (existing.some((r) => r.clients >= r.maxClients)) {
      throw new ServerError(ErrorCode.MATCHMAKE_INVALID_CRITERIA, `마을이 가득 찼어요. (최대 ${MAX_PLAYERS}명)`);
    }
    return access;
  }

  private static findVillageRooms(villageId: string) {
    return matchMaker.query({ name: ROOM_NAME, villageId } as Parameters<typeof matchMaker.query>[0]);
  }

  state = new VillageState();
  maxClients = MAX_PLAYERS;
  maxMessagesPerSecond = MAX_MESSAGES_PER_SECOND;

  villageId = '';
  private movement = new MovementSystem();
  private jumps = new JumpSystem();
  private emoteTimers = new Map<string, { clear(): void }>();
  private lastEmoteAt = new Map<string, number>();
  private lastGreetAt = new Map<string, number>();
  private chatLimiter = new ChatRateLimiter();
  private history = new SocialHistory();
  /** 다른 창이 넘겨받아 내보낸 연결 — 재접속을 기다리지 않는다 */
  private replacedSessions = new Set<string>();
  private reconnections = new Map<string, Deferred<Client>>();
  private villageInfo: VillageInfoEvent | null = null;
  private positions!: PositionSaver;
  /** 장식물 작업을 한 줄로 세운다 (같은 자리에 동시에 놓기 등 방지) */
  private decorationQueue: Promise<void> = Promise.resolve();
  private villagers!: VillagerSystem;
  private activities!: Activities;

  private get repo(): PlayerRepo {
    if (!VillageRoom.playerRepo) throw new Error('playerRepo 가 설정되지 않았어요.');
    return VillageRoom.playerRepo;
  }

  messages = {
    [MESSAGE.INPUT]: validate(InputSchema, (client: Client, input) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !player.connected) return;
      this.movement.enqueue(client.sessionId, player, input);
    }),
    [MESSAGE.EMOTE]: validate(EmoteSchema, (client: Client, { emote }) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const now = Date.now();
      if (now - (this.lastEmoteAt.get(client.sessionId) ?? 0) < EMOTE_COOLDOWN_MS) return;
      this.lastEmoteAt.set(client.sessionId, now);
      this.setEmote(client.sessionId, emote);
    }),
    // ── 업데이트 3단계: 점프 (내용 없는 요청 — 높이·시간은 서버·공용 상수로만 정한다) ──
    [MESSAGE.JUMP]: validate(EmptySchema, (client: Client) => {
      this.handleJump(client);
    }),
    [MESSAGE.CHAT]: validate(ChatSchema, (client: Client, { text }) => {
      this.handleChat(client as VillageClient, text);
    }),
    [MESSAGE.GREET]: validate(GreetSchema, (client: Client, { targetSessionId }) => {
      this.handleGreet(client as VillageClient, targetSessionId);
    }),
    [MESSAGE.PLACE_DECORATION]: validate(PlaceDecorationSchema, (client: Client, msg) => {
      this.enqueueDecoration(() => this.handlePlaceDecoration(client as VillageClient, msg));
    }),
    [MESSAGE.REMOVE_DECORATION]: validate(RemoveDecorationSchema, (client: Client, { id }) => {
      this.enqueueDecoration(() => this.handleRemoveDecoration(client as VillageClient, id));
    }),
    // ── 8단계: 주민·힐링 활동 ──
    [MESSAGE.TALK]: validate(TalkSchema, (client: Client, { villagerId, hour }) => {
      const player = this.activePlayer(client);
      if (player) void this.activities.talk(client, player, villagerId, hour).catch((e) => console.error('[talk]', e));
    }),
    [MESSAGE.FISH_CAST]: validate(EmptySchema, (client: Client) => {
      const player = this.activePlayer(client);
      if (player) this.activities.castLine(client, player);
    }),
    [MESSAGE.FISH_REEL]: validate(EmptySchema, (client: Client) => {
      const player = this.activePlayer(client);
      if (player) void this.activities.reel(client, player).catch((e) => console.error('[fish]', e));
    }),
    [MESSAGE.FISH_CANCEL]: validate(EmptySchema, (client: Client) => {
      const player = this.activePlayer(client);
      if (player) this.activities.cancelFishing(client, player);
    }),
    [MESSAGE.GATHER]: validate(GatherSchema, (client: Client, { spotId }) => {
      const player = this.activePlayer(client);
      if (player) void this.activities.gather(client, player, spotId).catch((e) => console.error('[gather]', e));
    }),
    [MESSAGE.GARDEN]: validate(GardenSchema, (client: Client, { plotId, action }) => {
      const player = this.activePlayer(client);
      if (player) void this.activities.garden(client, player, plotId, action).catch((e) => console.error('[garden]', e));
    }),
  };

  async onCreate(options: Partial<JoinOptions>) {
    // onAuth 를 통과한 요청으로만 만들어지므로 villageId 는 이미 검사된 값
    this.villageId = String(options.villageId);
    // 동시에 들어온 요청 때문에 같은 마을 방이 두 개 생기는 것을 한 번 더 막는다
    const others = (await VillageRoom.findVillageRooms(this.villageId)).filter((r) => r.roomId !== this.roomId);
    if (others.length > 0) throw new ServerError(ErrorCode.MATCHMAKE_INVALID_CRITERIA, '이 마을의 방이 이미 있어요. 다시 시도해 주세요.');

    // 마을 정보와 놓인 장식물을 DB 에서 읽는다 (DB 가 기준)
    const village = await this.repo.getVillage(this.villageId);
    if (!village.ok) throw new ServerError(ErrorCode.MATCHMAKE_INVALID_CRITERIA, '마을을 찾을 수 없어요.');
    this.villageInfo = { name: village.name, settings: village.settings, ownerId: village.ownerId, createdAt: village.createdAt };
    for (const d of village.decorations) this.addDecorationState(d);

    // 동물 주민과 텃밭
    this.villagers = new VillagerSystem(this.state.villagers);
    this.villagers.init(Date.now());
    if (!VillageRoom.activityRepo) throw new Error('activityRepo 가 설정되지 않았어요.');
    this.activities = new Activities({
      villageId: this.villageId,
      state: this.state,
      repo: VillageRoom.activityRepo,
      villagers: this.villagers,
      timing: VillageRoom.timing,
      setTimeout: (fn, ms) => this.clock.setTimeout(fn, ms),
      now: () => Date.now(),
      random: Math.random,
      sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
      sendProgress: (userId, progress) => this.sendProgress(userId, progress),
    });
    try {
      await this.activities.loadGarden();
    } catch (e) {
      console.error(`[village ${this.villageId}] 텃밭 불러오기 실패:`, e);
      throw new ServerError(ErrorCode.APPLICATION_ERROR, '마을 텃밭을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
    }

    this.positions = new PositionSaver(
      (rows) => this.repo.savePositions(this.villageId, rows),
      (userId, ok) => this.sendToUser(userId, EVENT.SAVE_STATUS, {
        ok,
        what: 'position',
        message: ok ? '위치 저장이 다시 잘 되고 있어요.' : '위치를 저장하지 못했어요. 잠시 후 자동으로 다시 시도할게요.',
      } satisfies SaveStatusEvent),
    );
    this.clock.setInterval(() => void this.positions.flush(this.activePositions()), POSITION_SAVE_INTERVAL_MS);

    this.setPatchRate(PATCH_INTERVAL_MS);
    this.setFixedTimestep((ctx) => {
      this.state.players.forEach((player, sessionId) => {
        if (!player.connected) return;
        this.movement.step(sessionId, player, ctx.dt);
        // 걷기 시작하면 앉기·춤추기 같은 몸 동작은 끝난다
        if (player.moving && player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(sessionId, '');
        // 걷기 시작하면 낚시 등 하던 활동도 멈춘다
        this.activities.onTick(sessionId, player, this.clients.find((c) => c.sessionId === sessionId));
      });
      this.villagers.step(ctx.dt, Date.now());
    }, SERVER_TICK_HZ);
    console.log(`[village ${this.villageId}] 방 생성 (${this.roomId})`);
  }

  async onJoin(client: VillageClient, _options: Partial<JoinOptions>) {
    const { userId } = client.auth;
    // 캐릭터·위치·진행 상황은 DB 가 기준 (클라가 보낸 값을 쓰지 않음). 처음이면 DB 가 새로 만든다
    let entered;
    try {
      entered = await this.repo.enterVillage(userId, this.villageId, STARTER_KIT);
    } catch (e) {
      console.error(`[village ${this.villageId}] 불러오기 실패:`, e);
      throw new ServerError(ErrorCode.APPLICATION_ERROR, '저장된 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
    if (!entered.ok) {
      const message = entered.code === 'no_character' ? '캐릭터를 먼저 만들어 주세요.' : '이 마을에 들어갈 수 없어요.';
      throw new ServerError(ErrorCode.APPLICATION_ERROR, message);
    }
    const { character } = entered;

    // 같은 사용자가 이미 방에 있으면(다른 창, 재접속 대기 중) 그 캐릭터를 넘겨받는다 — 방의 위치가 DB 보다 최신
    const takenOver = this.takeOverExisting(userId);
    let start = takenOver ?? entered.position ?? this.freeSpawnPoint();
    start = { ...start, ...resolveCollisions({ x: start.x, z: start.z }) };
    if (!takenOver && entered.position) this.positions.markSaved(userId, entered.position.x, entered.position.z);

    const player = new PlayerState({
      userId,
      name: normalizeName(character.name),
      species: character.species,
      colorId: character.colorId,
      x: start.x,
      z: start.z,
      rotY: start.rotY ?? 0,
      moving: false,
      emote: '',
      lastInputSeq: 0,
      connected: true,
      action: '',
      jumpSeq: 0,
    });
    this.state.players.set(client.sessionId, player);
    this.movement.add(client.sessionId);
    console.log(`[village ${this.villageId}] 입장: ${player.name} (${userId}) — ${this.state.players.size}명${entered.isNew ? ' (첫 접속, 선물 지급)' : ''}`);

    // 나에게만: 저장된 진행 상황 / 모두 같은 값: 마을 정보 / 최근 대화
    client.send(EVENT.PLAYER_DATA, { progress: entered.progress, isNew: entered.isNew } satisfies PlayerDataEvent);
    if (this.villageInfo) client.send(EVENT.VILLAGE_INFO, this.villageInfo);
    client.send(EVENT.SOCIAL_HISTORY, this.history.recent());
    await this.activities.sendGatherState(client, userId);
    if (!takenOver) this.publish({ kind: 'join', ...this.who(client.sessionId, player) });
  }

  /** 갑자기 끊김: 캐릭터를 남겨 두고 재접속을 기다린다 */
  async onDrop(client: VillageClient) {
    const sessionId = client.sessionId;
    if (this.replacedSessions.has(sessionId)) return; // 다른 창으로 넘어감 → 바로 onLeave
    const player = this.state.players.get(sessionId);
    if (!player) return;
    player.connected = false;
    player.moving = false;
    player.action = '';
    this.movement.resetQueue(sessionId);
    this.activities.removeSession(sessionId);
    console.log(`[village ${this.villageId}] 연결 끊김: ${player.name} — ${RECONNECT_GRACE_SECONDS}초 동안 재접속 대기`);
    const reconnection = this.allowReconnection(client, RECONNECT_GRACE_SECONDS);
    this.reconnections.set(sessionId, reconnection);
    reconnection.catch(() => undefined).finally(() => this.reconnections.delete(sessionId));
  }

  onReconnect(client: VillageClient) {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;
    player.connected = true;
    this.movement.resetQueue(client.sessionId);
    console.log(`[village ${this.villageId}] 재접속: ${player.name}`);
  }

  /** 완전히 나감 (창 닫기, 재접속 시간 초과, 다른 창으로 넘어감) */
  onLeave(client: VillageClient) {
    const sessionId = client.sessionId;
    this.replacedSessions.delete(sessionId);
    this.removePlayer(sessionId, true);
  }

  /**
   * 관리자가 구성원 권한을 해제했을 때 (REST API → matchMaker.remoteRoomCall).
   * 그 사용자의 연결을 모두 끊고 재접속 대기도 하지 않는다.
   */
  kickUser(userId: string): number {
    let kicked = 0;
    for (const [sessionId, player] of this.state.players) {
      if (player.userId !== userId) continue;
      this.reconnections.get(sessionId)?.reject(new Error('revoked'));
      const c = this.clients.find((x) => x.sessionId === sessionId);
      if (c) {
        this.replacedSessions.add(sessionId); // onDrop 의 재접속 대기를 건너뛰게
        c.leave(CLOSE_CODES.ACCESS_REVOKED, '마을 접근 권한이 해제되었어요.');
      }
      this.removePlayer(sessionId, true);
      kicked++;
    }
    if (kicked) console.log(`[village ${this.villageId}] 접근 권한 해제로 내보냄: ${userId}`);
    return kicked;
  }

  /** 방이 닫힐 때: 아직 못 한 저장을 마무리 (실패하면 한 번 더) */
  async onDispose() {
    if (this.positions) {
      await this.positions.flush(this.activePositions());
      if (this.positions.pendingLeaves > 0) await this.positions.flush([]);
      if (this.positions.pendingLeaves > 0) console.error(`[village ${this.villageId}] 위치 ${this.positions.pendingLeaves}건을 저장하지 못하고 방을 닫아요.`);
    }
    await this.decorationQueue;
    console.log(`[village ${this.villageId}] 방 닫힘 (${this.roomId})`);
  }

  /** 관리자가 마을 이름·설정을 바꿨을 때 (REST API → matchMaker.remoteRoomCall) */
  applyVillageInfo(info: VillageInfoEvent): void {
    this.villageInfo = info;
    this.broadcast(EVENT.VILLAGE_INFO, info);
  }

  /** 다른 곳(REST API, 다른 창)에서 내 저장 데이터가 바뀌었을 때 → 최신 값을 다시 보내 준다 */
  async refreshProgress(userId: string): Promise<void> {
    if (![...this.state.players.values()].some((p) => p.userId === userId)) return;
    const r = await this.repo.getProgress(userId);
    if (r.ok) this.sendProgress(userId, r.progress);
  }

  // ───────────── 내부 도우미 ─────────────

  /** remember=true: 실제로 마을을 떠남 (위치 기억 + 퇴장 알림). false: 다른 창이 넘겨받음 */
  private removePlayer(sessionId: string, remember: boolean) {
    const player = this.state.players.get(sessionId);
    if (!player) return;
    if (remember) {
      void this.positions.leave({ userId: player.userId, x: player.x, z: player.z, rotY: player.rotY });
      this.publish({ kind: 'leave', ...this.who(sessionId, player) });
    }
    this.state.players.delete(sessionId);
    this.movement.remove(sessionId);
    this.emoteTimers.get(sessionId)?.clear();
    this.emoteTimers.delete(sessionId);
    this.lastEmoteAt.delete(sessionId);
    this.lastGreetAt.delete(sessionId);
    this.jumps.remove(sessionId);
    this.activities.removeSession(sessionId);
    console.log(`[village ${this.villageId}] 퇴장: ${player.name} — ${this.state.players.size}명`);
  }

  private takeOverExisting(userId: string): { x: number; z: number; rotY: number } | undefined {
    for (const [sessionId, player] of this.state.players) {
      if (player.userId !== userId) continue;
      const position = { x: player.x, z: player.z, rotY: player.rotY };
      this.replacedSessions.add(sessionId);
      // 재접속 대기 중이면 대기를 취소, 연결 중이면 그 창을 내보낸다
      this.reconnections.get(sessionId)?.reject(new Error('replaced'));
      const old = this.clients.find((c) => c.sessionId === sessionId);
      old?.leave(CLOSE_CODES.REPLACED, '다른 창에서 같은 캐릭터로 접속했어요.');
      this.removePlayer(sessionId, false);
      return position;
    }
    return undefined;
  }

  /** 연결된 내 캐릭터 (없거나 잠깐 끊긴 상태면 null) */
  private activePlayer(client: Client): PlayerState | null {
    const p = this.state.players.get(client.sessionId);
    return p && p.connected ? p : null;
  }

  // ───────────── 저장 도우미 ─────────────

  /** 지금 방에 있는 사람들의 위치 (주기 저장용) */
  private activePositions() {
    return [...this.state.players.values()].map((p) => ({ userId: p.userId, x: p.x, z: p.z, rotY: p.rotY }));
  }

  /** 같은 사용자의 모든 창에 보내기 */
  private sendToUser(userId: string, type: string, payload: unknown) {
    for (const c of this.clients) {
      if (this.state.players.get(c.sessionId)?.userId === userId) c.send(type, payload);
    }
  }

  private sendProgress(userId: string, progress: PlayerProgress) {
    this.sendToUser(userId, EVENT.PLAYER_DATA, { progress } satisfies PlayerDataEvent);
  }

  // ───────────── 장식물 ─────────────

  private enqueueDecoration(task: () => Promise<void>) {
    this.decorationQueue = this.decorationQueue.then(task).catch((e) => console.error('[decoration]', e));
  }

  private addDecorationState(d: PlacedDecorationRow) {
    this.state.decorations.set(
      d.id,
      new DecorationState({
        id: d.id,
        itemId: d.itemId,
        x: d.x,
        z: d.z,
        rotY: d.rotY,
        placedBy: d.placedBy ?? '',
        placedByName: d.placedByName ?? '',
      }),
    );
  }

  private async handlePlaceDecoration(client: VillageClient, msg: z.infer<typeof PlaceDecorationSchema>) {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.connected) return;
    if (!isDecorationId(msg.itemId)) return this.reject(client, { action: 'decoration', reason: '모르는 장식물이에요.' });
    // 놓는 자리는 서버가 가진 내 위치 기준으로 다시 검사
    const spot = checkDecorationSpot(msg.x, msg.z, player, [...this.state.decorations.values()]);
    if (!spot.ok) return this.reject(client, { action: 'decoration', reason: spot.reason });
    let r;
    try {
      r = await this.repo.placeDecoration(player.userId, this.villageId, msg.itemId, msg.x, msg.z, msg.rotY, MAX_PLACED_DECORATIONS);
    } catch (e) {
      console.error(`[village ${this.villageId}] 장식물 저장 실패:`, e);
      client.send(EVENT.SAVE_STATUS, { ok: false, what: 'decoration', message: '장식물을 저장하지 못해서 놓지 않았어요. 잠시 후 다시 해 주세요.' } satisfies SaveStatusEvent);
      return;
    }
    if (!r.ok) return this.reject(client, { action: 'decoration', reason: DECORATION_ERRORS[r.code] ?? '장식물을 놓을 수 없어요.' });
    // DB 에 저장된 뒤에만 모두에게 보인다
    this.addDecorationState(r.decoration);
    this.sendProgress(player.userId, r.progress);
  }

  private async handleRemoveDecoration(client: VillageClient, id: string) {
    const player = this.state.players.get(client.sessionId);
    const d = this.state.decorations.get(id);
    if (!player || !player.connected) return;
    if (!d) return this.reject(client, { action: 'decoration', reason: DECORATION_ERRORS.not_found });
    if (Math.hypot(player.x - d.x, player.z - d.z) > DECORATION_REMOVE_RANGE + 0.5) {
      return this.reject(client, { action: 'decoration', reason: '장식물에 조금 더 가까이 가 주세요.' });
    }
    let r;
    try {
      r = await this.repo.removeDecoration(player.userId, this.villageId, id);
    } catch (e) {
      console.error(`[village ${this.villageId}] 장식물 치우기 저장 실패:`, e);
      client.send(EVENT.SAVE_STATUS, { ok: false, what: 'decoration', message: '저장하지 못해서 치우지 않았어요. 잠시 후 다시 해 주세요.' } satisfies SaveStatusEvent);
      return;
    }
    if (!r.ok) {
      // DB 에 이미 없으면 방 상태도 맞춰 준다
      if (r.code === 'not_found') this.state.decorations.delete(id);
      return this.reject(client, { action: 'decoration', reason: DECORATION_ERRORS[r.code] ?? '장식물을 치울 수 없어요.' });
    }
    this.state.decorations.delete(id);
    if (r.returnedTo) await this.refreshProgress(r.returnedTo);
  }

  // ───────────── 소셜 ─────────────

  /** 감정 표현 켜기/끄기. 정해진 시간이 지나면 저절로 꺼진다 (앉기는 움직일 때까지) */
  private setEmote(sessionId: string, emote: Emote | '') {
    const player = this.state.players.get(sessionId);
    if (!player) return;
    player.emote = emote;
    this.emoteTimers.get(sessionId)?.clear();
    this.emoteTimers.delete(sessionId);
    const duration = emote ? EMOTE_INFO[emote].durationMs : 0;
    if (duration > 0) {
      this.emoteTimers.set(
        sessionId,
        this.clock.setTimeout(() => {
          const p = this.state.players.get(sessionId);
          if (p && p.emote === emote) p.emote = '';
          this.emoteTimers.delete(sessionId);
        }, duration),
      );
    }
  }

  private handleChat(client: VillageClient, raw: string) {
    const player = this.state.players.get(client.sessionId);
    if (!player) return;
    const checked = sanitizeChatText(raw);
    if (!checked.ok) return this.reject(client, { action: 'chat', reason: checked.reason });
    const decision = this.chatLimiter.check(player.userId, checked.text);
    if (!decision.ok) return this.reject(client, { action: 'chat', reason: decision.reason, retryInMs: decision.retryInMs });
    this.publish({ kind: 'chat', ...this.who(client.sessionId, player), text: checked.text });
  }

  private handleGreet(client: VillageClient, targetSessionId: string) {
    const from = this.state.players.get(client.sessionId);
    const to = this.state.players.get(targetSessionId);
    if (!from) return;
    if (!to || targetSessionId === client.sessionId || !to.connected) {
      return this.reject(client, { action: 'greet', reason: '인사할 친구를 찾을 수 없어요.' });
    }
    // 서버가 가진 위치로 거리를 잰다 (클라가 보낸 값은 믿지 않음)
    if (Math.hypot(from.x - to.x, from.z - to.z) > GREET_RANGE) {
      return this.reject(client, { action: 'greet', reason: `${to.name} 님에게 조금 더 가까이 가야 해요.` });
    }
    const now = Date.now();
    const since = now - (this.lastGreetAt.get(client.sessionId) ?? 0);
    if (since < GREET_COOLDOWN_MS) {
      return this.reject(client, { action: 'greet', reason: '방금 인사했어요. 잠시 후에 다시 해 주세요.', retryInMs: GREET_COOLDOWN_MS - since });
    }
    this.lastGreetAt.set(client.sessionId, now);
    // 인사하는 쪽이 상대를 바라보며 손을 흔든다
    from.rotY = Math.atan2(to.x - from.x, to.z - from.z);
    this.setEmote(client.sessionId, 'wave');
    this.publish({
      kind: 'greet',
      ...this.who(client.sessionId, from),
      targetUserId: to.userId,
      targetSessionId,
      targetName: to.name,
    });
  }

  /** 같은 방(=같은 마을) 모두에게 보내고 최근 기록에 남긴다 */
  private publish(event: Omit<SocialEvent, 'id' | 'at'>) {
    this.broadcast(EVENT.SOCIAL, this.history.add(event));
  }

  /**
   * 점프 요청: 서버 시계로 쿨다운(착지 전 재점프 금지)·연결·활동 상태를 확인하고,
   * 승인하면 jumpSeq 를 올려 모두에게 알린다. 거절은 보낸 사람에게만 조용히 알린다(알림창 없음).
   */
  private handleJump(client: Client) {
    const player = this.state.players.get(client.sessionId);
    const result = this.jumps.tryJump(client.sessionId, player, Date.now());
    if (result === 'ok') {
      // 앉기·춤 같은 몸 동작은 걷기 시작할 때처럼 풀린다
      if (player?.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
      return;
    }
    if (result !== 'unknown') this.reject(client, { action: 'jump', reason: '' });
  }

  private reject(client: Client, event: RejectedEvent) {
    client.send(EVENT.REJECTED, event);
  }

  private who(sessionId: string, p: PlayerState) {
    return { userId: p.userId, sessionId, name: p.name, species: p.species, colorId: p.colorId };
  }

  /** 다른 사람과 겹치지 않는 광장 입장 지점 */
  private freeSpawnPoint(): { x: number; z: number; rotY: number } {
    const players = [...this.state.players.values()];
    const free =
      SPAWN_POINTS.find((s) => players.every((p) => Math.hypot(p.x - s.x, p.z - s.z) > 1.2)) ?? SPAWN_POINTS[0];
    // 분수(광장 중앙)를 등지고 바깥쪽을 바라보게
    return { x: free.x, z: free.z, rotY: Math.atan2(free.x, free.z) };
  }
}
