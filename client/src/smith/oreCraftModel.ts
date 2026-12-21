import { ORE_CRAFTS, getCollectible, isToolId, type Equipment, type OreCraftDef, type OreCraftKind } from '@little-forest/shared';
import type { CostLine } from './smithModel';

/**
 * 업데이트 25-B: 대장간 "🧰 도구" 탭에 보여 줄 카드 (순수 함수 — 테스트 가능).
 * 진짜 확인(재료·이미 가졌는지)은 서버·DB 가 한다. 여기서는 가방·방 상태를 보고 미리 보여 주기만 한다.
 */
export interface OreCraftCard {
  def: OreCraftDef;
  kind: OreCraftKind;
  costs: CostLine[];
  /** 도구를 이미 가졌는지 (장식물은 항상 false — 여러 개 만들 수 있다) */
  owned: boolean;
  canMake: boolean;
  /** 장식물: 가진 개수 (놓지 않은 것) */
  decorationCount: number;
}

export function oreCraftCards(
  gear: Equipment,
  have: (itemId: string) => number,
  decorationCount: (itemId: string) => number = () => 0,
): OreCraftCard[] {
  const tools = new Set(gear.tools ?? []);
  return ORE_CRAFTS.map((def) => {
    const costs: CostLine[] = def.costs.map((c) => {
      const n = have(c.itemId);
      const item = getCollectible(c.itemId);
      return { ...c, have: n, enough: n >= c.quantity, name: item?.name ?? c.itemId, emoji: item?.emoji ?? '❔' };
    });
    const owned = isToolId(def.id) && tools.has(def.id);
    return {
      def,
      kind: def.kind,
      costs,
      owned,
      canMake: !owned && costs.every((c) => c.enough),
      decorationCount: def.kind === 'decoration' ? decorationCount(def.id) : 0,
    };
  });
}

/** 가방 '장비' 구역에 보일 가진 도구 한 줄씩 */
export function ownedToolLines(gear: Equipment): { emoji: string; name: string; effect: string }[] {
  const tools = new Set(gear.tools ?? []);
  return ORE_CRAFTS.filter((d) => d.kind === 'tool' && isToolId(d.id) && tools.has(d.id)).map((d) => ({ emoji: d.emoji, name: d.name, effect: d.effect }));
}
