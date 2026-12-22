/**
 * 업데이트 25-B: 구리·철 쓰임새 — 뚝딱의 대장간 "🧰 도구" 탭에서 만드는 생활 도구 3가지와 장식물 2가지.
 * (구리 물뿌리개는 업데이트 26-A 에서 더했다. 옆 칸을 고르는 규칙은 wateringCan.ts)
 *
 * - 도구는 하나씩만 가진다 (다시 만들 수 없음, 부서지지 않음). 가지고만 있으면 효과가 나고, 효과는 서버가 적용한다.
 *   전투에는 영향이 없다.
 * - 장식물은 여러 개 만들 수 있고, 기존 장식물처럼 마을에 놓는다 (owned_decorations). 장식물은 포근이에게 팔 수 없다
 *   → 만든 물건을 재료보다 비싸게 되팔아 도토리를 불리는 구멍이 없다.
 * - 만드는 법은 DB 표 smith_make_items · smith_make_costs 와 똑같아야 한다 (server/src/db/oreCraftRepo.test.ts 에서 확인).
 */
import type { CollectibleId, DecorationId } from './items';
import type { RecipeCost } from './equipment';

/** 순서가 방 상태의 비트 자리다 → 새 도구는 꼭 맨 뒤에 더한다 */
export const TOOL_IDS = ['iron_pickaxe', 'sturdy_rod', 'copper_watering_can'] as const;
export type ToolId = (typeof TOOL_IDS)[number];
export type OreDecorationId = Extract<DecorationId, 'copper_lantern' | 'iron_weathervane'>;
export type OreCraftId = ToolId | OreDecorationId;
export type OreCraftKind = 'tool' | 'decoration';

export interface OreCraftDef {
  id: OreCraftId;
  kind: OreCraftKind;
  name: string;
  emoji: string;
  /** 대장간 카드·가방에 보이는 짧은 설명 */
  effect: string;
  /** 재료 (구리·철·나뭇가지·은색 동전 순서) */
  costs: readonly RecipeCost[];
}

const cost = (itemId: CollectibleId, quantity: number): RecipeCost => ({ itemId, quantity });

/** 도구 효과 값 (서버가 쓴다) */
export const IRON_PICKAXE_MINE_FACTOR = 0.8;
export const STURDY_ROD_EXTRA_WINDOW_MS = 300;

export const ORE_CRAFTS: readonly OreCraftDef[] = [
  {
    id: 'iron_pickaxe',
    kind: 'tool',
    name: '철 곡괭이',
    emoji: '⛏️',
    effect: '광석 바위를 조금 더 빨리 캐요.',
    costs: [cost('iron_ore', 8), cost('copper_ore', 4), cost('branch', 4), cost('silver_coin', 25)],
  },
  {
    id: 'sturdy_rod',
    kind: 'tool',
    name: '튼튼한 낚싯대',
    emoji: '🎣',
    effect: '입질 때 당길 시간이 조금 더 길어요.',
    costs: [cost('iron_ore', 6), cost('copper_ore', 6), cost('silver_coin', 20)],
  },
  {
    id: 'copper_watering_can',
    kind: 'tool',
    name: '구리 물뿌리개',
    emoji: '🪣',
    effect: '물을 주면 옆 칸 하나에도 같이 줘요.',
    costs: [cost('copper_ore', 8), cost('branch', 4), cost('silver_coin', 10)],
  },
  {
    id: 'copper_lantern',
    kind: 'decoration',
    name: '구리 등불',
    emoji: '🏮',
    effect: '마을에 놓으면 밤에 은은하게 켜져요.',
    costs: [cost('copper_ore', 4), cost('silver_coin', 3)],
  },
  {
    id: 'iron_weathervane',
    kind: 'decoration',
    name: '철 풍향계',
    emoji: '🌀',
    effect: '마을에 놓으면 바람에 천천히 돌아요.',
    costs: [cost('iron_ore', 3), cost('copper_ore', 2), cost('silver_coin', 4)],
  },
];

export function getOreCraft(id: unknown): OreCraftDef | undefined {
  return ORE_CRAFTS.find((c) => c.id === id);
}
export function isOreCraftId(v: unknown): v is OreCraftId {
  return getOreCraft(v) !== undefined;
}
export function isToolId(v: unknown): v is ToolId {
  return typeof v === 'string' && (TOOL_IDS as readonly string[]).includes(v);
}

// ───────────── 가진 도구 (방 상태에는 숫자 하나로) ─────────────

/** 도구 → 비트 (PlayerState.tools) */
export function toolBit(id: ToolId): number {
  return 1 << TOOL_IDS.indexOf(id);
}
export function toolsToMask(tools: readonly string[]): number {
  return tools.reduce((m, t) => (isToolId(t) ? m | toolBit(t) : m), 0);
}
export function maskToTools(mask: number): ToolId[] {
  return TOOL_IDS.filter((t) => (mask & toolBit(t)) !== 0);
}
export function hasTool(mask: number, id: ToolId): boolean {
  return (mask & toolBit(id)) !== 0;
}
/** DB 가 준 값 → 아는 도구만, 순서대로, 중복 없이 */
export function toToolList(raw: unknown): ToolId[] {
  return Array.isArray(raw) ? maskToTools(toolsToMask(raw.filter((t): t is string => typeof t === 'string'))) : [];
}

/** 곡괭이가 있으면 캐는 시간이 짧아진다 (나오는 광석·다시 생기는 시간은 그대로) */
export function mineActionMsFor(baseMs: number, toolMask: number): number {
  return hasTool(toolMask, 'iron_pickaxe') ? Math.round(baseMs * IRON_PICKAXE_MINE_FACTOR) : baseMs;
}
/** 튼튼한 낚싯대가 있으면 입질 창이 길어진다 (물고기 확률은 그대로) */
export function reelWindowMsFor(baseMs: number, toolMask: number): number {
  return hasTool(toolMask, 'sturdy_rod') ? baseMs + STURDY_ROD_EXTRA_WINDOW_MS : baseMs;
}

export const ORE_CRAFT_THANKS = '…쓸 만하군. 잘 써라.';
