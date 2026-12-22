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
import { randomUUID } from 'node:crypto';
import { Room, ServerError, ErrorCode, matchMaker, validate, type AuthContext, type Client, type Deferred } from '@colyseus/core';
import { StateView } from '@colyseus/schema';
import { z } from 'zod';
import {
  BOSS_KINDS,
  bossDayKey,
  CLOSE_CODES,
  EMOTE_COOLDOWN_MS,
  EMOTE_INFO,
  EMOTES,
  EVENT,
  FRIEND_TEXT,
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
  SKILL_IDS,
  NO_EQUIPMENT,
  type Equipment,
  type EquipmentTier,
  type SmithResultEvent,
  type SmithMakeResultEvent,
  type SmithMakeMessage,
  toolsToMask,
  type EnhanceResultEvent,
  type UseItemResultEvent,
  type SmithStateEvent,
  type CookResultEvent,
  type CollectionResultEvent,
  type GiftResultEvent,
  fountainRevivePoint,
  DECORATION_REMOVE_RANGE,
  MAX_PLACED_DECORATIONS,
  POSITION_SAVE_INTERVAL_MS,
  STARTER_KIT,
  VILLAGER_IDS,
  buildHomeInterior,
  applyHomeLayoutEdit,
  checkHomeLayout,
  circleOverlapsCollider,
  furnitureCollider,
  homeFurniturePiece,
  isHomeFurnitureKind,
  HOME_ORIGIN,
  PLAYER_RADIUS,
  isHomeSpace,
  homeSpaceId,
  registerDynamicInterior,
  releaseDynamicInterior,
  checkDecorationSpot,
  decorationPathBlockReason,
  decorationColliderRadius,
  VillageColliders,
  solidDecorations,
  VILLAGER_COLLIDER_RADIUS,
  getHouseInterior,
  isMineSpace,
  MINE_SPACE,
  ADVENTURE_SPACE,
  isAdventureSpace,
  CAVE_SPACE,
  isCaveSpace,
  MINE2_SPACE,
  isDeepMineSpace,
  villageOnlyReason,
  isDecorationId,
  isVillagePosition,
  movementOptionsFor,
  normalizeName,
  resolveCollisions,
  sanitizeChatText,
  CHAT_MAX_LENGTH,
  type Emote,
  type JoinOptions,
  type PlayerDataEvent,
  type PetBuyMessage,
  type PetFeedMessage,
  type PetPlayMessage,
  type PetTreasureClaimMessage,
  type PetRenameMessage,
  type PetResultEvent,
  type PetReactionEvent,
  type PetReaction,
  type PetCareResultEvent,
  PET_INTERACT_COOLDOWN_MS,
  PET_INTERACT_SERVER_RANGE,
  PET_REACTIONS,
  isPetKind,
  type PlayerProgress,
  type RejectedEvent,
  type SaveStatusEvent,
  type VillagerGiftResultEvent,
  type SocialEvent,
  type QuestResultEvent,
  type DailyResultEvent,
  type EventResultEvent,
  type ShopResultEvent,
  type OutfitBuyMessage,
  type OutfitResultEvent,
  type OutfitWearMessage,
  type ShopStateEvent,
  type SpaceResultEvent,
  type MyHomeEvent,
  type MyHome,
  type HomeEditAction,
  type HomeEditCode,
  type HomeEditResultEvent,
  type HomeLayoutEdit,
  type HomeStorageItem,
  type HomeRotStep,
  type VillageInfoEvent,
  HOME_INVITE_POLICY,
  type HomeInviteAction,
  type HomeInviteCode,
  type HomeInvitePolicy,
  type HomeInviteResultEvent,
  type ActivityResultEvent,
  type HomeLayoutUpdateEvent,
  type HomeVisitEndReason,
  type HomeVisitEndedEvent,
  type HomeVisitResultEvent,
  type HomeInvitesSyncEvent,
  type HomeVisitorsEvent,
  type VisitHomeEvent,
  VILLAGE_SPACE,
  HIDE_SPACE,
  TALK_RANGE,
  villagerSpace,
  HIDE_NAME,
  isHideSeekSpace,
  type HideTimings,
  type HidePoseEvent,
} from '@little-forest/shared';
import { AccessDeniedError, type AccessVerifier, type VerifiedAccess } from '../auth/accessVerifier';
import type { ActivityRepo } from '../db/activityRepo';
import type { HomeRepo } from '../db/homeRepo';
import type { ShopRepo } from '../db/shopRepo';
import type { WishRepo } from '../db/wishRepo';
import type { QuestRepo } from '../db/questRepo';
import type { DailyQuestRepo } from '../db/dailyQuestRepo';
import type { PetRepo } from '../db/petRepo';
import type { HomeFarmRepo } from '../db/homeFarmRepo';
import type { PlacedDecorationRow, PlayerRepo } from '../db/playerRepo';
import { DecorationState, PlayerState, VillageState } from './schema/VillageState';
import { MovementSystem } from './systems/movementSystem';
import { JumpSystem } from './systems/jumpSystem';
import { Activities, DEFAULT_TIMING, type ActivityTiming } from './systems/activities';
import { PositionSaver } from './systems/positionSaver';
import { ShopSystem } from './systems/shopSystem';
import { QuestSystem } from './systems/questSystem';
import { DailyQuestSystem } from './systems/dailyQuestSystem';
import { PetSystem } from './systems/petSystem';
import { PetCareSystem } from './systems/petCareSystem';
import { FriendshipSystem } from './systems/friendshipSystem';
import type { FriendshipRepo } from '../db/friendshipRepo';
import { PetTreasureSystem } from './systems/petTreasureSystem';
import { HomeFarmSystem } from './systems/homeFarmSystem';
import { HouseSystem } from './systems/houseSystem';
import { FurnitureSystem, isSeated } from './systems/furnitureSystem';
import { VillagerSystem } from './systems/villagerSystem';
import { MonsterSystem } from './systems/monsterSystem';
import { CombatSystem } from './systems/combatSystem';
import type { MonsterRepo } from '../db/monsterRepo';
import type { SmithRepo } from '../db/smithRepo';
import { SmithSystem } from './systems/smithSystem';
import type { ConsumableRepo } from '../db/consumableRepo';
import { ConsumableSystem } from './systems/consumableSystem';
import type { CookingRepo } from '../db/cookingRepo';
import { CookingSystem } from './systems/cookingSystem';
import type { CollectionRepo } from '../db/collectionRepo';
import { parseOutfitState, type OutfitRepo } from '../db/outfitRepo';
import { OutfitSystem } from './systems/outfitSystem';
import { CollectionSystem } from './systems/collectionSystem';
import { ChatRateLimiter, SocialHistory } from './systems/socialSystem';
import type { FriendsRepo } from '../db/friendsRepo';
import type { HideSeekRepo } from '../db/hideSeekRepo';
import type { EventRepo } from '../db/eventRepo';
import { EventSystem } from './systems/eventSystem';
import type { VisitGameRepo } from '../db/visitGameRepo';
import { VisitGameSystem, type VisitPair } from './systems/visitGameSystem';
import { HideSeekSystem } from './systems/hideSeekSystem';
import { FriendsSystem } from './systems/friendsSystem';
import { filterProfanity, safeCharacterName, safePetName } from '../safety/profanity';
import { HomeInviteSystem, type HomeInvite } from './systems/homeInviteSystem';
import { HomeVisitSystem, type HomeVisit } from './systems/homeVisitSystem';

const InputSchema = z.object({
  seq: z.number().int().min(1).max(2 ** 31),
  dx: z.number().finite().min(-1.001).max(1.001),
  dz: z.number().finite().min(-1.001).max(1.001),
});
const EmoteSchema = z.object({ emote: z.enum(EMOTES) });
// 글자 수 검사는 sanitizeChatText 가 한다. 여기서는 터무니없이 긴 입력만 먼저 걸러 낸다.
const ChatSchema = z.object({ text: z.string().max(1000) });
const GreetSchema = z.object({ targetSessionId: z.string().min(1).max(64) });
const PetInteractSchema = z.object({ targetSessionId: z.string().min(1).max(64) });
const PlaceDecorationSchema = z.object({
  itemId: z.string().max(40),
  x: z.number().finite(),
  z: z.number().finite(),
  rotY: z.number().finite().min(-10).max(10),
});
const RemoveDecorationSchema = z.object({ id: z.string().uuid() });
const TalkSchema = z.object({ villagerId: z.enum(VILLAGER_IDS), hour: z.number().int().min(0).max(23) });
const GatherSchema = z.object({ spotId: z.string().min(1).max(40) });
// 업데이트 22-C: 곤충 잡기 — 곤충 id 만 읽는다 (위치·종류·결과는 서버가 정한다)
const BugCatchSchema = z.object({ bugId: z.string().min(1).max(40) });
// 상점 거래: 이 네 가지만 읽는다 (가격·합계·잔액·userId 등 다른 칸은 버려진다)
// 퀘스트 수락·보상: 주민 id 만 읽는다 (questId·progress·reward·userId 등은 버려진다)
const QuestNpcSchema = z.object({ villagerId: z.string().min(1).max(40) });
// 업데이트 6-1A: 반려동물 (종류가 맞는지는 시스템·DB 가 다시 확인)
const PetBuySchema = z.object({ requestId: z.string().uuid(), kind: z.string().min(1).max(20) });
const SetActivePetSchema = z.object({ kind: z.string().min(1).max(20).nullable() });
// 업데이트 26-B: 주민 선물 — 이 세 가지만 읽는다 (점수·좋아함은 DB 가 정한다)
const VillagerGiftSchema = z.object({ requestId: z.string().uuid(), villagerId: z.enum(VILLAGER_IDS), itemId: z.string().min(1).max(40) });
// 업데이트 19-A: 반려동물 돌봄 (간식 표·이름 규칙은 시스템이 다시 검사한다 — 여기서는 터무니없는 값만 거른다)
const PetFeedSchema = z.object({ requestId: z.string().uuid(), itemId: z.string().min(1).max(40) });
const PetPlaySchema = z.object({ requestId: z.string().uuid() });
const PetTreasureClaimSchema = z.object({ requestId: z.string().uuid(), spotId: z.string().min(1).max(60) });
// 업데이트 22-A: 옷 (가격·가진 옷·칸은 시스템·DB 가 다시 확인 — 여기서는 모양만)
const OutfitIdSchema = z.string().regex(/^[a-z0-9_]{0,30}$/);
const OutfitBuySchema = z.object({ requestId: z.string().uuid(), outfitId: z.string().regex(/^[a-z0-9_]{1,30}$/) });
// 업데이트 23-A: bottom 은 없어도 된다 (예전 화면 — 지금 바지 유지)
const OutfitWearSchema = z.object({ hat: OutfitIdSchema, top: OutfitIdSchema, acc: OutfitIdSchema, bottom: OutfitIdSchema.optional() });
// 업데이트 20-A: 발코니 밭 (요청 id·칸·씨앗 id 만 — 그 밖의 필드는 스키마가 버린다. 작물·보상·시간·가격은 서버·DB 가 정한다)
const HomeBalconyBuildSchema = z.object({ requestId: z.string().uuid() });
const HomePlotSchema = z.object({ requestId: z.string().uuid(), plotId: z.string().min(1).max(8) });
// 업데이트 21-A: 발코니 꾸미기 — 값(가격·크기·보상)은 받지 않는다 (서버 표가 정한다)
const HomeFenceSchema = z.object({ colorId: z.string().min(1).max(16) });
const HomeItemSchema = z.object({ requestId: z.string().uuid(), slot: z.number().int().min(0).max(20), kind: z.string().min(1).max(16).nullable() });
const HomeHelpSchema = z.object({ enabled: z.boolean() });
// 업데이트 21-B: 마을 이벤트 단계 보상 — 단계 번호만 (이벤트·점수·보상은 서버가 정한다)
const EventClaimSchema = z.object({ stage: z.number().int().min(1).max(3) });
const HomePlotPlantSchema = z.object({ requestId: z.string().uuid(), plotId: z.string().min(1).max(8), seedId: z.string().min(1).max(40) });
const PetRenameSchema = z.object({ kind: z.string().min(1).max(20), name: z.string().max(40) });
const ShopTradeSchema = z.object({
  requestId: z.string().uuid(),
  type: z.enum(['sell', 'buy']),
  productId: z.string().min(1).max(40),
  quantity: z.number().int().min(1).max(99),
});
const GardenSchema = z.object({ plotId: z.string().min(1).max(12), action: z.enum(['plant', 'water', 'harvest']), seedId: z.string().min(1).max(40).optional() });
// 업데이트 8-4: 먹기·잡화 (아이템 id 가 표에 있는지·회복량·가격은 시스템·DB 가 정한다)
const UseItemSchema = z.object({ requestId: z.string().uuid(), itemId: z.string().min(1).max(40) });
// 업데이트 10: 요리·도감 보상·칭호 (요리법·보상 id 가 표에 있는지는 시스템·DB 가 확인)
const CookSchema = z.object({ requestId: z.string().uuid(), recipeId: z.string().min(1).max(40) });
const CollectionClaimSchema = z.object({ rewardId: z.string().min(1).max(40) });
const SetTitleSchema = z.object({ titleId: z.string().min(1).max(40).nullable() });
// 업데이트 18: 선물·게시판 (아이템·개수·글·색은 시스템이 다시 확인한다 — 여기서는 터무니없는 값만 거른다)
const SendGiftSchema = z.object({
  requestId: z.string().uuid(),
  targetSessionId: z.string().min(1).max(64),
  itemId: z.string().min(1).max(40),
  quantity: z.number().int().min(1).max(99),
  note: z.string().max(400).optional(),
});
const BoardPostSchema = z.object({ requestId: z.string().uuid(), text: z.string().max(1000), color: z.string().min(1).max(20) });
const BoardPostIdSchema = z.object({ postId: z.string().min(1).max(64) });
const GoodsBuySchema = z.object({ requestId: z.string().uuid(), itemId: z.string().min(1).max(40), quantity: z.number().int().min(1).max(10) });
const CoinShopBuySchema = z.object({ requestId: z.string().uuid(), itemId: z.string().min(1).max(40), quantity: z.number().int().min(1).max(10) });
const EmptySchema = z.object({}).passthrough();
// 업데이트 21-C: 방문 놀이 — 놀이 종류·가위바위보 선택만 (판정·눈·보상은 서버가 정한다)
const VisitGameInviteSchema = z.object({ kind: z.enum(['rps', 'dice']) });
const VisitGamePickSchema = z.object({ pick: z.enum(['rock', 'paper', 'scissors']) });
// 업데이트 20-C: 숨바꼭질 (자리 id 만 읽는다 — 좌표·시간·역할 같은 필드는 스키마가 버린다)
const HideStartSchema = z.object({ solo: z.boolean().optional() });
const HideSpotSchema = z.object({ spotId: z.string().min(1).max(60) });
const SkillSchema = z.object({ skillId: z.enum(SKILL_IDS) });
// 업데이트 8-3C: 장비 만들기 (지금 등급 + 1 인지·재료는 시스템·DB 가 확인)
const SwordEnhanceSchema = z.object({ requestId: z.string().uuid() });
// 업데이트 25-B: 구리·철 도구·장식물 만들기 (물건 id 만 — 재료·가격은 DB 가 정한다)
const SmithMakeSchema = z.object({ requestId: z.string().uuid(), itemId: z.string().min(1).max(40) });
const SmithCraftSchema = z.object({ requestId: z.string().uuid(), slot: z.enum(['weapon', 'armor']), toTier: z.number().int().min(1).max(5) });
/** 내 개인 집 요청 사이 최소 간격 (같은 사용자) */
const HOME_REQUEST_COOLDOWN_MS = 2000;
const EnterHouseSchema = z.object({ buildingId: z.string().min(1).max(40) });
const UseFurnitureSchema = z.object({ furnitureId: z.string().min(1).max(60), spot: z.number().int().min(0).max(7) });
/**
 * 내 집 꾸미기 (4-3단계): 겉모양(객체)만 여기서 본다. 값(종류·숫자·회전·revision)은 처리 함수가 직접 검사해
 * code 로 답한다 — 좌표가 이상하거나 revision 이 낡았다고 연결을 끊지 않기 위해서다 (형식 검사가 실패하면 Colyseus 가 연결을 끊는다).
 * homeId·userId·ownerId 같은 값이 섞여 와도 읽지 않는다.
 */
const HomeEditSchema = z.object({}).passthrough();
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 놓기 검사 때 새 가구에 잠깐 붙이는 id (UUID 가 아니라 진짜 가구 id 와 겹치지 않는다. 실제 id 는 DB 가 만든다) */
const PENDING_FURNITURE_ID = 'pending-new-furniture';

/** 꾸미기 실패 코드 → 보여 줄 말 */
const HOME_EDIT_REASONS: Record<HomeEditCode, string> = {
  not_found: '그 가구를 찾을 수 없어요.',
  not_owner: '내 집에서만 꾸밀 수 있어요.',
  insufficient_quantity: '보관함에 그 가구가 없어요.',
  invalid_furniture: '놓을 수 없는 가구예요.',
  invalid_position: '방 안에 놓아 주세요.',
  invalid_rotation: '가구는 90도씩만 돌릴 수 있어요.',
  layout_limit: '가구는 40개까지 놓을 수 있어요.',
  conflict: '집 배치가 바뀌었어요. 최신 배치로 다시 해 주세요.',
  inventory_limit: '보관함이 가득 찼어요.',
  invalid_state: '지금은 꾸밀 수 없어요.',
  internal_error: '저장하지 못했어요. 잠시 후 다시 해 주세요.',
  overlap: '다른 가구와 겹쳐요.',
  window_blocked: '키 큰 가구가 창문을 가려요.',
  door_blocked: '현관 앞은 비워 두어야 해요.',
  spawn_blocked: '집에 들어오는 자리를 비워 두어야 해요.',
  walkway_blocked: '가구 때문에 지나갈 수 없는 곳이 생겨요.',
  busy: '잠시 후에 다시 해 주세요.',
  player_blocked: '캐릭터가 서 있는 자리에는 놓을 수 없어요.',
  in_use: '누가 쓰고 있는 가구예요.',
};

/**
 * 집 초대 (4-6단계): 겉모양(객체)만 여기서 본다. targetSessionId·inviteId 는 처리 함수가 직접 검사해
 * invalid_message 로 답한다 (형식이 틀렸다고 연결을 끊지 않는다). homeId·ownerId·userId 가 섞여 와도 읽지 않는다.
 */
const HomeInviteSchema = z.object({}).passthrough();

/** 초대 실패 코드 → 보여 줄 말 */
const HOME_INVITE_REASONS: Record<HomeInviteCode, string> = {
  not_logged_in: '로그인한 뒤에 할 수 있어요.',
  not_in_own_home: '내 집 안에서만 초대할 수 있어요.',
  target_not_found: '초대할 친구를 찾을 수 없어요.',
  self_invite: '나 자신은 초대할 수 없어요.',
  target_not_in_village: '마을에 있는 친구만 초대할 수 있어요.',
  target_unavailable: '친구의 연결이 잠깐 끊겼어요. 잠시 후에 다시 해 주세요.',
  already_invited: '이미 초대를 받은 친구예요.',
  cooldown: '잠시 후에 다시 초대해 주세요.',
  invite_limit: `손님은 초대를 포함해 ${HOME_INVITE_POLICY.maxGuests}명까지 받을 수 있어요.`,
  invite_not_found: '초대를 찾을 수 없어요.',
  invite_expired: '초대 시간이 지났어요.',
  not_invitee: '내가 받은 초대가 아니에요.',
  owner_not_home: '초대한 친구가 지금 집에 없어요.',
  owner_reconnecting: '초대한 친구의 연결이 잠깐 끊겼어요. 잠시 후에 다시 해 주세요.',
  not_inviter: '내가 보낸 초대만 취소할 수 있어요.',
  already_handled: '이미 처리된 초대예요.',
  invalid_message: '요청을 이해하지 못했어요.',
  house_full: '이 집은 손님이 가득 찼어요.',
  target_busy: '지금은 놀러 갈 수 없어요. 하던 일을 마치고 다시 해 주세요.',
  spawn_blocked: '집 안에 들어설 자리가 없어요. 잠시 후에 다시 해 주세요.',
  visitor_not_found: '그 손님은 지금 집에 없어요.',
};

/** 방문이 끝났을 때 손님에게 보여 줄 말 */
/** 업데이트 25-C: 마을에 사는 주민만 (공간이 있는 주민 — 상점 안 포근이 — 은 마을 충돌체에서 뺀다) */
function villageVillagers(villagers: { forEach(cb: (v: { x: number; z: number }, id: string) => void): void }): { x: number; z: number }[] {
  const out: { x: number; z: number }[] = [];
  villagers.forEach((v, id) => {
    if (!villagerSpace(id)) out.push(v);
  });
  return out;
}

function visitEndMessage(reason: HomeVisitEndReason, ownerName: string): string {
  if (reason === 'kicked') return `${ownerName} 님이 방문을 마쳤어요. 마을로 돌아왔어요.`;
  if (reason === 'owner_left') return `${ownerName} 님이 집을 나가서 마을로 돌아왔어요.`;
  return '마을로 돌아왔어요.';
}
/** targetSessionId·inviteId 로 받아들이는 글자 (Colyseus 세션 id·base64url 무작위 id) */
const INVITE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** 집 안에서 마을 전용 활동을 하려고 할 때 */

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
  /** 개인 집 시스템 2단계 */
  static homeRepo: HomeRepo | null = null;
  /** Stage 5-3: 도토리 상점 */
  static shopRepo: ShopRepo | null = null;
  /** 업데이트 1: 분수에 은색 동전 던지기 */
  static wishRepo: WishRepo | null = null;
  /** Stage 5-4: 주민 연속 퀘스트 */
  static questRepo: QuestRepo | null = null;
  /** 업데이트 8-2: 오늘의 부탁 */
  static dailyQuestRepo: DailyQuestRepo | null = null;
  /** 업데이트 6-1A: 내 반려동물 */
  static petRepo: PetRepo | null = null;
  /** 업데이트 20-A: 집 발코니 개인 밭 DB (없으면 발코니 기능이 꺼진다) */
  static homeFarmRepo: HomeFarmRepo | null = null;
  /** 업데이트 8-3B: 몬스터 보상 (없으면 보상 없이 싸우기만) */
  static monsterRepo: MonsterRepo | null = null;
  /** 업데이트 8-3C: 뚝딱의 대장간 (없으면 장비 없이 맨손) */
  static smithRepo: SmithRepo | null = null;
  /** 업데이트 8-4: 복숭아·레몬 먹기 (없으면 먹을 수 없다) */
  static consumableRepo: ConsumableRepo | null = null;
  /** 업데이트 10: 모닥불 부엌 요리 (없으면 요리할 수 없다) */
  static cookingRepo: CookingRepo | null = null;
  /** 업데이트 10: 도감 보상·칭호 (없으면 받을 수 없다) */
  static collectionRepo: CollectionRepo | null = null;
  /** 업데이트 18: 선물 · 마을 게시판 (없으면 할 수 없다) */
  static friendsRepo: FriendsRepo | null = null;
  /** 업데이트 20-C: 숨바꼭질 보상 (없으면 보상 없이 놀기만 된다) */
  static hideSeekRepo: HideSeekRepo | null = null;
  /** 업데이트 21-B: 마을 이벤트 (없으면 이벤트가 열리지 않는다) */
  static eventRepo: EventRepo | null = null;
  /** 업데이트 21-C: 방문 놀이 보상 (없으면 방문 놀이를 열지 않는다 — 놀이 메시지는 무시) */
  static visitGameRepo: VisitGameRepo | null = null;
  /** 업데이트 22-A: 옷·모자 (없으면 사거나 입을 수 없다 — 옷 없이 보인다) */
  static outfitRepo: OutfitRepo | null = null;
  /** 업데이트 26-B: 주민 친밀도 (없으면 하트·선물 없이 예전처럼) */
  static friendshipRepo: FriendshipRepo | null = null;
  /** 업데이트 21-B: 이벤트를 판정하는 서버 시계 (테스트에서 바꿈) */
  static eventClock: () => number = () => Date.now();
  /** 숨바꼭질 단계 시간 (테스트에서 짧게 바꿀 수 있음. 비우면 기본값) */
  static hideSeekTimings: HideTimings | undefined = undefined;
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
  /** 집 입장·퇴장 + 들어가기 전 마을 위치 보관 */
  private houses = new HouseSystem();
  /** 업데이트 20-C: 숨바꼭질 (한 방에 한 판) */
  private hide!: HideSeekSystem;
  /** 가구 앉기·눕기 + 자리 예약 (업데이트 4단계) */
  private furniture = new FurnitureSystem();
  private emoteTimers = new Map<string, { clear(): void }>();
  private lastEmoteAt = new Map<string, number>();
  private lastGreetAt = new Map<string, number>();
  /** 업데이트 6-1C: 반려동물을 마지막으로 쓰다듬은 시각 (쓰다듬은 사람의 연결 id) */
  private lastPetAt = new Map<string, number>();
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
  /** 업데이트 9: 마을 이동 규칙 = 마을 충돌체 + 놓인 장식물 + 주민 (클라 예측도 같은 함수로 만든다) */
  private villageColliders = new VillageColliders();
  /** 업데이트 8-3A: 모험의 숲 몬스터 */
  private monsters!: MonsterSystem;
  private combat!: CombatSystem;
  private activities!: Activities;
  /** Stage 5-3: 포근이의 도토리 상점 (shopRepo 가 없으면 null — 상점을 열 수 없다) */
  private shop: ShopSystem | null = null;
  private smith: SmithSystem | null = null;
  private consumables: ConsumableSystem | null = null;
  private cooking: CookingSystem | null = null;
  private collection: CollectionSystem | null = null;
  private outfits: OutfitSystem | null = null;
  private friends: FriendsSystem | null = null;
  /** Stage 5-4: 주민 연속 퀘스트 (questRepo 가 없으면 null) */
  private quests: QuestSystem | null = null;
  /** 업데이트 8-2: 오늘의 부탁 (dailyQuestRepo 가 없으면 null) */
  private daily: DailyQuestSystem | null = null;
  /** 업데이트 26-B: 주민 친밀도 (friendshipRepo 가 없으면 null) */
  private friendship: FriendshipSystem | null = null;
  private events: EventSystem | null = null;
  private visitGames: VisitGameSystem | null = null;
  private pets: PetSystem | null = null;
  private petCare: PetCareSystem | null = null;
  private petTreasure: PetTreasureSystem | null = null;
  private homeFarm: HomeFarmSystem | null = null;
  /** 내 개인 집 요청: 처리 중인 사용자 (같은 요청이 겹쳐 DB 를 여러 번 부르지 않게) + 마지막 요청 시각 */
  private homeRequestsInFlight = new Set<string>();
  /** 개인 집에 들어가는 중인 사용자 (DB 를 기다리는 동안 겹친 요청 무시) */
  private homeEntering = new Set<string>();
  /** userId → 이 방이 등록해 둔 개인 집 실내(공간 id). 나오거나 떠나면 등록을 푼다 */
  private homeSpaces = new Map<string, string>();
  private lastHomeRequestAt = new Map<string, number>();
  /**
   * userId → 서버가 검증해 등록해 둔 내 집 배치 (4-3단계). 꾸미기는 언제나 이 배치에서 출발해 검사한다
   * (클라가 보낸 배치는 쓰지 않는다). 집 등록(homeSpaces)과 함께 생기고 함께 지워진다.
   */
  private homeLayouts = new Map<string, MyHome>();
  /** 꾸미기 처리 중인 사용자 (한 사람의 편집은 하나씩) + 마지막 편집 시각 */
  private homeEditing = new Set<string>();
  private lastHomeEditAt = new Map<string, number>();
  /** 편집 사이 최소 간격 (테스트에서 바꿀 수 있음) */
  static homeEditCooldownMs = 200;
  /** 집 초대 정책 (4-6단계, 기본 = 공용 HOME_INVITE_POLICY. 테스트에서 바꿀 수 있음 — 부를 때마다 읽는다) */
  static homeInvitePolicy: HomeInvitePolicy = { ...HOME_INVITE_POLICY };
  /**
   * 집 초대 상태 (4-6단계) — 서버 메모리에만. 수락해도 아직 집으로 옮기지 않는다 (4-7단계).
   * 알림은 그 초대의 주인·대상 연결에만 간다 (broadcast·방 상태에 넣지 않는다).
   */
  private homeInvites = new HomeInviteSystem({
    now: () => Date.now(),
    setTimeout: (fn, ms) => this.clock.setTimeout(fn, ms),
    policy: () => VillageRoom.homeInvitePolicy,
    send: (sessionId, type, payload) => this.sendToSession(sessionId, type, payload),
  });
  /**
   * 개인 집 손님 (4-7단계) — 서버 메모리에만. 손님 userId → 방문 기록 하나가 기준.
   * 들어가기 전 마을 위치는 HouseSystem 이 보관한다. 방문 정보는 방 상태(schema)·broadcast 에 넣지 않는다.
   */
  private homeVisits = new HomeVisitSystem();

  private get repo(): PlayerRepo {
    if (!VillageRoom.playerRepo) throw new Error('playerRepo 가 설정되지 않았어요.');
    return VillageRoom.playerRepo;
  }

  messages = {
    [MESSAGE.INPUT]: validate(InputSchema, (client: Client, input) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !player.connected) return;
      // 앉거나 누워 있는 동안: 움직이지 않는다. 입력 번호만 받아 두어 클라의 예측 이동이 기다리지 않게 한다
      if (isSeated(player)) {
        if (input.seq > player.lastInputSeq) player.lastInputSeq = input.seq;
        return;
      }
      this.movement.enqueue(client.sessionId, player, input);
    }),
    [MESSAGE.EMOTE]: validate(EmoteSchema, (client: Client, { emote }) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      // 앉거나 누운 자세와 겹치는 몸 동작(손 흔들기·춤 등)은 하지 않는다. 하트 같은 말풍선은 된다
      if (isSeated(player) && EMOTE_INFO[emote].body) {
        return this.reject(client, { action: 'emote', reason: '앉거나 누워 있을 때는 할 수 없어요. 먼저 일어나 주세요.' });
      }
      if (this.hide.isConcealed(client.sessionId)) return this.reject(client, { action: 'emote', reason: '숨바꼭질 중에는 쉿! 조용히 해요. 🤫' });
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
      // 업데이트 25-C: 주민이 사는 공간에서만 (마을 주민은 마을, 포근이는 상점 안) — 공간·거리 확인은 activities.talk 도 한다
      const player = villagerSpace(villagerId) ? this.activePlayer(client) : this.villagePlayer(client, 'talk');
      if (player && isSeated(player)) return this.reject(client, { action: 'talk', reason: '앉거나 누운 채로는 할 수 없어요. 먼저 일어나 주세요.' });
      if (player) void this.activities.talk(client, player, villagerId, hour).catch((e) => console.error('[talk]', e));
    }),
    // ── 업데이트 26-B: 주민에게 선물 (공간·거리는 FriendshipSystem 이 확인) ──
    [MESSAGE.VILLAGER_GIFT]: validate(VillagerGiftSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.friendship) {
        return client.send(EVENT.VILLAGER_GIFT_RESULT, { ok: false, requestId: msg.requestId, villagerId: msg.villagerId, message: FRIEND_TEXT.unavailable } satisfies VillagerGiftResultEvent);
      }
      void this.friendship.gift(client, player, msg).catch((e) => console.error('[villagerGift]', e));
    }),
    [MESSAGE.SHOP_OPEN]: validate(EmptySchema, (client: Client) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.shop) return client.send(EVENT.SHOP_STATE, { ok: false, reason: '지금은 상점을 열 수 없어요.' } satisfies ShopStateEvent);
      void this.shop.open(client, player).catch((e) => console.error('[shopOpen]', e));
    }),
    [MESSAGE.SHOP_TRADE]: validate(ShopTradeSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.shop) {
        return client.send(EVENT.SHOP_RESULT, { ok: false, requestId: msg.requestId, code: 'unavailable', message: '지금은 거래할 수 없어요.' } satisfies ShopResultEvent);
      }
      void this.shop.trade(client, player, msg).catch((e) => console.error('[shopTrade]', e));
    }),
    // ── 업데이트 8-3C: 대장간 ──
    [MESSAGE.SMITH_OPEN]: validate(EmptySchema, (client: Client) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.smith) return client.send(EVENT.SMITH_STATE, { ok: false, reason: '지금은 대장간을 열 수 없어요.' } satisfies SmithStateEvent);
      this.smith.open(client, player);
    }),
    [MESSAGE.SMITH_CRAFT]: validate(SmithCraftSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.smith) {
        return client.send(EVENT.SMITH_RESULT, { ok: false, requestId: msg.requestId, code: 'unavailable', message: '지금은 장비를 만들 수 없어요.' } satisfies SmithResultEvent);
      }
      void this.smith.craft(client, player, { requestId: msg.requestId, slot: msg.slot, toTier: msg.toTier as EquipmentTier }).catch((e) => console.error('[smithCraft]', e));
    }),
    // ── 업데이트 23-D: 다이아 칼 강화 (요청 id 만 읽는다 — 수치·결과·확률은 서버가 정한다) ──
    [MESSAGE.SWORD_ENHANCE]: validate(SwordEnhanceSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.smith) {
        return client.send(EVENT.ENHANCE_RESULT, { ok: false, requestId: msg.requestId, code: 'unavailable', message: '지금은 강화할 수 없어요.' } satisfies EnhanceResultEvent);
      }
      void this.smith.enhance(client, player, { requestId: msg.requestId }).catch((e) => console.error('[swordEnhance]', e));
    }),
    // ── 업데이트 25-B: 구리·철 도구·장식물 만들기 ──
    [MESSAGE.SMITH_MAKE]: validate(SmithMakeSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.smith) {
        return client.send(EVENT.SMITH_MAKE_RESULT, { ok: false, requestId: msg.requestId, code: 'unavailable', message: '지금은 만들 수 없어요.' } satisfies SmithMakeResultEvent);
      }
      void this.smith.make(client, player, { requestId: msg.requestId, itemId: msg.itemId as SmithMakeMessage['itemId'] }).catch((e) => console.error('[smithMake]', e));
    }),
    // ── 업데이트 8-4: 포근이 잡화점 (은색 동전) · 복숭아·레몬 먹기 ──
    [MESSAGE.COIN_SHOP_BUY]: validate(CoinShopBuySchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.shop) {
        return client.send(EVENT.SHOP_RESULT, { ok: false, requestId: msg.requestId, code: 'unavailable', message: '지금은 거래할 수 없어요.' } satisfies ShopResultEvent);
      }
      void this.shop.buyWithCoins(client, player, msg).catch((e) => console.error('[coinShopBuy]', e));
    }),
    // ── 업데이트 20-B: 포근이 도토리 실용품 (가격·합계·한도 필드는 스키마가 버린다) ──
    [MESSAGE.GOODS_BUY]: validate(GoodsBuySchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.shop) {
        return client.send(EVENT.SHOP_RESULT, { ok: false, requestId: msg.requestId, code: 'unavailable', message: '지금은 거래할 수 없어요.' } satisfies ShopResultEvent);
      }
      void this.shop.buyGoods(client, player, msg).catch((e) => console.error('[goodsBuy]', e));
    }),
    [MESSAGE.USE_ITEM]: validate(UseItemSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.consumables) {
        return client.send(EVENT.USE_ITEM_RESULT, { ok: false, requestId: msg.requestId, itemId: msg.itemId, code: 'unavailable', message: '지금은 먹을 수 없어요.' } satisfies UseItemResultEvent);
      }
      void this.consumables.use(client, player, msg).catch((e) => console.error('[useItem]', e));
    }),
    // ── 업데이트 10: 모닥불 부엌 요리 · 도감 보상 · 칭호 ──
    [MESSAGE.COOK]: validate(CookSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.cooking) {
        return client.send(EVENT.COOK_RESULT, { ok: false, requestId: msg.requestId, recipeId: msg.recipeId, code: 'unavailable', message: '지금은 요리할 수 없어요.' } satisfies CookResultEvent);
      }
      void this.cooking.cook(client, player, msg).catch((e) => console.error('[cook]', e));
    }),
    [MESSAGE.COLLECTION_CLAIM]: validate(CollectionClaimSchema, (client: Client, { rewardId }) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.collection) {
        return client.send(EVENT.COLLECTION_RESULT, { ok: false, action: 'claim', code: 'unavailable', message: '지금은 보상을 받을 수 없어요.' } satisfies CollectionResultEvent);
      }
      void this.collection.claim(client, player, rewardId).catch((e) => console.error('[collectionClaim]', e));
    }),
    [MESSAGE.SET_TITLE]: validate(SetTitleSchema, (client: Client, { titleId }) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.collection) {
        return client.send(EVENT.COLLECTION_RESULT, { ok: false, action: 'title', code: 'unavailable', message: '지금은 칭호를 바꿀 수 없어요.' } satisfies CollectionResultEvent);
      }
      void this.collection.setTitle(client, player, titleId).catch((e) => console.error('[setTitle]', e));
    }),
    // ── 업데이트 18: 친구와 함께 (선물 · 마을 게시판) ──
    [MESSAGE.SEND_GIFT]: validate(SendGiftSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.friends) {
        return client.send(EVENT.GIFT_RESULT, { ok: false, requestId: msg.requestId, code: 'unavailable', message: '지금은 선물할 수 없어요.' } satisfies GiftResultEvent);
      }
      // 숨바꼭질 숲 안에서는 선물을 하지 않는다 — 없는 친구에게 한 것과 똑같이 답한다 (숨은 사람이 있는지 알 수 없게)
      if (isHideSeekSpace(player.space)) {
        return client.send(EVENT.GIFT_RESULT, { ok: false, requestId: msg.requestId, code: 'target_not_found', message: '선물할 친구를 찾을 수 없어요.' } satisfies GiftResultEvent);
      }
      void this.friends.sendGift(client, player, msg).catch((e) => console.error('[sendGift]', e));
    }),
    // ── 업데이트 20-C: 숨바꼭질 ──
    [MESSAGE.HIDE_ENTER]: validate(EmptySchema, (client: Client) => this.handleHideSeek(client, 'enter')),
    [MESSAGE.HIDE_LEAVE]: validate(EmptySchema, (client: Client) => this.handleHideSeek(client, 'exit')),
    [MESSAGE.HIDE_START]: validate(HideStartSchema, (client: Client, msg) => this.inForest(client)?.start(client.sessionId, msg.solo === true)),
    [MESSAGE.HIDE_VOLUNTEER]: validate(EmptySchema, (client: Client) => this.inForest(client)?.volunteer(client.sessionId)),
    [MESSAGE.HIDE_HIDE]: validate(HideSpotSchema, (client: Client, { spotId }) => this.inForest(client)?.hide(client.sessionId, spotId)),
    [MESSAGE.HIDE_UNHIDE]: validate(EmptySchema, (client: Client) => this.inForest(client)?.unhide(client.sessionId)),
    [MESSAGE.HIDE_SEARCH]: validate(HideSpotSchema, (client: Client, { spotId }) => this.inForest(client)?.search(client.sessionId, spotId)),
    [MESSAGE.BOARD_OPEN]: validate(EmptySchema, (client: Client) => {
      const player = this.activePlayer(client);
      if (!player || !this.friends) return;
      void this.friends.sendState(client, player.userId).catch((e) => console.error('[boardOpen]', e));
    }),
    [MESSAGE.BOARD_POST]: validate(BoardPostSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.friends) return this.reject(client, { action: 'board', reason: '지금은 게시판을 쓸 수 없어요.' });
      void this.friends.post(client, player, msg).catch((e) => console.error('[boardPost]', e));
    }),
    [MESSAGE.BOARD_DELETE]: validate(BoardPostIdSchema, (client: Client, { postId }) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.friends) return this.reject(client, { action: 'board', reason: '지금은 게시판을 쓸 수 없어요.' });
      void this.friends.remove(client, player, postId).catch((e) => console.error('[boardDelete]', e));
    }),
    [MESSAGE.BOARD_HEART]: validate(BoardPostIdSchema, (client: Client, { postId }) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.friends) return this.reject(client, { action: 'board', reason: '지금은 게시판을 쓸 수 없어요.' });
      void this.friends.heart(client, player, postId).catch((e) => console.error('[boardHeart]', e));
    }),
    // ── 업데이트 22-A: 옷·모자 ──
    [MESSAGE.OUTFIT_BUY]: validate(OutfitBuySchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.outfits) return client.send(EVENT.OUTFIT_RESULT, { ok: false, action: 'buy', code: 'unavailable', message: '지금은 옷을 살 수 없어요.' } satisfies OutfitResultEvent);
      void this.outfits.buy(client, player, msg as OutfitBuyMessage).catch((e) => console.error('[outfitBuy]', e));
    }),
    [MESSAGE.OUTFIT_WEAR]: validate(OutfitWearSchema, (client: Client, msg) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (!this.outfits) return client.send(EVENT.OUTFIT_RESULT, { ok: false, action: 'wear', code: 'unavailable', message: '지금은 옷을 갈아입을 수 없어요.' } satisfies OutfitResultEvent);
      void this.outfits.wear(client, player, msg as OutfitWearMessage).catch((e) => console.error('[outfitWear]', e));
    }),
    // ── 업데이트 6-1A: 반려동물 ──
    [MESSAGE.PET_BUY]: validate(PetBuySchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.shop) {
        return client.send(EVENT.SHOP_RESULT, { ok: false, requestId: msg.requestId, code: 'unavailable', message: '지금은 거래할 수 없어요.' } satisfies ShopResultEvent);
      }
      void this.shop.buyPet(client, player, msg as PetBuyMessage).catch((e) => console.error('[petBuy]', e));
    }),
    [MESSAGE.PET_INTERACT]: validate(PetInteractSchema, (client: Client, { targetSessionId }) => {
      this.handlePetInteract(client as VillageClient, targetSessionId);
    }),
    [MESSAGE.SET_ACTIVE_PET]: validate(SetActivePetSchema, (client: Client, { kind }) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.pets) return client.send(EVENT.PET_RESULT, { ok: false, message: '지금은 반려동물을 바꿀 수 없어요.' } satisfies PetResultEvent);
      void this.pets.setActive(client, player, kind).catch((e) => console.error('[setActivePet]', e));
    }),
    // ── 업데이트 19-A: 반려동물 돌봄 ──
    [MESSAGE.PET_FEED]: validate(PetFeedSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.petCare) return client.send(EVENT.PET_CARE_RESULT, { ok: false, action: 'feed', message: '지금은 반려동물을 돌볼 수 없어요.' } satisfies PetCareResultEvent);
      void this.petCare.feed(client, player, msg as PetFeedMessage).catch((e) => console.error('[petFeed]', e));
    }),
    [MESSAGE.PET_PLAY]: validate(PetPlaySchema, (client: Client, msg) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (!this.petCare) return client.send(EVENT.PET_CARE_RESULT, { ok: false, action: 'play', message: '지금은 반려동물과 놀 수 없어요.' } satisfies PetCareResultEvent);
      void this.petCare.play(client, player, msg as PetPlayMessage).catch((e) => console.error('[petPlay]', e));
    }),
    // 보상·좌표 필드를 보내도 스키마가 버린다 (requestId·spotId 만 읽는다)
    [MESSAGE.PET_TREASURE_CLAIM]: validate(PetTreasureClaimSchema, (client: Client, msg) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      if (!this.petTreasure) return client.send(EVENT.PET_CARE_RESULT, { ok: false, action: 'treasure', message: '지금은 보물을 확인할 수 없어요.' } satisfies PetCareResultEvent);
      void this.petTreasure.claim(client, player, msg as PetTreasureClaimMessage).catch((e) => console.error('[petTreasure]', e));
    }),
    // ── 업데이트 20-A: 집 발코니 개인 밭 (집 주인이 자기 집 안에 있을 때만 — 시스템이 다시 확인한다) ──
    [MESSAGE.HOME_BALCONY_BUILD]: validate(HomeBalconyBuildSchema, (client: Client, { requestId }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.build(client, player, requestId).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.HOME_PLOT_PLANT]: validate(HomePlotPlantSchema, (client: Client, { requestId, plotId, seedId }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.plant(client, player, { requestId, plotId, seedId }).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.HOME_PLOT_WATER]: validate(HomePlotSchema, (client: Client, { requestId, plotId }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.water(client, player, { requestId, plotId }).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.HOME_PLOT_FERTILIZE]: validate(HomePlotSchema, (client: Client, { requestId, plotId }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.fertilize(client, player, { requestId, plotId }).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.HOME_BALCONY_FENCE]: validate(HomeFenceSchema, (client: Client, { colorId }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.setFence(client, player, colorId).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.HOME_BALCONY_ITEM]: validate(HomeItemSchema, (client: Client, { requestId, slot, kind }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.setItem(client, player, { requestId, slot, kind }).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.HOME_BALCONY_EXPAND]: validate(HomeBalconyBuildSchema, (client: Client, { requestId }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.expand(client, player, requestId).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.EVENT_CLAIM]: validate(EventClaimSchema, (client: Client, { stage }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.events) return client.send(EVENT.EVENT_RESULT, { ok: false, stage, code: 'not_open', message: '지금은 열려 있는 이벤트가 없어요.' } satisfies EventResultEvent);
      void this.events.claim(client, player.userId, stage).catch((e) => console.error('[event]', e));
    }),
    [MESSAGE.VISIT_GAME_INVITE]: validate(VisitGameInviteSchema, (client: Client, { kind }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (player) this.visitGames?.invite(player.userId, kind);
    }),
    [MESSAGE.VISIT_GAME_ACCEPT]: validate(EmptySchema, (client: Client) => {
      const player = this.authedPlayer(client as VillageClient);
      if (player) this.visitGames?.accept(player.userId);
    }),
    [MESSAGE.VISIT_GAME_DECLINE]: validate(EmptySchema, (client: Client) => {
      const player = this.authedPlayer(client as VillageClient);
      if (player) this.visitGames?.decline(player.userId);
    }),
    [MESSAGE.VISIT_GAME_PICK]: validate(VisitGamePickSchema, (client: Client, { pick }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (player) this.visitGames?.pick(player.userId, pick);
    }),
    [MESSAGE.VISIT_GAME_ROLL]: validate(EmptySchema, (client: Client) => {
      const player = this.authedPlayer(client as VillageClient);
      if (player) this.visitGames?.roll(player.userId);
    }),
    [MESSAGE.VISIT_GAME_LEAVE]: validate(EmptySchema, (client: Client) => {
      const player = this.authedPlayer(client as VillageClient);
      if (player) this.visitGames?.leave(player.userId);
    }),
    [MESSAGE.HOME_HELP_SET]: validate(HomeHelpSchema, (client: Client, { enabled }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.setHelp(client, player, enabled).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.HOME_PLOT_HELP_WATER]: validate(HomePlotSchema, (client: Client, { requestId, plotId }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.helpWater(client, player, { requestId, plotId }).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.HOME_PLOT_HARVEST]: validate(HomePlotSchema, (client: Client, { requestId, plotId }) => {
      const player = this.authedPlayer(client as VillageClient);
      if (!player) return;
      if (!this.homeFarm) return this.sendFarmOff(client);
      void this.homeFarm.harvest(client, player, { requestId, plotId }).catch((e) => console.error('[homeFarm]', e));
    }),
    [MESSAGE.PET_RENAME]: validate(PetRenameSchema, (client: Client, msg) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.petCare) return client.send(EVENT.PET_CARE_RESULT, { ok: false, action: 'rename', message: '지금은 반려동물을 돌볼 수 없어요.' } satisfies PetCareResultEvent);
      void this.petCare.rename(client, player, msg as PetRenameMessage).catch((e) => console.error('[petRename]', e));
    }),
    [MESSAGE.QUEST_START]: validate(QuestNpcSchema, (client: Client, { villagerId }) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.quests) return client.send(EVENT.QUEST_RESULT, { ok: false, action: 'start', code: 'unavailable', message: '지금은 부탁을 받을 수 없어요.' } satisfies QuestResultEvent);
      void this.quests.start(client, player, villagerId).catch((e) => console.error('[questStart]', e));
    }),
    [MESSAGE.QUEST_CLAIM]: validate(QuestNpcSchema, (client: Client, { villagerId }) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.quests) return client.send(EVENT.QUEST_RESULT, { ok: false, action: 'claim', code: 'unavailable', message: '지금은 보상을 받을 수 없어요.' } satisfies QuestResultEvent);
      void this.quests.claim(client, player, villagerId).catch((e) => console.error('[questClaim]', e));
    }),
    [MESSAGE.DAILY_START]: validate(QuestNpcSchema, (client: Client, { villagerId }) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.daily) return client.send(EVENT.DAILY_RESULT, { ok: false, action: 'start', villagerId, code: 'unavailable', message: '지금은 오늘의 부탁을 받을 수 없어요.' } satisfies DailyResultEvent);
      void this.daily.start(client, player, villagerId).catch((e) => console.error('[dailyStart]', e));
    }),
    [MESSAGE.DAILY_CLAIM]: validate(QuestNpcSchema, (client: Client, { villagerId }) => {
      const player = this.activePlayer(client);
      if (!player) return;
      if (!this.daily) return client.send(EVENT.DAILY_RESULT, { ok: false, action: 'claim', villagerId, code: 'unavailable', message: '지금은 보상을 받을 수 없어요.' } satisfies DailyResultEvent);
      void this.daily.claim(client, player, villagerId).catch((e) => console.error('[dailyClaim]', e));
    }),
    [MESSAGE.FISH_CAST]: validate(EmptySchema, (client: Client) => {
      const player = this.villagePlayer(client, 'fish');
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
    [MESSAGE.BUG_CATCH]: validate(BugCatchSchema, (client: Client, { bugId }) => {
      const player = this.villagePlayer(client, 'bug');
      if (player) void this.activities.catchBug(client, player, bugId).catch((e) => console.error('[bug]', e));
    }),
    // 업데이트 1: 집 안 은색 동전도 같은 메시지 → 공간(마을/그 집) 확인은 Activities.gather 가 장소 정의로 한다
    [MESSAGE.GATHER]: validate(GatherSchema, (client: Client, { spotId }) => {
      const player = this.activePlayer(client);
      if (player) void this.activities.gather(client, player, spotId).catch((e) => console.error('[gather]', e));
    }),
    [MESSAGE.THROW_COIN]: validate(EmptySchema, (client: Client) => {
      const player = this.villagePlayer(client, 'wish');
      if (player) void this.activities.wish.throwCoin(client, player).catch((e) => console.error('[wish]', e));
    }),
    [MESSAGE.GARDEN]: validate(GardenSchema, (client: Client, { plotId, action, seedId }) => {
      const player = this.villagePlayer(client, 'garden');
      if (player) void this.activities.garden(client, player, plotId, action, seedId).catch((e) => console.error('[garden]', e));
    }),
    // ── 집 입장·퇴장 (서버가 위치·건물 종류·상태를 확인하고 공간을 바꾼다) ──
    [MESSAGE.ENTER_HOUSE]: validate(EnterHouseSchema, (client: Client, { buildingId }) => {
      this.handleHouse(client, 'enter', buildingId);
    }),
    [MESSAGE.EXIT_HOUSE]: validate(EmptySchema, (client: Client) => {
      this.handleHouse(client, 'exit');
    }),
    // ── 업데이트 3-A: 광산 들어가기·나가기 (입구·출구 거리와 상태는 서버가 가진 값으로 확인) ──
    [MESSAGE.ENTER_MINE]: validate(EmptySchema, (client: Client) => {
      this.handleMine(client, 'enter');
    }),
    [MESSAGE.EXIT_MINE]: validate(EmptySchema, (client: Client) => {
      this.handleMine(client, 'exit');
    }),
    // ── 업데이트 8-3A: 모험의 숲 들어가기·나가기 (광산과 같은 방식) ──
    // ── 업데이트 8-3B: 공격·기술 (의도만. 대상·데미지·쿨다운·MP 는 CombatSystem 이 서버 값으로) ──
    [MESSAGE.ATTACK]: validate(EmptySchema, (client: Client) => {
      const player = this.activePlayer(client);
      if (player) this.combat.use(client, player, 'attack');
    }),
    [MESSAGE.SKILL]: validate(SkillSchema, (client: Client, { skillId }) => {
      const player = this.activePlayer(client);
      if (player) this.combat.use(client, player, skillId);
    }),
    [MESSAGE.ENTER_ADVENTURE]: validate(EmptySchema, (client: Client) => {
      this.handleAdventure(client, 'enter');
    }),
    [MESSAGE.EXIT_ADVENTURE]: validate(EmptySchema, (client: Client) => {
      this.handleAdventure(client, 'exit');
    }),
    // 업데이트 23-C: 수정 동굴 (숲 포탈 ↔ 동굴 출구)
    [MESSAGE.ENTER_CAVE]: validate(EmptySchema, (client: Client) => {
      this.handleCave(client, 'enter');
    }),
    [MESSAGE.EXIT_CAVE]: validate(EmptySchema, (client: Client) => {
      this.handleCave(client, 'exit');
    }),
    // 업데이트 24-B: 깊은 광산 (광산 1층 포탈 ↔ 깊은 광산 출구 포탈)
    [MESSAGE.ENTER_DEEP_MINE]: validate(EmptySchema, (client: Client) => {
      this.handleDeepMine(client, 'enter');
    }),
    [MESSAGE.EXIT_DEEP_MINE]: validate(EmptySchema, (client: Client) => {
      this.handleDeepMine(client, 'exit');
    }),
    // ── 업데이트 4단계: 가구 앉기·눕기·일어나기 (자리·위치·방향은 서버가 공용 가구 데이터로 정한다) ──
    [MESSAGE.USE_FURNITURE]: validate(UseFurnitureSchema, (client: Client, { furnitureId, spot }) => {
      this.handleUseFurniture(client, furnitureId, spot);
    }),
    [MESSAGE.LEAVE_FURNITURE]: validate(EmptySchema, (client: Client) => {
      this.handleLeaveFurniture(client);
    }),
    // ── 개인 집 시스템 2단계: 내 개인 집 정보 (메시지 내용은 읽지 않는다 — 소유자는 인증된 사용자) ──
    [MESSAGE.GET_MY_HOME]: validate(EmptySchema, (client: Client) => {
      void this.handleGetMyHome(client as VillageClient);
    }),
    // ── 개인 집 시스템 3단계: 내 개인 집에 들어가기 (내용은 읽지 않는다 — 어느 집인지는 서버가 인증된 사용자로 정한다) ──
    [MESSAGE.ENTER_HOME]: validate(EmptySchema, (client: Client) => {
      void this.handleEnterHome(client as VillageClient).catch((e) => console.error('[home]', e));
    }),
    // ── 개인 집 시스템 4-3단계: 내 집 꾸미기 (값 검사는 처리 함수에서 — 잘못된 값으로 연결을 끊지 않는다) ──
    [MESSAGE.PLACE_HOME_FURNITURE]: validate(HomeEditSchema, (client: Client, msg) => {
      void this.handleHomeEdit(client as VillageClient, 'place', msg).catch((e) => console.error('[home edit]', e));
    }),
    [MESSAGE.MOVE_HOME_FURNITURE]: validate(HomeEditSchema, (client: Client, msg) => {
      void this.handleHomeEdit(client as VillageClient, 'move', msg).catch((e) => console.error('[home edit]', e));
    }),
    [MESSAGE.REMOVE_HOME_FURNITURE]: validate(HomeEditSchema, (client: Client, msg) => {
      void this.handleHomeEdit(client as VillageClient, 'remove', msg).catch((e) => console.error('[home edit]', e));
    }),
    // ── 개인 집 시스템 4-6단계: 집 초대 (상태 관리만 — 수락해도 아직 집으로 옮기지 않는다) ──
    [MESSAGE.INVITE_TO_HOME]: validate(HomeInviteSchema, (client: Client, msg) => {
      this.handleInviteToHome(client as VillageClient, msg);
    }),
    [MESSAGE.ACCEPT_HOME_INVITE]: validate(HomeInviteSchema, (client: Client, msg) => {
      this.handleHomeInviteReply(client as VillageClient, 'accept', msg);
    }),
    [MESSAGE.DECLINE_HOME_INVITE]: validate(HomeInviteSchema, (client: Client, msg) => {
      this.handleHomeInviteReply(client as VillageClient, 'decline', msg);
    }),
    [MESSAGE.CANCEL_HOME_INVITE]: validate(HomeInviteSchema, (client: Client, msg) => {
      this.handleHomeInviteReply(client as VillageClient, 'cancel', msg);
    }),
    // ── 개인 집 시스템 4-7단계: 손님 내보내기 (주인만, 자기 집 안에서) ──
    [MESSAGE.KICK_HOME_VISITOR]: validate(HomeInviteSchema, (client: Client, msg) => {
      this.handleKickVisitor(client as VillageClient, msg);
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
    // 업데이트 9: 예전에 길을 막는 자리에 놓인 장식물은 부딪히지 않게 (통과 가능) 하고 로그만 남긴다
    for (const d of this.state.decorations.values()) {
      const reason = decorationPathBlockReason(d.x, d.z, decorationColliderRadius(d.itemId));
      if (reason) console.warn(`[village ${this.villageId}] 장식물 ${d.id}(${d.itemId}) 이 지나다니는 자리(${d.x.toFixed(1)}, ${d.z.toFixed(1)})에 있어서 충돌을 껐어요.`);
    }
    this.refreshDecorationColliders();
    this.villageColliders.setVillagers(villageVillagers(this.state.villagers));
    // 업데이트 8-3A: 모험의 숲 몬스터 (숲에 아무도 없으면 멈춰 있다)
    this.monsters = new MonsterSystem(this.state.monsters);
    this.monsters.init(Date.now());
    // 업데이트 8-3B: 전투 (몬스터가 때리는 순간은 MonsterSystem 이 알려 준다)
    this.combat = new CombatSystem({
      villageId: this.villageId,
      attackMultiplier: (sessionId) => this.consumables?.attackMultiplier(sessionId) ?? 1,
      repo: VillageRoom.monsterRepo,
      monsters: this.monsters,
      now: () => Date.now(),
      random: Math.random,
      players: () => this.state.players.entries(),
      sendToSpace: (space, type, payload) => {
        for (const c of this.clients) if (this.state.players.get(c.sessionId)?.space === space) c.send(type, payload);
      },
      sendToSession: (sessionId, type, payload) => this.sendToSession(sessionId, type, payload),
      sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
      sendProgress: (userId, progress) => this.sendProgress(userId, progress),
      afterTrackedEvent: (userId) => this.daily?.afterTrackedEvent(userId),
      revive: (sessionId, player) => this.reviveAtFountain(sessionId, player),
      fainted: (sessionId, player) => {
        this.movement.resetQueue(sessionId);
        if (player.emote) this.setEmote(sessionId, '');
      },
      setTimeout: (fn, ms) => this.clock.setTimeout(fn, ms),
      titleGranted: (userId) => {
        if (this.collection) void this.collection.sendState(userId);
      },
    });
    this.monsters.onAttack = (monsterId, sessionId) => this.combat.monsterAttack(monsterId, sessionId);
    // 업데이트 17: 보스 땅 쿵 + 오늘 이미 잡혔는지 (서버가 다시 켜져도 같은 날 다시 나오지 않게)
    this.monsters.onSlamStart = (monsterId, x, z) => this.combat.bossSlamStart(monsterId, x, z);
    this.monsters.onSlamHit = (monsterId, x, z) => this.combat.bossSlam(monsterId, x, z);
    // 업데이트 23-C: 수정 골렘왕의 수정 비
    this.monsters.onRainStart = (monsterId, circles, windupMs) => this.combat.bossRainStart(monsterId, circles, windupMs);
    this.monsters.onRainHit = (monsterId, circles) => this.combat.bossRain(monsterId, circles);
    if (VillageRoom.monsterRepo) {
      const checkedAt = Date.now();
      // 업데이트 23-C: 보스마다 따로 확인 (고목왕·수정 골렘왕)
      for (const kind of BOSS_KINDS) {
        VillageRoom.monsterRepo
          .bossDefeated(this.villageId, bossDayKey(checkedAt), kind)
          .then((defeated) => {
            if (defeated && bossDayKey(Date.now()) === bossDayKey(checkedAt)) this.monsters.markBossDefeated(Date.now(), kind);
          })
          .catch((e) => console.error(`[boss] 오늘 잡혔는지 확인 실패 (${kind})`, e));
      }
    }
    if (!VillageRoom.activityRepo) throw new Error('activityRepo 가 설정되지 않았어요.');
    this.activities = new Activities({
      villageId: this.villageId,
      state: this.state,
      repo: VillageRoom.activityRepo,
      wishRepo: VillageRoom.wishRepo,
      villagers: this.villagers,
      timing: VillageRoom.timing,
      setTimeout: (fn, ms) => this.clock.setTimeout(fn, ms),
      now: () => Date.now(),
      random: () => Math.random(), // 테스트가 Math.random 을 고정할 수 있게 매번 부른다
      sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
      sendProgress: (userId, progress) => this.sendProgress(userId, progress),
      afterTrackedEvent: (userId) => this.daily?.afterTrackedEvent(userId),
      onEventActivity: (userId, activity) => this.events?.addPoints(userId, activity),
      eventLine: () => this.events?.current()?.event.villagerLine ?? null,
      onBugsChanged: () => this.refreshViews(),
      friendTalk: (userId, villagerId) => this.friendship?.talk(userId, villagerId) ?? Promise.resolve(null),
    });
    if (VillageRoom.friendshipRepo) {
      this.friendship = new FriendshipSystem({
        villageId: this.villageId,
        repo: VillageRoom.friendshipRepo,
        now: () => Date.now(),
        villagerPosition: (id) => this.villagers.position(id),
        villagerReact: (id, player, love) => this.villagers.talk(id, player, Date.now(), love ? 'happy' : 'wave'),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
        titleGranted: (userId) => {
          if (this.collection) void this.collection.sendState(userId);
        },
      });
    }
    if (VillageRoom.eventRepo) {
      this.events = new EventSystem({
        villageId: this.villageId,
        repo: VillageRoom.eventRepo,
        now: () => VillageRoom.eventClock(),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
        userIds: () => [...this.state.players.values()].filter((p) => p.connected).map((p) => p.userId),
      });
      // 이벤트가 열리고 닫히는 때를 접속자에게 알리고, 바뀐 점수를 저장
      this.clock.setInterval(() => this.events?.tick(), 30_000);
    }
    // 업데이트 21-C: 방문 놀이 (가위바위보·주사위). 집 안 둘의 자리·시간 초과를 1초마다 확인한다
    if (VillageRoom.visitGameRepo) {
      this.visitGames = new VisitGameSystem({
        repo: VillageRoom.visitGameRepo,
        now: () => Date.now(),
        random: () => Math.random(),
        pairOf: (userId) => this.visitPairOf(userId),
        sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
      });
      this.clock.setInterval(() => this.visitGames?.tick(), 1_000);
      // 손님이 들어오거나 나가면 바로 다시 확인 (셋 이상이 되거나 한쪽이 나가면 판이 끝난다)
      this.homeVisits.onChange = () => this.visitGames?.revalidate();
    }
    if (VillageRoom.questRepo) {
      this.quests = new QuestSystem({
        villageId: this.villageId,
        repo: VillageRoom.questRepo,
        villagerPosition: (id) => this.villagers.position(id),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        onClaimed: (userId, villagerId, questId) => void this.friendship?.questDone(userId, villagerId, { questId }),
      });
    }
    if (VillageRoom.dailyQuestRepo) {
      this.daily = new DailyQuestSystem({
        villageId: this.villageId,
        repo: VillageRoom.dailyQuestRepo,
        now: () => Date.now(),
        villagerPosition: (id) => this.villagers.position(id),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
        userIds: () => [...this.state.players.values()].filter((p) => p.connected).map((p) => p.userId),
        onClaimed: (userId, villagerId, day) => void this.friendship?.questDone(userId, villagerId, { day }),
      });
      // 한국 시간 자정이 지나면 접속자 모두에게 새 게시판
      this.clock.setInterval(() => this.daily?.tick(), 60_000);
    }
    if (VillageRoom.shopRepo) {
      this.shop = new ShopSystem({
        villageId: this.villageId,
        repo: VillageRoom.shopRepo,
        readStorage: (userId) => (VillageRoom.homeRepo ? this.readStorage(VillageRoom.homeRepo, userId) : Promise.resolve(null)),
        villagerPosition: (id) => this.villagers.position(id),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        sendPets: (userId, pets) => this.pets?.publish(userId, pets),
        afterTrackedEvent: (userId) => this.daily?.afterTrackedEvent(userId),
      });
    }
    if (VillageRoom.smithRepo) {
      this.smith = new SmithSystem({
        villageId: this.villageId,
        repo: VillageRoom.smithRepo,
        villagerPosition: (id) => this.villagers.position(id),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        random: () => Math.random(),
        // 업데이트 23-D: 마검 탄생 — 같은 마을 모두에게 (이름표 이름은 입장 때 거른 값)
        announceMagicSword: (sessionId, player) => this.publish({ kind: 'magicsword', ...this.who(sessionId, player) }),
        applyEquipment: (userId, eq) => {
          this.state.players.forEach((p) => {
            if (p.userId === userId) {
              this.combat.applyEquipment(p, eq.weapon, eq.armor, eq.weaponPlus ?? 0);
              p.tools = toolsToMask(eq.tools ?? []);
            }
          });
        },
      });
    }
    if (VillageRoom.consumableRepo) {
      this.consumables = new ConsumableSystem({
        repo: VillageRoom.consumableRepo,
        now: () => Date.now(),
        isFainted: (sessionId) => this.combat.isFainted(sessionId),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        setAction: (sessionId, player, action, ms) => this.activities.setAction(sessionId, player, action, ms),
      });
    }
    if (VillageRoom.cookingRepo) {
      this.cooking = new CookingSystem({
        villageId: this.villageId,
        repo: VillageRoom.cookingRepo,
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        setAction: (sessionId, player, action, ms) => this.activities.setAction(sessionId, player, action, ms),
        wait: (ms) => new Promise<void>((resolve) => this.clock.setTimeout(resolve, ms)),
      });
    }
    if (VillageRoom.collectionRepo) {
      this.collection = new CollectionSystem({
        villageId: this.villageId,
        repo: VillageRoom.collectionRepo,
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
        showTitle: (userId, titleId) => {
          this.state.players.forEach((p) => {
            if (p.userId === userId) p.title = titleId ?? '';
          });
        },
      });
    }
    if (VillageRoom.outfitRepo) {
      this.outfits = new OutfitSystem({
        villageId: this.villageId,
        repo: VillageRoom.outfitRepo,
        villagerPosition: (id) => this.villagers.position(id),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
        showOutfit: (userId, outfit) => {
          this.state.players.forEach((p) => {
            if (p.userId !== userId) return;
            p.hat = outfit.hat;
            p.top = outfit.top;
            p.acc = outfit.acc;
            p.bottom = outfit.bottom;
          });
        },
      });
    }
    if (VillageRoom.friendsRepo) {
      this.friends = new FriendsSystem({
        villageId: this.villageId,
        repo: VillageRoom.friendsRepo,
        now: () => Date.now(),
        player: (sessionId) => this.state.players.get(sessionId),
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
        broadcast: (type, payload) => this.broadcast(type, payload),
        showHeart: (sessionId) => this.setEmote(sessionId, 'heart'),
        announceGift: (from, to, itemId, quantity) => this.announceGift(from, to, itemId, quantity),
      });
    }
    if (VillageRoom.homeFarmRepo) {
      this.homeFarm = new HomeFarmSystem({
        repo: VillageRoom.homeFarmRepo,
        now: () => Date.now(),
        random: () => Math.random(),
        isFainted: (sessionId) => this.combat.isFainted(sessionId),
        ownHomeSpace: (player) => (this.inOwnHome(player) ? (this.homeSpaces.get(player.userId) ?? null) : null),
        guestOwner: (player) => this.homeVisits.get(player.userId)?.ownerUserId ?? null,
        balconyBlocked: (userId) => this.balconyBlockedReason(userId),
        onBalconyBuilt: (userId) => this.applyBalconyBuilt(userId),
        sendTo: (sessionId, type, payload) => this.sendToSession(sessionId, type, payload),
        sendToSpace: (space, type, payload) => {
          for (const c of this.clients) {
            if (this.state.players.get(c.sessionId)?.space === space) c.send(type, payload);
          }
        },
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        setAction: (sessionId, player, action, ms) => this.activities.setAction(sessionId, player, action, ms),
      });
    }
    if (VillageRoom.petRepo) {
      this.pets = new PetSystem({
        villageId: this.villageId,
        repo: VillageRoom.petRepo,
        sendToUser: (userId, type, payload) => this.sendToUser(userId, type, payload),
        showPet: (userId, kind, name) => {
          this.state.players.forEach((p) => {
            if (p.userId !== userId) return;
            p.pet = kind ?? '';
            p.petName = kind ? safePetName(name, kind) : '';
          });
        },
      });
      // 업데이트 19-A: 간식·이름·친밀도 (내 반려동물 목록은 PetSystem 이 들고 있다)
      const pets = this.pets;
      this.petCare = new PetCareSystem({
        repo: VillageRoom.petRepo,
        now: () => Date.now(),
        isFainted: (sessionId) => this.combat.isFainted(sessionId),
        pets,
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        react: (ownerSessionId, owner, reaction, seed) => this.sendPetReaction(ownerSessionId, owner, reaction, ownerSessionId, owner.name, seed),
        random: () => Math.random(),
      });
      // 업데이트 19-B: 보물 찾기 (주인이 마을 야외에서 걸은 거리로)
      this.petTreasure = new PetTreasureSystem({
        repo: VillageRoom.petRepo,
        now: () => Date.now(),
        random: () => Math.random(),
        isFainted: (sessionId) => this.combat.isFainted(sessionId),
        pets,
        sendProgress: (userId, progress) => this.sendProgress(userId, progress),
        sendTo: (sessionId, type, payload) => this.clients.find((c) => c.sessionId === sessionId)?.send(type, payload),
        resolveSpot: (x, z) => {
          const rules = this.villageColliders.options();
          return resolveCollisions({ x, z }, undefined, rules.colliders, rules.bounds);
        },
        react: (ownerSessionId, owner, reaction) => this.sendPetReaction(ownerSessionId, owner, reaction, ownerSessionId, owner.name),
      });
    }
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

    this.hide = new HideSeekSystem({
      now: () => Date.now(),
      random: () => Math.random(),
      newId: () => randomUUID(),
      members: () => {
        const out: { sessionId: string; player: PlayerState }[] = [];
        this.state.players.forEach((player, sessionId) => {
          if (player.connected && isHideSeekSpace(player.space)) out.push({ sessionId, player });
        });
        return out;
      },
      teleport: (sessionId, pose) => this.teleportInSpace(sessionId, pose),
      refreshViews: () => this.refreshViews(),
      send: (sessionId, type, payload) => this.sendToSession(sessionId, type, payload),
      sendProgress: (userId, progress) => this.sendProgress(userId, progress),
      reject: (sessionId, reason) => this.sendToSession(sessionId, EVENT.REJECTED, { action: 'hide', reason } satisfies RejectedEvent),
      later: (ms, fn) => void this.clock.setTimeout(fn, ms),
      repo: VillageRoom.hideSeekRepo,
      timings: () => VillageRoom.hideSeekTimings,
      log: (message) => console.log(`[village ${this.villageId}] ${message}`),
    });

    this.setPatchRate(PATCH_INTERVAL_MS);
    this.setFixedTimestep((ctx) => {
      // 업데이트 9: 주민 충돌체를 이번 틱 자리로 (배열은 그대로 두고 자리만 고친다)
      // 업데이트 25-C: 마을 주민만 (상점 안 포근이는 마을 사람과 부딪히지 않는다 — 상점 안은 계산대가 막는다)
      this.villageColliders.setVillagers(villageVillagers(this.state.villagers));
      const villageOptions = this.villageColliders.options();
      // 업데이트 25-C: 공간까지 넘긴다 (주민은 같은 공간 사람만 피한다)
      const people: { x: number; z: number; space: string }[] = [];
      this.state.players.forEach((player, sessionId) => {
        if (!player.connected) return;
        // 업데이트 8-3B: 기절(HP 0) 중에는 움직이지 않는다 (보낸 입력은 버린다)
        if (player.hp <= 0) {
          this.movement.resetQueue(sessionId);
          player.moving = false;
          return;
        }
        // 업데이트 20-C: 자리에 숨은 사람·세는 동안의 술래는 움직이지 않는다 (보낸 입력은 버린다)
        if (this.hide.isFrozen(sessionId)) {
          this.movement.resetQueue(sessionId);
          player.moving = false;
          return;
        }
        // 마을과 집 안은 벽·이동 범위가 다르다 (클라 예측 이동도 같은 규칙을 쓴다)
        // 마을에서는 주민·장식물에도 부딪힌다 (업데이트 9). 반려동물·다른 플레이어는 통과
        const beforeX = player.x;
        const beforeZ = player.z;
        this.movement.step(sessionId, player, ctx.dt, player.space ? movementOptionsFor(player.space) : villageOptions);
        this.petTreasure?.onTick(sessionId, player, player.x - beforeX, player.z - beforeZ);
        people.push({ x: player.x, z: player.z, space: player.space });
        // 걷기 시작하면 앉기·춤추기 같은 몸 동작은 끝난다
        if (player.moving && player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(sessionId, '');
        // 걷기 시작하면 낚시 등 하던 활동도 멈춘다
        this.activities.onTick(sessionId, player, this.clients.find((c) => c.sessionId === sessionId));
      });
      // 주민은 사람을 밀지 않는다: 사람 앞에서는 멈춘다
      this.hide.step(ctx.dt);
      this.villagers.step(ctx.dt, Date.now(), people);
      // 업데이트 23-C: 모험의 숲·수정 동굴 (몬스터는 자기 공간에 사람이 있을 때만 움직인다)
      this.monsters.step(ctx.dt, Date.now(), [...this.connectedIn(ADVENTURE_SPACE), ...this.connectedIn(CAVE_SPACE)]);
      this.combat.step();
      // 채집 장소: 다시 나타날 시각이 지난 곳을 되돌린다 (장소마다 타이머를 만들지 않는다)
      this.activities.stepWorld();
    }, SERVER_TICK_HZ);
    console.log(`[village ${this.villageId}] 방 생성 (${this.roomId})`);
  }

  async onJoin(client: VillageClient, _options: Partial<JoinOptions>) {
    const { userId } = client.auth;
    // 캐릭터·위치·진행 상황은 DB 가 기준 (클라가 보낸 값을 쓰지 않음). 처음이면 DB 가 새로 만든다
    let entered;
    // 업데이트 8-3C: 내 장비 (못 읽으면 맨손으로 들어온다 — 장비는 DB 에 그대로 있다)
    const smithRepo = VillageRoom.smithRepo;
    const equipmentLoad: Promise<Equipment> = smithRepo
      ? smithRepo.equipment(userId).catch((e) => {
          console.error(`[village ${this.villageId}] 장비 불러오기 실패:`, e);
          return NO_EQUIPMENT;
        })
      : Promise.resolve(NO_EQUIPMENT);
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
    // 업데이트 22-A: 입은 옷·산 옷 (예전 DB 면 키가 없다 → 옷 없이)
    const dress = parseOutfitState({ outfit: entered.outfit, owned: entered.ownedOutfits });
    // 아래(이어받기 ~ 플레이어 추가)는 한 동기 구간이어야 하므로 장비는 여기서 미리 기다린다
    const equipment = await equipmentLoad;

    // 같은 사용자가 이미 방에 있으면(다른 창, 재접속 대기 중) 그 캐릭터를 넘겨받는다 — 방의 위치가 DB 보다 최신
    // 넘겨받으면 집 안에 있던 상태도 그대로 (들어가기 전 마을 위치는 userId 기준으로 보관 중)
    const takenOver = this.takeOverExisting(userId);
    // 광산(업데이트 3-A)·모험의 숲(업데이트 8-3A)도 집처럼 이어받는다
    const space =
      takenOver && (getHouseInterior(takenOver.space) || isMineSpace(takenOver.space) || isAdventureSpace(takenOver.space) || isCaveSpace(takenOver.space) || isDeepMineSpace(takenOver.space) || isHideSeekSpace(takenOver.space)) ? takenOver.space : '';
    // 새로 들어올 때는 저장된 "마을" 위치에서만 시작한다 (마을 밖 좌표 = 실내 좌표 등은 쓰지 않음)
    const saved = entered.position && isVillagePosition(entered.position.x, entered.position.z) ? entered.position : null;
    let start = takenOver && (space || isVillagePosition(takenOver.x, takenOver.z)) ? takenOver : saved ?? this.freeSpawnPoint();
    const rules = space ? movementOptionsFor(space) : this.villageColliders.options();
    start = { ...start, ...resolveCollisions({ x: start.x, z: start.z }, undefined, rules.colliders, rules.bounds) };
    if (!takenOver && entered.position) this.positions.markSaved(userId, entered.position.x, entered.position.z);

    const player = new PlayerState({
      userId,
      name: safeCharacterName(normalizeName(character.name)),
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
      space,
    });
    player.weaponTier = equipment.weapon;
    player.armorTier = equipment.armor;
    player.weaponPlus = equipment.weapon === 5 ? (equipment.weaponPlus ?? 0) : 0;
    player.tools = toolsToMask(equipment.tools ?? []);
    // 넘겨받았으면 그 캐릭터가 입던 옷이 최신일 수 있지만, DB 가 기준이라 같은 값이다
    player.hat = dress.outfit.hat;
    player.top = dress.outfit.top;
    player.acc = dress.outfit.acc;
    player.bottom = dress.outfit.bottom;
    this.combat.initPlayer(player);
    this.state.players.set(client.sessionId, player);
    this.movement.add(client.sessionId);
    // 이 사람에게 보낼 플레이어 목록 (개인 집 안의 다른 사람은 넣지 않는다). 첫 전체 상태도 이 view 로 걸러진다
    client.view = new StateView();
    this.refreshViews(client);
    // 다른 창에서 넘겨받았으면 방문 상태도 새 연결로 (4-7단계). 캐릭터를 만든 것과 같은 동기 구간에서 해야
    // 그 사이에 주인이 나가도 새 연결의 손님이 함께 마을로 돌아간다
    if (takenOver) this.resumeVisitState(client, player);
    console.log(`[village ${this.villageId}] 입장: ${player.name} (${userId}) — ${this.state.players.size}명${entered.isNew ? ' (첫 접속, 선물 지급)' : ''}`);

    // 나에게만: 저장된 진행 상황 / 모두 같은 값: 마을 정보 / 최근 대화
    client.send(EVENT.PLAYER_DATA, { progress: entered.progress, isNew: entered.isNew } satisfies PlayerDataEvent);
    if (this.villageInfo) client.send(EVENT.VILLAGE_INFO, this.villageInfo);
    client.send(EVENT.SOCIAL_HISTORY, this.history.recent());
    this.activities.sendGatherState(client);
    // Stage 5-4: 내 퀘스트 진행 (DB 에서 읽은 최신 값, 나에게만)
    if (this.quests) void this.quests.sendState(client, userId);
    // 업데이트 8-2: 오늘의 부탁 게시판과 내 진행 (나에게만)
    if (this.daily) void this.daily.sendState(userId);
    // 업데이트 26-B: 주민들과의 친밀도 (나에게만)
    if (this.friendship) void this.friendship.sendState(userId);
    // 업데이트 21-B: 지금 열린 마을 이벤트와 내 진행 (나에게만)
    if (this.events) void this.events.sendState(userId).catch((e) => console.error('[event]', e));
    // 업데이트 6-1A: 내 반려동물 (나에게만)
    if (this.pets) void this.pets.sendState(client, userId);
    // 업데이트 10: 받은 도감 보상·이름표 칭호 (나에게만 상태, 칭호는 모두에게)
    if (this.collection) void this.collection.sendState(userId);
    // 업데이트 22-A: 입은 옷·산 옷 (나에게만)
    client.send(EVENT.OUTFIT_STATE, dress);
    // 업데이트 18: 마을 게시판 쪽지 (나에게만 — 바뀌면 모두에게 다시 온다)
    if (this.friends) void this.friends.sendState(client, userId).catch((e) => console.error('[board]', e));
    if (!takenOver) this.publish({ kind: 'join', ...this.who(client.sessionId, player) });
    // 숨바꼭질 숲에서 다른 창으로 이어받았으면 숲 사람으로 다시 알린다 (판 참가는 이어지지 않고 구경부터)
    if (isHideSeekSpace(player.space)) this.hide.onEnter(client.sessionId);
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
    // 이 연결이 받은 초대는 정리한다 (보낸 초대는 재접속을 기다리는 동안 남겨 둔다 — 그동안 새 초대·수락은 막힌다)
    this.homeInvites.dropSession(sessionId, 'target');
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
    // 끊긴 동안 다른 사람이 집에 드나들었을 수 있다 → 다시 받을 전체 상태 전에 보이는 목록을 맞춘다
    this.refreshViews(client);
    // 손님이면 집 배치를, 주인이면 손님 목록을 다시 보낸다 (4-7단계)
    this.resumeVisitState(client, player);
    this.resumeSentInvites(client, player);
    console.log(`[village ${this.villageId}] 재접속: ${player.name}`);
  }

  /** 완전히 나감 (창 닫기, 재접속 시간 초과, 다른 창으로 넘어감) */
  onLeave(client: VillageClient) {
    const sessionId = client.sessionId;
    this.replacedSessions.delete(sessionId);
    this.removePlayer(sessionId, true);
    // 이 연결의 보이는 목록을 비운다 (같은 view 번호를 다음 사람이 물려받아도 아무것도 보이지 않게)
    client.view?.dispose();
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
    // 초대는 메모리에만 있다: 타이머와 함께 모두 지운다
    this.homeInvites.dispose();
    for (const userId of [...this.homeSpaces.keys()]) this.releaseHome(userId);
    this.homeVisits.clear();
    this.visitGames?.dispose();
    // 채집 장소 상태는 메모리에만 있다 (다음에 방이 열리면 모두 다시 나와 있다)
    this.activities?.dispose();
    this.hide?.dispose();
    await this.events?.dispose().catch((e) => console.error('[event]', e));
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
    // 이 연결이 보내거나 받은 초대를 정리한다 (다른 창이 넘겨받아도 — 새 연결은 예전 연결의 초대를 쓸 수 없다)
    this.homeInvites.dropSession(sessionId, 'any');
    if (remember) {
      // 집 안에서 떠나도 저장은 마을 위치로 (실내 좌표는 DB 에 넣지 않는다)
      const pose = this.savedVillagePose(player);
      if (pose) void this.positions.leave({ userId: player.userId, ...pose });
      this.houses.forget(player.userId);
      this.lastHomeRequestAt.delete(player.userId);
      // 손님이었으면 방문 기록을 지우고 주인의 손님 목록을 고친다 (다른 창이 넘겨받는 경우는 그 창이 이어 간다)
      const visit = this.homeVisits.get(player.userId);
      if (visit && visit.guestSessionId === sessionId) {
        this.homeVisits.remove(player.userId);
        this.sendVisitors(visit.ownerUserId);
      }
      // 개인 집 실내 등록도 푼다 — 손님이 있으면 먼저 모두 마을로 돌려보낸 뒤 (다른 창이 넘겨받는 경우는 그 창이 계속 집 안에 있으므로 그대로)
      this.releaseHome(player.userId);
      this.publish({ kind: 'leave', ...this.who(sessionId, player) });
    }
    // 앉아 있던 자리를 비운다 (다른 창이 넘겨받는 경우에도 — 넘겨받는 쪽은 서서 시작한다)
    this.furniture.release(sessionId, player);
    this.state.players.delete(sessionId);
    // 이 사람의 마지막 창이 닫혔으면 이벤트 점수를 저장해 둔다 (다른 창이 남아 있으면 그대로)
    if (![...this.state.players.values()].some((p) => p.userId === player.userId)) {
      this.events?.release(player.userId);
      this.friendship?.release(player.userId);
    }
    if (isHideSeekSpace(player.space)) this.hide.onLeave(sessionId);
    this.movement.remove(sessionId);
    this.emoteTimers.get(sessionId)?.clear();
    this.emoteTimers.delete(sessionId);
    this.lastEmoteAt.delete(sessionId);
    this.lastGreetAt.delete(sessionId);
    this.lastPetAt.delete(sessionId);
    this.jumps.remove(sessionId);
    this.activities.removeSession(sessionId);
    this.combat.removeSession(sessionId);
    this.consumables?.removeSession(sessionId);
    this.petCare?.removeSession(sessionId);
    this.petTreasure?.removeSession(sessionId);
    console.log(`[village ${this.villageId}] 퇴장: ${player.name} — ${this.state.players.size}명`);
  }

  private takeOverExisting(userId: string): { x: number; z: number; rotY: number; space: string } | undefined {
    for (const [sessionId, player] of this.state.players) {
      if (player.userId !== userId) continue;
      // 앉거나 누워 있었으면 가구 바깥의 설 자리에서 이어 간다 (가구 충돌체 안에서 시작하지 않게)
      const position = { ...this.furniture.standPose(player), space: player.space };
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

  /** 이 공간(집)에 있는 다른 사람들의 위치 */
  private playersIn(space: string, except?: PlayerState): { x: number; z: number }[] {
    return [...this.state.players.values()].filter((p) => p !== except && p.space === space).map((p) => ({ x: p.x, z: p.z }));
  }

  /** 이 공간에 있는 연결된 사람들의 위치 (몬스터가 쫓을 대상 — 업데이트 8-3A). 기절한 사람은 빼고 (8-3B) */
  private connectedIn(space: string): { x: number; z: number; id: string; space: string }[] {
    const out: { x: number; z: number; id: string; space: string }[] = [];
    this.state.players.forEach((p, sessionId) => {
      if (p.connected && p.space === space && p.hp > 0) out.push({ x: p.x, z: p.z, id: sessionId, space });
    });
    return out;
  }

  /** 업데이트 8-3B: 기절에서 깨어남 → 마을 분수 옆 빈자리로 (출구 확인 없이). 보이는 목록·예측 이동을 새로 맞춘다 */
  private reviveAtFountain(sessionId: string, player: PlayerState) {
    const pose = fountainRevivePoint(this.playersIn(VILLAGE_SPACE, player));
    if (!this.houses.reviveToVillage(player, pose, Date.now())) return;
    this.movement.resetQueue(sessionId);
    this.refreshViews();
    this.sendToSession(sessionId, EVENT.SPACE_RESULT, { ok: true, space: VILLAGE_SPACE } satisfies SpaceResultEvent);
    console.log(`[village ${this.villageId}] ${player.name}: 기절했다가 분수 옆에서 깨어남`);
  }

  /** 마을 전용 활동(낚시·채집·텃밭·주민 대화)용: 집 안이면 거절 알림을 보내고 null */
  private villagePlayer(client: Client, action: RejectedEvent['action']): PlayerState | null {
    const p = this.activePlayer(client);
    if (p && p.space) {
      this.reject(client, { action, reason: villageOnlyReason(p.space) });
      return null;
    }
    // 광장 벤치에 앉아 있는 동안에는 마을 활동을 하지 않는다 (먼저 일어나기)
    if (p && isSeated(p)) {
      this.reject(client, { action, reason: '앉거나 누운 채로는 할 수 없어요. 먼저 일어나 주세요.' });
      return null;
    }
    return p;
  }

  // ───────────── 저장 도우미 ─────────────

  /** 저장할 마을 위치. 광장 벤치에 앉아 있으면 일어날 자리를 저장한다 (다음 입장 때 벤치 충돌체 안에서 시작하지 않게) */
  private savedVillagePose(p: PlayerState) {
    return p.space === VILLAGE_SPACE && isSeated(p) ? this.furniture.standPose(p) : this.houses.villagePose(p);
  }

  /** 지금 방에 있는 사람들의 "마을" 위치 (주기 저장용 — 집 안이면 들어가기 전 마을 위치) */
  private activePositions() {
    return [...this.state.players.values()].flatMap((p) => {
      const pose = this.savedVillagePose(p);
      return pose ? [{ userId: p.userId, ...pose }] : [];
    });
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

  /**
   * 업데이트 9: 장식물이 바뀌면 부딪히는 충돌체를 다시 만든다 (플레이어 이동 + 주민 산책).
   * 지나다니는 자리에 있는 예전 장식물은 빼서 통과할 수 있게 둔다 (새로 놓을 때는 그런 자리를 거절한다).
   */
  private refreshDecorationColliders() {
    const solid = solidDecorations([...this.state.decorations.values()]);
    if (this.villageColliders.setDecorations(solid)) this.villagers?.setObstacles(this.villageColliders.decorationColliders);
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
    this.refreshDecorationColliders();
  }

  private async handlePlaceDecoration(client: VillageClient, msg: z.infer<typeof PlaceDecorationSchema>) {
    const player = this.state.players.get(client.sessionId);
    if (!player || !player.connected) return;
    if (player.space) return this.reject(client, { action: 'decoration', reason: villageOnlyReason(player.space) });
    if (!isDecorationId(msg.itemId)) return this.reject(client, { action: 'decoration', reason: '모르는 장식물이에요.' });
    // 놓는 자리는 서버가 가진 내 위치 기준으로 다시 검사
    // 업데이트 9: 장식물은 부딪히므로 지나다니는 곳·누가(사람·주민) 서 있는 자리에는 놓지 않는다
    const occupants: { x: number; z: number; radius?: number }[] = [];
    this.state.players.forEach((p) => {
      if (p.connected && !p.space) occupants.push({ x: p.x, z: p.z });
    });
    this.state.villagers.forEach((v) => occupants.push({ x: v.x, z: v.z, radius: VILLAGER_COLLIDER_RADIUS }));
    const spot = checkDecorationSpot(msg.x, msg.z, player, [...this.state.decorations.values()], { itemId: msg.itemId, occupants });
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
    if (player.space) return this.reject(client, { action: 'decoration', reason: villageOnlyReason(player.space) });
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
      if (r.code === 'not_found') {
        this.state.decorations.delete(id);
        this.refreshDecorationColliders();
      }
      return this.reject(client, { action: 'decoration', reason: DECORATION_ERRORS[r.code] ?? '장식물을 치울 수 없어요.' });
    }
    this.state.decorations.delete(id);
    this.refreshDecorationColliders();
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
    if (this.hide.isConcealed(client.sessionId)) return this.reject(client, { action: 'chat', reason: '숨바꼭질 중에는 쉿! 조용히 해요. 🤫' });
    const checked = sanitizeChatText(raw);
    if (!checked.ok) return this.reject(client, { action: 'chat', reason: checked.reason });
    const decision = this.chatLimiter.check(player.userId, checked.text);
    if (!decision.ok) return this.reject(client, { action: 'chat', reason: decision.reason, retryInMs: decision.retryInMs });
    // 23-B: 욕은 숲 낱말로 바꿔 모두에게 같은 글로 보낸다 (막거나 벌주지 않는다)
    const text = filterProfanity(checked.text, { maxLength: CHAT_MAX_LENGTH }).text;
    this.publish({ kind: 'chat', ...this.who(client.sessionId, player), text });
  }

  private handleGreet(client: VillageClient, targetSessionId: string) {
    const from = this.state.players.get(client.sessionId);
    if (!from) return;
    // 숨바꼭질: 숨은 사람은 인사하지 않고, 내가 볼 수 없는 사람은 없는 사람과 똑같이 답한다 (거리 검사보다 먼저 — 가까운지 아닌지로 알아내지 못하게)
    if (this.hide.isConcealed(client.sessionId)) return this.reject(client, { action: 'greet', reason: '숨바꼭질 중에는 쉿! 조용히 해요. 🤫' });
    const to = this.visibleTarget(client.sessionId, from, targetSessionId);
    // 다른 공간(마을 ↔ 집 안, 다른 집)에 있는 사람에게는 인사할 수 없다
    if (!to || targetSessionId === client.sessionId || !to.connected || to.space !== from.space) {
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
    const event = {
      kind: 'greet' as const,
      ...this.who(client.sessionId, from),
      targetUserId: to.userId,
      targetSessionId,
      targetName: to.name,
    };
    // 개인 집 안의 인사는 같은 집 안 사람에게만 (서버가 가진 공간 기준). 방 전체 방송·최근 기록에는 남기지 않는다
    // → 마을·다른 집 사람은 누가 누구 집에 함께 있는지 알 수 없다. 마을·공용 집 인사는 지금처럼 모두에게
    if (isHomeSpace(from.space)) {
      const stamped = this.history.stamp(event);
      for (const c of this.clients) {
        if (this.state.players.get(c.sessionId)?.space === from.space) c.send(EVENT.SOCIAL, stamped);
      }
      return;
    }
    this.publish(event);
  }

  /**
   * 업데이트 6-1C: 반려동물 쓰다듬기. 서버가 가진 값으로만 확인한다 — 대상이 반려동물을 데리고 다니는지(PlayerState.pet),
   * 같은 공간인지, 주인과의 거리(반려동물 위치는 화면마다 그리므로 주인 기준 + 여유), 쿨다운.
   * 반응은 서버가 고르고, 그 공간에 있는 사람들에게만 보낸다 (다른 집·광산에는 보내지 않는다). 저장할 것은 없다.
   */
  private handlePetInteract(client: VillageClient, targetSessionId: string) {
    const from = this.state.players.get(client.sessionId);
    if (!from) return;
    // 숨바꼭질 숲에서는 반려동물이 따라다니지 않는다 — 숲 안 사람이 대상이면 없는 반려동물과 똑같이 답한다
    const owner = isHideSeekSpace(from.space) ? undefined : this.visibleTarget(client.sessionId, from, targetSessionId);
    if (!owner || !isPetKind(owner.pet) || owner.space !== from.space) {
      return this.reject(client, { action: 'pet', reason: '쓰다듬을 반려동물을 찾을 수 없어요.' });
    }
    if (Math.hypot(from.x - owner.x, from.z - owner.z) > PET_INTERACT_SERVER_RANGE) {
      return this.reject(client, { action: 'pet', reason: '조금 더 가까이 가 주세요.' });
    }
    const now = Date.now();
    const since = now - (this.lastPetAt.get(client.sessionId) ?? 0);
    if (since < PET_INTERACT_COOLDOWN_MS) return; // 연타는 조용히 무시
    this.lastPetAt.set(client.sessionId, now);
    // 업데이트 19-A: 내 반려동물이면 친밀도 단계가 오를수록 반응이 늘어나고 친밀도가 오른다. 남의 반려동물은 예전 그대로
    const own = targetSessionId === client.sessionId && this.petCare !== null;
    const pool: readonly PetReaction[] = own ? this.petCare!.touchReactions(from) : PET_REACTIONS;
    const reaction = pool[Math.floor(Math.random() * pool.length)];
    this.sendPetReaction(targetSessionId, owner, reaction, client.sessionId, from.name);
    if (own) void this.petCare!.afterTouch(client, from).catch((e) => console.error('[petTouch]', e));
  }

  /** 업데이트 19-A: 반려동물 반응을 그 반려동물과 같은 공간에 있는 사람들에게 (쓰다듬기·간식 공용) */
  private sendPetReaction(ownerSessionId: string, owner: PlayerState, reaction: PetReaction, bySessionId: string, byName: string, seed?: number) {
    if (!isPetKind(owner.pet)) return;
    const event: PetReactionEvent = { ownerSessionId, kind: owner.pet, reaction, bySessionId, byName, ...(seed === undefined ? {} : { seed }) };
    for (const c of this.clients) {
      if (this.state.players.get(c.sessionId)?.space === owner.space) c.send(EVENT.PET_REACTION, event);
    }
  }

  /**
   * 업데이트 18: "선물했어요" 한 줄. 인사와 같은 규칙 — 개인 집 안이면 그 집 사람에게만 (기록에 남기지 않음),
   * 그 밖에는 마을 모두에게. 선물 쪽지 내용은 넣지 않는다 (받은 사람에게만 간다).
   */
  private announceGift(from: { sessionId: string; player: PlayerState }, to: { sessionId: string; player: PlayerState }, itemId: string, quantity: number) {
    const event = {
      kind: 'gift' as const,
      ...this.who(from.sessionId, from.player),
      targetUserId: to.player.userId,
      targetSessionId: to.sessionId,
      targetName: to.player.name,
      itemId,
      quantity,
    };
    if (isHomeSpace(from.player.space)) {
      const stamped = this.history.stamp(event);
      for (const c of this.clients) {
        if (this.state.players.get(c.sessionId)?.space === from.player.space) c.send(EVENT.SOCIAL, stamped);
      }
      return;
    }
    this.publish(event);
  }

  /** 같은 방(=같은 마을) 모두에게 보내고 최근 기록에 남긴다 */
  private publish(event: Omit<SocialEvent, 'id' | 'at'>) {
    this.broadcast(EVENT.SOCIAL, this.history.add(event));
  }

  /**
   * 광산 들어가기·나가기 (업데이트 3-A). 검사는 HouseSystem(서버 위치·상태)이 하고, 여기서는 집 출입과 같은 정리를 한다.
   * 광산 안 사람은 클라에서 같은 공간 사람끼리만 그려진다 (공용 집과 같은 처리).
   */
  private handleMine(client: Client, kind: 'enter' | 'exit') {
    const player = this.state.players.get(client.sessionId);
    const now = Date.now();
    const result =
      kind === 'enter'
        ? this.houses.enterMine(player, now, this.jumps.isAirborne(client.sessionId, now), this.playersIn(MINE_SPACE, player))
        : this.houses.exitMine(player, now);
    if (!result.ok || !player) {
      const reason = result.ok ? '플레이어를 찾을 수 없어요.' : result.reason;
      client.send(EVENT.SPACE_RESULT, { ok: false, space: player?.space ?? '', reason } satisfies SpaceResultEvent);
      return;
    }
    this.movement.resetQueue(client.sessionId);
    if (player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
    this.refreshViews();
    client.send(EVENT.SPACE_RESULT, { ok: true, space: result.space } satisfies SpaceResultEvent);
    console.log(`[village ${this.villageId}] ${player.name}: ${result.space ? '광산에 들어감' : '광산에서 마을로 나옴'}`);
  }

  /** 모험의 숲 들어가기·나가기 (업데이트 8-3A). 광산과 같은 정리 */
  private handleAdventure(client: Client, kind: 'enter' | 'exit') {
    const player = this.state.players.get(client.sessionId);
    const now = Date.now();
    // 업데이트 8-3B: 기절 중에는 드나들 수 없다 (곧 분수 옆에서 깨어난다)
    const result: { ok: true; space: string } | { ok: false; reason: string } =
      player && player.hp <= 0
        ? { ok: false, reason: '어질어질… 잠깐 쉬었다가 움직여요. 💫' }
        : kind === 'enter'
        ? this.houses.enterAdventure(player, now, this.jumps.isAirborne(client.sessionId, now), this.playersIn(ADVENTURE_SPACE, player))
        : this.houses.exitAdventure(player, now);
    if (!result.ok || !player) {
      const reason = result.ok ? '플레이어를 찾을 수 없어요.' : result.reason;
      client.send(EVENT.SPACE_RESULT, { ok: false, space: player?.space ?? '', reason } satisfies SpaceResultEvent);
      return;
    }
    this.movement.resetQueue(client.sessionId);
    if (player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
    this.refreshViews();
    client.send(EVENT.SPACE_RESULT, { ok: true, space: result.space } satisfies SpaceResultEvent);
    console.log(`[village ${this.villageId}] ${player.name}: ${result.space ? '모험의 숲에 들어감' : '모험의 숲에서 마을로 나옴'}`);
  }

  /** 업데이트 23-C: 수정 동굴 들어가기(숲 포탈)·나가기(숲 포탈 앞으로). 모험의 숲과 같은 정리 */
  private handleCave(client: Client, kind: 'enter' | 'exit') {
    const player = this.state.players.get(client.sessionId);
    const now = Date.now();
    const result: { ok: true; space: string } | { ok: false; reason: string } =
      player && player.hp <= 0
        ? { ok: false, reason: '어질어질… 잠깐 쉬었다가 움직여요. 💫' }
        : kind === 'enter'
        ? this.houses.enterCave(player, now, this.jumps.isAirborne(client.sessionId, now), this.playersIn(CAVE_SPACE, player))
        : this.houses.exitCave(player, now);
    if (!result.ok || !player) {
      const reason = result.ok ? '플레이어를 찾을 수 없어요.' : result.reason;
      client.send(EVENT.SPACE_RESULT, { ok: false, space: player?.space ?? '', reason } satisfies SpaceResultEvent);
      return;
    }
    this.movement.resetQueue(client.sessionId);
    if (player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
    this.refreshViews();
    client.send(EVENT.SPACE_RESULT, { ok: true, space: result.space } satisfies SpaceResultEvent);
    console.log(`[village ${this.villageId}] ${player.name}: ${kind === 'enter' ? '수정 동굴에 들어감' : '수정 동굴에서 숲으로 나옴'}`);
  }

  /** 업데이트 24-B: 깊은 광산 들어가기(1층 포탈)·나가기(1층 포탈 앞으로). 광산과 같은 정리 */
  private handleDeepMine(client: Client, kind: 'enter' | 'exit') {
    const player = this.state.players.get(client.sessionId);
    const now = Date.now();
    const result =
      kind === 'enter'
        ? this.houses.enterDeepMine(player, now, this.jumps.isAirborne(client.sessionId, now), this.playersIn(MINE2_SPACE, player))
        : this.houses.exitDeepMine(player, now);
    if (!result.ok || !player) {
      const reason = result.ok ? '플레이어를 찾을 수 없어요.' : result.reason;
      client.send(EVENT.SPACE_RESULT, { ok: false, space: player?.space ?? '', reason } satisfies SpaceResultEvent);
      return;
    }
    this.movement.resetQueue(client.sessionId);
    if (player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
    this.refreshViews();
    client.send(EVENT.SPACE_RESULT, { ok: true, space: result.space } satisfies SpaceResultEvent);
    console.log(`[village ${this.villageId}] ${player.name}: ${kind === 'enter' ? '깊은 광산에 들어감' : '깊은 광산에서 광산으로 나옴'}`);
  }

  /**
   * 숨바꼭질 숲 들어가기·나가기 (업데이트 20-C). 정자 문 앞이나 두리 가까이에서만 (서버가 가진 위치로 잰다). 모험의 숲과 같은 정리.
   * 나가기: 숲 출구 앞에서만 — 자리에 숨은 사람은 먼저 나와야 한다 (움직일 수 없다)
   */
  private handleHideSeek(client: Client, kind: 'enter' | 'exit') {
    const player = this.state.players.get(client.sessionId);
    const now = Date.now();
    const fail = (reason: string) => client.send(EVENT.SPACE_RESULT, { ok: false, space: player?.space ?? '', reason } satisfies SpaceResultEvent);
    if (!player) return fail('플레이어를 찾을 수 없어요.');
    if (player.hp <= 0) return fail('어질어질… 잠깐 쉬었다가 움직여요. 💫');
    if (kind === 'enter') {
      const blocked = player.space === VILLAGE_SPACE ? this.hide.entryBlocked() : null;
      if (blocked) return fail(blocked);
    } else if (this.hide.isFrozen(client.sessionId)) {
      return fail('숨어 있을 땐 나갈 수 없어요. 먼저 나와 주세요. 🌿');
    }
    const duri = this.villagers.position('duri');
    const nearDuri = !!duri && Math.hypot(player.x - duri.x, player.z - duri.z) <= TALK_RANGE + 0.6;
    const result =
      kind === 'enter'
        ? this.houses.enterHideSeek(player, now, this.jumps.isAirborne(client.sessionId, now), this.playersIn(HIDE_SPACE, player), nearDuri)
        : this.houses.exitHideSeek(player, now);
    if (!result.ok) return fail(result.reason);
    this.movement.resetQueue(client.sessionId);
    if (player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
    client.send(EVENT.SPACE_RESULT, { ok: true, space: result.space } satisfies SpaceResultEvent);
    if (kind === 'enter') {
      this.refreshViews();
      this.hide.onEnter(client.sessionId);
    } else {
      this.hide.onLeave(client.sessionId);
    }
    console.log(`[village ${this.villageId}] ${player.name}: ${result.space ? `${HIDE_NAME}에 들어감` : `${HIDE_NAME}에서 마을로 나옴`}`);
  }

  /** 숨바꼭질 숲 안에 있는 연결에서 온 요청이면 시스템을 돌려준다 (아니면 조용히 무시) */
  private inForest(client: Client): HideSeekSystem | null {
    const p = this.state.players.get(client.sessionId);
    return p && p.connected && isHideSeekSpace(p.space) ? this.hide : null;
  }

  /**
   * 같은 공간 안에서 서버가 자리를 옮김 (숨기·나오기·정자로 돌아오기). 대기 입력을 비우고, 그 사람의 화면이
   * 예측 이동을 새 자리로 맞추도록 알린다. 다른 사람에게 가는 것은 상태 동기화(view 에 있는 사람만)뿐이다.
   */
  private teleportInSpace(sessionId: string, pose: { x: number; z: number; rotY: number }) {
    const p = this.state.players.get(sessionId);
    if (!p) return;
    p.x = pose.x;
    p.z = pose.z;
    p.rotY = pose.rotY;
    p.moving = false;
    this.movement.resetQueue(sessionId);
    if (p.emote && EMOTE_INFO[p.emote as Emote]?.body) this.setEmote(sessionId, '');
    this.sendToSession(sessionId, EVENT.HIDE_POSE, { x: pose.x, z: pose.z, rotY: pose.rotY, lastInputSeq: p.lastInputSeq } satisfies HidePoseEvent);
  }

  /**
   * 집 입장·퇴장. 검사는 HouseSystem(서버가 가진 위치·상태 기준)이 하고, 여기서는 승인 뒤 정리를 한다:
   * 대기 중인 이동 입력 비우기, 몸 동작 감정 표현 끝내기, 결과를 보낸 사람에게 알리기.
   * 위치가 크게 바뀌므로 클라의 예측 이동은 공간이 바뀐 것을 보고 새 위치로 통째로 맞춘다.
   */
  private handleHouse(client: Client, kind: 'enter' | 'exit', buildingId = '') {
    const player = this.state.players.get(client.sessionId);
    const now = Date.now();
    // 개인 집 손님(4-7단계): 나갈 자리를 마을의 다른 사람과 겹치지 않게 고른다
    const visit = player && kind === 'exit' ? this.homeVisits.get(player.userId) : undefined;
    const isGuest = !!visit && !!player && visit.guestSessionId === client.sessionId && visit.space === player.space;
    // 개인 집 주인: 나갈 수 있는지 먼저 보고, 손님을 모두 마을로 돌려보낸 뒤 나간다 (실내 등록은 맨 마지막에 releaseHome 이 푼다)
    if (kind === 'exit' && player && !isGuest && this.homeVisits.count(player.userId) > 0 && this.inOwnHome(player)) {
      const check = this.houses.checkExit(player, now);
      if (check.ok) this.returnAllGuests(player.userId, 'owner_left');
    }
    const result =
      kind === 'enter'
        ? this.houses.enter(player, buildingId, now, this.jumps.isAirborne(client.sessionId, now), this.playersIn(buildingId, player))
        : this.houses.exit(player, now, isGuest ? this.villageOccupied(player) : undefined);
    if (!result.ok || !player) {
      const reason = result.ok ? '플레이어를 찾을 수 없어요.' : result.reason;
      client.send(EVENT.SPACE_RESULT, { ok: false, space: player?.space ?? '', reason } satisfies SpaceResultEvent);
      return;
    }
    this.movement.resetQueue(client.sessionId);
    if (player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
    if (isGuest && visit) {
      // 손님이 직접 나옴: 가구 자리(혹시 남았으면)·방문 기록 정리, 손님에게 방문 끝, 주인에게 손님 목록
      this.furniture.release(client.sessionId, player);
      this.homeVisits.remove(player.userId);
      this.sendToSession(client.sessionId, EVENT.HOME_VISIT_ENDED, {
        space: visit.space,
        reason: 'left',
        message: visitEndMessage('left', visit.ownerName),
      } satisfies HomeVisitEndedEvent);
      this.sendVisitors(visit.ownerUserId);
    } else if (kind === 'exit' && !result.space) {
      // 개인 집에서 나왔으면 실내 등록을 풀고, 모두에게 다시 보이게 한다 (손님은 위에서 먼저 돌려보냈다)
      this.releaseHome(player.userId);
    }
    this.refreshViews();
    client.send(EVENT.SPACE_RESULT, { ok: true, space: result.space } satisfies SpaceResultEvent);
    const where = isHomeSpace(result.space) ? '개인 집' : result.space;
    console.log(`[village ${this.villageId}] ${player.name}: ${result.space ? `${where} 에 들어감` : '마을로 나옴'}`);
  }

  /**
   * 내 개인 집에 들어가기 (개인 집 시스템 3단계).
   * - 어느 집인지: 입장 때 JWT 로 검증한 client.auth.userId 로 DB 에서 찾은 "내 집"뿐. 메시지 내용은 읽지 않는다.
   * - 검사 순서: 위치·상태 검사(입구 앞, 마을, 점프·가구·활동 중 아님) → DB 에서 집 읽기 → 배치 검증(buildHomeInterior)
   *   → DB 를 기다리는 동안 바뀌었을 수 있으니 위치·상태를 한 번 더 검사 → 공간 변경.
   * - 성공하면 다른 사람의 view 에서 나를 뺀다 (refreshViews) → 집 id·실내 좌표가 다른 사람에게 전송되지 않는다.
   * - 결과와 집 배치는 요청한 사람에게만 보낸다.
   */
  private async handleEnterHome(client: VillageClient) {
    const userId = client.auth?.userId;
    const stillHere = () => this.clients.some((c) => c.sessionId === client.sessionId);
    const fail = (reason: string) => {
      if (stillHere()) client.send(EVENT.SPACE_RESULT, { ok: false, space: this.state.players.get(client.sessionId)?.space ?? '', reason } satisfies SpaceResultEvent);
    };
    const player = this.activePlayer(client);
    if (!player || !userId || player.userId !== userId) return fail('플레이어를 찾을 수 없어요.');
    if (this.homeEntering.has(userId)) return; // 같은 사람의 요청을 처리하는 중 — 겹친 요청은 무시
    const now = Date.now();
    const first = this.houses.checkHomeEntry(player, now, this.jumps.isAirborne(client.sessionId, now));
    if (!first.ok) return fail(first.reason);
    const repo = VillageRoom.homeRepo;
    if (!repo) return fail('서버 설정이 끝나지 않았어요.');

    this.homeEntering.add(userId);
    try {
      let r;
      try {
        r = await repo.getOrCreateHome(userId);
      } catch (e) {
        console.error(`[village ${this.villageId}] 개인 집 불러오기 실패:`, e);
        return fail('내 집 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
      if (!r.ok) {
        console.error(`[village ${this.villageId}] 개인 집 불러오기 거절 (${userId}): ${r.code}`);
        return fail('내 집 정보를 불러오지 못했어요.');
      }
      // DB 배치도 그대로 믿지 않는다: 개수·종류·좌표·회전·id 중복·현관 앞이 막히지 않았는지
      const built = buildHomeInterior(r.home);
      if (!built.ok) {
        console.error(`[village ${this.villageId}] 개인 집 배치 검증 실패 (${userId}): ${built.reason}`);
        return fail('내 집 배치에 문제가 있어서 들어갈 수 없어요.');
      }
      // DB 를 기다리는 동안 나갔거나, 다른 창이 넘겨받았거나, 움직였을 수 있다 → 같은 캐릭터인지·위치·상태를 다시 검사
      if (!stillHere() || this.activePlayer(client) !== player) return;
      const at = Date.now();
      const result = this.houses.enterHome(player, built.interior, at, this.jumps.isAirborne(client.sessionId, at));
      if (!result.ok) return fail(result.reason);

      registerDynamicInterior(built.interior, this.homeHolder(userId));
      this.homeSpaces.set(userId, built.interior.id);
      this.homeLayouts.set(userId, r.home);
      // 업데이트 20-A: 발코니 밭을 읽어 둔다 (집 안 사람에게만 보낸다)
      if (this.homeFarm) await this.homeFarm.load(userId, built.interior.id, r.home.balconyBuilt === true);
      if (!stillHere() || this.homeSpaces.get(userId) !== built.interior.id) return;
      this.movement.resetQueue(client.sessionId);
      if (player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
      this.refreshViews();
      // 그리기에 쓸 배치(서버가 검증한 것과 같은 값)를 먼저, 그다음 결과. 보관함은 읽을 수 있을 때만 (못 읽어도 입장은 된다)
      const storage = await this.readStorage(repo, userId);
      if (!stillHere()) return;
      client.send(EVENT.MY_HOME, { ok: true, created: r.created, home: r.home, ...(storage ? { storage } : {}) } satisfies MyHomeEvent);
      client.send(EVENT.SPACE_RESULT, { ok: true, space: result.space } satisfies SpaceResultEvent);
      this.homeFarm?.sendTo(client.sessionId, userId);
      console.log(`[village ${this.villageId}] ${player.name}: 내 집에 들어감`);
    } finally {
      this.homeEntering.delete(userId);
    }
  }

  /** 내 가구 보관함 읽기. 못 읽으면 null (보관함이 없어도 집에는 들어갈 수 있다) */
  private async readStorage(repo: HomeRepo, userId: string): Promise<HomeStorageItem[] | null> {
    try {
      const r = await repo.getStorage(userId);
      return r.ok ? r.storage : null;
    } catch (e) {
      console.error(`[village ${this.villageId}] 가구 보관함 읽기 실패:`, e);
      return null;
    }
  }

  /**
   * 내 집 꾸미기: 놓기·옮기기(돌리기)·넣기 (개인 집 시스템 4-3단계).
   *
   * 누구의 어느 집인지: client.auth.userId 와, 그 사용자가 들어갈 때 서버가 등록한 집(homeSpaces·homeLayouts)뿐.
   * 메시지에 homeId·userId·ownerId 가 있어도 읽지 않는다. 지금은 주인만 꾸밀 수 있다.
   *
   * 순서
   *  1. 사람·장소·상태: 인증된 내 캐릭터가 지금 "내 집" 공간 안, 앉아 있거나 활동 중이 아님
   *  2. 겹친 요청·너무 잦은 요청 → busy (DB 의 revision 검사와 따로 둘 다 지킨다)
   *  3. revision: 서버가 아는 배치 버전과 다르면 conflict → DB 에서 최신 배치·보관함을 다시 읽어 MY_HOME 으로 보낸다
   *  4. 값 해석 → applyHomeLayoutEdit (격자·회전 단계) → checkHomeLayout 으로 "바뀐 뒤의 전체 배치" 검사
   *  5. 사람: 쓰는 중인 가구는 옮기거나 넣지 못하고(in_use), 새 자리가 집 안 캐릭터와 겹치면 안 된다(player_blocked)
   *  6. 여기까지 통과해야 DB 함수를 부른다 (expected revision 과 함께). 클라이언트가 보낸 배열은 어디에도 쓰지 않는다
   *  7. DB 성공 → 그 결과(최신 배치)로 실내를 다시 만들어 등록 (이동 충돌·앉기 자리가 새 배치를 따른다),
   *     같은 집 안 사람에게만 MY_HOME, 보낸 사람에게 결과. 방 상태(schema)에는 아무것도 넣지 않는다 → 다른 사람에게 가지 않는다
   */
  private async handleHomeEdit(client: VillageClient, action: HomeEditAction, raw: Record<string, unknown>) {
    const stillHere = () => this.clients.some((c) => c.sessionId === client.sessionId);
    const reply = (event: HomeEditResultEvent) => {
      if (stillHere()) client.send(EVENT.HOME_EDIT_RESULT, event);
    };
    const userId = client.auth?.userId;
    const player = this.activePlayer(client);
    const failWith = (code: HomeEditCode, revision: number | null) =>
      reply({ ok: false, action, code, reason: HOME_EDIT_REASONS[code], revision });
    if (!player || !userId || player.userId !== userId) return failWith('not_owner', null);

    const space = this.homeSpaces.get(userId);
    const layout = this.homeLayouts.get(userId);
    // 다른 사람의 집 안이면 not_owner (그 집의 revision 은 알려 주지 않는다), 내 집 밖이면 invalid_state
    if (!space || !layout || player.space !== space || homeSpaceId(layout.homeId) !== space) {
      return failWith(isHomeSpace(player.space) && player.space !== space ? 'not_owner' : 'invalid_state', null);
    }
    const fail = (code: HomeEditCode) => failWith(code, this.homeLayouts.get(userId)?.revision ?? null);
    if (isSeated(player) || player.action) return fail('invalid_state');
    if (this.homeEditing.has(userId)) return fail('busy');
    const now = Date.now();
    if (now - (this.lastHomeEditAt.get(userId) ?? -Infinity) < VillageRoom.homeEditCooldownMs) return fail('busy');
    const repo = VillageRoom.homeRepo;
    if (!repo) return fail('internal_error');

    const revision = raw.revision;
    if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 0) return fail('invalid_state');

    // 요청 → 편집 하나 (좌표·회전 단계는 applyHomeLayoutEdit 이 숫자인지·격자·0~3 을 검사한다)
    let edit: HomeLayoutEdit;
    if (action === 'place') {
      if (!isHomeFurnitureKind(raw.kind)) return fail('invalid_furniture');
      edit = { type: 'place', id: PENDING_FURNITURE_ID, kind: raw.kind, x: raw.x as number, z: raw.z as number, rotStep: raw.rotStep as HomeRotStep };
    } else {
      const id = raw.furnitureId;
      if (typeof id !== 'string' || !UUID_PATTERN.test(id)) return fail('invalid_furniture');
      edit = action === 'move' ? { type: 'move', id, x: raw.x as number, z: raw.z as number, rotStep: raw.rotStep as HomeRotStep } : { type: 'remove', id };
    }

    this.homeEditing.add(userId);
    this.lastHomeEditAt.set(userId, now);
    try {
      if (revision !== layout.revision) {
        await this.resyncHome(client, userId, repo);
        return fail('conflict');
      }
      const applied = applyHomeLayoutEdit(layout.furniture, edit);
      if (!applied.ok) return fail(applied.code);
      if (edit.type !== 'place' && (this.furniture.isFurnitureInUse(space, edit.id) || [...this.state.players.values()].some((p) => p.space === space && p.furnitureId === edit.id))) {
        return fail('in_use');
      }
      const checked = checkHomeLayout(applied.furniture);
      if (!checked.ok) return fail(checked.code);
      // 업데이트 20-A: 발코니가 열린 집은 유리문 앞을 가구로 막을 수 없다
      if (layout.balconyBuilt && edit.type !== 'remove') {
        const probe = buildHomeInterior({ ...layout, furniture: applied.furniture.map((f) => (UUID_PATTERN.test(f.id) ? f : { ...f, id: randomUUID() })) });
        if (!probe.ok) return fail('invalid_position');
      }
      let row = null;
      if (edit.type !== 'remove') {
        row = applied.furniture.find((f) => f.id === edit.id)!;
        const collider = furnitureCollider(homeFurniturePiece(row), HOME_ORIGIN);
        if (collider && this.playersIn(space).some((p) => circleOverlapsCollider(p.x, p.z, PLAYER_RADIUS, collider))) return fail('player_blocked');
      }

      // 검사를 모두 통과 → DB (DB 도 revision·소유·수량·방 범위를 한 번 더 검사한다)
      const rotStep = edit.type === 'remove' ? 0 : (edit.rotStep as HomeRotStep);
      const r =
        edit.type === 'place'
          ? await repo.placeFurniture(userId, revision, edit.kind, row!.x, row!.z, rotStep)
          : edit.type === 'move'
            ? await repo.moveFurniture(userId, revision, edit.id, row!.x, row!.z, rotStep)
            : await repo.removeFurniture(userId, revision, edit.id);
      if (!r.ok) {
        if (r.code === 'conflict') await this.resyncHome(client, userId, repo);
        else if (r.code === 'internal_error') console.error(`[village ${this.villageId}] 가구 ${action} 저장 실패 (${userId})`);
        return failWith(r.code, r.revision ?? this.homeLayouts.get(userId)?.revision ?? null);
      }
      this.applyHomeLayout(userId, r.home);
      this.sendMyHome(userId, r.home, r.storage);
      reply({ ok: true, action, furnitureId: r.furnitureId, revision: r.home.revision });
      console.log(`[village ${this.villageId}] ${player.name}: 내 집 가구 ${action} (배치 버전 ${r.home.revision})`);
    } finally {
      this.homeEditing.delete(userId);
    }
  }

  /**
   * 새 배치를 서버에 반영: 실내를 다시 만들어 같은 공간 id 로 바꿔 등록한다.
   * → 이동 규칙(movementOptionsFor)·가구 충돌·앉기 자리가 다음 틱부터 새 배치를 따른다. 플레이어 위치는 건드리지 않는다
   *   (새 가구가 캐릭터와 겹치지 않는 것은 편집 전에 확인했다).
   * 그 사이 집을 나갔으면 아무것도 등록하지 않는다 (DB 에는 저장됐으니 다음 입장 때 새 배치로 들어간다).
   */
  private applyHomeLayout(userId: string, home: MyHome): void {
    const space = this.homeSpaces.get(userId);
    if (!space || space !== homeSpaceId(home.homeId)) return;
    this.homeLayouts.set(userId, home);
    const built = buildHomeInterior(home);
    if (!built.ok) {
      console.error(`[village ${this.villageId}] 편집한 배치로 실내를 만들지 못함 (${userId}): ${built.reason}`);
      return;
    }
    registerDynamicInterior(built.interior, this.homeHolder(userId));
    // 손님 화면도 새 배치로 (배치만 — 보관함·revision 없이, 그 집 손님에게만)
    for (const v of this.homeVisits.visitorsOf(userId)) {
      this.sendToSession(v.guestSessionId, EVENT.HOME_LAYOUT_UPDATE, {
        space,
        template: home.template,
        furniture: home.furniture,
        balconyBuilt: home.balconyBuilt === true,
      } satisfies HomeLayoutUpdateEvent);
    }
  }

  /** 새 배치를 그 집 안에 있는 사람에게만 (보관함은 주인에게만). 다른 사람·마을에는 보내지 않는다 */
  private sendMyHome(userId: string, home: MyHome, storage: HomeStorageItem[] | null): void {
    const space = homeSpaceId(home.homeId);
    for (const c of this.clients) {
      const p = this.state.players.get(c.sessionId);
      if (!p || p.userId !== userId) continue;
      if (p.space !== space && this.homeSpaces.get(userId) !== space) continue;
      c.send(EVENT.MY_HOME, { ok: true, created: false, home, ...(storage ? { storage } : {}) } satisfies MyHomeEvent);
    }
  }

  /** revision 이 어긋났을 때: DB 에서 최신 배치·보관함을 다시 읽어 서버에 반영하고 주인에게 보낸다 */
  private async resyncHome(client: VillageClient, userId: string, repo: HomeRepo): Promise<void> {
    let r;
    try {
      r = await repo.getOrCreateHome(userId);
    } catch (e) {
      console.error(`[village ${this.villageId}] 개인 집 다시 읽기 실패:`, e);
      return;
    }
    if (!r.ok) return;
    this.applyHomeLayout(userId, r.home);
    const storage = await this.readStorage(repo, userId);
    if (this.clients.some((c) => c.sessionId === client.sessionId)) {
      client.send(EVENT.MY_HOME, { ok: true, created: false, home: r.home, ...(storage ? { storage } : {}) } satisfies MyHomeEvent);
    }
  }

  /** 업데이트 20-A: 발코니를 열면 안 되는 이유 (가구가 유리문 앞을 막고 있음). 없으면 null */
  private balconyBlockedReason(userId: string): string | null {
    const layout = this.homeLayouts.get(userId);
    if (!layout) return '내 집 정보를 확인하지 못했어요.';
    const probe = buildHomeInterior({ ...layout, balconyBuilt: true });
    return probe.ok ? null : '유리문 앞의 가구를 먼저 치워 주세요. (뒤쪽 벽 가운데)';
  }

  /** 업데이트 20-A: 발코니가 열렸다 → 서버 배치·실내(이동 범위·충돌)를 새로 만들고 주인·손님 화면에 알린다 */
  private applyBalconyBuilt(userId: string): void {
    const layout = this.homeLayouts.get(userId);
    if (!layout) return;
    const home: MyHome = { ...layout, balconyBuilt: true };
    this.applyHomeLayout(userId, home);
    const repo = VillageRoom.homeRepo;
    void (repo ? this.readStorage(repo, userId) : Promise.resolve(null)).then((storage) => this.sendMyHome(userId, home, storage));
  }

  private sendFarmOff(client: Client): void {
    client.send(EVENT.ACTIVITY_RESULT, { kind: 'garden', ok: false, message: '지금은 발코니를 쓸 수 없어요.' } satisfies ActivityResultEvent);
  }

  /** 이 방이 이 사용자 대신 등록한 개인 집 실내의 주인 표시 */
  private homeHolder(userId: string): string {
    return `${this.roomId}:${userId}`;
  }

  // ───────────── 집 초대 (개인 집 시스템 4-6단계) ─────────────

  /** 초대 요청 실패를 보낸 사람에게만 */
  private replyInvite(client: Client, action: HomeInviteAction, code: HomeInviteCode, inviteId?: string): void {
    if (!this.clients.some((c) => c.sessionId === client.sessionId)) return;
    client.send(EVENT.HOME_INVITE_RESULT, {
      ok: false,
      action,
      code,
      reason: HOME_INVITE_REASONS[code],
      ...(inviteId ? { inviteId } : {}),
    } satisfies HomeInviteResultEvent);
  }

  /** 인증된 사용자와 그 연결의 캐릭터가 같은 사람이면 그 캐릭터 (연결 중일 때만) */
  private authedPlayer(client: VillageClient): PlayerState | null {
    const userId = client.auth?.userId;
    const player = this.activePlayer(client);
    return userId && player && player.userId === userId ? player : null;
  }

  /**
   * 업데이트 21-C: 이 사람이 방문 놀이를 할 수 있는 자리에 있는가 — 자기 집 또는 놀러 간 집 안에 주인과 손님이 "정확히 둘" 이고
   * 둘 다 연결 중이며 그 집 안에 있을 때 그 둘. 서버가 등록한 방문·집 배치로만 판단한다 (클라가 보낸 것은 쓰지 않는다).
   */
  private visitPairOf(userId: string): VisitPair | null {
    const asGuest = this.homeVisits.get(userId);
    const ownerId = asGuest ? asGuest.ownerUserId : userId;
    const visitors = this.homeVisits.visitorsOf(ownerId);
    if (visitors.length !== 1) return null;
    const v = visitors[0]!;
    if (asGuest && v.guestUserId !== userId) return null;
    let ownerHere = false;
    let guestHere = false;
    for (const p of this.state.players.values()) {
      if (!p.connected) continue;
      if (p.userId === ownerId && p.space === v.space && this.inOwnHome(p)) ownerHere = true;
      if (p.userId === v.guestUserId && p.space === v.space) guestHere = true;
    }
    if (!ownerHere || !guestHere) return null;
    return { ownerUserId: ownerId, guestUserId: v.guestUserId, ownerName: v.ownerName, guestName: v.guestName };
  }

  /** 이 사람이 지금 "자기" 개인 집 안에 있는가 (서버가 등록한 집 공간·배치·실내 등록이 모두 맞아야) */
  private inOwnHome(player: PlayerState): boolean {
    const space = this.homeSpaces.get(player.userId);
    const layout = this.homeLayouts.get(player.userId);
    return !!space && !!layout && player.space === space && homeSpaceId(layout.homeId) === space && getHouseInterior(space) !== null;
  }

  /**
   * 초대 보내기. 누가 보내는지 = client.auth.userId, 누구에게 = 이 방의 실제 연결(targetSessionId)과 그 연결의 인증 정보.
   * 메시지의 homeId·ownerId·userId 는 읽지 않는다. 이름으로 찾지 않는다 (같은 이름이 있을 수 있다).
   * 순서: 보낸 사람(인증·내 집 안) → 대상(연결·인증·본인 아님·연결 중·마을) → 중복·정원·쿨다운(HomeInviteSystem)
   */
  private handleInviteToHome(client: VillageClient, raw: Record<string, unknown>): void {
    const fail = (code: HomeInviteCode) => this.replyInvite(client, 'invite', code);
    const owner = this.authedPlayer(client);
    if (!owner) return fail(this.state.players.get(client.sessionId)?.connected === false && client.auth?.userId ? 'owner_reconnecting' : 'not_logged_in');
    if (!this.inOwnHome(owner)) return fail('not_in_own_home');
    const targetSessionId = raw.targetSessionId;
    if (typeof targetSessionId !== 'string' || !INVITE_TOKEN_PATTERN.test(targetSessionId)) return fail('invalid_message');
    if (targetSessionId === client.sessionId) return fail('self_invite');

    const target = this.state.players.get(targetSessionId);
    const targetClient = this.clients.find((c) => c.sessionId === targetSessionId) as VillageClient | undefined;
    if (!target || !targetClient) return fail('target_not_found');
    const targetUserId = targetClient.auth?.userId;
    if (!targetUserId || target.userId !== targetUserId) return fail('target_not_found');
    if (targetUserId === owner.userId) return fail('self_invite');
    if (!target.connected) return fail('target_unavailable');
    // 마을에 있는 사람만 (공용 집·다른 개인 집 안이면 안 된다)
    if (target.space !== '') return fail('target_not_in_village');

    const r = this.homeInvites.create(
      { userId: owner.userId, sessionId: client.sessionId, name: owner.name },
      { userId: targetUserId, sessionId: targetSessionId, name: target.name },
      this.homeVisits.count(owner.userId),
    );
    if (!r.ok) return fail(r.code);
    console.log(`[village ${this.villageId}] ${owner.name}: ${target.name} 님을 집에 초대`);
  }

  /**
   * 초대 수락·거절(수락 철회 포함)·취소. 초대는 inviteId 로 찾되, 요청한 연결이 그 초대의 당사자인지
   * (인증된 userId + 저장된 sessionId) 서버가 확인한다. 수락은 주인이 아직 연결 중이고 자기 집 안에 있는지,
   * 대상이 마을에 있는지도 본다. 수락해도 공간·위치는 바꾸지 않는다 (4-7단계).
   */
  private handleHomeInviteReply(client: VillageClient, action: Exclude<HomeInviteAction, 'invite'>, raw: Record<string, unknown>): void {
    const inviteId = raw.inviteId;
    if (typeof inviteId !== 'string' || !INVITE_TOKEN_PATTERN.test(inviteId)) return this.replyInvite(client, action, 'invalid_message');
    const fail = (code: HomeInviteCode) => this.replyInvite(client, action, code, inviteId);
    const me = this.authedPlayer(client);
    if (!me) return fail('not_logged_in');

    const found = this.homeInvites.find(inviteId, { userId: me.userId, sessionId: client.sessionId }, action === 'cancel' ? 'owner' : 'target');
    if (!found.ok) return fail(found.code);
    const invite = found.invite;
    if (action === 'cancel') return this.homeInvites.cancel(invite);
    if (action === 'decline') return this.homeInvites.decline(invite);

    this.enterAsGuest(client, me, invite, fail);
  }

  /**
   * 초대를 수락하고 그 집에 손님으로 들어가기 (4-7단계).
   * 집은 초대에 저장된 인증된 주인 userId 로 서버가 찾는다 (메시지의 homeId·ownerId 는 읽지 않는다).
   * 순서: 검사를 모두 끝낸 뒤(주인·대상·슬롯·빈자리), 같은 동기 구간에서 방문 등록 → 실내로 옮김 → 초대 소비.
   * 검사에서 걸리면 초대·공간·위치는 그대로다 (초대는 만료 전까지 다시 쓸 수 있다).
   */
  private enterAsGuest(client: VillageClient, me: PlayerState, invite: HomeInvite, fail: (code: HomeInviteCode) => void): void {
    const ownerCheck = this.checkInviteOwner(invite);
    if (ownerCheck) return fail(ownerCheck);
    // 마을에 있는 사람만 (공용 집·자기 집·다른 집 방문 중이면 안 된다)
    if (me.space !== '' || this.homeVisits.get(me.userId)) return fail('target_not_in_village');
    // 자기 집에 들어가는 중(DB 를 기다리는 중) 같은 다른 공간 전환이 진행 중이면 안 된다
    if (this.homeEntering.has(me.userId)) return fail('target_busy');
    const now = Date.now();
    const airborne = this.jumps.isAirborne(client.sessionId, now);
    if (!this.houses.checkGuestEntry(me, now, airborne).ok) return fail('target_busy');

    const ownerUserId = invite.owner.userId;
    const space = this.homeSpaces.get(ownerUserId)!;
    const interior = getHouseInterior(space);
    if (!interior) return fail('owner_not_home');
    // 손님 슬롯: 방문 중 + (이 초대를 뺀) 활성 초대 < 정원. 이 초대가 손님 한 명으로 바뀌므로 합계는 늘지 않는다
    const otherInvites = this.homeInvites.ownedBy(ownerUserId).filter((i) => i !== invite).length;
    if (this.homeVisits.count(ownerUserId) + otherInvites >= VillageRoom.homeInvitePolicy.maxGuests) return fail('house_full');
    // 집 안 사람과 겹치지 않는 입장 자리 (없으면 겹쳐 세우지 않고 거절)
    const spawn = this.houses.guestSpawn(interior, this.playersIn(space, me));
    if (!spawn) return fail('spawn_blocked');

    // ── 여기부터 같은 동기 구간: 방문 등록 → 실내로 옮김 → 초대 소비 (중간에 다른 메시지가 끼어들지 않는다) ──
    const visit = this.homeVisits.add({
      ownerUserId,
      guestUserId: me.userId,
      guestSessionId: client.sessionId,
      guestName: me.name,
      ownerName: invite.owner.name,
      space,
      enteredAt: now,
    });
    if (!visit) return fail('target_not_in_village');
    const entered = this.houses.enterAsGuest(me, interior, spawn, now, airborne);
    if (!entered.ok) {
      this.homeVisits.remove(me.userId);
      return fail('target_busy');
    }
    this.homeInvites.consume(invite);

    this.movement.resetQueue(client.sessionId);
    if (me.emote && EMOTE_INFO[me.emote as Emote]?.body) this.setEmote(client.sessionId, '');
    // 같은 집 사람끼리 서로 보이게 (마을 사람의 view 에서는 빠진다)
    this.refreshViews();
    this.sendVisitHome(visit);
    this.sendToSession(client.sessionId, EVENT.SPACE_RESULT, { ok: true, space } satisfies SpaceResultEvent);
    this.sendVisitors(ownerUserId);
    console.log(`[village ${this.villageId}] ${me.name}: ${invite.owner.name} 님의 집에 놀러 감`);
  }

  // ───────────── 개인 집 손님 (4-7단계) ─────────────

  /** 손님에게 그 집 배치 (그리는 데 필요한 것만: 공간 id·주인 이름·집 모양·가구) */
  private sendVisitHome(visit: HomeVisit): void {
    const layout = this.homeLayouts.get(visit.ownerUserId);
    if (!layout || this.homeSpaces.get(visit.ownerUserId) !== visit.space) return;
    this.sendToSession(visit.guestSessionId, EVENT.VISIT_HOME, {
      space: visit.space,
      ownerName: visit.ownerName,
      template: layout.template,
      furniture: layout.furniture,
      balconyBuilt: layout.balconyBuilt === true,
    } satisfies VisitHomeEvent);
    // 업데이트 20-A: 손님도 발코니 밭은 구경할 수 있다 (주인 집 안에 있는 동안만)
    this.homeFarm?.sendTo(visit.guestSessionId, visit.ownerUserId);
  }

  /** 집 주인에게만: 지금 손님 목록 (방문 식별자 + 이름) */
  private sendVisitors(ownerUserId: string): void {
    const visitors = this.homeVisits.visitorsOf(ownerUserId).map((v) => ({ visitorId: v.visitId, name: v.guestName }));
    this.sendToUser(ownerUserId, EVENT.HOME_VISITORS, { visitors } satisfies HomeVisitorsEvent);
  }

  /**
   * 손님을 마을로 돌려보낸다 (주인이 내보냄·주인이 집을 떠남). 현관 거리·쿨다운은 보지 않는다.
   * 가구 자리 비우기 → 보관한 마을 위치(막혔으면 입구 근처 빈자리)로 → 방문 기록 지우기 → 손님에게 방문 끝.
   * StateView 갱신과 주인 손님 목록은 부르는 쪽이 한 번에 한다.
   */
  private forceReturnGuest(visit: HomeVisit, reason: HomeVisitEndReason): void {
    const sessionId = visit.guestSessionId;
    const player = this.state.players.get(sessionId);
    if (player && player.userId === visit.guestUserId && player.space === visit.space) {
      this.furniture.release(sessionId, player);
      this.houses.forceReturn(player, Date.now(), this.villageOccupied(player));
      this.movement.resetQueue(sessionId);
      if (player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(sessionId, '');
    }
    this.homeVisits.remove(visit.guestUserId);
    this.sendToSession(sessionId, EVENT.HOME_VISIT_ENDED, {
      space: visit.space,
      reason,
      message: visitEndMessage(reason, visit.ownerName),
    } satisfies HomeVisitEndedEvent);
    console.log(`[village ${this.villageId}] ${visit.guestName}: 손님 방문 끝 (${reason})`);
  }

  /** 이 집의 손님을 모두 마을로 (주인이 나가거나 떠날 때 — 실내 등록을 풀기 전에) */
  private returnAllGuests(ownerUserId: string, reason: HomeVisitEndReason): void {
    const guests = this.homeVisits.visitorsOf(ownerUserId);
    if (guests.length === 0) return;
    for (const v of guests) this.forceReturnGuest(v, reason);
    this.refreshViews();
    this.sendVisitors(ownerUserId);
  }

  /**
   * 손님 내보내기. 주인 = client.auth.userId, 자기 집 안에 있을 때만. visitorId 는 이 집의 방문 기록에서만 찾는다
   * (다른 집 손님의 visitorId 로는 찾아지지 않는다). 이미 나간 손님이면 visitor_not_found.
   */
  private handleKickVisitor(client: VillageClient, raw: Record<string, unknown>): void {
    const reply = (event: HomeVisitResultEvent) => this.sendToSession(client.sessionId, EVENT.HOME_VISIT_RESULT, event);
    const fail = (code: HomeInviteCode) => reply({ ok: false, action: 'kick', code, reason: HOME_INVITE_REASONS[code] });
    const owner = this.authedPlayer(client);
    if (!owner) return fail('not_logged_in');
    if (!this.inOwnHome(owner)) return fail('not_in_own_home');
    const visitorId = raw.visitorId;
    if (typeof visitorId !== 'string' || !INVITE_TOKEN_PATTERN.test(visitorId)) return fail('invalid_message');
    const visit = this.homeVisits.find(owner.userId, visitorId);
    if (!visit) return fail('visitor_not_found');
    this.forceReturnGuest(visit, 'kicked');
    this.refreshViews();
    this.sendVisitors(owner.userId);
    reply({ ok: true, action: 'kick', visitorId });
  }

  /**
   * 다른 창으로 넘겨받았거나 다시 연결됐을 때 방문 상태 이어 가기.
   * 손님: 같은 공간에서 이어 가면 방문 기록을 새 연결로 바꾸고 배치를 다시 보낸다. 공간이 달라졌으면 기록을 지운다
   * (예전 연결로 방문 권한이 남지 않게). 주인: 손님 목록을 다시 보낸다.
   */
  private resumeVisitState(client: VillageClient, player: PlayerState): void {
    if (client.auth?.userId !== player.userId) return;
    const visit = this.homeVisits.get(player.userId);
    if (visit) {
      if (player.space === visit.space && getHouseInterior(visit.space)) {
        this.homeVisits.rebind(player.userId, client.sessionId);
        this.sendVisitHome(visit);
      } else {
        this.homeVisits.remove(player.userId);
        this.sendVisitors(visit.ownerUserId);
      }
    }
    if (this.homeVisits.count(player.userId) > 0 && this.inOwnHome(player)) this.sendVisitors(player.userId);
  }

  /**
   * 재접속한 주인에게 아직 대기 중인 보낸 초대를 다시 알려 준다 (4-9단계) — 그 연결 하나에만.
   * 끊긴 동안 클라이언트가 목록을 비우므로, 이게 없으면 남은 초대를 화면에서 취소할 수 없었다.
   * 받은 초대는 끊길 때 서버가 이미 취소하므로 되살리지 않는다.
   */
  private resumeSentInvites(client: VillageClient, player: PlayerState): void {
    if (client.auth?.userId !== player.userId) return;
    const sent = this.homeInvites.pendingSentBy(player.userId, client.sessionId).map((i) => ({
      inviteId: i.id,
      targetName: i.target.name,
      targetSessionId: i.target.sessionId,
      expiresAt: i.expiresAt,
    }));
    client.send(EVENT.HOME_INVITES_SYNC, { sent } satisfies HomeInvitesSyncEvent);
  }

  /** 이 개인 집 공간의 주인 userId (이 방이 등록한 집이 아니면 undefined) */
  private homeOwnerOf(space: string): string | undefined {
    for (const [userId, s] of this.homeSpaces) if (s === space) return userId;
    return undefined;
  }

  /** 마을에 있는 다른 사람들의 위치 (손님이 돌아갈 자리를 고를 때) */
  private villageOccupied(except: PlayerState): { x: number; z: number }[] {
    return this.playersIn('', except);
  }

  /** 그 연결 하나에만 보낸다 (없거나 끊긴 연결이면 보내지 않는다) */
  private sendToSession(sessionId: string, type: string, payload: unknown): void {
    this.clients.find((c) => c.sessionId === sessionId)?.send(type, payload);
  }

  /** 초대한 사람이 여전히 같은 연결로 이 방에 있고, 연결 중이며, 자기 집 안에 있는지. 문제가 있으면 그 코드 */
  private checkInviteOwner(invite: HomeInvite): HomeInviteCode | null {
    const owner = this.state.players.get(invite.owner.sessionId);
    if (!owner || owner.userId !== invite.owner.userId) return 'owner_not_home';
    if (!owner.connected) return 'owner_reconnecting';
    const ownerClient = this.clients.find((c) => c.sessionId === invite.owner.sessionId) as VillageClient | undefined;
    if (!ownerClient || ownerClient.auth?.userId !== invite.owner.userId) return 'owner_reconnecting';
    if (!this.inOwnHome(owner)) return 'owner_not_home';
    return null;
  }

  /** 개인 집 실내 등록 풀기 (나옴·떠남·방 닫힘) */
  private releaseHome(userId: string): void {
    // 손님이 남아 있으면 먼저 모두 마을로 돌려보낸다 (실내 등록을 풀면 손님이 갈 곳 없는 공간에 남게 된다)
    this.returnAllGuests(userId, 'owner_left');
    // 집이 닫히면 그 집으로의 초대도 끝난다 (대상에게 알림)
    this.homeInvites.cancelOwnedBy(userId, (owner) => `${owner.name} 님이 집에서 나와서 초대가 취소되었어요.`);
    const space = this.homeSpaces.get(userId);
    if (!space) return;
    this.homeSpaces.delete(userId);
    this.homeLayouts.delete(userId);
    this.homeFarm?.release(userId);
    releaseDynamicInterior(space, this.homeHolder(userId));
  }

  /**
   * 사람마다 "보여도 되는 플레이어"만 그 사람의 StateView 에 둔다 (개인 집 시스템 3단계).
   * - 나 자신: 언제나
   * - 마을·공용 집에 있는 사람: 모두에게 (이전과 같음)
   * - 개인 집 안에 있는 사람: 같은 개인 집 안에 있는 사람에게만 (지금은 주인 혼자. 초대 손님은 6단계에서 이 규칙에 더한다)
   * view 에서 빠진 플레이어는 공간·좌표·가구 상태 등 어떤 값도 그 사람에게 전송되지 않는다 (화면에서 숨기는 것이 아님).
   * extra: 아직 this.clients 에 들어가기 전인 막 입장한 연결
   */
  private refreshViews(extra?: Client): void {
    const clients = extra && !this.clients.includes(extra) ? [...this.clients, extra] : this.clients;
    for (const c of clients) {
      const view = c.view;
      if (!view) continue;
      const viewer = this.state.players.get(c.sessionId);
      this.state.players.forEach((p, sessionId) => {
        // 숨바꼭질 숲 사람은 같은 숲 안 사람에게만 — 판 중에는 숨은 사람(숨기 전 포함)이 본인 말고 누구에게도 안 보인다 (업데이트 20-C)
        const visible =
          sessionId === c.sessionId ||
          (isHideSeekSpace(p.space)
            ? viewer !== undefined && viewer.space === p.space && this.hide.canView(c.sessionId, sessionId)
            : !isHomeSpace(p.space) || (viewer !== undefined && viewer.space === p.space));
        const has = view.has(p);
        if (visible && !has) view.add(p);
        else if (!visible && has) view.remove(p);
      });
      // 업데이트 22-C: 곤충은 마을 공간에 있는 사람에게만 (집·광산·모험의 숲·숨바꼭질 숲 안에는 보내지 않는다)
      const inVillage = viewer !== undefined && viewer.space === VILLAGE_SPACE;
      this.state.bugs.forEach((b) => {
        const has = view.has(b);
        if (inVillage && !has) view.add(b);
        else if (!inVillage && has) view.remove(b);
      });
    }
  }

  /**
   * 가구에 앉기·눕기. 검사(집 안인지, 이 집의 가구인지, 쓸 수 있는 가구인지, 거리, 빈자리인지, 점프·활동 중인지)는
   * FurnitureSystem 이 서버가 가진 위치·상태로 한다. 승인되면 대기 중인 이동 입력을 비우고 몸 동작 감정 표현을 끝낸다.
   * 결과는 상태 동기화(furnitureAction 등)로 같은 집 사람 모두에게 보이고, 거절만 보낸 사람에게 알린다.
   */
  private handleUseFurniture(client: Client, furnitureId: string, spot: number) {
    const player = this.state.players.get(client.sessionId);
    const now = Date.now();
    // 주인이 이 집 가구를 바꾸는 중(DB 저장을 기다리는 중)이면 잠깐 기다린다 — 옮겨지거나 치워질 가구에 앉지 않게 (4-7단계)
    const homeOwner = player && isHomeSpace(player.space) ? this.homeOwnerOf(player.space) : undefined;
    if (homeOwner && this.homeEditing.has(homeOwner)) return this.reject(client, { action: 'furniture', reason: '잠시 후에 다시 해 주세요.' });
    const result = this.furniture.use(client.sessionId, player, furnitureId, spot, now, this.jumps.isAirborne(client.sessionId, now));
    if (!result.ok || !player) return this.reject(client, { action: 'furniture', reason: result.ok ? '플레이어를 찾을 수 없어요.' : result.reason });
    this.movement.resetQueue(client.sessionId);
    if (player.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
    console.log(`[village ${this.villageId}] ${player.name}: ${furnitureId} ${result.spot.use === 'lie' ? '에 누움' : `${spot}번 자리에 앉음`}`);
  }

  /**
   * 내 개인 집 가져오기 (없으면 기본 템플릿으로 만들기).
   * - 소유자 = 입장 때 JWT 로 검증한 client.auth.userId. 메시지에 무엇이 들어 있어도 쓰지 않는다.
   * - 결과는 요청한 사람에게만 client.send 로 보낸다. 방 상태(schema)에도, 다른 사람에게도 가지 않는다.
   * - 처리 중이면 겹친 요청은 무시하고, 너무 잦은 요청(HOME_REQUEST_COOLDOWN_MS 안)은 거절한다.
   */
  private async handleGetMyHome(client: VillageClient) {
    const player = this.activePlayer(client);
    const userId = client.auth?.userId;
    if (!player || !userId || player.userId !== userId) return;
    const send = (event: MyHomeEvent) => {
      if (this.clients.some((c) => c.sessionId === client.sessionId)) client.send(EVENT.MY_HOME, event);
    };
    if (this.homeRequestsInFlight.has(userId)) return;
    const now = Date.now();
    if (now - (this.lastHomeRequestAt.get(userId) ?? -Infinity) < HOME_REQUEST_COOLDOWN_MS) {
      return send({ ok: false, reason: '잠시 후에 다시 해 주세요.' });
    }
    const repo = VillageRoom.homeRepo;
    if (!repo) return send({ ok: false, reason: '서버 설정이 끝나지 않았어요.' });
    this.homeRequestsInFlight.add(userId);
    this.lastHomeRequestAt.set(userId, now);
    try {
      const r = await repo.getOrCreateHome(userId);
      if (!r.ok) {
        console.error(`[village ${this.villageId}] 개인 집 불러오기 거절 (${userId}): ${r.code}`);
        return send({ ok: false, reason: '내 집 정보를 불러오지 못했어요.' });
      }
      if (r.created) console.log(`[village ${this.villageId}] ${player.name}: 개인 집을 새로 만듦`);
      const storage = await this.readStorage(repo, userId);
      send({ ok: true, created: r.created, home: r.home, ...(storage ? { storage } : {}) });
    } catch (e) {
      console.error(`[village ${this.villageId}] 개인 집 불러오기 실패:`, e);
      send({ ok: false, reason: '내 집 정보를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.' });
    } finally {
      this.homeRequestsInFlight.delete(userId);
    }
  }

  /** 가구에서 일어나기: 서버가 정해 둔 가구 바깥 자리로 옮긴다 (클라가 보낸 위치는 없다) */
  private handleLeaveFurniture(client: Client) {
    const player = this.state.players.get(client.sessionId);
    const result = this.furniture.leave(client.sessionId, player, Date.now());
    if (!result.ok || !player) return this.reject(client, { action: 'furniture', reason: result.ok ? '플레이어를 찾을 수 없어요.' : result.reason });
    this.movement.resetQueue(client.sessionId);
  }

  /**
   * 점프 요청: 서버 시계로 쿨다운(착지 전 재점프 금지)·연결·활동 상태를 확인하고,
   * 승인하면 jumpSeq 를 올려 모두에게 알린다. 거절은 보낸 사람에게만 조용히 알린다(알림창 없음).
   */
  private handleJump(client: Client) {
    const player = this.state.players.get(client.sessionId);
    // 업데이트 8-3B: 기절 중에는 뛰지 않는다
    if (player && player.hp <= 0) return this.reject(client, { action: 'jump', reason: '' });
    if (this.hide.isConcealed(client.sessionId) || this.hide.isFrozen(client.sessionId)) return; // 숨은 사람(숨기 전 포함)·세는 술래는 뛰지 않는다
    const result = this.jumps.tryJump(client.sessionId, player, Date.now());
    if (result === 'ok') {
      // 앉기·춤 같은 몸 동작은 걷기 시작할 때처럼 풀린다
      if (player?.emote && EMOTE_INFO[player.emote as Emote]?.body) this.setEmote(client.sessionId, '');
      return;
    }
    if (result !== 'unknown') this.reject(client, { action: 'jump', reason: '' });
  }

  /**
   * 대상으로 지정된 사람 찾기. 숲 안에서는 내가 볼 수 없는 사람(숨은 사람)을 없는 사람과 똑같이 취급한다 —
   * 호출하는 쪽은 "없음"을 먼저 처리하고 그 다음에 거리 같은 것을 본다.
   */
  private visibleTarget(fromSessionId: string, from: PlayerState, targetSessionId: string): PlayerState | undefined {
    const to = this.state.players.get(targetSessionId);
    if (!to) return undefined;
    if (isHideSeekSpace(from.space) || isHideSeekSpace(to.space)) {
      if (to.space !== from.space || !this.hide.canView(fromSessionId, targetSessionId)) return undefined;
    }
    return to;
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
