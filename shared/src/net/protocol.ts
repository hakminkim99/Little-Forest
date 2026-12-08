/**
 * 클라이언트 ↔ 게임 서버 통신 규약.
 * 클라이언트와 서버가 같은 파일을 쓰므로, 여기 값을 바꾸면 양쪽이 함께 바뀐다.
 *
 * 이동 방식 (서버 권위):
 *   클라는 1/INPUT_HZ 초마다 "가고 싶은 방향"만 보낸다. 좌표는 절대 보내지 않는다.
 *   서버는 입력 1개 = INPUT_DT 초 이동으로 계산하고(stepMovement), 실제로 흐른 시간보다
 *   많은 입력은 처리하지 않는다 → 입력을 빨리 보내는 방식의 속도 핵이 통하지 않는다.
 */
import type { GardenPlot } from '../data/activities';
import type { Reward } from '../data/items';
import type { PlayerProgress, VillageSettings } from '../data/progress';
import type { VillagerId } from '../data/villagers';

/** Colyseus 방 이름 */
export const ROOM_NAME = 'village';

/** 클라가 이동 입력을 보내는 빈도 = 이동 계산 단위 */
export const INPUT_HZ = 30;
export const INPUT_DT = 1 / INPUT_HZ;

/** 서버 시뮬레이션 빈도와 상태 전송 간격 */
export const SERVER_TICK_HZ = 30;
export const PATCH_INTERVAL_MS = 50;

/** 서버가 한 번에 미리 쌓아 둘 수 있는 이동 시간(초). 네트워크 흔들림 흡수용 */
export const INPUT_TIME_BUDGET_MAX = 0.25;
/** 처리 대기 중인 입력 최대 개수 (넘치면 버림) */
export const INPUT_QUEUE_MAX = 30;

/** 클라 1명이 1초에 보낼 수 있는 메시지 상한 (넘으면 서버가 연결을 끊음) */
export const MAX_MESSAGES_PER_SECOND = 90;

/** 갑자기 끊겼을 때 캐릭터를 남겨 두고 재접속을 기다리는 시간(초) */
export const RECONNECT_GRACE_SECONDS = 20;

/**
 * 감정 표현.
 * body: 몸 동작이 있는 것(손 흔들기·웃기·춤추기·앉기). durationMs 0 = 움직일 때까지 유지(앉기).
 * 걷기 시작하면 서버가 몸 동작 감정 표현을 바로 끝낸다.
 */
export const EMOTES = ['wave', 'laugh', 'dance', 'sit', 'heart', 'surprised', 'sleepy'] as const;
export type Emote = (typeof EMOTES)[number];
export const EMOTE_INFO: Record<Emote, { emoji: string; name: string; durationMs: number; body: boolean }> = {
  wave: { emoji: '👋', name: '손 흔들기', durationMs: 2600, body: true },
  laugh: { emoji: '😆', name: '웃기', durationMs: 3000, body: true },
  dance: { emoji: '🎵', name: '춤추기', durationMs: 8000, body: true },
  sit: { emoji: '🪑', name: '앉기', durationMs: 0, body: true },
  heart: { emoji: '💗', name: '하트', durationMs: 4000, body: false },
  surprised: { emoji: '😮', name: '놀람', durationMs: 3000, body: false },
  sleepy: { emoji: '💤', name: '졸려요', durationMs: 5000, body: false },
};
/** 감정 표현 연속 사용 간격(ms) */
export const EMOTE_COOLDOWN_MS = 600;

export function isEmote(value: unknown): value is Emote {
  return typeof value === 'string' && (EMOTES as readonly string[]).includes(value);
}

/**
 * 앱 전용 종료 코드. Colyseus 가 4000~4010 을 직접 쓰므로(4001 SERVER_SHUTDOWN, 4003 FAILED_TO_RECONNECT 등)
 * 겹치지 않게 4100번대를 쓴다. 겹치면 "서버 재시작"을 "권한 해제"로 잘못 보여 준다.
 */
export const CLOSE_CODES = {
  /** 같은 사용자가 다른 창에서 다시 들어와 이 창의 연결을 넘겨받음 */
  REPLACED: 4101,
  /** 마을 관리자가 이 사용자의 접근 권한을 해제함 */
  ACCESS_REVOKED: 4103,
} as const;

// ───────────── 메시지 형태 ─────────────

/** C→S `input` */
export interface InputMessage {
  /** 1부터 1씩 증가하는 입력 번호 */
  seq: number;
  /** 월드 좌표 방향 (길이 ≤ 1) */
  dx: number;
  dz: number;
}

/** C→S `emote` */
export interface EmoteMessage {
  emote: Emote;
}

/**
 * joinOrCreate 에 넘기는 옵션.
 * 캐릭터(이름·종·색)는 보내지 않는다 — 서버가 DB 에 저장된 값을 읽는다 (클라가 보낸 값은 믿지 않음).
 */
export interface JoinOptions {
  villageId: string;
}

/** C→S `placeDecoration` — 가지고 있는 장식물을 (x, z)에 놓기 */
export interface PlaceDecorationMessage {
  itemId: string;
  x: number;
  z: number;
  rotY: number;
}

/** C→S `removeDecoration` — 놓인 장식물 치우기 (놓은 사람 또는 마을 관리자만) */
export interface RemoveDecorationMessage {
  id: string;
}

/** S→C `playerData` — 나에게만: DB 에 저장된 내 진행 상황 (입장할 때, 바뀔 때마다) */
export interface PlayerDataEvent {
  progress: PlayerProgress;
  /** 이번 입장이 계정의 첫 입장이라 선물을 받았는지 */
  isNew?: boolean;
}

/** S→C `villageInfo` — 마을 이름·설정 (입장할 때, 관리자가 바꿀 때 모두에게) */
export interface VillageInfoEvent {
  name: string;
  settings: VillageSettings;
  ownerId: string;
  createdAt: string;
}

/** S→C `saveStatus` — 저장 실패/복구 알림 (나에게만) */
export interface SaveStatusEvent {
  ok: boolean;
  /** 무엇을 저장하다가 */
  what: 'position' | 'decoration' | 'activity';
  message?: string;
}

// ───────────── 8단계: 주민·힐링 활동 ─────────────

/** C→S `talk` — 가까이 있는 주민에게 말 걸기. hour: 내 기기의 지금 시각(시간대 인사용) */
export interface TalkMessage {
  villagerId: VillagerId;
  hour: number;
}

/** S→C `villagerTalk` — 나에게만: 주민 대사 (+ 선물) */
export interface VillagerTalkEvent {
  villagerId: VillagerId;
  lines: string[];
  gift?: Reward;
  /** 이번이 몇 번째 만남인지 (1 = 처음) */
  visits: number;
}

/** C→S `gather` — 꽃·열매 채집 */
export interface GatherMessage {
  spotId: string;
}

/** C→S `garden` — 텃밭 칸에 심기·물 주기·거두기 */
export interface GardenMessage {
  plotId: string;
  action: 'plant' | 'water' | 'harvest';
}

/** S→C `activityResult` — 나에게만: 낚시·채집·텃밭 결과 (얻은 것은 DB 에 저장된 뒤에 온다) */
export interface ActivityResultEvent {
  kind: 'fish' | 'gather' | 'garden';
  ok: boolean;
  message: string;
  reward?: Reward;
  /** 도감에 처음 오른 아이템 */
  newEntries?: string[];
  /** 채집: 이 장소를 다시 딸 수 있는 서버 시각 */
  cooldown?: { spotId: string; readyAt: number; serverNow: number };
}

/** S→C `gatherState` — 나에게만: 아직 다시 자라는 중인 채집 장소 (spotId → 다시 딸 수 있는 서버 시각 ms) */
export interface GatherStateEvent {
  cooldowns: Record<string, number>;
  /** 서버 시각 (클라 시계와의 차이 보정용) */
  serverNow: number;
}

/** S→C `fishBite` — 나에게만: 입질이 왔다! (지금 낚아채야 함) */
export interface FishBiteEvent {
  windowMs: number;
}

/** 텃밭 상태 (방 상태로 모두에게 동기화) */
export type GardenPlotView = GardenPlot;

/** C→S `chat` */
export interface ChatMessage {
  text: string;
}

/** C→S `greet` */
export interface GreetMessage {
  targetSessionId: string;
}

/** 클라 → 서버 메시지 이름 */
export const MESSAGE = {
  INPUT: 'input',
  EMOTE: 'emote',
  CHAT: 'chat',
  GREET: 'greet',
  PLACE_DECORATION: 'placeDecoration',
  REMOVE_DECORATION: 'removeDecoration',
  TALK: 'talk',
  FISH_CAST: 'fishCast',
  FISH_REEL: 'fishReel',
  FISH_CANCEL: 'fishCancel',
  GATHER: 'gather',
  GARDEN: 'garden',
  /** 점프 요청 (내용 없음 — 높이·시간은 서버·공용 상수로 정한다) */
  JUMP: 'jump',
} as const;

/** 서버 → 클라 일회성 이벤트 이름 (같은 방 = 같은 마을 사람에게만 간다) */
export const EVENT = {
  /** 채팅·인사·입장/퇴장 알림 한 줄 */
  SOCIAL: 'social',
  /** 입장 직후 받는 최근 기록 */
  SOCIAL_HISTORY: 'socialHistory',
  /** 내 요청이 거절됨 (도배, 너무 멂 등) */
  REJECTED: 'rejected',
  /** 내 저장 데이터 (PlayerDataEvent) */
  PLAYER_DATA: 'playerData',
  /** 마을 이름·설정 (VillageInfoEvent) */
  VILLAGE_INFO: 'villageInfo',
  /** 저장 실패/복구 (SaveStatusEvent) */
  SAVE_STATUS: 'saveStatus',
  /** 주민 대사 (VillagerTalkEvent) */
  VILLAGER_TALK: 'villagerTalk',
  /** 입질 (FishBiteEvent) */
  FISH_BITE: 'fishBite',
  /** 낚시·채집·텃밭 결과 (ActivityResultEvent) */
  ACTIVITY_RESULT: 'activityResult',
  /** 채집 쿨타임 (GatherStateEvent) */
  GATHER_STATE: 'gatherState',
} as const;

/** 채팅창에 쌓이는 한 줄 */
export interface SocialEvent {
  /** 서버가 매기는 일련번호 */
  id: number;
  kind: 'chat' | 'greet' | 'join' | 'leave';
  /** 보낸 사람 (join/leave 는 그 사람) */
  userId: string;
  sessionId: string;
  name: string;
  species: string;
  colorId: string;
  /** chat 내용 */
  text?: string;
  /** greet 받은 사람 */
  targetUserId?: string;
  targetSessionId?: string;
  targetName?: string;
  /** 서버 시각 (ms) */
  at: number;
}

export interface RejectedEvent {
  action: 'chat' | 'greet' | 'emote' | 'decoration' | 'talk' | 'fish' | 'gather' | 'garden' | 'jump';
  reason: string;
  /** 다시 시도할 수 있을 때까지 남은 시간 */
  retryInMs?: number;
}

/** 마을 ID 형식 (DB 의 UUID) */
export const VILLAGE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
