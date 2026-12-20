import { getCollectible, nowAppearing, type GameTime, type Weather } from '@little-forest/shared';

export interface NowAppearingView {
  /** 지금 나오는 것 가운데 이미 잡아 본 것 */
  fish: { id: string; label: string }[];
  bugs: { id: string; label: string }[];
  /** 지금 나오지만 아직 못 만난 것의 수 (이름은 숨긴다) */
  unseenFish: number;
  unseenBugs: number;
}

/**
 * 업데이트 22-C: "지금 나오는 것" — 지금 숲의 시계(계절·시각·날씨)에 나올 수 있는 물고기·곤충 중
 * **이미 잡아 본 것만** 이름을 보여 주고, 나머지는 개수만 ("아직 못 만난 친구 N마리").
 */
export function nowAppearingView(time: Pick<GameTime, 'season' | 'hour'>, weather: Weather, collected: Iterable<string>): NowAppearingView {
  const have = new Set(collected);
  const now = nowAppearing(time, weather);
  const label = (id: string) => {
    const c = getCollectible(id);
    return c ? `${c.emoji} ${c.name}` : id;
  };
  const seen = (ids: readonly string[]) => ids.filter((id) => have.has(id)).map((id) => ({ id, label: label(id) }));
  return {
    fish: seen(now.fish),
    bugs: seen(now.bugs),
    unseenFish: now.fish.filter((id) => !have.has(id)).length,
    unseenBugs: now.bugs.filter((id) => !have.has(id)).length,
  };
}
