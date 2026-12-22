/**
 * 게임 서버(Colyseus) 연결 하나를 관리한다.
 * - 입장(joinOrCreate) / 잠깐 끊김 → SDK 자동 재접속 / 완전히 끊김 → 몇 초 뒤 새로 입장(서버가 마지막 위치로 복귀시켜 줌)
 * - 받은 상태를 두 갈래로 나눈다:
 *   · 자주 바뀌는 위치 → 보간 버퍼(SnapshotBuffer)·내 캐릭터 보정값 (React 리렌더 없음, 3D 쪽이 매 프레임 꺼내 씀)
 *   · 가끔 바뀌는 정보(이름·접속 여부·감정) → networkStore (HUD 가 구독)
 */
import { chopTargetOf, setChoppingTrees } from '../game/world/props/chopState';
import { Client, type Room } from '@colyseus/sdk';
import { clearMonsters, monsterShown, monsterTargets } from '../game/monsters/monsterTargets';
import { useBugStore, type BugView } from '../game/bugs/bugStore';
import { clearCombatFx, receiveHit, receiveHurt, receiveReward, receiveSlam } from '../game/combat/combatFx';
import { useCombatStore } from '../game/combat/combatStore';
import { receiveEatResult } from '../game/combat/eatResult';
import { useSmithStore } from '../smith/smithStore';
import { receiveEnhanceResult } from '../smith/smithActions';
import { useCookingStore } from '../cooking/cookingStore';
import { toastCookResult } from '../cooking/cookingActions';
import { useCollectionStore } from '../collection/collectionStore';
import { useOutfitStore } from '../outfits/outfitStore';
import { useFriendsStore } from '../friends/friendsStore';
import { toastIfClosed } from '../friends/friendsActions';
import {
  CLOSE_CODES,
  EVENT,
  MESSAGE,
  ROOM_NAME,
  JitterTracker,
  PATCH_INTERVAL_MS,
  SnapshotBuffer,
  isEmote,
  isPlayerAction,
  isSpecies,
  isVillagerId,
  isMonsterKind,
  MONSTER_STATES,
  type MonsterStateName,
  type CombatHitEvent,
  type FaintEvent,
  type MonsterRewardEvent,
  type BossNoticeEvent,
  type BossSlamEvent,
  type PlayerHurtEvent,
  type SkillId,
  getCollectible,
  type ActivityResultEvent,
  type QuestResultEvent,
  type DailyResultEvent,
  type DailyStateEvent,
  type QuestStateEvent,
  type ShopResultEvent,
  type MyPetsEvent,
  type PetBuyMessage,
  type PetFeedMessage,
  type PetPlayMessage,
  type PetTreasureClaimMessage,
  type PetTreasureEvent,
  type PetRenameMessage,
  type PetCareResultEvent,
  type PetKind,
  type PetResultEvent,
  type SetActivePetMessage,
  type PetInteractMessage,
  type PetReactionEvent,
  isPetKind,
  isCollectionRewardId,
  type ShopStateEvent,
  type ShopTradeMessage,
  type Emote,
  type FishBiteEvent,
  type GardenPlot,
  type HomeBalconyBuildMessage,
  type HomeFarmEvent,
  type HomePlotMessage,
  type HomePlotPlantMessage,
  type GatherStateEvent,
  type VillagerAction,
  type VillagerTalkEvent,
  type FriendshipStateEvent,
  type VillagerGiftMessage,
  type VillagerGiftResultEvent,
  type InputMessage,
  type JoinOptions,
  type PlayerDataEvent,
  type RejectedEvent,
  type SaveStatusEvent,
  type SocialEvent,
  type SpaceResultEvent,
  type MyHomeEvent,
  type HomeEditResultEvent,
  type HomeInviteEvent,
  type HomeInviteResultEvent,
  type HomeInviteUpdateEvent,
  type HomeLayoutUpdateEvent,
  type HomeVisitEndedEvent,
  type HomeVisitorsEvent,
  type HomeInvitesSyncEvent,
  type HomeVisitResultEvent,
  type VisitHomeEvent,
  type VillageInfoEvent,
  toEquipmentTier,
  toWeaponPlus,
  maskToTools,
  magicSwordNotice,
  type Equipment,
  type SmithCraftMessage,
  type CookMessage,
  type CookResultEvent,
  type BoardPostMessage,
  type BoardResultEvent,
  type BoardStateEvent,
  type GiftReceivedEvent,
  type GiftResultEvent,
  type SendGiftMessage,
  type CollectionClaimMessage,
  type SetTitleMessage,
  type CollectionStateEvent,
  type OutfitBuyMessage,
  type OutfitResultEvent,
  type OutfitState,
  type OutfitStateEvent,
  type OutfitWearMessage,
  sanitizeOutfit,
  sanitizeOwnedOutfits,
  type CollectionResultEvent,
  type UseItemMessage,
  type UseItemResultEvent,
  type CoinShopBuyMessage,
  type GoodsBuyMessage,
  type SmithResultEvent,
  type SmithMakeResultEvent,
  type SmithMakeMessage,
  type EnhanceResultEvent,
  type SwordEnhanceMessage,
  type SmithStateEvent,
  type HideStateEvent,
  type EventResultEvent,
  type VillageEventEvent,
  type VisitGameEvent,
  type VisitGameRewardEvent,
  type HideResultEvent,
  type HideFoundEvent,
  type HideMissEvent,
  type HideDuriEvent,
  type HidePoseEvent,
  isHideSeekSpace,
  getBugDef,
  getBugSpot,
} from '@little-forest/shared';
import { receiveDuri, receiveHidePose, useHideSeekStore } from '../hideseek/hideSeekStore';
import { useProgressStore, type PlacedDecoration } from '../progress/progressStore';
import { usePetStore } from '../pets/petStore';
import { usePetTreasureStore } from '../pets/petTreasureStore';
import { useFriendshipStore } from '../friendship/friendshipStore';
import { receiveFriendship, receiveVillagerGift } from '../friendship/friendshipActions';
import { usePetReactionStore } from '../pets/petReactionStore';
import { receivePetCareResult } from '../pets/petCareResult';
import { useSocialStore } from '../social/socialStore';
import { playSfx } from '../sound/soundscape';
import { GAME_SERVER_URL } from './config';
import { getAccessToken } from '../auth/supabaseClient';
import { useNetworkStore, type NetPlayer } from './networkStore';
import { localJump } from '../game/player/localJump';
import { useActivityStore, villagerTargets, type VillagerView } from '../activity/activityStore';
import { useShopStore } from '../shop/shopStore';
import { useQuestStore } from '../quest/questStore';
import { useUiStore } from '../store/uiStore';
import { isSpaceTransitioning, receiveSpaceResult, runSpaceTransition } from '../game/space/spaceTransition';
import { clearFurniturePending } from '../game/interaction/furniturePending';
import { HOME_REQUEST_TIMEOUT_MS, useHomeStore } from './homeStore';
import { useHomeFarmStore } from '../game/homeFarm/homeFarmStore';
import { useEventStore } from '../game/event/eventStore';
import { useVisitGameStore } from '../visitGame/visitGameStore';
import { useGuestHomeStore } from './guestHomeStore';
import { inviteFailText, useHomeInviteStore } from './homeInviteStore';
import { useHomeEditStore } from '../game/homeEdit/homeEditStore';

/** 서버의 PlayerState 를 클라에서 읽는 모양 */
interface PlayerView {
  userId: string;
  name: string;
  species: string;
  colorId: string;
  x: number;
  z: number;
  rotY: number;
  moving: boolean;
  emote: string;
  action?: string;
  lastInputSeq: number;
  connected: boolean;
  /** 지금 있는 공간 ('' = 마을) */
  space?: string;
  /** 서버가 승인한 점프 횟수 (바뀌면 새 점프) */
  jumpSeq?: number;
  /** 가구 사용 ('' | 'sit' | 'lie') 과 그 가구·자리 */
  furnitureAction?: string;
  furnitureId?: string;
  furnitureSpot?: number;
  /** 업데이트 6-1B: 데리고 다니는 반려동물 ('' = 없음) */
  pet?: string;
  /** 업데이트 19-A: 그 반려동물의 이름 ('' = 없음) */
  petName?: string;
  /** 업데이트 8-3B: 체력·마력 (서버만 바꾼다) */
  hp?: number;
  maxHp?: number;
  mp?: number;
  maxMp?: number;
  /** 업데이트 8-3C: 칼·갑옷 등급 (서버만 바꾼다) */
  weaponTier?: number;
  armorTier?: number;
  /** 업데이트 23-D: 다이아 칼 강화 수치 */
  weaponPlus?: number;
  /** 업데이트 25-B: 가진 생활 도구 (비트) */
  tools?: number;
  /** 업데이트 10: 이름표 칭호 (서버만 바꾼다) */
  title?: string;
  /** 업데이트 22-A: 입은 옷 (서버만 바꾼다, '' = 없음) */
  hat?: string;
  top?: string;
  acc?: string;
  /** 업데이트 23-A: 바지 칸 */
  bottom?: string;
}
interface VillagerStateView {
  id: string;
  x: number;
  z: number;
  rotY: number;
  moving: boolean;
  action: string;
}
interface GardenPlotStateView {
  plotId: string;
  plantedBy: string;
  plantedByName: string;
  flowerId: string;
  waterCount: number;
  wateredAt: number;
  plantedAt: number;
  /** 업데이트 22-B (예전 서버에는 없다) */
  inSeason?: boolean;
}
interface MonsterStateView {
  id: string;
  kind: string;
  x: number;
  z: number;
  rotY: number;
  hp: number;
  maxHp: number;
  state: string;
  seq: number;
}
type MapView<T> = Map<string, T> & { forEach(cb: (v: T, key: string) => void): void };
interface VillageView {
  players: Map<string, PlayerView> & { forEach(cb: (p: PlayerView, key: string) => void): void };
  villagers?: MapView<VillagerStateView>;
  garden?: MapView<GardenPlotStateView>;
  /** 지금 사라져 있는 채집 장소 (spotId → true, 마을 공유) */
  gatherDepleted?: MapView<boolean>;
  /** 업데이트 8-3A: 모험의 숲 몬스터 */
  monsters?: MapView<MonsterStateView>;
  /** 업데이트 22-C: 마을 곤충 (마을 공간에 있을 때만 서버가 보낸다) */
  bugs?: MapView<{ spotId: string; bugId: string; seed: number; spawnedAt: number }>;
  decorations?: Map<string, PlacedDecoration> & { forEach(cb: (d: PlacedDecoration, key: string) => void): void };
}

/** 내 캐릭터에 대한 서버 확정값 */
export interface SelfUpdate {
  x: number;
  z: number;
  lastInputSeq: number;
  /** 새로 입장해서 받은 첫 값 → 예측 위치를 통째로 맞춰야 함 */
  fresh: boolean;
  /** 내 공간 ('' = 마을). 바뀌면(집 입장·퇴장) 예측 위치를 통째로 맞추고 이동 규칙도 바꾼다 */
  space: string;
  /** 서버가 정한 방향 (공간이 바뀔 때 캐릭터가 바라볼 쪽) */
  rotY: number;
  /**
   * 가구 사용 상태 ('' = 서 있음, 아니면 "sit|가구 id|자리"). 바뀌면(앉기·일어나기) 서버가 정한 자리로
   * 예측 위치를 통째로 맞춘다 — 클라가 위치를 정하지 않는다.
   */
  seat: string;
}

const RETRY_DELAY_MS = 4000;

const MATCHMAKE_REJECT_CODES = new Set([
  521, // MATCHMAKE_INVALID_CRITERIA (마을이 가득 참 등)
  525, // AUTH_FAILED (구성원이 아님)
  526, // APPLICATION_ERROR (캐릭터가 없음, 저장된 정보를 못 불러옴)
]);

export class VillageConnection {
  private client = new Client(GAME_SERVER_URL);
  private room: Room<any, VillageView> | null = null;
  private disposed = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** 내 개인 집 요청: 답을 기다리다 다시 확인할 타이머 */
  private homeTimer: ReturnType<typeof setTimeout> | null = null;
  private freshJoin = false;
  private pendingSelf: SelfUpdate | null = null;
  private playersKey = '';
  /** 업데이트 8-3B: 체력·마력이 바뀌었을 때만 store 갱신 */
  private vitalsKey = '';
  private gearKey = '';
  private decorationsKey = '';
  private villagersKey = '';
  private gardenKey = '';
  private gatherKey = '';
  private bugsKey = '';
  readonly buffers = new Map<string, SnapshotBuffer>();
  /** 플레이어별로 마지막으로 본 jumpSeq (처음 본 값은 기록만 하고 점프로 치지 않는다) */
  private seenJumpSeq = new Map<string, number>();
  /** 다른 플레이어의 가장 최근 점프가 도착한 시각 (performance.now, 위치 스냅샷과 같은 시계) */
  private remoteJumpAt = new Map<string, number>();
  /** 플레이어별로 마지막으로 본 공간 — 바뀌면 보간 버퍼를 비워 마을 ↔ 집 안 사이를 미끄러지듯 지나가지 않게 */
  private seenSpace = new Map<string, string>();
  /** 상태 도착 간격의 흔들림 → 다른 플레이어를 얼마나 과거로 그릴지 (네트워크가 들쭉날쭉하면 늘어남) */
  readonly jitter = new JitterTracker(PATCH_INTERVAL_MS);
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private villageId: string) {}

  /**
   * 탭을 닫거나 새로고침할 때: "나가기"를 알리고 끊는다.
   * 그냥 끊기면 서버는 네트워크 문제로 보고 20초 동안 캐릭터를 남겨 두기 때문에,
   * 다른 사람 화면에서 바로 사라지도록 정상 퇴장으로 처리한다. (마지막 위치는 서버가 기억)
   */
  private onPageHide = () => {
    const room = this.room;
    if (room) void room.leave(true).catch(() => undefined);
  };

  /** 이번 프레임에 쓸 보간 지연 (여러 플레이어가 한 프레임에 불러도 한 번만 움직인다) */
  private delayFrame = { at: 0, value: 110 };
  interpolationDelay(dt: number): number {
    const now = performance.now();
    if (now - this.delayFrame.at > 4) this.delayFrame = { at: now, value: this.jitter.delay(dt) };
    return this.delayFrame.value;
  }

  get sessionId(): string | null {
    return this.room?.sessionId ?? null;
  }

  get isConnected(): boolean {
    return useNetworkStore.getState().status === 'connected';
  }

  start(): void {
    window.addEventListener('pagehide', this.onPageHide);
    void this.join();
  }

  /** 1/30초마다 내 이동 입력을 보낸다 (연결이 없으면 보내지 않음) */
  sendInput(input: InputMessage): void {
    const status = useNetworkStore.getState().status;
    if (this.room && (status === 'connected' || status === 'reconnecting')) this.room.send(MESSAGE.INPUT, input);
  }

  /**
   * 점프 요청 (내용 없음). 서버가 쿨다운·연결·활동을 확인하고 승인하면 jumpSeq 를 올린다.
   * 거절되면 REJECTED(action 'jump') 가 와서 내 화면의 점프를 거둔다. 연결이 없으면 false.
   */
  sendJump(): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.JUMP, {});
    return true;
  }

  /** 다른 플레이어의 가장 최근 점프가 도착한 시각 (없으면 undefined) */
  remoteJumpStart(sessionId: string): number | undefined {
    return this.remoteJumpAt.get(sessionId);
  }

  private clearJumps(): void {
    this.seenJumpSeq.clear();
    this.remoteJumpAt.clear();
    this.seenSpace.clear();
  }

  sendEmote(emote: Emote): void {
    if (this.room && this.isConnected) this.room.send(MESSAGE.EMOTE, { emote });
  }

  /** 채팅 보내기. 연결이 없으면 false (서버가 길이·도배를 다시 검사하고 거절하면 REJECTED 로 알려 줌) */
  sendChat(text: string): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.CHAT, { text });
    return true;
  }

  /** 가까이 있는 친구에게 인사 (거리는 서버가 다시 확인) */
  sendGreet(targetSessionId: string): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.GREET, { targetSessionId });
    return true;
  }

  /** 가방의 장식물을 (x, z)에 놓기 — 서버가 자리·개수·권한을 확인하고 DB 에 저장한 뒤 모두에게 보인다 */
  placeDecoration(itemId: string, x: number, z: number, rotY: number): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.PLACE_DECORATION, { itemId, x, z, rotY });
    return true;
  }

  /** 놓인 장식물 치우기 (놓은 사람 또는 관리자 — 서버가 확인) */
  removeDecoration(id: string): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(MESSAGE.REMOVE_DECORATION, { id });
    return true;
  }

  // ───────────── 8단계: 주민·활동 (결과는 모두 서버가 정한다) ─────────────

  private sendIfConnected(type: string, payload: unknown = {}): boolean {
    if (!this.room || !this.isConnected) return false;
    this.room.send(type, payload);
    return true;
  }

  /** 주민에게 말 걸기 (hour: 숲의 시계 시각 → 아침/낮/저녁 인사에만 쓰임, 업데이트 10) */
  talk(villagerId: string, hour: number): boolean {
    return this.sendIfConnected(MESSAGE.TALK, { villagerId, hour });
  }

  fishCast(): boolean {
    return this.sendIfConnected(MESSAGE.FISH_CAST);
  }

  fishReel(): boolean {
    return this.sendIfConnected(MESSAGE.FISH_REEL);
  }

  fishCancel(): boolean {
    return this.sendIfConnected(MESSAGE.FISH_CANCEL);
  }

  gather(spotId: string): boolean {
    return this.sendIfConnected(MESSAGE.GATHER, { spotId });
  }

  /** 업데이트 22-C: 곤충 잡기 (거리·아직 있는지·결과는 서버가 정해 ACTIVITY_RESULT 로 답한다) */
  catchBug(bugId: string): boolean {
    return this.sendIfConnected(MESSAGE.BUG_CATCH, { bugId });
  }

  /** 업데이트 1: 광장 분수에 은색 동전 던지기 (거리·개수·멘트는 서버가 정해 ACTIVITY_RESULT 로 답한다) */
  throwCoin(): boolean {
    return this.sendIfConnected(MESSAGE.THROW_COIN, {});
  }

  /** Stage 5-3: 포근이의 상점 열기 (서버가 거리·공간을 확인하고 SHOP_STATE 로 답한다) */
  shopOpen(): boolean {
    return this.sendIfConnected(MESSAGE.SHOP_OPEN, {});
  }

  /** 업데이트 8-3C: 뚝딱의 대장간 열기 (서버가 거리·공간을 확인하고 SMITH_STATE 로 답한다) */
  smithOpen(): boolean {
    return this.sendIfConnected(MESSAGE.SMITH_OPEN, {});
  }

  /** 업데이트 8-3C: 장비 만들기·업그레이드 (요청 id·칸·등급만. 재료는 서버·DB 가 확인) */
  smithCraft(msg: SmithCraftMessage): boolean {
    return this.sendIfConnected(MESSAGE.SMITH_CRAFT, msg);
  }

  /** 업데이트 25-B: 구리·철 도구·장식물 만들기 (요청 id·물건 id 만. 재료는 서버·DB 가 확인) */
  smithMake(msg: SmithMakeMessage): boolean {
    return this.sendIfConnected(MESSAGE.SMITH_MAKE, msg);
  }

  /** 업데이트 23-D: 다이아 칼 강화 (요청 id 만. 수치·확률·결과는 서버가 정한다) */
  swordEnhance(msg: SwordEnhanceMessage): boolean {
    return this.sendIfConnected(MESSAGE.SWORD_ENHANCE, msg);
  }

  /** Stage 5-4: 퀘스트 수락 (주민 id 만) */
  questStart(villagerId: string): boolean {
    return this.sendIfConnected(MESSAGE.QUEST_START, { villagerId });
  }

  /** Stage 5-4: 퀘스트 보상 받기 (주민 id 만) */
  questClaim(villagerId: string): boolean {
    return this.sendIfConnected(MESSAGE.QUEST_CLAIM, { villagerId });
  }

  /** 업데이트 8-2: 오늘의 부탁 받기 (주민 id 만 — 어떤 부탁인지는 서버가 정한다) */
  dailyStart(villagerId: string): boolean {
    return this.sendIfConnected(MESSAGE.DAILY_START, { villagerId });
  }

  /** 업데이트 8-2: 오늘의 부탁 보고하기 (주민 id 만) */
  dailyClaim(villagerId: string): boolean {
    return this.sendIfConnected(MESSAGE.DAILY_CLAIM, { villagerId });
  }

  /** Stage 5-3: 거래 요청. 상품 id·종류·수량·요청 id 만 보낸다 (가격·잔액은 서버가 정한다) */
  shopTrade(msg: ShopTradeMessage): boolean {
    return this.sendIfConnected(MESSAGE.SHOP_TRADE, msg);
  }

  /** 업데이트 6-1A: 반려동물 사기. 요청 id·종류만 보낸다 (가격·잔액은 서버·DB 가 정한다) */
  petBuy(msg: PetBuyMessage): boolean {
    return this.sendIfConnected(MESSAGE.PET_BUY, msg);
  }

  /** 업데이트 6-1A: 데리고 다닐 반려동물 (null = 모두 쉬기) */
  setActivePet(kind: PetKind | null): boolean {
    return this.sendIfConnected(MESSAGE.SET_ACTIVE_PET, { kind } satisfies SetActivePetMessage);
  }

  /** 업데이트 19-A: 데리고 다니는 반려동물에게 간식 주기 (요청 id·아이템 id 만 — 친밀도·좋아함은 서버가 정한다) */
  petFeed(msg: PetFeedMessage): boolean {
    return this.sendIfConnected(MESSAGE.PET_FEED, msg);
  }

  /** 업데이트 26-B: 가까이 있는 주민에게 선물 1개 (점수·좋아함·하루 한도는 서버가 정한다) */
  villagerGift(msg: VillagerGiftMessage): boolean {
    return this.sendIfConnected(MESSAGE.VILLAGER_GIFT, msg);
  }

  /** 업데이트 19-A: 반려동물 이름 짓기 ('' = 지우기). 글자 규칙은 서버가 다시 검사한다 */
  petRename(msg: PetRenameMessage): boolean {
    return this.sendIfConnected(MESSAGE.PET_RENAME, msg);
  }

  /** 업데이트 19-B: 공놀이 (의도만 — seed·친밀도는 서버가 정한다) */
  petPlay(msg: PetPlayMessage): boolean {
    return this.sendIfConnected(MESSAGE.PET_PLAY, msg);
  }

  /** 업데이트 19-B: 반려동물이 찾은 보물 줍기 (요청 id·자리 id 만 — 보상은 서버가 정한다) */
  petTreasureClaim(msg: PetTreasureClaimMessage): boolean {
    return this.sendIfConnected(MESSAGE.PET_TREASURE_CLAIM, msg);
  }

  /** 업데이트 6-1C: 반려동물 쓰다듬기 (주인의 연결 id 만, 반응은 서버가 고른다) */
  petInteract(targetSessionId: string): boolean {
    return this.sendIfConnected(MESSAGE.PET_INTERACT, { targetSessionId } satisfies PetInteractMessage);
  }

  /** 업데이트 20-A: 내 집 발코니 만들기 (요청 id 만 — 가격은 서버·DB) */
  homeBalconyBuild(): boolean {
    return this.sendIfConnected(MESSAGE.HOME_BALCONY_BUILD, { requestId: crypto.randomUUID() } satisfies HomeBalconyBuildMessage);
  }

  /** 업데이트 21-A: 발코니 울타리 색 (무료) · 가구 놓기·치우기 · 밭 늘리기 · 친구 물 주기 허용 · 손님의 대신 물 주기 — 값은 모두 서버 표 */
  homeFence(colorId: string): boolean {
    return this.sendIfConnected(MESSAGE.HOME_BALCONY_FENCE, { colorId });
  }
  homeItem(slot: number, kind: string | null): boolean {
    return this.sendIfConnected(MESSAGE.HOME_BALCONY_ITEM, { requestId: crypto.randomUUID(), slot, kind });
  }
  homeExpand(): boolean {
    return this.sendIfConnected(MESSAGE.HOME_BALCONY_EXPAND, { requestId: crypto.randomUUID() });
  }
  /** 업데이트 21-B: 마을 이벤트 단계 보상 받기 (단계 번호만 — 이벤트·점수·보상은 서버가 정한다) */
  eventClaim(stage: number): boolean {
    return this.sendIfConnected(MESSAGE.EVENT_CLAIM, { stage });
  }
  /** 업데이트 21-C: 방문 놀이 — 의도만 보낸다 (판정·주사위 눈·보상은 서버가 정한다) */
  visitGameInvite(kind: 'rps' | 'dice'): boolean {
    return this.sendIfConnected(MESSAGE.VISIT_GAME_INVITE, { kind });
  }
  visitGameAccept(): boolean {
    return this.sendIfConnected(MESSAGE.VISIT_GAME_ACCEPT);
  }
  visitGameDecline(): boolean {
    return this.sendIfConnected(MESSAGE.VISIT_GAME_DECLINE);
  }
  visitGamePick(pick: 'rock' | 'paper' | 'scissors'): boolean {
    return this.sendIfConnected(MESSAGE.VISIT_GAME_PICK, { pick });
  }
  visitGameRoll(): boolean {
    return this.sendIfConnected(MESSAGE.VISIT_GAME_ROLL);
  }
  visitGameLeave(): boolean {
    return this.sendIfConnected(MESSAGE.VISIT_GAME_LEAVE);
  }
  homeHelpSet(enabled: boolean): boolean {
    return this.sendIfConnected(MESSAGE.HOME_HELP_SET, { enabled });
  }
  homeHelpWater(plotId: string): boolean {
    return this.sendIfConnected(MESSAGE.HOME_PLOT_HELP_WATER, { requestId: crypto.randomUUID(), plotId });
  }

  /** 업데이트 20-A: 발코니 밭 심기·물 주기·거두기 (칸·씨앗 id 만 — 작물·보상·시간은 서버가 정한다) */
  homePlot(action: 'plant' | 'water' | 'harvest' | 'fertilize', plotId: string, seedId?: string): boolean {
    const requestId = crypto.randomUUID();
    if (action === 'plant') return this.sendIfConnected(MESSAGE.HOME_PLOT_PLANT, { requestId, plotId, seedId: seedId ?? '' } satisfies HomePlotPlantMessage);
    const type = action === 'water' ? MESSAGE.HOME_PLOT_WATER : action === 'fertilize' ? MESSAGE.HOME_PLOT_FERTILIZE : MESSAGE.HOME_PLOT_HARVEST;
    return this.sendIfConnected(type, { requestId, plotId } satisfies HomePlotMessage);
  }

  /** 텃밭. 업데이트 8-4: 심을 때 씨앗을 고를 수 있다 (없으면 꽃씨 — 작물은 서버가 정한다) */
  garden(plotId: string, action: 'plant' | 'water' | 'harvest', seedId?: string): boolean {
    return this.sendIfConnected(MESSAGE.GARDEN, seedId ? { plotId, action, seedId } : { plotId, action });
  }

  /** 업데이트 8-4: 복숭아·레몬 먹기 (의도만 — 회복량·쿨다운·가득 찼는지는 서버가 정한다) */
  useItem(msg: UseItemMessage): boolean {
    return this.sendIfConnected(MESSAGE.USE_ITEM, msg);
  }

  /** 업데이트 10: 모닥불 부엌에서 요리 (요리법 id·요청 id 만 — 재료·결과는 서버·DB) */
  cook(msg: CookMessage): boolean {
    return this.sendIfConnected(MESSAGE.COOK, msg);
  }

  /** 업데이트 18: 가까운 친구에게 선물 (요청 id·받는 친구의 연결 id·아이템·개수·쪽지만. 거리·가방은 서버·DB) */
  sendGift(msg: SendGiftMessage): boolean {
    return this.sendIfConnected(MESSAGE.SEND_GIFT, msg);
  }

  /** 업데이트 18: 마을 게시판 최신 목록 요청 */
  boardOpen(): boolean {
    return this.sendIfConnected(MESSAGE.BOARD_OPEN);
  }

  boardPost(msg: BoardPostMessage): boolean {
    return this.sendIfConnected(MESSAGE.BOARD_POST, msg);
  }

  boardDelete(postId: string): boolean {
    return this.sendIfConnected(MESSAGE.BOARD_DELETE, { postId });
  }

  boardHeart(postId: string): boolean {
    return this.sendIfConnected(MESSAGE.BOARD_HEART, { postId });
  }

  /** 업데이트 10: 도감 보상 받기 */
  collectionClaim(rewardId: string): boolean {
    return this.sendIfConnected(MESSAGE.COLLECTION_CLAIM, { rewardId } satisfies CollectionClaimMessage);
  }

  /** 업데이트 10: 이름표 칭호 고르기 (null = 떼기) */
  setTitle(titleId: string | null): boolean {
    return this.sendIfConnected(MESSAGE.SET_TITLE, { titleId } satisfies SetTitleMessage);
  }

  /** 업데이트 22-A: 옷 사기 (요청 id·옷 id 만 — 가격·잔액은 서버·DB) */
  outfitBuy(msg: OutfitBuyMessage): boolean {
    return this.sendIfConnected(MESSAGE.OUTFIT_BUY, msg);
  }

  /** 업데이트 22-A: 옷 입기 (칸마다 옷 id, '' = 벗기) */
  outfitWear(msg: OutfitWearMessage): boolean {
    return this.sendIfConnected(MESSAGE.OUTFIT_WEAR, msg);
  }

  /** 업데이트 8-4: 포근이 잡화점에서 은색 동전으로 사기 (요청 id·아이템·수량만. 가격은 서버·DB) */
  /** 업데이트 20-B: 도토리 실용품 사기 (상품 id·수량·요청 id 만 — 가격·한도는 서버·DB) */
  goodsBuy(msg: GoodsBuyMessage): boolean {
    return this.sendIfConnected(MESSAGE.GOODS_BUY, msg);
  }

  coinShopBuy(msg: CoinShopBuyMessage): boolean {
    return this.sendIfConnected(MESSAGE.COIN_SHOP_BUY, msg);
  }

  /** 집에 들어가기 요청 (문 앞인지·어떤 건물인지는 서버가 확인하고 SPACE_RESULT 로 답한다) */
  enterHouse(buildingId: string): boolean {
    return this.sendIfConnected(MESSAGE.ENTER_HOUSE, { buildingId });
  }

  /**
   * 내 개인 집에 들어가기 요청 (개인 집 시스템 3단계). 집 id·사용자 id 는 보내지 않는다:
   * 서버가 인증된 사용자로 내 집을 찾고, 입구 앞인지 확인한 뒤 SPACE_RESULT 로 답한다.
   */
  enterHome(): boolean {
    return this.sendIfConnected(MESSAGE.ENTER_HOME);
  }

  /** 집에서 마을로 나가기 요청 (공용 집·개인 집 모두) */
  exitHouse(): boolean {
    return this.sendIfConnected(MESSAGE.EXIT_HOUSE);
  }

  /** 업데이트 3-A: 광산에 들어가기 / 마을로 나가기 요청 (내용 없음 — 입구·출구 앞인지는 서버가 확인하고 SPACE_RESULT 로 답한다) */
  enterMine(): boolean {
    return this.sendIfConnected(MESSAGE.ENTER_MINE);
  }

  exitMine(): boolean {
    return this.sendIfConnected(MESSAGE.EXIT_MINE);
  }

  /** 업데이트 8-3A: 모험의 숲에 들어가기 / 마을로 나가기 요청 (입구·출구 앞인지는 서버가 확인한다) */
  enterAdventure(): boolean {
    return this.sendIfConnected(MESSAGE.ENTER_ADVENTURE);
  }

  exitAdventure(): boolean {
    return this.sendIfConnected(MESSAGE.EXIT_ADVENTURE);
  }

  /** 업데이트 23-C: 숲 포탈로 수정 동굴에 들어가기 / 동굴에서 숲으로 나가기 (포탈 앞인지는 서버가 확인한다) */
  enterCave(): boolean {
    return this.sendIfConnected(MESSAGE.ENTER_CAVE);
  }

  exitCave(): boolean {
    return this.sendIfConnected(MESSAGE.EXIT_CAVE);
  }

  /** 업데이트 24-B: 광산 1층 포탈로 깊은 광산에 들어가기 / 1층으로 나가기 (포탈 앞인지는 서버가 확인한다) */
  enterDeepMine(): boolean {
    return this.sendIfConnected(MESSAGE.ENTER_DEEP_MINE);
  }

  exitDeepMine(): boolean {
    return this.sendIfConnected(MESSAGE.EXIT_DEEP_MINE);
  }

  /** 업데이트 20-C: 숨바꼭질 숲에 들어가기 / 나가기 (정자·두리 가까이인지, 출구 앞인지는 서버가 확인한다) */
  hideEnter(): boolean {
    return this.sendIfConnected(MESSAGE.HIDE_ENTER);
  }

  hideLeave(): boolean {
    return this.sendIfConnected(MESSAGE.HIDE_LEAVE);
  }

  /** 숨바꼭질 진행 요청들 — 의도만 보낸다 (술래·단계·거리·쿨다운·결과는 모두 서버가 정한다) */
  hideStart(solo = false): boolean {
    return this.sendIfConnected(MESSAGE.HIDE_START, solo ? { solo: true } : {});
  }

  hideVolunteer(): boolean {
    return this.sendIfConnected(MESSAGE.HIDE_VOLUNTEER);
  }

  hideHide(spotId: string): boolean {
    return this.sendIfConnected(MESSAGE.HIDE_HIDE, { spotId });
  }

  hideUnhide(): boolean {
    return this.sendIfConnected(MESSAGE.HIDE_UNHIDE);
  }

  hideSearch(spotId: string): boolean {
    return this.sendIfConnected(MESSAGE.HIDE_SEARCH, { spotId });
  }

  /** 업데이트 8-3B: 기본 공격 (의도만 — 대상·데미지·쿨다운은 서버가 정한다) */
  attack(): boolean {
    return this.sendIfConnected(MESSAGE.ATTACK);
  }

  /** 업데이트 8-3B: 기술 (MP·쿨다운은 서버가 확인) */
  skill(skillId: SkillId): boolean {
    return this.sendIfConnected(MESSAGE.SKILL, { skillId });
  }

  /** 가구의 몇 번 자리에 앉기·눕기 요청 (위치·방향·높이는 서버가 공용 가구 데이터로 정한다) */
  useFurniture(furnitureId: string, spot: number): boolean {
    return this.sendIfConnected(MESSAGE.USE_FURNITURE, { furnitureId, spot });
  }

  // ── 개인 집 초대·방문 (4-6~4-8단계). 화면 상태는 homeInviteStore — 여기서는 보내기만. 누가·어느 집인지는 서버가 정한다 ──

  /** 같은 마을 사람 초대 (내 집 안에서). targetSessionId = 방 상태의 그 사람 연결 id */
  inviteToHome(targetSessionId: string): boolean {
    return this.sendIfConnected(MESSAGE.INVITE_TO_HOME, { targetSessionId });
  }

  /** 받은 초대 수락 = 그 집에 놀러 가기 (화면 전환과 함께. 서버가 SPACE_RESULT 로 답하고, 실패면 HOME_INVITE_RESULT) */
  acceptHomeInvite(inviteId: string): Promise<boolean> {
    return runSpaceTransition(() => this.sendIfConnected(MESSAGE.ACCEPT_HOME_INVITE, { inviteId }));
  }

  /** 받은 초대 거절 (팝업은 서버 답이 오면 닫힌다) */
  declineHomeInvite(inviteId: string): boolean {
    return this.sendIfConnected(MESSAGE.DECLINE_HOME_INVITE, { inviteId });
  }

  cancelHomeInvite(inviteId: string): boolean {
    return this.sendIfConnected(MESSAGE.CANCEL_HOME_INVITE, { inviteId });
  }

  /** 내 집 손님 내보내기 (visitorId = HOME_VISITORS 의 방문 식별자) */
  kickHomeVisitor(visitorId: string): boolean {
    return this.sendIfConnected(MESSAGE.KICK_HOME_VISITOR, { visitorId });
  }

  /** 내 집 꾸미기 요청 보내기 (개인 집 4-4단계 — homeEditStore 가 부른다. 결과는 HOME_EDIT_RESULT) */
  sendHomeEdit(type: string, payload: unknown): boolean {
    return this.sendIfConnected(type, payload);
  }

  /** 내 집 정보·보관함 다시 받기 (보관함을 못 읽었을 때 "다시 불러오기") */
  refreshMyHome(): boolean {
    if (!useHomeStore.getState().beginRefresh(performance.now())) return false;
    return this.sendIfConnected(MESSAGE.GET_MY_HOME);
  }

  /** 가구에서 일어나기 요청 (설 자리는 서버가 정한다) */
  leaveFurniture(): boolean {
    return this.sendIfConnected(MESSAGE.LEAVE_FURNITURE);
  }

  /**
   * 내 개인 집 정보 요청 (개인 집 시스템 2단계). 내용 없이 보낸다 — 소유자는 서버가 인증한 나.
   * 이미 받았거나 기다리는 중이면 보내지 않는다 (homeStore 가 정함). 답이 없으면 시간이 지난 뒤 다시 보낸다.
   */
  requestMyHome(): boolean {
    const store = useHomeStore.getState();
    if (!store.beginRequest(performance.now())) return false;
    if (!this.sendIfConnected(MESSAGE.GET_MY_HOME)) {
      store.cancelRequest();
      return false;
    }
    this.scheduleHomeCheck(HOME_REQUEST_TIMEOUT_MS + 50);
    return true;
  }

  private scheduleHomeCheck(ms: number): void {
    if (this.homeTimer) clearTimeout(this.homeTimer);
    this.homeTimer = setTimeout(() => {
      this.homeTimer = null;
      if (this.disposed) return;
      useHomeStore.getState().checkTimeout(performance.now());
      if (useHomeStore.getState().status === 'idle') this.requestMyHome();
    }, ms);
  }

  /** 내 캐릭터 보정값 — 새 값이 왔을 때 한 번만 돌려준다 */
  takeSelfUpdate(): SelfUpdate | null {
    const u = this.pendingSelf;
    this.pendingSelf = null;
    return u;
  }

  /** 지금 바로 다시 연결 시도 (안내창의 "다시 연결" 버튼) */
  retryNow(): void {
    if (this.disposed || this.room) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    void this.join();
  }

  dispose(): void {
    this.disposed = true;
    window.removeEventListener('pagehide', this.onPageHide);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.homeTimer) clearTimeout(this.homeTimer);
    this.homeTimer = null;
    const room = this.room;
    this.room = null;
    if (room) {
      room.removeAllListeners();
      void room.leave(true).catch(() => undefined);
    }
    this.buffers.clear();
    this.clearJumps();
    clearMonsters();
    useBugStore.getState().clear();
    clearCombatFx();
    this.vitalsKey = '';
    this.gearKey = '';
    useCombatStore.getState().setVitals(null, {});
    useCombatStore.getState().setGear({});
    useCombatStore.getState().setFaint(null);
    this.stopPing();
    useHideSeekStore.getState().clear();
    useNetworkStore.setState({ status: 'connecting', detail: null, retryAt: null, players: [], selfSessionId: null, selfSpace: '', pingMs: null });
    useSocialStore.getState().clear();
    useProgressStore.getState().reset();
    useActivityStore.getState().reset();
    useShopStore.getState().reset();
    // 업데이트 8-3C: 대장간 창은 연결이 바뀌면 닫는다 (거리·장비를 새 연결에서 다시 확인)
    useSmithStore.getState().close();
    useCookingStore.getState().reset();
    useCollectionStore.getState().reset();
    useOutfitStore.getState().reset();
    useFriendsStore.getState().reset();
    useUiStore.getState().setSmithOpen(false);
    useUiStore.getState().setCookOpen(false);
    usePetStore.getState().reset();
    usePetReactionStore.getState().reset();
    useFriendshipStore.getState().reset();
    usePetTreasureStore.getState().reset();
    useQuestStore.getState().reset();
    useHomeStore.getState().reset();
    useGuestHomeStore.getState().reset();
    useHomeFarmStore.getState().reset();
    useEventStore.getState().reset();
    useVisitGameStore.getState().reset();
    useHomeInviteStore.getState().reset();
    useHomeEditStore.getState().reset();
  }

  // ───────────── 내부 ─────────────

  private async join(): Promise<void> {
    if (this.disposed) return;
    const prev = useNetworkStore.getState().status;
    useNetworkStore.setState({
      status: prev === 'offline' ? 'offline' : 'connecting',
      detail: prev === 'offline' ? '게임 서버에 다시 연결하는 중…' : null,
      retryAt: null,
    });
    // 캐릭터는 보내지 않는다: 서버가 DB 에 저장된 캐릭터·위치·진행 상황을 불러온다
    const options: JoinOptions = { villageId: this.villageId };
    try {
      // 로그인 토큰을 붙여 입장 요청 → 서버가 서명 검증 + 이 마을 구성원인지 확인 (아니면 525 로 거절)
      this.client.auth.token = (await getAccessToken()) ?? '';
      const room = await this.client.joinOrCreate<VillageView>(ROOM_NAME, options);
      if (this.disposed) {
        void room.leave(true).catch(() => undefined);
        return;
      }
      this.attach(room);
    } catch (error) {
      if (this.disposed) return;
      const code = (error as { code?: number }).code;
      const message = error instanceof Error ? error.message : String(error);
      if (code !== undefined && MATCHMAKE_REJECT_CODES.has(code)) {
        useNetworkStore.setState({ status: 'rejected', detail: message, retryAt: null });
        return;
      }
      console.warn('[net] 접속 실패:', message);
      this.goOffline('게임 서버에 연결할 수 없어요.');
    }
  }

  private attach(room: Room<any, VillageView>): void {
    this.room = room;
    this.freshJoin = true;
    this.playersKey = '';
    this.decorationsKey = '';
    this.villagersKey = '';
    this.gardenKey = '';
    this.gatherKey = '';
    this.bugsKey = '';
    this.buffers.clear();
    this.clearJumps();
    useActivityStore.getState().setFishing('idle');
    // 서버의 재접속 대기(20초) 안에서 SDK 가 알아서 다시 붙는다
    room.reconnection.maxRetries = 12;
    room.reconnection.minUptime = 1000;

    useNetworkStore.setState({ status: 'connected', detail: null, retryAt: null, selfSessionId: room.sessionId });
    this.startPing(room);

    room.onStateChange((state) => this.onState(state));
    // 소셜 이벤트: 채팅·인사·입장·퇴장은 모두 서버를 거쳐 같은 마을 사람에게만 온다
    room.onMessage(EVENT.SOCIAL_HISTORY, (events: SocialEvent[]) => {
      useSocialStore.getState().setHistory(Array.isArray(events) ? events : [], room.sessionId);
    });
    room.onMessage(EVENT.SOCIAL, (event: SocialEvent) => {
      useSocialStore.getState().receive(event, room.sessionId);
      // 업데이트 23-D: 마검 탄생 — 마을 모두에게 알림 + 팡파르
      if (event.kind === 'magicsword') {
        useSocialStore.getState().toast(magicSwordNotice(event.name), 'info');
        playSfx('magicSword');
      }
    });
    room.onMessage(EVENT.REJECTED, (event: RejectedEvent) => {
      // 점프 거절은 알림 없이 내 화면의 점프만 거둔다 (서버 기준과 어긋난 점프가 남지 않도록)
      if (event.action === 'jump') {
        localJump.cancel(performance.now());
        return;
      }
      if (event.action === 'furniture') clearFurniturePending();
      // 업데이트 24-C: 분수 쿨타임 — 남은 시간을 버튼에 보여 준다
      if (event.action === 'wish' && event.retryInMs) useActivityStore.getState().setWishWait(event.retryInMs);
      useSocialStore.getState().toast(event.reason, 'warn');
    });
    // 저장 데이터: 서버(DB)가 기준. 입장·재접속·변경 때마다 최신 값이 온다
    room.onMessage(EVENT.PLAYER_DATA, (event: PlayerDataEvent) => {
      useProgressStore.getState().receive(event.progress, event.isNew);
      // 내 캐릭터가 서버에 자리 잡은 뒤 → 내 개인 집 정보를 (아직 없으면) 한 번 요청
      this.requestMyHome();
    });
    // 내 개인 집 (나에게만 오는 답). 실패면 잠시 뒤 다시 시도 (횟수 제한은 homeStore)
    room.onMessage(EVENT.MY_HOME, (event: MyHomeEvent) => {
      useHomeStore.getState().receive(event);
      useHomeEditStore.getState().sync();
      if (this.homeTimer) clearTimeout(this.homeTimer);
      this.homeTimer = null;
      if (useHomeStore.getState().status === 'idle') this.scheduleHomeCheck(3000);
    });
    // 내 집 꾸미기 결과 (나에게만). 새 배치·보관함은 MY_HOME 으로 먼저 온다
    room.onMessage(EVENT.HOME_EDIT_RESULT, (event: HomeEditResultEvent) => {
      useHomeEditStore.getState().receiveResult(event);
    });
    // ── 개인 집 초대·방문 (4-6~4-8단계, 모두 나에게만 오는 메시지). 화면 상태는 homeInviteStore ──
    room.onMessage(EVENT.HOME_INVITE, (event: HomeInviteEvent) => {
      if (useHomeInviteStore.getState().receiveInvite(event)) useSocialStore.getState().toast(`💌 ${event.fromName} 님에게 초대를 받았어요.`, 'info');
    });
    room.onMessage(EVENT.HOME_INVITE_RESULT, (event: HomeInviteResultEvent) => {
      if (!event.ok && event.action === 'accept' && isSpaceTransitioning()) {
        // 놀러 가기 실패: 기다리던 화면 전환을 끝내고 이유를 보여 준다 (서버는 이때 SPACE_RESULT 를 보내지 않는다)
        receiveSpaceResult({ ok: false, space: useNetworkStore.getState().selfSpace, reason: inviteFailText(event.code) });
      }
      useHomeInviteStore.getState().receiveResult(event);
    });
    room.onMessage(EVENT.HOME_INVITE_UPDATE, (event: HomeInviteUpdateEvent) => {
      useHomeInviteStore.getState().receiveUpdate(event);
    });
    // 손님 방문 메시지는 지금 연결된 방의 것만 받는다 (끝난 예전 방의 늦은 메시지가 새 연결의 손님 상태를 바꾸지 않게)
    room.onMessage(EVENT.VISIT_HOME, (event: VisitHomeEvent) => {
      if (this.room !== room) return;
      // 팝업이 닫혀 있어도(다른 창에서 수락 등) 방문은 그대로 처리한다
      if (useGuestHomeStore.getState().receiveVisit(event)) useHomeInviteStore.getState().onVisitStarted();
    });
    // 업데이트 20-A: 지금 있는 집의 발코니 밭 (그 집 안에 있을 때만 서버가 보낸다)
    room.onMessage(EVENT.HOME_FARM, (event: HomeFarmEvent) => {
      if (this.room !== room) return;
      useHomeFarmStore.getState().receive(event);
    });
    room.onMessage(EVENT.HOME_LAYOUT_UPDATE, (event: HomeLayoutUpdateEvent) => {
      if (this.room !== room) return;
      useGuestHomeStore.getState().receiveLayout(event);
    });
    room.onMessage(EVENT.HOME_VISIT_ENDED, (event: HomeVisitEndedEvent) => {
      if (this.room !== room) return;
      // 실내 등록은 내 공간이 마을로 바뀐 뒤 onSpaceChange 가 푼다 (그 전에 풀면 한 프레임 동안 실내 규칙이 사라진다).
      // 이미 바뀌었으면 여기서 바로 정리
      if (useNetworkStore.getState().selfSpace !== event.space) useGuestHomeStore.getState().end(event.space);
      if (event.reason !== 'left' && event.message) useSocialStore.getState().toast(event.message, 'info');
    });
    room.onMessage(EVENT.HOME_VISITORS, (event: HomeVisitorsEvent) => {
      const prev = useHomeStore.getState().visitors;
      useHomeStore.getState().receiveVisitors(event);
      useHomeInviteStore.getState().onVisitorsChanged(prev, useHomeStore.getState().visitors);
    });
    room.onMessage(EVENT.HOME_VISIT_RESULT, (event: HomeVisitResultEvent) => {
      useHomeInviteStore.getState().receiveVisitResult(event);
    });
    room.onMessage(EVENT.HOME_INVITES_SYNC, (event: HomeInvitesSyncEvent) => {
      useHomeInviteStore.getState().receiveSentSync(event);
    });
    room.onMessage(EVENT.VILLAGE_INFO, (info: VillageInfoEvent) => {
      useProgressStore.getState().setVillage(info);
    });
    room.onMessage(EVENT.SAVE_STATUS, (event: SaveStatusEvent) => {
      if (event.message) useSocialStore.getState().toast(event.ok ? `💾 ${event.message}` : `⚠️ ${event.message}`, event.ok ? 'info' : 'warn');
    });
    // 8단계: 주민 대화·낚시·채집·텃밭 (나에게만 오는 결과)
    room.onMessage(EVENT.VILLAGER_TALK, (event: VillagerTalkEvent) => {
      if (isVillagerId(event.villagerId)) useActivityStore.getState().receiveTalk(event);
    });
    // 업데이트 26-B: 주민 친밀도
    room.onMessage(EVENT.FRIENDSHIP_STATE, (event: FriendshipStateEvent) => receiveFriendship(event));
    room.onMessage(EVENT.VILLAGER_GIFT_RESULT, (event: VillagerGiftResultEvent) => receiveVillagerGift(event));
    room.onMessage(EVENT.FISH_BITE, (event: FishBiteEvent) => {
      useActivityStore.getState().setFishing('bite', event.windowMs);
    });
    room.onMessage(EVENT.QUEST_STATE, (event: QuestStateEvent) => {
      useQuestStore.getState().receiveState(event.state);
    });
    room.onMessage(EVENT.QUEST_RESULT, (event: QuestResultEvent) => {
      useQuestStore.getState().receiveResult(event);
    });
    room.onMessage(EVENT.DAILY_STATE, (event: DailyStateEvent) => {
      useQuestStore.getState().receiveDaily(event.state);
    });
    room.onMessage(EVENT.DAILY_RESULT, (event: DailyResultEvent) => {
      useQuestStore.getState().receiveDailyResult(event);
    });
    room.onMessage(EVENT.SHOP_STATE, (event: ShopStateEvent) => {
      const r = useShopStore.getState().receiveState(event);
      if (r.ok) useUiStore.getState().setShopOpen(true);
      else if (r.reason) useUiStore.getState().setMessage({ sourceId: 'villager:pogeun', title: '도토리 상점', text: r.reason });
    });
    room.onMessage(EVENT.SHOP_RESULT, (event: ShopResultEvent) => {
      if (!useShopStore.getState().receiveResult(event)) return;
      // 산 가구는 집 꾸미기 보관함에도 바로 보이게 (서버가 보낸 최신 보관함 그대로)
      if (event.ok && event.storage) useHomeStore.setState({ storage: event.storage, storageMissing: false });
    });
    // 업데이트 8-3C: 대장간
    room.onMessage(EVENT.SMITH_STATE, (event: SmithStateEvent) => {
      const r = useSmithStore.getState().receiveState(event);
      if (r.ok) useUiStore.getState().setSmithOpen(true);
      else if (r.reason) useUiStore.getState().setMessage({ sourceId: 'villager:ttukttak', title: '🔨 대장간', text: r.reason });
    });
    room.onMessage(EVENT.SMITH_RESULT, (event: SmithResultEvent) => {
      useSmithStore.getState().receiveResult(event);
    });
    // 업데이트 25-B: 도구·장식물 만들기 결과 (보낸 사람에게만)
    room.onMessage(EVENT.SMITH_MAKE_RESULT, (event: SmithMakeResultEvent) => {
      useSmithStore.getState().receiveMakeResult(event);
    });
    // 업데이트 23-D: 칼 강화 결과 (보낸 사람에게만). 망치질 연출이 끝난 뒤 보여 준다
    room.onMessage(EVENT.ENHANCE_RESULT, (event: EnhanceResultEvent) => {
      receiveEnhanceResult(event);
    });
    // 업데이트 6-1A: 내 반려동물 (나에게만)
    room.onMessage(EVENT.MY_PETS, (event: MyPetsEvent) => {
      usePetStore.getState().receive(event);
    });
    room.onMessage(EVENT.PET_RESULT, (event: PetResultEvent) => {
      usePetStore.getState().receiveResult(event);
    });
    // 업데이트 19-A: 간식 주기·이름 짓기 결과 (요청한 사람에게만)
    room.onMessage(EVENT.PET_CARE_RESULT, (event: PetCareResultEvent) => {
      receivePetCareResult(event);
    });
    // 업데이트 19-B: 내 반려동물이 찾은 보물 자리 (주인에게만)
    room.onMessage(EVENT.PET_TREASURE, (event: PetTreasureEvent) => {
      usePetTreasureStore.getState().receive(event);
    });
    // 업데이트 6-1C: 같은 공간의 반려동물 반응 (모두에게)
    room.onMessage(EVENT.PET_REACTION, (event: PetReactionEvent) => {
      usePetReactionStore.getState().receive(event);
    });
    // ── 업데이트 21-B: 마을 이벤트 (서버가 나에게만 보낸 값 — 점수·단계는 서버가 정한 그대로) ──
    room.onMessage(EVENT.VILLAGE_EVENT, (event: VillageEventEvent) => {
      useEventStore.getState().receive(event);
    });
    room.onMessage(EVENT.EVENT_RESULT, (event: EventResultEvent) => {
      useEventStore.getState().receiveResult(event);
      useSocialStore.getState().toast(event.message);
      if (event.ok) playSfx('treasure');
    });
    // ── 업데이트 21-C: 방문 놀이 (서버가 나에게만 보낸 화면 — 공개 전의 상대 선택은 없다) ──
    room.onMessage(EVENT.VISIT_GAME, (event: VisitGameEvent) => {
      const before = useVisitGameStore.getState().view;
      const r = useVisitGameStore.getState().receive(event);
      if (r?.ended) useSocialStore.getState().toast(r.ended);
      const after = useVisitGameStore.getState().view;
      if (after && after.phase === 'invited' && !after.mine && before?.phase !== 'invited') playSfx('hideTick');
      if (after && after.phase === 'result') playSfx('hideDing');
    });
    room.onMessage(EVENT.VISIT_GAME_REWARD, (event: VisitGameRewardEvent) => {
      useSocialStore.getState().toast(event.message);
      if (event.ok) playSfx('treasure');
    });
    // ── 업데이트 20-C: 숨바꼭질 (서버가 나에게만 보낸 값 — 다른 사람의 숨은 자리는 없다) ──
    room.onMessage(EVENT.HIDE_STATE, (event: HideStateEvent) => {
      useHideSeekStore.getState().receiveState(event, performance.now());
    });
    room.onMessage(EVENT.HIDE_RESULT, (event: HideResultEvent) => {
      useHideSeekStore.getState().receiveResult(event);
    });
    room.onMessage(EVENT.HIDE_FOUND, (event: HideFoundEvent) => {
      const names = Array.isArray(event.foundNames) ? event.foundNames.join(', ') : '';
      useSocialStore.getState().toast(`🔍 찾았다! ${names}`);
      playSfx('hideDing');
    });
    room.onMessage(EVENT.HIDE_MISS, (event: HideMissEvent) => {
      useSocialStore.getState().toast(event.text);
    });
    room.onMessage(EVENT.HIDE_DURI, (event: HideDuriEvent) => {
      receiveDuri(event);
    });
    room.onMessage(EVENT.HIDE_POSE, (event: HidePoseEvent) => {
      receiveHidePose(event);
    });
    room.onMessage(EVENT.ACTIVITY_RESULT, (event: ActivityResultEvent) => {
      useActivityStore.getState().receiveResult(event);
    });
    room.onMessage(EVENT.GATHER_STATE, (event: GatherStateEvent) => {
      useActivityStore.getState().receiveGatherState(event.serverNow);
    });
    // ── 업데이트 8-3B: 전투 (숫자·보상은 서버가 정한 값 그대로 그린다) ──
    room.onMessage(EVENT.COMBAT_HIT, (event: CombatHitEvent) => {
      receiveHit(event, room.sessionId, performance.now());
    });
    room.onMessage(EVENT.PLAYER_HURT, (event: PlayerHurtEvent) => {
      receiveHurt(event, room.sessionId, performance.now());
    });
    // 업데이트 17: 보스 땅 쿵 경고 · 보스 안내
    room.onMessage(EVENT.BOSS_SLAM, (event: BossSlamEvent) => {
      receiveSlam(event, performance.now());
    });
    room.onMessage(EVENT.BOSS_NOTICE, (event: BossNoticeEvent) => {
      useSocialStore.getState().toast(event.message);
    });
    room.onMessage(EVENT.MONSTER_REWARD, (event: MonsterRewardEvent) => {
      receiveReward(event, performance.now());
      const drops = event.items
        .filter((i) => i.itemId !== 'silver_coin')
        .map((i) => {
          const def = getCollectible(i.itemId);
          return def ? `${def.emoji} ${def.name} +${i.quantity}` : '';
        })
        .filter(Boolean);
      useSocialStore.getState().toast([event.message, ...drops].join(' · '));
    });
    // 업데이트 10: 요리 결과 · 도감 보상 · 칭호 (모두 나에게만)
    room.onMessage(EVENT.COOK_RESULT, (event: CookResultEvent) => {
      if (!useCookingStore.getState().receiveResult(event)) return;
      toastCookResult(event.ok, event.message);
      if (event.ok && event.newEntries.length > 0) {
        const names = event.newEntries.map((id) => getCollectible(id)?.name ?? id).join(', ');
        useSocialStore.getState().toast(`📖 도감에 새로: ${names}`);
      }
    });
    // 업데이트 18: 선물 · 마을 게시판
    room.onMessage(EVENT.GIFT_RESULT, (event: GiftResultEvent) => {
      if (!useFriendsStore.getState().receiveGiftResult(event)) return;
      toastIfClosed(Boolean(useFriendsStore.getState().giftOpen), event.ok, event.message);
    });
    room.onMessage(EVENT.GIFT_RECEIVED, (event: GiftReceivedEvent) => {
      useFriendsStore.getState().receiveGift(event);
      if (event.newEntries.length > 0) {
        const names = event.newEntries.map((id) => getCollectible(id)?.name ?? id).join(', ');
        useSocialStore.getState().toast(`📖 도감에 새로: ${names}`);
      }
    });
    room.onMessage(EVENT.BOARD_STATE, (event: BoardStateEvent) => {
      useFriendsStore.getState().receivePosts(Array.isArray(event.posts) ? event.posts : []);
    });
    room.onMessage(EVENT.BOARD_RESULT, (event: BoardResultEvent) => {
      useFriendsStore.getState().receiveBoardResult(event);
      toastIfClosed(useFriendsStore.getState().boardOpen, event.ok, event.message);
    });
    // 업데이트 22-A: 내 옷
    room.onMessage(EVENT.OUTFIT_STATE, (event: OutfitStateEvent) => {
      useOutfitStore.getState().receiveState({ outfit: sanitizeOutfit(event?.outfit), owned: sanitizeOwnedOutfits(event?.owned) });
    });
    room.onMessage(EVENT.OUTFIT_RESULT, (event: OutfitResultEvent) => {
      useOutfitStore.getState().receiveResult(event);
      useSocialStore.getState().toast(event.message, event.ok ? 'info' : 'warn');
    });
    room.onMessage(EVENT.COLLECTION_STATE, (event: CollectionStateEvent) => {
      useCollectionStore.getState().receiveState(event);
    });
    room.onMessage(EVENT.COLLECTION_RESULT, (event: CollectionResultEvent) => {
      useCollectionStore.getState().receiveResult(event);
      useSocialStore.getState().toast(event.message, event.ok ? 'info' : 'warn');
    });
    // 업데이트 8-4: 먹기 결과 (HP·MP 는 방 상태로도 온다)
    room.onMessage(EVENT.USE_ITEM_RESULT, (event: UseItemResultEvent) => {
      receiveEatResult(event);
    });
    room.onMessage(EVENT.FAINT, (event: FaintEvent) => {
      const combat = useCombatStore.getState();
      if (event.phase === 'faint') {
        combat.setFaint(performance.now() + event.reviveInMs);
      } else {
        combat.setFaint(null);
        useSocialStore.getState().toast(event.message);
      }
    });
    // 집 입장·퇴장 결과 (화면 전환이 기다리고 있다)
    room.onMessage(EVENT.SPACE_RESULT, (event: SpaceResultEvent) => {
      receiveSpaceResult(event);
    });
    room.onDrop(() => {
      useNetworkStore.setState({ status: 'reconnecting', detail: '연결이 잠깐 끊겼어요. 다시 연결하는 중…' });
    });
    room.onReconnect(() => {
      useNetworkStore.setState({ status: 'connected', detail: null });
      // 끊긴 동안 못 보낸 설정이 있으면 지금 저장
      void useProgressStore.getState().flushPending();
    });
    room.onLeave((code) => {
      if (this.room !== room) return;
      this.room = null;
      this.stopPing();
      this.buffers.clear();
    this.clearJumps();
      useNetworkStore.setState({ players: [], selfSessionId: null, pingMs: null });
      // 연결이 완전히 끝났다 (잠깐 끊김은 onDrop → onReconnect 로 오고 여기로 오지 않는다).
      // 손님 방문은 그 연결과 함께 끝난다: 남의 집 배치·주인 이름·실내 등록을 지운다.
      // 새 연결에서 서버가 방문을 이어 주는 경우(다른 창 인계 등)에는 VISIT_HOME 이 다시 와서 새로 만든다
      useGuestHomeStore.getState().reset();
      if (this.disposed) return;
      if (code === CLOSE_CODES.ACCESS_REVOKED) {
        useNetworkStore.setState({ status: 'rejected', detail: '마을 관리자가 이 계정의 마을 접근 권한을 해제했어요.' });
        return;
      }
      if (code === CLOSE_CODES.REPLACED) {
        useNetworkStore.setState({ status: 'replaced', detail: '다른 창에서 같은 캐릭터로 접속해서 이 창의 연결을 넘겨줬어요.' });
        return;
      }
      this.goOffline('마을과의 연결이 끊어졌어요.');
    });
    room.onError((code, message) => console.warn('[net] 방 오류', code, message));
  }

  /** 주민: 위치는 매 프레임 쓰는 값이라 store 가 아니라 모듈 변수(villagerTargets)로 */
  private readVillagers(state: VillageView): void {
    if (!state.villagers) return;
    const views: VillagerView[] = [];
    state.villagers.forEach((v) => {
      if (!isVillagerId(v.id)) return;
      villagerTargets.set(v.id, { x: v.x, z: v.z, rotY: v.rotY, moving: v.moving });
      views.push({ id: v.id, action: v.action as VillagerAction | '' });
    });
    const key = views.map((v) => `${v.id}|${v.action}`).join(',');
    if (key !== this.villagersKey) {
      this.villagersKey = key;
      useActivityStore.getState().setVillagers(views);
    }
  }

  /** 업데이트 8-3A: 몬스터 — 위치·체력·상태는 매 프레임 쓰는 값이라 모듈 변수(monsterTargets)로 */
  /** 업데이트 8-3B: 체력·마력 (바뀌었을 때만 store 로) */
  private readVitals(state: VillageView, selfId: string): void {
    let self: { hp: number; maxHp: number; mp: number; maxMp: number } | null = null;
    const others: Record<string, { hp: number; maxHp: number }> = {};
    const parts: string[] = [];
    state.players.forEach((p, sessionId) => {
      const hp = p.hp ?? 0;
      const maxHp = p.maxHp ?? 0;
      if (maxHp <= 0) return;
      if (sessionId === selfId) {
        self = { hp, maxHp, mp: p.mp ?? 0, maxMp: p.maxMp ?? 0 };
        parts.push(`s${hp}/${maxHp}/${p.mp}/${p.maxMp}`);
      } else {
        others[sessionId] = { hp, maxHp };
        parts.push(`${sessionId}:${hp}/${maxHp}`);
      }
    });
    const key = parts.join(',');
    if (key !== this.vitalsKey) {
      this.vitalsKey = key;
      useCombatStore.getState().setVitals(self, others);
    }
    // 업데이트 8-3C: 장비 등급 (나 포함, 바뀌었을 때만)
    const gear: Record<string, Equipment> = {};
    const gearParts: string[] = [];
    state.players.forEach((p, sessionId) => {
      const weapon = toEquipmentTier(p.weaponTier);
      const armor = toEquipmentTier(p.armorTier);
      // 업데이트 25-B: 가진 생활 도구 (가방·대장간 표시)
      const toolMask = p.tools ?? 0;
      if (weapon === 0 && armor === 0 && toolMask === 0) return;
      // 업데이트 23-D: 다이아 칼 강화 수치 (칼 빛·마검 모양·이름표 표시)
      const weaponPlus = toWeaponPlus(p.weaponPlus ?? 0);
      gear[sessionId] = { weapon, armor, weaponPlus, tools: maskToTools(toolMask) };
      gearParts.push(`${sessionId}:${weapon}/${armor}/${weaponPlus}/${toolMask}`);
    });
    const gearKey = gearParts.join(',');
    if (gearKey !== this.gearKey) {
      this.gearKey = gearKey;
      useCombatStore.getState().setGear(gear);
    }
  }

  private readMonsters(state: VillageView): void {
    if (!state.monsters) return;
    const seen = new Set<string>();
    state.monsters.forEach((m) => {
      if (!isMonsterKind(m.kind)) return;
      seen.add(m.id);
      monsterTargets.set(m.id, {
        kind: m.kind,
        x: m.x,
        z: m.z,
        rotY: m.rotY,
        hp: m.hp,
        maxHp: m.maxHp,
        state: (MONSTER_STATES as readonly string[]).includes(m.state) ? (m.state as MonsterStateName) : 'idle',
        seq: m.seq,
      });
    });
    for (const id of [...monsterTargets.keys()]) {
      if (!seen.has(id)) {
        monsterTargets.delete(id);
        monsterShown.delete(id);
      }
    }
  }

  /** 텃밭 (마을 사람 모두가 함께 쓰는 칸) */
  private readGarden(state: VillageView): void {
    if (!state.garden) return;
    const plots: GardenPlot[] = [];
    state.garden.forEach((g) =>
      plots.push({
        plotId: g.plotId,
        plantedBy: g.plantedBy || null,
        plantedByName: g.plantedByName,
        flowerId: g.flowerId,
        waterCount: g.waterCount,
        wateredAt: g.wateredAt,
        plantedAt: g.plantedAt,
        inSeason: g.inSeason === true,
      }),
    );
    const key = plots.map((p) => `${p.plotId}|${p.plantedBy}|${p.waterCount}|${p.wateredAt}|${p.inSeason ? 1 : 0}`).sort().join(',');
    if (key !== this.gardenKey) {
      this.gardenKey = key;
      useActivityStore.getState().setGarden(plots);
    }
  }

  /** 업데이트 22-C: 마을 곤충 (생기거나 사라질 때만 화면 목록을 바꾼다 — 위치는 bugPositionAt 이 매 프레임 계산) */
  private readBugs(state: VillageView): void {
    const bugs: BugView[] = [];
    state.bugs?.forEach((b, id) => {
      if (getBugDef(b.bugId) && getBugSpot(b.spotId)) bugs.push({ id, spotId: b.spotId, bugId: b.bugId, seed: b.seed, spawnedAt: b.spawnedAt });
    });
    const key = bugs.map((b) => `${b.id}|${b.spotId}|${b.bugId}|${b.seed}|${b.spawnedAt}`).sort().join(',');
    if (key !== this.bugsKey) {
      this.bugsKey = key;
      useBugStore.getState().setBugs(bugs);
    }
  }

  /** 채집 장소: 누가 따서 사라진 곳 (서버가 정하고, 마을 모두가 같은 값을 받는다) */
  private readGatherDepleted(state: VillageView): void {
    if (!state.gatherDepleted) return;
    const ids: string[] = [];
    state.gatherDepleted.forEach((gone, id) => {
      if (gone) ids.push(id);
    });
    const key = ids.sort().join(',');
    if (key !== this.gatherKey) {
      this.gatherKey = key;
      useActivityStore.getState().setGatherDepleted(new Set(ids));
    }
  }

  /** 5초마다 왕복 시간(ping)을 재서 화면에 보여 준다 (느린 연결 안내용) */
  private startPing(room: Room<any, VillageView>): void {
    this.stopPing();
    const measure = () => {
      if (this.room !== room || useNetworkStore.getState().status !== 'connected') return;
      try {
        room.ping((ms) => {
          if (this.room === room) useNetworkStore.setState({ pingMs: Math.round(ms) });
        });
      } catch {
        // 연결이 막 끊기는 중이면 무시
      }
    };
    measure();
    this.pingTimer = setInterval(measure, 5000);
  }

  private stopPing(): void {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  private goOffline(detail: string): void {
    const retryAt = Date.now() + RETRY_DELAY_MS;
    useNetworkStore.setState({ status: 'offline', detail, retryAt, players: [], selfSessionId: null, pingMs: null });
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.join();
    }, RETRY_DELAY_MS);
  }

  private onState(state: VillageView): void {
    const room = this.room;
    if (!room || !state.players) return;
    const now = performance.now();
    this.jitter.push(now);
    const list: NetPlayer[] = [];
    // 업데이트 7+: 도끼질하는 사람이 베고 있는 나무 (화면에서 그 나무를 흔든다)
    const chopping: string[] = [];

    state.players.forEach((p, sessionId) => {
      if (p.action === 'chop') chopping.push(chopTargetOf(p.x, p.z, p.space ?? ''));
      const isSelf = sessionId === room.sessionId;
      // 점프: jumpSeq 가 바뀌었을 때만 새 점프. 처음 보는 값(입장·재입장 직후)은 기록만 해서 지난 점프를 다시 그리지 않는다.
      // 내 점프는 누르는 즉시 화면에 그리므로(예측) 여기서는 기록만 한다.
      const jumpSeq = p.jumpSeq ?? 0;
      const seen = this.seenJumpSeq.get(sessionId);
      this.seenJumpSeq.set(sessionId, jumpSeq);
      if (!isSelf && seen !== undefined && seen !== jumpSeq) this.remoteJumpAt.set(sessionId, now);
      if (import.meta.env.DEV && seen !== jumpSeq) {
        // 브라우저 테스트용: 점프 번호가 바뀌는 것을 프레임과 상관없이 기록 (처음 본 값은 replay=false 로 표시)
        const w = window as unknown as { __lfJumps?: object[] };
        (w.__lfJumps ??= []).push({ name: p.name, isSelf, jumpSeq, t: Math.round(now), played: !isSelf && seen !== undefined });
        if (w.__lfJumps.length > 200) w.__lfJumps.shift();
      }
      const space = p.space ?? '';
      const furnitureAction = p.furnitureAction === 'sit' || p.furnitureAction === 'lie' ? p.furnitureAction : '';
      const furnitureId = furnitureAction ? p.furnitureId ?? '' : '';
      const furnitureSpot = furnitureAction ? p.furnitureSpot ?? 0 : 0;
      const prevSpace = this.seenSpace.get(sessionId);
      this.seenSpace.set(sessionId, space);
      if (isSelf) {
        const seat = furnitureAction ? `${furnitureAction}|${furnitureId}|${furnitureSpot}` : '';
        this.pendingSelf = { x: p.x, z: p.z, lastInputSeq: p.lastInputSeq, fresh: this.freshJoin || !!this.pendingSelf?.fresh, space, rotY: p.rotY, seat };
        this.freshJoin = false;
        const prevSpace = useNetworkStore.getState().selfSpace;
        if (prevSpace !== space) {
          useNetworkStore.setState({ selfSpace: space });
          // 숨바꼭질 숲을 벗어나면 그 판 화면 상태를 지운다 (들어오면 서버가 새 상태를 보낸다)
          if (isHideSeekSpace(prevSpace) && !isHideSeekSpace(space)) useHideSeekStore.getState().clear();
          // 손님으로 있던 집에서 벗어났으면 방문 상태 정리 (방문 끝 알림이 오지 못한 경우도)
          useGuestHomeStore.getState().onSpaceChange(prevSpace, space);
        }
      } else {
        // 다른 공간으로 옮겨 간 사람: 예전 공간의 위치 기록은 버린다
        if (prevSpace !== undefined && prevSpace !== space) this.buffers.delete(sessionId);
        let buffer = this.buffers.get(sessionId);
        if (!buffer) {
          buffer = new SnapshotBuffer();
          this.buffers.set(sessionId, buffer);
        }
        buffer.push({ t: now, x: p.x, z: p.z, rotY: p.rotY, moving: p.moving });
      }
      list.push({
        sessionId,
        userId: p.userId,
        name: p.name,
        species: isSpecies(p.species) ? p.species : 'rabbit',
        colorId: p.colorId,
        connected: p.connected,
        emote: isEmote(p.emote) ? p.emote : '',
        action: p.action && isPlayerAction(p.action) ? p.action : '',
        space,
        furnitureAction,
        furnitureId,
        furnitureSpot,
        pet: isPetKind(p.pet) ? p.pet : '',
        petName: typeof p.petName === 'string' ? p.petName : '',
        title: isCollectionRewardId(p.title) ? p.title : '',
        ...outfitOf(p),
        isSelf,
      });
    });

    // 장식물 (자주 바뀌지 않으므로 바뀌었을 때만 store 갱신)
    const decorations: PlacedDecoration[] = [];
    state.decorations?.forEach((d) =>
      decorations.push({ id: d.id, itemId: d.itemId, x: d.x, z: d.z, rotY: d.rotY, placedBy: d.placedBy, placedByName: d.placedByName }),
    );
    const dKey = decorations.map((d) => d.id).sort().join(',');
    if (dKey !== this.decorationsKey) {
      this.decorationsKey = dKey;
      useProgressStore.getState().setDecorations(decorations);
    }

    setChoppingTrees(chopping);
    this.readVitals(state, room.sessionId);
    this.readVillagers(state);
    this.readMonsters(state);
    this.readGarden(state);
    this.readGatherDepleted(state);
    this.readBugs(state);

    // 나간 사람의 보간 버퍼 정리
    for (const id of this.buffers.keys()) if (!state.players.has(id)) this.buffers.delete(id);
    for (const id of this.seenJumpSeq.keys()) {
      if (!state.players.has(id)) {
        this.seenJumpSeq.delete(id);
        this.remoteJumpAt.delete(id);
        this.seenSpace.delete(id);
      }
    }

    // HUD 용 목록은 실제로 바뀌었을 때만 갱신 (매 패치마다 리렌더하지 않도록)
    list.sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || a.name.localeCompare(b.name, 'ko'));
    const key = list.map((p) => `${p.sessionId}|${p.name}|${p.species}|${p.colorId}|${p.connected}|${p.emote}|${p.action}|${p.space}|${p.furnitureAction}|${p.furnitureId}|${p.furnitureSpot}|${p.pet}|${p.petName ?? ''}|${p.title ?? ''}|${p.hat ?? ''}|${p.top ?? ''}|${p.acc ?? ''}|${p.bottom ?? ''}`).join(',');
    if (key !== this.playersKey) {
      this.playersKey = key;
      useNetworkStore.setState({ players: list });
    }
  }
}

// ───────────── 한 화면에 연결 하나 ─────────────
// React 개발 모드(StrictMode)는 effect 를 두 번 실행한다. 바로 끊고 다시 들어가면 같은 사용자의 입장 요청이
// 엇갈릴 수 있으므로, 연결은 하나만 두고 정리는 잠깐 미뤄서 곧바로 다시 쓰면 그대로 이어 쓴다.

let current: VillageConnection | null = null;
let currentKey = '';
let releaseTimer: ReturnType<typeof setTimeout> | null = null;

export function acquireVillageConnection(villageId: string, appearanceKey = ''): VillageConnection {
  // appearanceKey: 캐릭터를 바꾸고 돌아오면 새로 입장해서 서버가 새 캐릭터를 읽게 한다
  const key = JSON.stringify([villageId, appearanceKey]);
  if (releaseTimer) {
    clearTimeout(releaseTimer);
    releaseTimer = null;
  }
  if (current && currentKey === key) return current;
  current?.dispose();
  current = new VillageConnection(villageId);
  currentKey = key;
  current.start();
  return current;
}

export function releaseVillageConnection(connection: VillageConnection): void {
  if (connection !== current) return;
  if (releaseTimer) clearTimeout(releaseTimer);
  releaseTimer = setTimeout(() => {
    releaseTimer = null;
    if (current === connection) {
      connection.dispose();
      current = null;
      currentKey = '';
    }
  }, 150);
}

/** 3D 쪽(useFrame)에서 지금 연결을 꺼내 쓸 때 */
export function getVillageConnection(): VillageConnection | null {
  return current;
}

/** 업데이트 22-A: 방 상태의 옷 칸 → 아는 옷만 (모르는 id 는 빈 칸) */
function outfitOf(p: PlayerView): OutfitState {
  return sanitizeOutfit({ hat: p.hat, top: p.top, acc: p.acc, bottom: p.bottom });
}
