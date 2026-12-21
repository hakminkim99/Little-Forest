/**
 * 방 안의 모든 사람에게 자동으로 동기화되는 상태.
 * 여기 있는 값이 바뀌면 Colyseus 가 바뀐 부분만 골라 약 50ms 마다 모두에게 보낸다.
 */
import { schema, t, type SchemaType } from '@colyseus/schema';

export const PlayerState = schema(
  {
    /** 사용자 ID (Supabase Auth 사용자 ID — 서버가 토큰에서 꺼낸 값) */
    userId: t.string(),
    name: t.string(),
    species: t.string(),
    colorId: t.string(),
    x: t.float32(),
    z: t.float32(),
    /** 바라보는 방향 (라디안, Three.js rotation.y 와 같은 기준) */
    rotY: t.float32(),
    /** 지금 걷는 중인가 */
    moving: t.boolean(),
    /** 감정 표현 ('' = 없음) */
    emote: t.string(),
    /** 서버가 처리한 마지막 입력 번호 — 내 캐릭터 예측 보정용 */
    lastInputSeq: t.uint32(),
    /** false = 연결이 잠깐 끊겨 재접속을 기다리는 중 */
    connected: t.boolean(),
    /** 하고 있는 활동 동작 (8단계: 'fishing' | 'fishBite' | 'gather' | 'water' | 'plant' | 'harvest', '' = 없음) */
    action: t.string(),
    /**
     * 서버가 승인한 점프 횟수 (업데이트 3단계). 값이 바뀔 때마다 클라가 "새 점프"로 보고 한 번 뛰는 모습을 그린다.
     * 높이·시간은 공용 상수(shared/movement/jump.ts)로 정해지고 클라가 보낸 값은 쓰지 않는다.
     */
    jumpSeq: t.uint32(),
    /**
     * 지금 있는 공간 (집 입장·퇴장 업데이트). '' = 마을, 'house-sky' 등 = 그 집의 실내.
     * 서버만 바꾼다. 클라는 같은 공간에 있는 사람만 그린다.
     */
    space: t.string().default(''),
    /**
     * 가구 사용 (업데이트 4단계, 낚시 등의 action 과 따로 둔다): '' = 안 씀, 'sit' = 앉음, 'lie' = 누움.
     * 서버만 바꾼다. 앉거나 누운 동안 x·z 는 그 자리의 기준점이고, 보이는 높이·자세는 공용 가구 데이터로 그린다.
     */
    furnitureAction: t.string().default(''),
    /** 쓰고 있는 가구 id ('house-sky:sofa' 등, '' = 없음) */
    furnitureId: t.string().default(''),
    /** 그 가구의 몇 번 자리인지 (furnitureAction 이 '' 이면 의미 없음) */
    furnitureSpot: t.uint8().default(0),
    /**
     * 업데이트 6-1B: 데리고 다니는 반려동물 종류 ('' = 없음). 서버만 바꾼다 (입장할 때 DB 의 active_pet,
     * 사거나 가방에서 바꿀 때). 반려동물의 위치는 보내지 않는다 — 각 화면이 주인 위치를 보고 따라가게 그린다.
     */
    pet: t.string().default(''),
    /**
     * 업데이트 19-A: 데리고 다니는 반려동물의 이름 ('' = 이름 없음 → 종류 이름으로 보임). 서버만 바꾼다
     * (입장할 때·이름을 지을 때·데리고 다닐 반려동물이 바뀔 때). 서버가 캐릭터 이름과 같은 규칙으로 검사한 값만 들어온다.
     */
    petName: t.string().default(''),
    /**
     * 업데이트 8-3B: 체력·마력. 서버만 바꾼다 (CombatSystem). hp 0 = 기절.
     * DB 에 저장하지 않는다 — 다시 접속하면 가득 찬다 (기절해도 잃는 것이 없으니 재접속으로 피해도 괜찮다).
     * 클라는 모험의 숲 안에서만 바·숫자를 보여 준다.
     */
    hp: t.uint16().default(100),
    maxHp: t.uint16().default(100),
    mp: t.uint16().default(40),
    maxMp: t.uint16().default(40),
    /**
     * 업데이트 8-3C: 칼·갑옷 등급 (0 없음 · 1 나무 · 2 구리 · 3 철 · 4 금 · 5 다이아몬드). 서버만 바꾼다
     * (입장할 때 DB 의 player_equipment, 대장간에서 만들 때). 다른 사람 화면에도 칼·갑옷 모습이 보인다.
     * 능력치(공격력·최대 HP·방어력)는 combatStatsFor(weaponTier, armorTier) 로 서버가 계산한다.
     */
    weaponTier: t.uint8().default(0),
    armorTier: t.uint8().default(0),
    /**
     * 업데이트 23-D: 다이아 칼 강화 수치 (0~10, 10 = 마검). 서버만 바꾼다 (입장할 때 DB, 강화할 때).
     * 다른 사람 화면에도 칼 빛·마검 모양이 보인다. 공격력은 combatStatsFor(weaponTier, armorTier, weaponPlus).
     */
    weaponPlus: t.uint8().default(0),
    /**
     * 업데이트 25-B: 가진 생활 도구 (비트 — shared 의 toolsToMask/maskToTools). 서버만 바꾼다 (입장할 때 DB, 대장간에서 만들 때).
     * 효과(캐는 시간·입질 창·물 주기)는 서버가 이 값으로 정한다. 클라는 가방·대장간에 보여 주기만 한다.
     */
    tools: t.uint8().default(0),
    /**
     * 업데이트 10: 이름표 위의 칭호 (도감 보상 id, '' = 없음). 서버만 바꾼다
     * (입장할 때 DB 의 player_progress.active_title, 보상을 받거나 칭호를 바꿀 때). 모두에게 보인다.
     */
    title: t.string().default(''),
    /**
     * 업데이트 22-A: 입은 옷 (옷 id, '' = 그 칸 없음). 서버만 바꾼다 (입장할 때 DB 의 profiles.outfit_*, 옷을 입을 때).
     * 모두에게 보인다 — 숨바꼭질에서 숨은 사람은 PlayerState 가 통째로 다른 사람 view 에 없으므로 옷도 새지 않는다.
     */
    hat: t.string().default(''),
    top: t.string().default(''),
    acc: t.string().default(''),
    /** 업데이트 23-A: 바지 칸 (악마꼬리 등). 다른 옷 칸과 같은 규칙 */
    bottom: t.string().default(''),
  },
  'PlayerState',
);
export type PlayerState = SchemaType<typeof PlayerState>;

/** 마을에 놓인 장식물 (DB placed_decorations 에 저장된 것만 여기에 올라온다) */
export const DecorationState = schema(
  {
    id: t.string(),
    itemId: t.string(),
    x: t.float32(),
    z: t.float32(),
    rotY: t.float32(),
    /** 놓은 사람 사용자 ID ('' = 탈퇴한 사람) */
    placedBy: t.string(),
    placedByName: t.string(),
  },
  'DecorationState',
);
export type DecorationState = SchemaType<typeof DecorationState>;

/** 동물 주민 (8단계) — 서버가 움직이고 모두에게 똑같이 보인다 */
export const VillagerState = schema(
  {
    id: t.string(),
    x: t.float32(),
    z: t.float32(),
    rotY: t.float32(),
    moving: t.boolean(),
    /** 귀여운 행동 ('' | 'hop' | 'stretch' | 'spin' | 'wave' | 'happy' | 'sniff' | 'nap') */
    action: t.string(),
  },
  'VillagerState',
);
export type VillagerState = SchemaType<typeof VillagerState>;

/** 텃밭 한 칸 (8단계, DB garden_plots 에 저장된 것만 올라온다) */
export const GardenPlotState = schema(
  {
    plotId: t.string(),
    plantedBy: t.string(),
    plantedByName: t.string(),
    flowerId: t.string(),
    waterCount: t.uint8(),
    /** 마지막으로 물 준 시각 (DB 시각 ms, 0 = 아직) */
    wateredAt: t.float64(),
    plantedAt: t.float64(),
    /** 업데이트 22-B: 제철에 심은 칸 (자라는 시간 절반). 예전 칸은 false */
    inSeason: t.boolean(),
  },
  'GardenPlotState',
);
export type GardenPlotState = SchemaType<typeof GardenPlotState>;

/**
 * 업데이트 22-C: 마을 곤충 한 마리. 자리·종류·씨앗값·생긴 시각만 보내고, 돌아다니는 위치는
 * shared 의 bugPositionAt(곤충, 서버 시각) 으로 서버·클라가 같이 계산한다 (위치를 매번 보내지 않는다).
 */
export const BugState = schema(
  {
    spotId: t.string(),
    bugId: t.string(),
    seed: t.uint32(),
    /** 생긴 서버 시각 (ms) */
    spawnedAt: t.float64(),
  },
  'BugState',
);
export type BugState = SchemaType<typeof BugState>;

/**
 * 모험의 숲 몬스터 (업데이트 8-3A) — 서버가 움직이고 모두에게 똑같이 보인다. 몬스터는 모두 'adventure' 공간에 있다.
 * 장소 데이터일 뿐이라 개인 정보가 없어 마을 모두가 같은 값을 받는다 (클라는 모험의 숲에 있을 때만 그린다).
 */
export const MonsterState = schema(
  {
    id: t.string(),
    /** MonsterKind ('jelly' | 'thornbean' | 'shroomkin' | 'pebblem' | 'acornknight' | 'mossgiant') */
    kind: t.string(),
    x: t.float32(),
    z: t.float32(),
    rotY: t.float32(),
    hp: t.uint16(),
    maxHp: t.uint16(),
    /** 'idle' | 'wander' | 'chase' | 'attack' | 'hurt' | 'dead' */
    state: t.string(),
    /** 공격 몸짓 횟수. 바뀔 때마다 클라가 공격 몸짓을 한 번 그린다 (3-A 는 몸짓만, 데미지는 3-B) */
    seq: t.uint32(),
  },
  'MonsterState',
);
export type MonsterState = SchemaType<typeof MonsterState>;

export const VillageState = schema(
  {
    /**
     * sessionId → 플레이어.
     * 개인 집 시스템 3단계: 받는 사람마다 보이는 플레이어가 다르다 (.view() = Colyseus StateView).
     * 서버(VillageRoom.refreshViews)가 사람마다 "보여도 되는 플레이어"만 그 사람의 view 에 넣는다:
     *  - 나 자신은 언제나
     *  - 마을·공용 집에 있는 사람은 모두에게
     *  - 개인 집 안에 있는 사람은 같은 개인 집 안에 있는 사람에게만 (지금은 주인 혼자)
     * view 에 없는 플레이어는 공간·좌표를 포함해 어떤 값도 그 사람에게 전송되지 않는다.
     */
    players: t.map(PlayerState).view(),
    /** 장식물 id → 장식물 */
    decorations: t.map(DecorationState),
    /** 주민 id → 주민 */
    villagers: t.map(VillagerState),
    /** 텃밭 칸 id → 칸 */
    garden: t.map(GardenPlotState),
    /**
     * 지금 사라져 있는 채집 장소 (Stage 5-1): spotId → true. 없는 장소는 나와 있는 것이다.
     * 장소 목록·위치는 공용 정의(GATHER_SPOTS)에만 있고, 다시 나타나는 시각은 서버 메모리(GatherSystem)에만 있다.
     * 마을 전체가 같은 값을 받는다 (공용 장소 id 뿐이라 개인 정보가 없다).
     */
    gatherDepleted: t.map('boolean'),
    /** 업데이트 8-3A: 모험의 숲 몬스터 id → 몬스터 */
    monsters: t.map(MonsterState),
    /**
     * 업데이트 22-C: 마을 곤충 id → 곤충 (동시에 최대 8마리). 곤충은 마을 공간에만 있으므로
     * 서버(VillageRoom.refreshViews)가 마을 공간에 있는 사람의 view 에만 넣는다 — 집·광산·숲 안 사람에게는 가지 않는다.
     */
    bugs: t.map(BugState).view(),
  },
  'VillageState',
);
export type VillageState = SchemaType<typeof VillageState>;
