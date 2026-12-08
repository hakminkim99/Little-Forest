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
  },
  'GardenPlotState',
);
export type GardenPlotState = SchemaType<typeof GardenPlotState>;

export const VillageState = schema(
  {
    /** sessionId → 플레이어 */
    players: t.map(PlayerState),
    /** 장식물 id → 장식물 */
    decorations: t.map(DecorationState),
    /** 주민 id → 주민 */
    villagers: t.map(VillagerState),
    /** 텃밭 칸 id → 칸 */
    garden: t.map(GardenPlotState),
  },
  'VillageState',
);
export type VillageState = SchemaType<typeof VillageState>;
