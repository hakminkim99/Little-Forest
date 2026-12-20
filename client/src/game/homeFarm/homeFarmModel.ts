/**
 * 업데이트 20-A: 발코니 밭 화면 규칙 (테스트할 수 있는 작은 함수들).
 * 칸의 단계는 shared 의 homePlotStage 로 계산하고, 여기서는 문구·버튼 종류·유리문 상태만 정한다.
 */
import { BALCONY_FENCE_COLORS, BALCONY_ITEMS, BALCONY_SLOTS, getBalconyItem, nextHomePlotStage, GARDEN_CROPS, BALCONY_BUILD_COST, HOME_HELP_REWARD, homePlotCanFertilize, homePlotRemainingMs, homePlotStage, seedForCrop, type HomePlot, type PlotStage } from '@little-forest/shared';

export type HomePlotAction = 'plant' | 'water' | 'harvest' | 'fertilize' | 'help' | 'look';

export interface HomePlotView {
  action: HomePlotAction;
  label: string;
  /** 구경만 하는 사람(손님)인지에 따라 달라지는 이름표 */
  tag: string;
}

/** "1분 20초" / "8분" 처럼 남은 시간 */
export function remainingText(ms: number): string {
  const sec = Math.ceil(ms / 1000);
  if (sec <= 0) return '곧';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m <= 0) return `${s}초`;
  return s === 0 ? `${m}분` : `${m}분 ${s}초`;
}

function cropName(plot: Pick<HomePlot, 'cropId'>): { crop: string; tree: boolean; veg: boolean } {
  const def = GARDEN_CROPS[seedForCrop(plot.cropId)];
  return { crop: def.name, tree: def.look === 'fruitTree', veg: def.look === 'veg' || def.look === 'vine' };
}

/**
 * 칸 하나에서 지금 할 수 있는 일.
 * owner=false(친구 집 구경) 이면 언제나 look — 버튼 없이 이름표만 ("○○네 밭 · 자라는 중").
 */
export function homePlotView(plot: HomePlot | null, now: number, owner: boolean, ownerName = '이웃', hasSeeds = true, hasFertilizer = false, helpAllowed = false): HomePlotView {
  if (!plot) {
    return owner
      ? { action: 'plant', label: hasSeeds ? '🌱 심기' : '빈 칸 살펴보기', tag: '빈 칸' }
      : { action: 'look', label: '', tag: `${ownerName}네 밭 · 비어 있어요` };
  }
  const stage: PlotStage = homePlotStage(plot, now);
  const { crop, tree, veg } = cropName(plot);
  const left = homePlotRemainingMs(plot, now);
  const stageText: Record<PlotStage, string> = {
    seed: '물이 필요해요',
    sprout: '물이 필요해요',
    growingSprout: `자라는 중 · ${remainingText(left)}`,
    growingBloom: `자라는 중 · ${remainingText(left)}`,
    bloom: tree ? `${crop} 열매가 열렸어요` : veg ? `${crop} 다 자랐어요` : `${crop} 활짝 피었어요`,
  };
  // 업데이트 22-B: 제철에 심은 칸은 이름표에 🌸
  const season = plot.inSeason ? '🌸 ' : '';
  const tag = owner ? `${season}${crop} · ${stageText[stage]}` : `${ownerName}네 밭 · ${stageText[stage]}`;
  // 업데이트 21-A: 주인이 허용했으면 손님은 물이 필요한 칸에 대신 물을 줄 수 있다 (심기·거두기는 주인만)
  if (!owner) {
    return helpAllowed && (stage === 'seed' || stage === 'sprout')
      ? { action: 'help', label: `🤝 물 주기 도와주기 (🌰 +${HOME_HELP_REWARD})`, tag }
      : { action: 'look', label: '', tag };
  }
  switch (stage) {
    case 'seed':
    case 'sprout':
      return { action: 'water', label: '💧 물 주기', tag };
    case 'growingSprout':
    case 'growingBloom':
      // 업데이트 20-B: 가방에 비료가 있고 아직 비료를 안 준 칸이면 비료 주기 (남은 시간이 절반으로)
      if (hasFertilizer && homePlotCanFertilize(plot, now)) return { action: 'fertilize', label: `🌿 비료 주기 (${remainingText(left)} → ${remainingText(Math.floor(left / 2))})`, tag };
      return { action: 'look', label: `${crop}이(가) 자라는 중이에요 (${remainingText(left)})`, tag };
    case 'bloom':
      return { action: 'harvest', label: '🧺 거두기', tag };
  }
}

export type BalconyDoorView = { kind: 'closed-owner'; label: string } | { kind: 'closed-guest' } | { kind: 'open' };

/** 유리문 앞: 발코니가 없으면 주인에게만 공사 버튼 ("집 주인만"), 손님에게는 버튼이 없다 */
export function balconyDoorView(built: boolean, owner: boolean): BalconyDoorView {
  if (built) return { kind: 'open' };
  return owner ? { kind: 'closed-owner', label: `🔨 발코니 만들기 (🌰 ${BALCONY_BUILD_COST})` } : { kind: 'closed-guest' };
}

// ───────────── 업데이트 21-A: 발코니 꾸미기 창 ─────────────

export interface DecoView {
  fences: { id: string; name: string; color: string; selected: boolean }[];
  slots: { slot: number; item: { kind: string; name: string; emoji: string } | null }[];
  /** 놓을 수 있는 가구 (값은 shared 표, 모자라면 affordable=false) */
  shop: { kind: string; name: string; emoji: string; price: number; affordable: boolean }[];
  /** 다음 밭 늘리기 (없으면 null = 모두 늘렸어요) */
  expand: { count: number; cost: number; affordable: boolean; label: string } | null;
  help: boolean;
  plotCount: number;
}

/** 꾸미기 창에 보일 것. currency 는 서버가 보낸 내 도토리 (모르면 null → 모두 누를 수 있게 두고 서버가 판단) */
export function decoView(
  farm: { fence: string; items: { slot: number; kind: string }[]; plotCount: number; help: boolean },
  currency: number | null,
): DecoView {
  const can = (cost: number) => currency === null || currency >= cost;
  const next = nextHomePlotStage(farm.plotCount);
  return {
    fences: BALCONY_FENCE_COLORS.map((c) => ({ id: c.id, name: c.name, color: c.color, selected: c.id === farm.fence })),
    slots: BALCONY_SLOTS.map((s) => {
      const placed = farm.items.find((i) => i.slot === s.slot);
      const def = placed ? getBalconyItem(placed.kind) : null;
      return { slot: s.slot, item: def ? { kind: def.id, name: def.name, emoji: def.emoji } : null };
    }),
    shop: BALCONY_ITEMS.map((i) => ({ kind: i.id, name: i.name, emoji: i.emoji, price: i.price, affordable: can(i.price) })),
    expand: next ? { count: next.count, cost: next.cost, affordable: can(next.cost), label: `🌱 밭 ${next.count}칸으로 늘리기 (🌰 ${next.cost})` } : null,
    help: farm.help,
    plotCount: farm.plotCount,
  };
}
