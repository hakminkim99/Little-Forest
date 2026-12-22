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
import type { OreCraftId } from '../data/oreCrafts';
import type { PlayerProgress, VillageSettings } from '../data/progress';
import type { VillagerId } from '../data/villagers';
import type { VillagerFriend } from '../data/villagerFriendship';
import type { HomeEditCode, HomeFurniture, HomeStorageItem } from '../world/homeFurniture';
import type { ShopTradeType } from '../data/shop';
import type { MyPets, PetKind, PetReaction } from '../data/pets';
import type { QuestId, QuestState } from '../data/quests';
import type { DailyState, DailyTemplateId } from '../data/dailyQuests';
import type { CombatMove, SkillId } from '../data/combat';
import type { MonsterKind } from '../data/monsters';
import type { Equipment, EquipmentSlot, EquipmentTier } from '../data/equipment';
import type { BoardPost } from '../data/friends';
import type { RpsPick, VisitGameEndReason, VisitGameKind, VisitOutcome } from '../data/visitGames';
import type { OutfitState } from '../avatar/outfits';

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

/**
 * C→S `useFurniture` — 지금 있는 집의 가구(furnitureId)의 몇 번 자리(spot)에 앉거나 눕기.
 * 위치·방향·높이는 보내지 않는다: 서버가 공용 가구 데이터(shared/world/furnitureUse.ts)에서 정한다.
 */
export interface UseFurnitureMessage {
  furnitureId: string;
  spot: number;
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
  /** 업데이트 26-B: 이번 대화로 친밀도가 바뀐 것 (없으면 바뀐 것이 없거나 저장하지 못함) */
  friend?: {
    /** 오늘 첫 이야기로 오른 점수 (0 = 이미 받음) */
    gained: number;
    /** 이번에 받은 단계 보상 (밀린 것이 있으면 여러 개) */
    unlocked: FriendUnlock[];
  };
}

/** 업데이트 26-B: 새로 받은 단계 보상 하나 */
export interface FriendUnlock {
  level: number;
  reward?: Reward;
  /** ♥5 칭호 id */
  titleId?: string;
}

/** 업데이트 26-B: C→S `villagerGift` — 가까이 있는 주민에게 가방 속 물건 1개 선물 (점수·좋아함은 서버가 정한다) */
export interface VillagerGiftMessage {
  /** 같은 요청을 두 번 보내도 물건이 한 번만 줄게 하는 요청 id (UUID) */
  requestId: string;
  villagerId: VillagerId;
  itemId: string;
}

/** 업데이트 26-B: S→C `villagerGiftResult` — 선물 결과 (보낸 사람에게만). 바뀐 가방은 PLAYER_DATA, 친밀도는 FRIENDSHIP_STATE */
export interface VillagerGiftResultEvent {
  ok: boolean;
  requestId: string;
  villagerId: VillagerId;
  /** 실패 이유 또는 짧은 안내 */
  message: string;
  /** 주민의 한마디 (성공) */
  line?: string;
  gained?: number;
  love?: boolean;
}

/** 업데이트 26-B: S→C `friendshipState` — 이 마을 주민들과 나 사이 (나에게만). 입장·점수가 바뀔 때 */
export interface FriendshipStateEvent {
  villagers: VillagerFriend[];
  /** 부탁을 끝내서 점수가 올랐으면 (알림용) */
  gained?: { villagerId: VillagerId; points: number };
}

/** C→S `gather` — 꽃·열매 채집 */
export interface GatherMessage {
  spotId: string;
}

/** C→S `garden` — 텃밭 칸에 심기·물 주기·거두기 */
export interface GardenMessage {
  plotId: string;
  action: 'plant' | 'water' | 'harvest';
  /**
   * 업데이트 8-4: 심을 씨앗 (plant 일 때만). 없으면 꽃씨 — 예전 클라와 호환.
   * 서버가 GARDEN_CROPS 에 있는지 확인하고, 자랄 작물은 서버가 표에서 정한다.
   */
  seedId?: string;
}

/** S→C `activityResult` — 나에게만: 낚시·채집·텃밭 결과 (얻은 것은 DB 에 저장된 뒤에 온다) */
export interface ActivityResultEvent {
  /** wish: 분수에 은색 동전 던지기 (업데이트 1), bug: 곤충 잡기 (업데이트 22-C) */
  kind: 'fish' | 'gather' | 'garden' | 'wish' | 'bug';
  ok: boolean;
  message: string;
  reward?: Reward;
  /** 도감에 처음 오른 아이템 */
  newEntries?: string[];
}

/**
 * S→C `gatherState` — 나에게만, 입장할 때: 서버 시각 (클라 시계와의 차이 보정용. 텃밭 자라는 시간 계산에 쓴다).
 * 채집 장소가 사라졌는지는 방 상태(VillageState.gatherDepleted)로 마을 모두에게 같이 전달된다.
 * 다시 나타나는 시각은 서버만 알고 클라이언트에는 보내지 않는다.
 */
export interface GatherStateEvent {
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

// ───────────── 집 입장·퇴장 ─────────────

/** C→S `enterHouse` — 현관문 앞에서 집에 들어가기 (거리·건물 종류는 서버가 확인) */
export interface EnterHouseMessage {
  buildingId: string;
}

/**
 * S→C `spaceResult` — 나에게만: 집 입장·퇴장 요청의 결과.
 * ok 이면 서버가 이미 내 공간(space)과 위치를 바꿨다 (방 상태로도 곧 도착).
 */
export interface SpaceResultEvent {
  ok: boolean;
  /** 결과 공간 ('' = 마을) */
  space: string;
  /** 거절 이유 (ok=false) */
  reason?: string;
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
  /** 업데이트 1: 광장 분수에 은색 동전 던지기 (내용 없음 — 거리·개수·결과는 서버가 정한다) */
  THROW_COIN: 'throwCoin',
  /** 업데이트 3-A: 광산에 들어가기 / 광산에서 마을로 나가기 (내용 없음 — 입구·출구 거리는 서버가 확인하고 SPACE_RESULT 로 답한다) */
  ENTER_MINE: 'enterMine',
  EXIT_MINE: 'exitMine',
  /** 업데이트 8-3A: 모험의 숲에 들어가기 / 마을로 나가기 (내용 없음 — 입구·출구 거리는 서버가 확인하고 SPACE_RESULT 로 답한다) */
  ENTER_ADVENTURE: 'enterAdventure',
  EXIT_ADVENTURE: 'exitAdventure',
  /** 업데이트 23-C: 모험의 숲 포탈로 수정 동굴에 들어가기 / 동굴에서 숲 포탈 앞으로 나가기 (내용 없음 — 포탈 거리는 서버가 확인하고 SPACE_RESULT 로 답한다) */
  ENTER_CAVE: 'enterCave',
  EXIT_CAVE: 'exitCave',
  /** 업데이트 24-B: 광산 1층 포탈로 깊은 광산에 들어가기 / 깊은 광산에서 1층 포탈 앞으로 나가기 (내용 없음 — 포탈 거리는 서버가 확인하고 SPACE_RESULT 로 답한다) */
  ENTER_DEEP_MINE: 'enterDeepMine',
  EXIT_DEEP_MINE: 'exitDeepMine',
  /** 점프 요청 (내용 없음 — 높이·시간은 서버·공용 상수로 정한다) */
  JUMP: 'jump',
  /** 집에 들어가기 (EnterHouseMessage) */
  ENTER_HOUSE: 'enterHouse',
  /** 집에서 마을로 나가기 (내용 없음) */
  EXIT_HOUSE: 'exitHouse',
  /** 침대에 눕기 · 소파와 의자에 앉기 (UseFurnitureMessage) */
  USE_FURNITURE: 'useFurniture',
  /** 가구에서 일어나기 (내용 없음 — 설 자리는 서버가 정한다) */
  LEAVE_FURNITURE: 'leaveFurniture',
  /** 개인 집 시스템 2단계: 내 개인 집 정보 요청 (내용 없음 — 소유자는 서버가 인증한 사용자) */
  GET_MY_HOME: 'getMyHome',
  /**
   * 개인 집 시스템 3단계: 내 개인 집에 들어가기 (내용 없음).
   * 어느 집인지는 서버가 인증한 사용자로 DB 에서 찾는다 — 집 id·사용자 id 를 보내도 읽지 않는다.
   * 나올 때는 공용 집과 같은 EXIT_HOUSE.
   */
  ENTER_HOME: 'enterHome',
  /**
   * 개인 집 시스템 4-3단계: 내 집 꾸미기 (내 집 안에서만, 소유자만).
   * 집·소유자는 서버가 인증한 사용자로 정한다 — homeId·userId·ownerId 를 보내도 읽지 않는다.
   * 결과는 보낸 사람에게 HOME_EDIT_RESULT 로, 성공하면 새 배치·보관함을 MY_HOME 으로.
   */
  /** 보관함에서 꺼내 놓기 (PlaceHomeFurnitureMessage) */
  PLACE_HOME_FURNITURE: 'placeHomeFurniture',
  /** 옮기기·돌리기 (MoveHomeFurnitureMessage) */
  MOVE_HOME_FURNITURE: 'moveHomeFurniture',
  /** 보관함에 넣기 (RemoveHomeFurnitureMessage) */
  REMOVE_HOME_FURNITURE: 'removeHomeFurniture',
  /**
   * 개인 집 시스템 4-6단계: 내 집 초대 (같은 방 = 같은 마을에 접속한 사람끼리).
   * 누가 보냈는지·누가 받는지는 서버가 인증된 사용자와 실제 연결로 정한다 — homeId·ownerId·userId 를 보내도 읽지 않는다.
   * 결과는 보낸 사람에게 HOME_INVITE_RESULT, 상대에게는 HOME_INVITE(새 초대) 또는 HOME_INVITE_UPDATE(상태 변화)로.
   * 이 단계에서는 수락해도 집으로 옮겨지지 않는다 (실제 입장은 4-7단계).
   */
  /** 주인 → 서버: 내 집 안에서 마을에 있는 사람 초대 (InviteToHomeMessage) */
  INVITE_TO_HOME: 'inviteToHome',
  /** 대상 → 서버: 받은 초대 수락 (HomeInviteIdMessage) */
  ACCEPT_HOME_INVITE: 'acceptHomeInvite',
  /** 대상 → 서버: 받은 초대 거절, 또는 수락했던 것 철회 (HomeInviteIdMessage) */
  DECLINE_HOME_INVITE: 'declineHomeInvite',
  /** 주인 → 서버: 보낸 초대 취소 (수락된 초대도 입장 전이면) (HomeInviteIdMessage) */
  CANCEL_HOME_INVITE: 'cancelHomeInvite',
  /**
   * 4-7단계: 주인 → 서버: 내 집의 손님 내보내기 (KickHomeVisitorMessage).
   * visitorId = HOME_VISITORS 로 받은 방문 식별자 (사용자 id 가 아니다). 주인이 자기 집 안에 있을 때만.
   */
  KICK_HOME_VISITOR: 'kickHomeVisitor',
  /**
   * Stage 5-3: 포근이의 도토리 상점 열기 (내용 없음). 서버가 내 위치·공간·포근이와의 거리를 확인하고
   * 내 가구 보관함을 SHOP_STATE 로 보내 준다 (가방·도토리는 이미 PLAYER_DATA 로 받는다).
   */
  SHOP_OPEN: 'shopOpen',
  /**
   * Stage 5-3: 상점 거래 (ShopTradeMessage). 상품 id·거래 종류·수량·요청 id 만 읽는다.
   * 가격·합계·잔액·보유 수량·userId·homeId 를 보내도 읽지 않는다 — 가격은 서버·DB 의 상품표로 정한다.
   * 결과는 보낸 사람에게만 SHOP_RESULT 로.
   */
  SHOP_TRADE: 'shopTrade',
  /**
   * Stage 5-4: 퀘스트 수락 (QuestNpcMessage). 주민 id 만 보낸다 — 어떤 퀘스트인지·순서·보상은 서버·DB 가 정한다.
   * 결과는 보낸 사람에게만 QUEST_RESULT (+ QUEST_STATE).
   */
  QUEST_START: 'questStart',
  /** Stage 5-4: 퀘스트 보상 받기 (QuestNpcMessage). 목표를 다 채웠는지는 DB 가 다시 확인한다 */
  QUEST_CLAIM: 'questClaim',
  /**
   * 업데이트 8-2: 오늘의 부탁 받기 (QuestNpcMessage). 주민 id 만 — 오늘 그 주민의 부탁은 서버가 pickDailyBoard 로 정한다.
   * 결과는 보낸 사람에게만 DAILY_RESULT (+ DAILY_STATE).
   */
  DAILY_START: 'dailyStart',
  /** 업데이트 8-2: 오늘의 부탁 보고하기 (QuestNpcMessage). 목표·건네줄 아이템은 DB 가 다시 확인한다 */
  DAILY_CLAIM: 'dailyClaim',
  /**
   * 업데이트 6-1A: 포근이에게서 반려동물 사기 (PetBuyMessage). 요청 id·종류만 읽는다 — 가격·잔액은 DB 상품표로.
   * 결과는 보낸 사람에게만 SHOP_RESULT (type 'pet'), 바뀐 목록은 그 사람의 모든 창에 MY_PETS.
   */
  PET_BUY: 'petBuy',
  /** 업데이트 6-1A: 데리고 다닐 반려동물 고르기 (SetActivePetMessage, null = 모두 쉬기). 가진 것만 고를 수 있다 (DB 확인) */
  SET_ACTIVE_PET: 'setActivePet',
  /**
   * 업데이트 6-1C: 반려동물 쓰다듬기 (PetInteractMessage). 대상 주인의 sessionId 만 읽는다.
   * 서버가 공간·거리·쿨다운을 확인하고 반응을 골라 같은 공간 사람들에게 PET_REACTION 으로.
   */
  PET_INTERACT: 'petInteract',
  /**
   * 업데이트 8-3B: 기본 공격 ({} — 내용은 읽지 않는다). 모험의 숲 안에서만.
   * 대상·데미지는 서버가 자기가 아는 내 위치·방향과 몬스터 위치로 정한다.
   */
  ATTACK: 'attack',
  /** 업데이트 8-3B: 기술 쓰기 (SkillMessage). 지금은 회오리 베기('whirl') 하나. MP·쿨다운은 서버가 확인 */
  SKILL: 'skill',
  /** 업데이트 8-3C: 뚝딱의 대장간 열기 ({}). 서버가 거리·공간을 확인하고 SMITH_STATE 로 답한다 */
  SMITH_OPEN: 'smithOpen',
  /**
   * 업데이트 8-3C: 칼·갑옷 만들기·업그레이드 (SmithCraftMessage). 재료·등급은 서버·DB 가 확인 (클라가 보낸 값은 의도만).
   * 결과는 보낸 사람에게만 SMITH_RESULT, 바뀐 가방은 PLAYER_DATA, 등급은 PlayerState.weaponTier/armorTier.
   */
  SMITH_CRAFT: 'smithCraft',
  /**
   * 업데이트 23-D: 다이아 칼 강화 (SwordEnhanceMessage — 요청 id 만 읽는다).
   * 지금 수치·비용·확률·성공 여부는 서버가 정하고 굴린다. 결과는 보낸 사람에게만 ENHANCE_RESULT,
   * 바뀐 가방은 PLAYER_DATA, 수치는 PlayerState.weaponPlus. +10 이 되면 마을 모두에게 SOCIAL 'magicsword'.
   */
  SWORD_ENHANCE: 'swordEnhance',
  /**
   * 업데이트 25-B: 구리·철 도구·장식물 만들기 (SmithMakeMessage — 요청 id·물건 id 만 읽는다).
   * 재료 확인·차감·도구 기록은 DB(lf_smith_make)가 한 트랜잭션으로. 결과는 보낸 사람에게만 SMITH_MAKE_RESULT,
   * 바뀐 가방·장식물은 PLAYER_DATA, 가진 도구는 PlayerState.tools.
   */
  SMITH_MAKE: 'smithMake',
  /**
   * 업데이트 8-4: 복숭아·레몬 먹기 (UseItemMessage). 모험의 숲 안에서만.
   * 회복량·쿨다운·가득 찼는지는 서버가 확인하고, 1개 차감은 DB(lf_use_consumable)가 요청 id 로 한 번만.
   * 결과는 보낸 사람에게만 USE_ITEM_RESULT, 바뀐 가방은 PLAYER_DATA, HP·MP 는 PlayerState.
   */
  USE_ITEM: 'useItem',
  /**
   * 업데이트 19-A: 내 반려동물에게 간식 주기 (PetFeedMessage). 요청 id·아이템 id 만 읽는다.
   * 좋아함·친밀도·하루 한도는 서버가 정하고, 1개 차감은 DB(lf_pet_feed)가 요청 id 로 한 번만.
   * 결과는 보낸 사람에게만 PET_CARE_RESULT, 바뀐 가방은 PLAYER_DATA, 친밀도는 MY_PETS, 반응은 같은 공간에 PET_REACTION.
   */
  PET_FEED: 'petFeed',
  /** 업데이트 26-B: 주민에게 선물 (VillagerGiftMessage). 같은 공간·가까이에서만, 주민마다 하루 1번 */
  VILLAGER_GIFT: 'villagerGift',
  /** 업데이트 19-A: 내 반려동물 이름 짓기 (PetRenameMessage, 빈 이름 = 지우기). 서버가 캐릭터 이름과 같은 규칙으로 다시 검사 */
  PET_RENAME: 'petRename',
  /**
   * 업데이트 19-B: 공놀이 (PetPlayMessage). 의도만 — 서버가 쿨다운을 확인하고 seed 를 정해 같은 공간에 PET_REACTION fetch 로 알린다.
   * 친밀도 +2 (하루 한도, 찬 뒤에도 놀 수는 있다).
   */
  PET_PLAY: 'petPlay',
  /**
   * 업데이트 19-B: 반려동물이 찾은 보물 줍기 (PetTreasureClaimMessage). 요청 id·보물 자리 id 만 읽는다.
   * 내 보물인지·만료·거리·하루 한도·보상은 서버와 DB(lf_pet_treasure)가 정한다 — 보상·좌표 필드는 보내도 읽지 않는다.
   */
  PET_TREASURE_CLAIM: 'petTreasureClaim',
  /**
   * 업데이트 20-A: 내 집 발코니 만들기 (HomeBalconyBuildMessage, 요청 id 만). 가격은 서버 상수(BALCONY_BUILD_COST)·DB 가 정한다.
   * 집 주인이 자기 집 안에 있을 때만.
   */
  HOME_BALCONY_BUILD: 'homeBalconyBuild',
  /** 업데이트 20-A: 발코니 밭에 심기 (HomePlotPlantMessage: 요청 id·칸·씨앗만 — 작물·시간은 서버가 정한다) */
  HOME_PLOT_PLANT: 'homePlotPlant',
  /** 업데이트 20-A: 발코니 밭 물 주기 (HomePlotMessage) */
  HOME_PLOT_WATER: 'homePlotWater',
  /** 업데이트 20-A: 발코니 밭 거두기 (HomePlotMessage — 보상은 서버가 정한다) */
  HOME_PLOT_HARVEST: 'homePlotHarvest',
  /** 업데이트 20-B: 발코니 밭 칸에 비료 주기 (HomePlotMessage — 가방의 비료 1개를 쓰고 남은 시간이 절반으로. 효과는 서버·DB 가 정한다) */
  HOME_PLOT_FERTILIZE: 'homePlotFertilize',
  /** 업데이트 21-A: 발코니 울타리 색 / 가구 놓기·치우기 / 밭 늘리기 / 친구 물 주기 허용 / 손님이 대신 물 주기 */
  HOME_BALCONY_FENCE: 'homeBalconyFence',
  HOME_BALCONY_ITEM: 'homeBalconyItem',
  HOME_BALCONY_EXPAND: 'homeBalconyExpand',
  HOME_HELP_SET: 'homeHelpSet',
  HOME_PLOT_HELP_WATER: 'homePlotHelpWater',
  /**
   * 업데이트 20-B: 포근이에게서 도토리로 실용품 사기 (GoodsBuyMessage). 상품 id·수량·요청 id 만 읽는다 — 가격·합계·한도는 보내도 읽지 않는다.
   * 결과는 보낸 사람에게만 SHOP_RESULT (type 'goods').
   */
  GOODS_BUY: 'goodsBuy',
  /** 업데이트 20-C: 숨바꼭질 숲에 들어가기 (내용 없음 — 마을의 정자 앞이나 두리 가까이에서만. 위치는 서버가 본다) */
  HIDE_ENTER: 'hideEnter',
  /** 업데이트 20-C: 숨바꼭질 숲에서 마을로 나가기 (내용 없음 — 숲 출구 앞에서만) */
  HIDE_LEAVE: 'hideLeave',
  /** 업데이트 20-C: 대기 정자에서 판 시작 (HideStartMessage: solo 만 — 술래·숨는 자리는 서버가 정한다) */
  HIDE_START: 'hideStart',
  /** 업데이트 20-C: 술래 해 보고 싶어요 / 취소 (내용 없음, 누를 때마다 바뀜) */
  HIDE_VOLUNTEER: 'hideVolunteer',
  /** 업데이트 20-C: 숨는 자리에 숨기 (HideSpotMessage: 자리 id 만 — 좌표·시간은 읽지 않는다) */
  HIDE_HIDE: 'hideHide',
  /** 업데이트 20-C: 숨어 있다가 스스로 나오기 (내용 없음) */
  HIDE_UNHIDE: 'hideUnhide',
  /** 업데이트 20-C: 술래가 숨는 자리를 찾아보기 (HideSpotMessage) */
  HIDE_SEARCH: 'hideSearch',
  /** 업데이트 21-B: 마을 이벤트 단계 보상 받기 (EventClaimMessage: 단계 번호만 — 이벤트·점수·보상은 서버가 정한다) */
  EVENT_CLAIM: 'eventClaim',
  /** 업데이트 21-C: 내 집에서 둘이 노는 놀이 신청 (VisitGameInviteMessage: 놀이 종류만) */
  VISIT_GAME_INVITE: 'visitGameInvite',
  /** 업데이트 21-C: 받은 놀이 신청 수락 (내용 없음) */
  VISIT_GAME_ACCEPT: 'visitGameAccept',
  /** 업데이트 21-C: 받은 놀이 신청 거절 (내용 없음) */
  VISIT_GAME_DECLINE: 'visitGameDecline',
  /** 업데이트 21-C: 가위바위보 고르기 (VisitGamePickMessage: 가위·바위·보 중 하나 — 결과는 서버가 정한다) */
  VISIT_GAME_PICK: 'visitGamePick',
  /** 업데이트 21-C: 주사위 굴리기 의도 (내용 없음 — 눈은 서버가 굴린다) */
  VISIT_GAME_ROLL: 'visitGameRoll',
  /** 업데이트 21-C: 놀이 그만두기·신청 취소 (내용 없음) */
  VISIT_GAME_LEAVE: 'visitGameLeave',
  /**
   * 업데이트 8-4: 포근이 잡화점에서 은색 동전으로 사기 (CoinShopBuyMessage). 아이템 id·수량·요청 id 만 읽는다.
   * 가격은 서버·DB 의 잡화 상품표로. 결과는 보낸 사람에게만 SHOP_RESULT (type 'coin').
   */
  COIN_SHOP_BUY: 'coinShopBuy',
  /**
   * 업데이트 10: 모닥불 부엌에서 요리하기 (CookMessage). 요리법 id·요청 id 만 읽는다.
   * 서버가 마을·솥과의 거리·앉기/낚시를 확인하고 요리 동작(1.8초)을 기다린 뒤, 재료 차감·요리 지급은 DB(lf_cook)가 요청 id 로 한 번만.
   * 결과는 보낸 사람에게만 COOK_RESULT, 바뀐 가방은 PLAYER_DATA.
   */
  COOK: 'cook',
  /** 업데이트 10: 도감 보상 받기 (CollectionClaimMessage). 조건·중복은 DB 가 도감으로 확인. 결과 COLLECTION_RESULT */
  COLLECTION_CLAIM: 'collectionClaim',
  /** 업데이트 10: 이름표에 달 칭호 고르기 (SetTitleMessage, null = 떼기). 받은 칭호만 (DB 확인). 결과 COLLECTION_RESULT */
  SET_TITLE: 'setTitle',
  /**
   * 업데이트 18: 가까이 있는 친구에게 선물하기 (SendGiftMessage). 받는 사람은 연결 id 로만 — 사용자 id 는 서버가 정한다.
   * 거리·공간·아이템·개수는 서버가, 가방에서 빼고 넣기·하루 횟수는 DB(lf_send_gift)가 요청 id 로 한 번만.
   * 결과는 보낸 사람에게 GIFT_RESULT, 받은 사람에게 GIFT_RECEIVED, 둘의 바뀐 가방은 PLAYER_DATA.
   */
  SEND_GIFT: 'sendGift',
  /** 업데이트 18: 마을 게시판 다시 받기 ({}). 서버가 BOARD_STATE 로 답한다 (입장할 때도 한 번 온다) */
  BOARD_OPEN: 'boardOpen',
  /** 업데이트 18: 게시판에 쪽지 붙이기 (BoardPostMessage). 글은 서버가 다듬고, 하루 개수는 DB 가 센다 */
  BOARD_POST: 'boardPost',
  /** 업데이트 18: 쪽지 떼기 (BoardPostIdMessage). 붙인 사람이나 마을 관리자만 (DB 확인) */
  BOARD_DELETE: 'boardDelete',
  /** 업데이트 18: 쪽지에 하트 누르기·거두기 (BoardPostIdMessage) */
  BOARD_HEART: 'boardHeart',
  /**
   * 업데이트 22-A: 포근이 상점에서 옷 사기 (OutfitBuyMessage). 요청 id·옷 id 만 읽는다 — 가격·잔액은 DB 가격표(outfit_prices)로.
   * 결과는 보낸 사람에게만 OUTFIT_RESULT, 바뀐 잔액은 PLAYER_DATA, 가진 옷은 그 사람의 모든 창에 OUTFIT_STATE.
   */
  OUTFIT_BUY: 'outfitBuy',
  /**
   * 업데이트 22-A: 옷 입기·벗기 (OutfitWearMessage, 칸마다 옷 id 또는 '' = 벗기). 가진 옷(무료 포함)·칸이 맞는지는 DB 가 확인.
   * 성공하면 PlayerState.hat/top/acc 가 바뀌어 모두에게 보이고, 내 창들에 OUTFIT_STATE.
   */
  OUTFIT_WEAR: 'outfitWear',
  /**
   * 업데이트 22-C: 마을 곤충 잡기 (의도만: 곤충 id). 거리·아직 있는지·어떤 곤충인지는 서버가 서버 위치·서버 시각으로 확인한다.
   * 1초 동작 뒤 먼저 끝낸 한 사람만 받고, 결과는 보낸 사람에게만 ACTIVITY_RESULT(kind 'bug').
   */
  BUG_CATCH: 'bugCatch',
} as const;

/** C→S 곤충 잡기 (업데이트 22-C) */
export interface BugCatchMessage {
  bugId: string;
}

/** C→S 요리하기 (의도만 — 재료·결과는 서버·DB 가 정한다) */
export interface CookMessage {
  /** 같은 요청을 두 번 보내도 한 번만 만들게 하는 요청 id (UUID) */
  requestId: string;
  recipeId: string;
}

/** C→S 도감 보상 받기 */
export interface CollectionClaimMessage {
  rewardId: string;
}

/** C→S 칭호 고르기 */
export interface SetTitleMessage {
  titleId: string | null;
}

/** C→S 먹기 (의도만 — 회복량은 서버가 정한다) */
export interface UseItemMessage {
  /** 같은 요청을 두 번 보내도 한 번만 먹게 하는 요청 id (UUID) */
  requestId: string;
  itemId: string;
}

/** C→S 반려동물에게 간식 주기 (의도만 — 친밀도·좋아함은 서버가 정한다) */
export interface PetFeedMessage {
  /** 같은 요청을 두 번 보내도 간식이 한 번만 줄게 하는 요청 id (UUID) */
  requestId: string;
  itemId: string;
}

/** C→S 반려동물 이름 짓기 ('' 이면 이름 지우기) */
export interface PetRenameMessage {
  kind: PetKind;
  name: string;
}

/** C→S 공놀이 (의도만) */
export interface PetPlayMessage {
  requestId: string;
}

/** C→S 보물 줍기 (보상·좌표는 서버가 정한다) */
export interface PetTreasureClaimMessage {
  requestId: string;
  spotId: string;
}

/** S→C 간식 주기·이름 짓기 결과 */
export interface PetCareResultEvent {
  ok: boolean;
  /** feed 간식 · rename 이름 · touch 쓰다듬기로 친밀도 단계가 오름 (알림만) */
  action: 'feed' | 'rename' | 'touch' | 'play' | 'treasure';
  message: string;
  /** 친밀도 단계가 올랐으면 새 단계 */
  levelUp?: number;
  /** 같은 요청 id 를 이미 처리했다 (이번에는 간식이 줄지 않았다) */
  duplicate?: boolean;
}

/** C→S 숨바꼭질 시작 (업데이트 20-C). solo = 혼자 놀기(두리가 술래) */
export interface HideStartMessage {
  solo?: boolean;
}

/** C→S 숨는 자리에 숨기·찾기 (업데이트 20-C). 자리 id 만 */
/** 서버가 내 자리를 옮겼다 (그 사람에게만) */
export interface HidePoseEvent {
  x: number;
  z: number;
  rotY: number;
  lastInputSeq: number;
}

export interface HideSpotMessage {
  spotId: string;
}

/** C→S 도토리 실용품 사기 (업데이트 20-B) */
export interface GoodsBuyMessage {
  requestId: string;
  itemId: string;
  quantity: number;
}

/** C→S 잡화 사기 */
export interface CoinShopBuyMessage {
  requestId: string;
  itemId: string;
  quantity: number;
}

/** C→S 기술 쓰기 (의도만) */
export interface SkillMessage {
  skillId: SkillId;
}

/** C→S 반려동물 쓰다듬기 (반응 종류는 보내도 읽지 않는다) */
export interface PetInteractMessage {
  targetSessionId: string;
}

/** C→S 반려동물 사기 */
export interface PetBuyMessage {
  /** 같은 구매를 두 번 보내도 한 번만 처리되게 하는 요청 id (UUID) */
  requestId: string;
  kind: PetKind;
}

/** C→S 데리고 다닐 반려동물 */
export interface SetActivePetMessage {
  kind: PetKind | null;
}

/** C→S 퀘스트 수락·보상 받기: 누구에게 말했는지만 (questId·progress·reward·userId 는 보내도 읽지 않는다) */
export interface QuestNpcMessage {
  villagerId: string;
}

/** C→S 상점 거래 */
export interface ShopTradeMessage {
  /** 같은 거래를 두 번 보내도 한 번만 처리되게 하는 요청 id (UUID, 클라가 거래 버튼을 누를 때 한 번 만든다) */
  requestId: string;
  type: ShopTradeType;
  /** 판매: 아이템 id (wildflower 등), 구매: 가구 종류 (bed 등) */
  productId: string;
  quantity: number;
}

/** C→S 손님 내보내기 */
export interface KickHomeVisitorMessage {
  visitorId: string;
}

/** C→S 초대 보내기. targetSessionId = 같은 방에서 고른 사람의 연결 id (서버가 실제 연결·인증 정보로 다시 확인한다) */
export interface InviteToHomeMessage {
  targetSessionId: string;
}

/** C→S 초대 수락·거절·취소 */
export interface HomeInviteIdMessage {
  inviteId: string;
}

/**
 * 초대·방문 정책 (한곳에 모아 둔다 — 서버가 이 값만 쓴다).
 * 손님 슬롯(maxGuests) = 지금 방문 중인 손님 수 + 활성 초대(대기 + 수락) 수. 집 주인은 세지 않는다.
 * 초대가 입장으로 쓰이면 초대 하나가 손님 하나로 바뀌므로 합계는 그대로다.
 */
export const HOME_INVITE_POLICY = {
  /** 초대가 유효한 시간 (만든 때부터, 수락해도 늘어나지 않는다) */
  ttlMs: 60_000,
  /** 한 집의 손님 슬롯: 방문 중인 손님 + 활성 초대(대기 + 수락)의 합이 이 값을 넘지 않는다 */
  maxGuests: 4,
  /** 같은 주인의 초대 사이 최소 간격 */
  sendCooldownMs: 1_500,
  /** 같은 주인이 같은 사람에게 다시 초대하기까지의 간격 (거절·취소·만료 뒤 바로 다시 보내는 도배 방지) */
  repeatCooldownMs: 10_000,
} as const;
export type HomeInvitePolicy = { -readonly [K in keyof typeof HOME_INVITE_POLICY]: number };

/** accept = 4-7단계부터 "수락하고 바로 그 집에 들어가기" */
export type HomeInviteAction = 'invite' | 'accept' | 'decline' | 'cancel';
/** pending: 아직 답하지 않음 / accepted: 수락했지만 아직 들어오지 않음 */
export type HomeInviteActiveStatus = 'pending' | 'accepted';
/** 끝난 초대: 거절(declined) · 수락 철회(withdrawn) · 주인 취소 또는 상대가 떠남(cancelled) · 시간 초과(expired) */
export type HomeInviteEndStatus = 'declined' | 'withdrawn' | 'cancelled' | 'expired';
export type HomeInviteStatus = HomeInviteActiveStatus | HomeInviteEndStatus;

/** 초대 실패 이유 */
export type HomeInviteCode =
  /** 인증된 사용자가 아니거나 내 캐릭터와 맞지 않음 */
  | 'not_logged_in'
  /** 내 집 안에서만 초대할 수 있음 */
  | 'not_in_own_home'
  /** 그 연결이 이 방에 없음 (다른 방·끊긴 연결·없는 id) */
  | 'target_not_found'
  | 'self_invite'
  /** 대상이 마을에 있지 않음 (집 안) */
  | 'target_not_in_village'
  /** 대상이 잠깐 연결이 끊긴 상태 */
  | 'target_unavailable'
  /** 그 사람에게 이미 활성 초대가 있음 (누가 보냈든 한 사람에게 하나) */
  | 'already_invited'
  | 'cooldown'
  /** 주인의 활성 초대 슬롯이 가득 참 */
  | 'invite_limit'
  | 'invite_not_found'
  | 'invite_expired'
  /** 내가 받은 초대가 아님 */
  | 'not_invitee'
  /** 초대한 사람이 더 이상 집 안에 없음 */
  | 'owner_not_home'
  /** 초대한 사람이 잠깐 연결이 끊겨 재접속을 기다리는 중 */
  | 'owner_reconnecting'
  /** 내가 보낸 초대가 아님 */
  | 'not_inviter'
  /** 이미 수락했거나 이미 끝난 초대 */
  | 'already_handled'
  | 'invalid_message'
  // 4-7단계: 실제 입장·내보내기
  /** 손님 슬롯(방문 중 + 다른 활성 초대)이 가득 참 */
  | 'house_full'
  /** 대상이 점프·앉기·낚시 등 다른 일을 하는 중이거나 공간을 옮기는 중 */
  | 'target_busy'
  /** 집 안에 들어설 빈자리가 없음 (잠시 뒤 다시) */
  | 'spawn_blocked'
  /** 그 손님이 내 집에 없음 (이미 나갔거나 다른 집의 손님) */
  | 'visitor_not_found';

/** S→C 새 초대 알림 — 초대 대상 한 사람에게만. 집 id·주인 id·좌표·배치는 넣지 않는다 */
export interface HomeInviteEvent {
  inviteId: string;
  fromName: string;
  /** 서버 시각(ms) */
  expiresAt: number;
}

/** S→C 내가 보낸 요청(초대·수락·거절·취소)의 결과 — 보낸 사람에게만 */
export type HomeInviteResultEvent =
  | { ok: true; action: HomeInviteAction; inviteId: string; status: HomeInviteStatus; expiresAt: number; targetName?: string }
  | { ok: false; action: HomeInviteAction; code: HomeInviteCode; reason: string; inviteId?: string };

/**
 * S→C 재접속한 집 주인에게 (4-9단계): 서버가 아직 들고 있는, 이 연결이 보낸 대기 중 초대만.
 * 끝난 초대·다른 사람의 초대·받은 초대는 넣지 않는다. 목록이 비어 있으면 "남은 초대 없음".
 */
export interface HomeInvitesSyncEvent {
  sent: { inviteId: string; targetName: string; targetSessionId: string; expiresAt: number }[];
}

/**
 * S→C 방문 시작 (4-7단계) — 그 손님 한 사람에게만. 그리는 데 필요한 것만:
 * 공간 id(손님의 PlayerState.space 와 같은 값), 집 주인 이름, 집 모양, 가구 배치(앉기·눕기에 쓰는 가구 id 포함).
 * 주인 userId·revision·보관함·MY_HOME 은 넣지 않는다. 가구 id 를 안다고 꾸밀 수 있는 것은 아니다 (서버가 소유자를 확인).
 */
export interface VisitHomeEvent {
  space: string;
  ownerName: string;
  template: string;
  furniture: HomeFurniture[];
  /** 업데이트 20-A: 이 집 발코니가 열려 있는지 */
  balconyBuilt?: boolean;
}

/** C→S 발코니 만들기 */
export interface HomeBalconyBuildMessage {
  requestId: string;
}

/** C→S 발코니 밭 물 주기·거두기 (칸 id 만) */
export interface HomePlotMessage {
  requestId: string;
  plotId: string;
}

/** C→S 발코니 밭 심기 (씨앗 id 만 — 작물은 서버가 표에서 정한다) */
export interface HomePlotPlantMessage extends HomePlotMessage {
  seedId: string;
}

/** S→C 발코니 밭 상태 (그 집 안 사람에게만) */
export interface HomeFarmEvent {
  space: string;
  balconyBuilt: boolean;
  /** 업데이트 21-A: 열려 있는 밭 칸 수 (6·8·10), 울타리 색 id, 놓인 가구, 친구 물 주기 허용 여부 */
  plotCount: number;
  fence: string;
  items: { slot: number; kind: string }[];
  help: boolean;
  /** 이 사람이 오늘 이 집에서 도와줄 수 있는 남은 횟수 (손님에게만 의미, 주인에게는 0) */
  helpLeft?: number;
  plots: { plotId: string; seedId: string; cropId: string; waterCount: number; wateredAt: number; fertilized?: boolean; inSeason?: boolean }[];
  /** 서버 시각 (ms) — 클라 시계와의 차이 보정용 */
  serverNow: number;
}

/** S→C 방문 중 주인이 가구를 바꿨을 때 새 배치 — 그 집의 손님에게만 (보관함·revision 없음) */
export interface HomeLayoutUpdateEvent {
  space: string;
  template: string;
  furniture: HomeFurniture[];
  /** 업데이트 20-A */
  balconyBuilt?: boolean;
}

/** 방문이 끝난 이유: 직접 나감 / 주인이 내보냄 / 주인이 집에서 나가거나 떠남 */
export type HomeVisitEndReason = 'left' | 'kicked' | 'owner_left';

/** S→C 방문 끝 — 그 손님에게만 */
export interface HomeVisitEndedEvent {
  space: string;
  reason: HomeVisitEndReason;
  message: string;
}

/** S→C 지금 내 집의 손님 목록 — 집 주인에게만. visitorId 는 방문마다 새로 만든 무작위 값 (사용자 id 아님) */
export interface HomeVisitorsEvent {
  visitors: { visitorId: string; name: string }[];
}

/** S→C 손님 내보내기 결과 — 요청한 주인에게만 */
export type HomeVisitResultEvent =
  | { ok: true; action: 'kick'; visitorId: string }
  | { ok: false; action: 'kick'; code: HomeInviteCode; reason: string };

/** S→C 상대 쪽에서 생긴 상태 변화 (수락·거절·철회·취소·만료) — 그 초대의 주인·대상에게만 */
export interface HomeInviteUpdateEvent {
  inviteId: string;
  status: Exclude<HomeInviteStatus, 'pending'>;
  message: string;
}

/** C→S 가구 놓기. revision = 클라가 알고 있는 배치 버전. 회전은 90° 단계 0~3 */
export interface PlaceHomeFurnitureMessage {
  kind: string;
  x: number;
  z: number;
  rotStep: number;
  revision: number;
}

/** C→S 가구 옮기기·돌리기 (furnitureId = DB 가 만든 가구 id) */
export interface MoveHomeFurnitureMessage {
  furnitureId: string;
  x: number;
  z: number;
  rotStep: number;
  revision: number;
}

/** C→S 가구를 보관함에 넣기 */
export interface RemoveHomeFurnitureMessage {
  furnitureId: string;
  revision: number;
}

export type HomeEditAction = 'place' | 'move' | 'remove';

/**
 * S→C 꾸미기 결과 (보낸 사람에게만).
 * 성공: furnitureId (놓기면 DB 가 새로 만든 id) + 새 revision. 새 배치는 같은 때 MY_HOME 으로 따로 온다.
 * 실패: code (HomeEditCode) + 보여 줄 문장 + 서버가 아는 지금 revision (conflict 면 최신 배치를 MY_HOME 으로 다시 보낸다).
 */
export type HomeEditResultEvent =
  | { ok: true; action: HomeEditAction; furnitureId: string; revision: number }
  | { ok: false; action: HomeEditAction; code: HomeEditCode; reason: string; revision: number | null };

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
  /** 업데이트 26-B: 주민 친밀도 (FriendshipStateEvent) · 선물 결과 (VillagerGiftResultEvent) — 나에게만 */
  FRIENDSHIP_STATE: 'friendshipState',
  VILLAGER_GIFT_RESULT: 'villagerGiftResult',
  /** 입질 (FishBiteEvent) */
  FISH_BITE: 'fishBite',
  /** 낚시·채집·텃밭 결과 (ActivityResultEvent) */
  ACTIVITY_RESULT: 'activityResult',
  /** 입장할 때 서버 시각 (GatherStateEvent) */
  GATHER_STATE: 'gatherState',
  /** 집 입장·퇴장 결과 (SpaceResultEvent) */
  SPACE_RESULT: 'spaceResult',
  /** 내 개인 집 정보 (MyHomeEvent) — 요청한 소유자 본인에게만 */
  MY_HOME: 'myHome',
  /** 내 집 꾸미기 결과 (HomeEditResultEvent) — 보낸 사람에게만 */
  HOME_EDIT_RESULT: 'homeEditResult',
  /** 4-6단계: 받은 초대 (HomeInviteEvent) — 초대 대상에게만 */
  HOME_INVITE: 'homeInvite',
  /** 4-6단계: 초대 요청 결과 (HomeInviteResultEvent) — 요청한 사람에게만 */
  HOME_INVITE_RESULT: 'homeInviteResult',
  /** 4-6단계: 초대 상태 변화 (HomeInviteUpdateEvent) — 그 초대의 주인·대상에게만 */
  HOME_INVITE_UPDATE: 'homeInviteUpdate',
  /** 4-7단계: 방문 시작 (VisitHomeEvent) — 손님에게만 */
  VISIT_HOME: 'visitHome',
  /** 4-7단계: 방문 중 집 배치가 바뀜 (HomeLayoutUpdateEvent) — 그 집 손님에게만 */
  HOME_LAYOUT_UPDATE: 'homeLayoutUpdate',
  /** 업데이트 20-A: 이 집 발코니 밭 상태 (HomeFarmEvent) — 그 집 안에 있는 사람에게만 (주인·손님). 들어올 때와 칸이 바뀔 때 */
  HOME_FARM: 'homeFarm',
  /** 4-7단계: 방문 끝 (HomeVisitEndedEvent) — 그 손님에게만 */
  HOME_VISIT_ENDED: 'homeVisitEnded',
  /** 4-7단계: 내 집 손님 목록 (HomeVisitorsEvent) — 집 주인에게만 */
  HOME_VISITORS: 'homeVisitors',
  /** 4-7단계: 손님 내보내기 결과 (HomeVisitResultEvent) — 요청한 주인에게만 */
  HOME_VISIT_RESULT: 'homeVisitResult',
  /** 4-9단계: 재접속한 주인에게 아직 대기 중인 보낸 초대 (HomeInvitesSyncEvent) — 그 주인 한 사람에게만 */
  HOME_INVITES_SYNC: 'homeInvitesSync',
  /** Stage 5-3: 상점 열기 결과 (ShopStateEvent) — 연 사람에게만 */
  SHOP_STATE: 'shopState',
  /** Stage 5-3: 거래 결과 (ShopResultEvent) — 거래한 사람에게만 */
  SHOP_RESULT: 'shopResult',
  /** Stage 5-4: 내 퀘스트 상태 (QuestStateEvent) — 그 사람에게만. 입장할 때·진행도가 바뀔 때 */
  QUEST_STATE: 'questState',
  /** Stage 5-4: 퀘스트 수락·보상 결과 (QuestResultEvent) — 요청한 사람에게만 */
  QUEST_RESULT: 'questResult',
  /** 업데이트 8-2: 오늘의 부탁 게시판과 내 진행 (DailyStateEvent) — 나에게만. 입장·사건·받기·보고 뒤, 날짜가 바뀔 때 */
  DAILY_STATE: 'dailyState',
  /** 업데이트 8-2: 오늘의 부탁 받기·보고 결과 (DailyResultEvent) — 요청한 사람에게만 */
  DAILY_RESULT: 'dailyResult',
  /** 업데이트 6-1A: 내 반려동물 목록·데리고 다니는 반려동물 (MyPetsEvent) — 나에게만. 입장할 때·사거나 바꿀 때 */
  MY_PETS: 'myPets',
  /** 업데이트 6-1A: 데리고 다닐 반려동물 고르기 실패 (PetResultEvent) — 요청한 사람에게만 */
  PET_RESULT: 'petResult',
  /** 업데이트 6-1C: 반려동물 반응 (PetReactionEvent) — 그 반려동물과 같은 공간에 있는 사람들에게 */
  PET_REACTION: 'petReaction',
  /** 업데이트 8-3B: 누군가 공격·기술을 썼다 (CombatHitEvent) — 같은 공간(모험의 숲) 사람들에게. 빗나가도 온다 (휘두르는 모습) */
  COMBAT_HIT: 'combatHit',
  /** 업데이트 8-3B: 몬스터가 누군가를 때렸다 (PlayerHurtEvent) — 같은 공간 사람들에게 */
  PLAYER_HURT: 'playerHurt',
  /** 업데이트 8-3B: 몬스터를 잡아 받은 보상 (MonsterRewardEvent) — 받은 사람에게만. 바뀐 가방은 PLAYER_DATA 로 */
  MONSTER_REWARD: 'monsterReward',
  /** 업데이트 8-3B: 내가 기절했다/깨어났다 (FaintEvent) — 나에게만 */
  FAINT: 'faint',
  /** 업데이트 8-3C: 대장간 열기 결과 (SmithStateEvent) — 연 사람에게만 */
  SMITH_STATE: 'smithState',
  /** 업데이트 8-3C: 만들기 결과 (SmithResultEvent) — 보낸 사람에게만 */
  SMITH_RESULT: 'smithResult',
  /** 업데이트 23-D: 칼 강화 결과 (EnhanceResultEvent) — 보낸 사람에게만 */
  ENHANCE_RESULT: 'enhanceResult',
  /** 업데이트 25-B: 도구·장식물 만들기 결과 (SmithMakeResultEvent) — 보낸 사람에게만 */
  SMITH_MAKE_RESULT: 'smithMakeResult',
  /** 업데이트 8-4: 먹기 결과 (UseItemResultEvent) — 보낸 사람에게만 */
  USE_ITEM_RESULT: 'useItemResult',
  /** 업데이트 19-A: 간식 주기·이름 짓기 결과 (PetCareResultEvent) — 요청한 사람에게만 */
  PET_CARE_RESULT: 'petCareResult',
  /** 업데이트 19-B: 내 반려동물이 보물을 찾았다 (PetTreasureEvent) — 주인에게만. 60초 안에 가서 주우면 된다 */
  PET_TREASURE: 'petTreasure',
  /** 업데이트 10: 요리 결과 (CookResultEvent) — 보낸 사람에게만 */
  COOK_RESULT: 'cookResult',
  /** 업데이트 10: 받은 도감 보상·지금 칭호 (CollectionStateEvent) — 나에게만. 입장할 때·받거나 바꿀 때 */
  COLLECTION_STATE: 'collectionState',
  /** 업데이트 10: 도감 보상 받기·칭호 고르기 결과 (CollectionResultEvent) — 요청한 사람에게만 */
  COLLECTION_RESULT: 'collectionResult',
  /** 업데이트 17: 보스가 땅 쿵을 준비한다 (BossSlamEvent) — 모험의 숲 안 모두에게. 빨간 원을 그린다 */
  BOSS_SLAM: 'bossSlam',
  /** 업데이트 17: 보스 안내 한 줄 (BossNoticeEvent) — 받은 사람에게만 (보상을 오늘 이미 받음 등) */
  BOSS_NOTICE: 'bossNotice',
  /** 업데이트 18: 선물 보내기 결과 (GiftResultEvent) — 보낸 사람에게만 */
  GIFT_RESULT: 'giftResult',
  /** 업데이트 18: 선물을 받았다 (GiftReceivedEvent) — 받은 사람에게만 (그 사람의 모든 창) */
  GIFT_RECEIVED: 'giftReceived',
  /** 업데이트 20-C: 숨바꼭질 판 상태 (HideStateEvent) — 숲 안 사람 각자에게, 역할에 맞는 정보만 (숨은 사람의 자리·위치는 없다) */
  HIDE_STATE: 'hideState',
  /** 업데이트 20-C: 판 결과 (HideResultEvent) — 숲 안 사람 각자에게 (내 보상 포함) */
  HIDE_RESULT: 'hideResult',
  /** 업데이트 20-C: 술래가 누군가를 찾았다 (HideFoundEvent) — 숲 안 모두에게 */
  HIDE_FOUND: 'hideFound',
  /** 업데이트 20-C: 찾았는데 없었다 (HideMissEvent) — 술래에게만, 어느 자리든 같은 글 */
  HIDE_MISS: 'hideMiss',
  /** 업데이트 20-C: 두리 술래의 위치 (HideDuriEvent) — 숲 안 모두에게 (술래라 공개 정보) */
  HIDE_DURI: 'hideDuri',
  /** 같은 숲 안에서 내 자리가 서버 쪽에서 바뀜 (숨기·나오기·정자로 돌아오기) — 내 화면의 예측 이동을 새 자리로 맞춘다 */
  HIDE_POSE: 'hidePose',
  /** 업데이트 21-B: 지금 열린 마을 이벤트와 내 진행 (VillageEventEvent) — 입장할 때·점수가 오를 때·열리고 닫힐 때, 그 사람의 모든 창에 */
  VILLAGE_EVENT: 'villageEvent',
  /** 업데이트 21-B: 이벤트 단계 보상 받기 결과 (EventResultEvent) — 요청한 사람에게만 */
  EVENT_RESULT: 'eventResult',
  /** 업데이트 21-C: 방문 놀이 상태 (VisitGameEvent) — 놀이 중인 두 사람 각자에게, 자기 입장에 맞는 정보만 (공개 전 상대의 선택은 없다) */
  VISIT_GAME: 'visitGame',
  /** 업데이트 21-C: 놀이 보상 결과 (VisitGameRewardEvent) — 받은 사람에게만 */
  VISIT_GAME_REWARD: 'visitGameReward',
  /** 업데이트 18: 마을 게시판 쪽지 목록 (BoardStateEvent) — 입장할 때 나에게, 바뀌면 마을 모두에게 */
  BOARD_STATE: 'boardState',
  /** 업데이트 18: 게시판 쓰기 결과 (BoardResultEvent) — 요청한 사람에게만 */
  BOARD_RESULT: 'boardResult',
  /** 업데이트 22-A: 입은 옷·가진 옷 (OutfitStateEvent) — 나에게만 (입장할 때·사거나 입을 때, 그 사람의 모든 창) */
  OUTFIT_STATE: 'outfitState',
  /** 업데이트 22-A: 옷 사기·입기 결과 (OutfitResultEvent) — 요청한 사람에게만 */
  OUTFIT_RESULT: 'outfitResult',
} as const;

/** S→C 보스 땅 쿵 준비: (x, z) 둘레 radius 안이 windupMs 뒤 쿵! */
export interface BossSlamEvent {
  monsterId: string;
  x: number;
  z: number;
  radius: number;
  windupMs: number;
  /** 업데이트 23-C: 수정 비 — 원이 여러 개면 여기에 (있으면 x·z·radius 는 첫 원과 같다) */
  circles?: { x: number; z: number; radius: number }[];
}

/** S→C 보스 안내 */
export interface BossNoticeEvent {
  message: string;
}

/** S→C 요리 결과 (요리는 DB 가 가방에 넣은 뒤에만 ok) */
export type CookResultEvent =
  | { ok: true; requestId: string; recipeId: string; newEntries: string[]; message: string }
  | { ok: false; requestId: string; recipeId: string; code: string; message: string };

/** S→C 받은 도감 보상(= 가진 칭호)과 이름표에 단 칭호 */
export interface CollectionStateEvent {
  claimed: string[];
  activeTitle: string | null;
}

export type CollectionResultEvent =
  | { ok: true; action: 'claim' | 'title'; rewardId: string | null; newEntries: string[]; message: string }
  | { ok: false; action: 'claim' | 'title'; code: string; message: string };

/** S→C 먹기 결과. 회복량은 서버가 정한 값 (바뀐 HP·MP 는 PlayerState 로도 온다) */
export type UseItemResultEvent =
  | {
      ok: true;
      requestId: string;
      itemId: string;
      hp: number;
      mp: number;
      gainedHp: number;
      gainedMp: number;
      message: string;
      /** 업데이트 20-B: 숫돌처럼 한동안 힘이 세지는 아이템이면 남은 시간 (ms). 서버가 정한 값 */
      buffMs?: number;
    }
  | { ok: false; requestId: string; itemId: string; code: string; message: string };

/** S→C 공격 결과. damage·killed 는 서버가 정한 값 */
export interface CombatHitEvent {
  /** 공격한 사람의 연결 id */
  attacker: string;
  move: CombatMove;
  targets: { monsterId: string; damage: number; killed: boolean }[];
}

/** S→C 몬스터에게 맞음 */
export interface PlayerHurtEvent {
  sessionId: string;
  monsterId: string;
  damage: number;
  /** 맞은 뒤 남은 HP (0 = 기절) */
  hp: number;
}

/** S→C 몬스터 보상 (DB 가 지급한 뒤) */
export interface MonsterRewardEvent {
  monsterId: string;
  kind: MonsterKind;
  coins: number;
  /** 은색 동전 포함, 실제로 들어간 아이템 */
  items: { itemId: string; quantity: number }[];
  /** 도감에 처음 오른 아이템 */
  newEntries: string[];
  message: string;
  /** 업데이트 17: 보스 보상의 도토리 (보스일 때만) */
  acorns?: number;
}

/** S→C 기절 (phase 'faint': reviveAt 에 깨어남) / 깨어남 (phase 'revive': 분수 옆으로 옮겨졌다) */
export interface FaintEvent {
  phase: 'faint' | 'revive';
  /** 깨어날 서버 시각까지 남은 시간 (faint 일 때) */
  reviveInMs: number;
  message: string;
}

/** S→C 누군가 반려동물을 쓰다듬었다 (반응은 서버가 고른 것) */
export interface PetReactionEvent {
  /** 반려동물 주인의 연결 id */
  ownerSessionId: string;
  kind: PetKind;
  reaction: PetReaction;
  /** 쓰다듬은 사람 */
  bySessionId: string;
  byName: string;
  /** 업데이트 19-B: 공놀이(fetch) — 서버가 정한 숫자. 모든 화면이 같은 모습의 공놀이를 그린다 */
  seed?: number;
}

/** S→C 보물 자리 (주인에게만) */
export interface PetTreasureEvent {
  spotId: string;
  x: number;
  z: number;
  /** epoch ms */
  expiresAt: number;
}

/** S→C 내 반려동물 (DB 에서 읽은 값 그대로) */
export type MyPetsEvent = MyPets;

/** S→C 반려동물 고르기 결과 (성공이면 MY_PETS 도 함께 온다) */
export interface PetResultEvent {
  ok: boolean;
  message: string;
}

/** S→C 내 퀘스트 상태 (DB 에서 읽은 값 그대로) */
export interface QuestStateEvent {
  state: QuestState;
}

/** S→C 퀘스트 수락·보상 결과. 보상 도토리는 DB 가 지급한 값 (바뀐 잔액은 PLAYER_DATA 로) */
export type QuestResultEvent =
  | { ok: true; action: 'start' | 'claim'; questId: QuestId; reward?: number; message: string }
  | { ok: false; action: 'start' | 'claim'; code: string; message: string };

/** C→S 마을 이벤트 단계 보상 받기 */
export interface EventClaimMessage {
  stage: number;
}

/** 지금 열린 마을 이벤트와 내 진행 (나에게만) */
export interface VillageEventState {
  id: string;
  /** 이번 회차 키 */
  period: string;
  /** 끝나는 시각 (epoch ms, 서버 시계) */
  endsAt: number;
  /** 이번 회차에 모은 점수 */
  points: number;
  /** 오늘 올린 점수 (하루 한도 확인용 표시) */
  dayPoints: number;
  /** 지금까지 받은 단계 (0~3) */
  claimedStage: number;
}

/** S→C 지금 열린 이벤트 (없으면 null) */
export interface VillageEventEvent {
  event: VillageEventState | null;
  /** 서버 시계 (epoch ms) — 클라가 남은 시간을 서버 시계 기준으로 계산하는 데 쓴다 */
  serverNow: number;
}

/** S→C 이벤트 보상 받기 결과 */
export type EventResultEvent =
  | { ok: true; stage: number; acorns: number; decoration: string | null; duplicate: boolean; message: string }
  | { ok: false; stage: number; code: string; message: string };

/** C→S 놀이 신청 */
export interface VisitGameInviteMessage {
  kind: VisitGameKind;
}

/** C→S 가위바위보 고르기 */
export interface VisitGamePickMessage {
  pick: RpsPick;
}

/**
 * S→C 방문 놀이 화면 (받는 사람 입장의 정보만).
 * play 단계에는 "내가 골랐는지·상대가 골랐는지" 참/거짓만 있고 고른 값은 없다. 값은 둘 다 모였을 때 result 에서 같이 공개된다.
 */
export type VisitGameView =
  /** 신청: mine = 내가 신청한 쪽 (기다리는 중), 아니면 받은 쪽 ([좋아요/다음에]) */
  | { phase: 'invited'; kind: VisitGameKind; partnerName: string; mine: boolean; expiresAt: number }
  | { phase: 'play'; kind: VisitGameKind; partnerName: string; round: number; maxRounds: number; myDone: boolean; partnerDone: boolean; expiresAt: number }
  /** mine·theirs: 가위바위보는 'rock'|'paper'|'scissors', 주사위는 눈(1~6). final = 이 판이 끝났다 (false 면 비겨서 곧 다시) */
  | {
      phase: 'result';
      kind: VisitGameKind;
      partnerName: string;
      round: number;
      maxRounds: number;
      mine: string | number;
      theirs: string | number;
      outcome: VisitOutcome;
      final: boolean;
      /** final 일 때 보상이 없는 이유 (메모리에서 알 수 있는 것만). 없으면 보상을 시도한다 */
      noReward: 'cooldown' | 'daily_full' | null;
    }
  /** 놀이가 아무 일 없이 끝났다 (보상·벌칙 없음) */
  | { phase: 'ended'; reason: VisitGameEndReason; message: string };

export interface VisitGameEvent {
  view: VisitGameView;
  /** 서버 시계 (epoch ms) — 남은 시간 표시용 */
  serverNow: number;
}

/** S→C 놀이 보상 결과 (도토리가 바뀌면 PLAYER_DATA 가 함께 간다) */
export type VisitGameRewardEvent = { ok: true; acorns: number; message: string } | { ok: false; code: string; message: string };

/** S→C 오늘의 부탁 (게시판 4명 + 각자의 내 진행) */
export interface DailyStateEvent {
  state: DailyState;
}

/** S→C 오늘의 부탁 받기·보고 결과. 보상은 DB 가 지급한 값 (바뀐 가방·도토리는 PLAYER_DATA 로) */
export type DailyResultEvent =
  | { ok: true; action: 'start' | 'claim'; villagerId: string; templateId: DailyTemplateId; reward?: { currency: number; coins: number }; message: string }
  | { ok: false; action: 'start' | 'claim'; villagerId: string; code: string; message: string };

/** S→C 상점 열기 결과. 열 수 없으면 ok:false + 이유 */
export type ShopStateEvent =
  /** goodsBought: 오늘 산 실용품 개수 (상품 id → 개수. 하루 한도가 있는 것만, 업데이트 20-B) */
  | { ok: true; storage: HomeStorageItem[] | null; goodsBought?: Record<string, number> }
  | { ok: false; reason: string };

/**
 * S→C 거래 결과. 금액·수량은 모두 DB 가 계산한 값.
 * 성공하면 바뀐 가방·도토리는 PLAYER_DATA 로 함께 오고, 구매면 새 보관함(storage)이 여기 담긴다.
 * duplicate = 같은 요청 id 가 이미 처리되어 있었음 (두 번째로 바뀐 것은 없음).
 */
/** 거래 결과의 종류: 판매·가구 구매·반려동물 구매·잡화(은색 동전, 업데이트 8-4) 구매 */
export type ShopResultType = ShopTradeType | 'pet' | 'coin' | 'goods';

export type ShopResultEvent =
  | {
      ok: true;
      requestId: string;
      /** 'pet' = 반려동물 구매 (업데이트 6-1A, productId 는 pet_ 종류) */
      type: ShopResultType;
      productId: string;
      quantity: number;
      unitPrice: number;
      total: number;
      duplicate: boolean;
      message: string;
      storage?: HomeStorageItem[];
      /** 실용품(type 'goods')을 샀을 때: 오늘 이 상품을 산 총 개수 (하루 한도 표시용) */
      boughtToday?: number;
    }
  | { ok: false; requestId: string; code: string; message: string };

/** 채팅창에 쌓이는 한 줄 */
export interface SocialEvent {
  /** 서버가 매기는 일련번호 */
  id: number;
  /** gift: 업데이트 18 — 누가 누구에게 선물했는지 (쪽지 내용은 넣지 않는다). magicsword: 업데이트 23-D — 이 사람의 칼이 마검이 되었다 */
  kind: 'chat' | 'greet' | 'join' | 'leave' | 'gift' | 'magicsword';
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
  /** gift 로 건넨 것 */
  itemId?: string;
  quantity?: number;
  /** 서버 시각 (ms) */
  at: number;
}

export interface RejectedEvent {
  action: 'chat' | 'greet' | 'emote' | 'decoration' | 'talk' | 'fish' | 'gather' | 'garden' | 'jump' | 'house' | 'furniture' | 'shop' | 'quest' | 'wish' | 'pet' | 'attack' | 'board' | 'hide' | 'bug';
  reason: string;
  /** 다시 시도할 수 있을 때까지 남은 시간 */
  retryInMs?: number;
}

/** 마을 ID 형식 (DB 의 UUID) */
export const VILLAGE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 내 개인 집 (개인 집 시스템 2단계). 소유자 본인에게만 보낸다 — 방 상태(schema)에는 넣지 않는다 */
export interface MyHome {
  homeId: string;
  /** 처음 만들 때 쓴 템플릿 */
  template: string;
  templateVersion: number;
  name: string | null;
  /** 가구 배치 변경 버전 (배치를 바꿀 때마다 올라간다) */
  revision: number;
  /** 개인 집 가구 (공용 집 HOUSE_FURNITURE 와 무관) */
  furniture: HomeFurniture[];
  /** 업데이트 20-A: 발코니를 만들었는지 (옛 서버가 보낸 값에는 없을 수 있다 = false) */
  balconyBuilt?: boolean;
}

/**
 * storage: 내 가구 보관함 (4-3단계, 수량 1 이상인 종류만). 소유자에게만, 서버가 읽을 수 있었을 때만 들어 있다
 * (없으면 "모름" — 비어 있다는 뜻이 아니다).
 */
export type MyHomeEvent = { ok: true; created: boolean; home: MyHome; storage?: HomeStorageItem[] } | { ok: false; reason: string };

// ───────────── 업데이트 8-3C: 대장간 ─────────────

export interface SmithCraftMessage {
  /** 요청 id (uuid). 같은 id 는 DB 가 한 번만 처리한다 */
  requestId: string;
  slot: EquipmentSlot;
  /** 만들려는 등급 (지금 등급 + 1 이어야 함) */
  toTier: EquipmentTier;
}

/** 업데이트 23-D: 칼 강화 요청. 수치·결과·확률을 보내도 읽지 않는다 */
export interface SwordEnhanceMessage {
  /** 요청 id (uuid). 같은 id 는 DB 가 한 번만 처리한다 */
  requestId: string;
}

export type EnhanceResultEvent =
  | { ok: true; requestId: string; success: boolean; fromPlus: number; toPlus: number; equipment: Equipment; message: string; magicSword?: boolean }
  | { ok: false; requestId: string; code: string; message: string };

/** 업데이트 25-B: 구리·철 도구·장식물 만들기. 재료·가격을 보내도 읽지 않는다 */
export interface SmithMakeMessage {
  /** 요청 id (uuid). 같은 id 는 DB 가 한 번만 처리한다 */
  requestId: string;
  itemId: OreCraftId;
}

export type SmithMakeResultEvent =
  | { ok: true; requestId: string; itemId: OreCraftId; equipment: Equipment; message: string }
  | { ok: false; requestId: string; code: string; message: string };

export type SmithStateEvent = { ok: true; equipment: Equipment } | { ok: false; reason: string };

export type SmithResultEvent =
  | { ok: true; requestId: string; slot: EquipmentSlot; tier: EquipmentTier; equipment: Equipment; message: string }
  | { ok: false; requestId: string; code: string; message: string };

// ───────────── 업데이트 18: 친구와 함께 (선물 · 마을 게시판) ─────────────

/** C→S 선물하기. 가격·잔액·사용자 id 를 보내도 읽지 않는다 */
export interface SendGiftMessage {
  /** 요청 id (uuid). 같은 id 는 DB 가 한 번만 처리한다 */
  requestId: string;
  /** 받는 친구의 연결 id (같은 마을, 가까이 있어야 한다) */
  targetSessionId: string;
  itemId: string;
  quantity: number;
  /** 짧은 쪽지 (없어도 된다) */
  note?: string;
}

export type GiftResultEvent =
  | { ok: true; requestId: string; message: string; giftsLeftToday: number }
  | { ok: false; requestId: string; code: string; message: string };

export interface GiftReceivedEvent {
  fromName: string;
  fromSessionId: string;
  itemId: string;
  quantity: number;
  note: string;
  /** 도감에 처음 오른 아이템 */
  newEntries: string[];
}

export interface BoardPostMessage {
  requestId: string;
  text: string;
  color: string;
}

export interface BoardPostIdMessage {
  postId: string;
}

export interface BoardStateEvent {
  posts: BoardPost[];
}

export type BoardResultEvent =
  | { ok: true; action: 'post' | 'delete' | 'heart'; requestId?: string; message: string }
  | { ok: false; action: 'post' | 'delete' | 'heart'; requestId?: string; code: string; message: string };

// ───────────── 업데이트 22-A: 옷·모자 ─────────────

/** C→S 옷 사기 (의도만 — 가격·잔액은 DB 가 정한다) */
export interface OutfitBuyMessage {
  /** 같은 구매를 두 번 보내도 한 번만 처리되게 하는 요청 id (UUID) */
  requestId: string;
  outfitId: string;
}

/** C→S 옷 입기 (칸마다 옷 id, '' = 벗기) */
export interface OutfitWearMessage {
  hat: string;
  top: string;
  acc: string;
  /** 업데이트 23-A: 바지 칸. 없으면(예전 화면) 지금 입은 바지를 그대로 둔다 */
  bottom?: string;
}

export interface OutfitStateEvent {
  outfit: OutfitState;
  /** 산 옷 id (무료 옷은 넣지 않는다 — 늘 가진 것으로 본다) */
  owned: string[];
}

export type OutfitResultEvent =
  | { ok: true; action: 'buy' | 'wear'; outfitId?: string; message: string }
  | { ok: false; action: 'buy' | 'wear'; code: string; message: string };
