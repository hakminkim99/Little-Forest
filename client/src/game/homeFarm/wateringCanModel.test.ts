import { describe, expect, it } from 'vitest';
import type { GardenPlot, HomePlot, ToolId } from '@little-forest/shared';
import { gardenFocusNeighbor, homeFocusNeighbor, justWatered } from './wateringCanModel';

const NOW = 5_000_000;
const CAN: ToolId[] = ['copper_watering_can'];
const g = (plotId: string, waterCount = 0): GardenPlot => ({ plotId, plantedBy: 'u', plantedByName: '', flowerId: 'sunflower', waterCount, wateredAt: waterCount ? NOW - 1000 : 0, plantedAt: 0 });
const h = (plotId: string, waterCount = 0): HomePlot => ({ plotId, seedId: 'flower_seed', cropId: 'sunflower', waterCount, wateredAt: waterCount ? NOW - 1000 : 0 });

describe('옆 칸 테두리 (업데이트 26-A)', () => {
  it('마을 텃밭: 물뿌리개가 있고 지금 물을 줄 칸 앞일 때만', () => {
    const plots = [g('plot-0'), g('plot-1')];
    expect(gardenFocusNeighbor('garden:plot-0:water:seed', CAN, plots, NOW)).toBe('plot-1');
    expect(gardenFocusNeighbor('garden:plot-0:water:seed', [], plots, NOW)).toBeNull();
    expect(gardenFocusNeighbor('garden:plot-0:water:seed', ['iron_pickaxe', 'sturdy_rod'], plots, NOW)).toBeNull();
    expect(gardenFocusNeighbor('garden:plot-0:look:bloom', CAN, plots, NOW)).toBeNull();
    expect(gardenFocusNeighbor('gather:flower-1', CAN, plots, NOW)).toBeNull();
    expect(gardenFocusNeighbor(undefined, CAN, plots, NOW)).toBeNull();
    // 옆 칸이 이미 젖어 있으면 표시하지 않는다
    expect(gardenFocusNeighbor('garden:plot-0:water:seed', CAN, [g('plot-0'), g('plot-1', 1)], NOW)).toBeNull();
  });

  it('발코니: 주인의 물 주기와 손님의 대신 물 주기에서', () => {
    const plots = [h('hp-0'), h('hp-3')];
    expect(homeFocusNeighbor('balcony:plot:hp-0:water:0:1', CAN, plots, 6, NOW)).toBe('hp-3');
    expect(homeFocusNeighbor('balcony:plot:hp-0:help:g0', CAN, plots, 6, NOW)).toBe('hp-3');
    expect(homeFocusNeighbor('balcony:plot:hp-0:look:g0', CAN, plots, 6, NOW)).toBeNull();
    expect(homeFocusNeighbor('balcony:deco', CAN, plots, 6, NOW)).toBeNull();
    expect(homeFocusNeighbor('balcony:plot:hp-0:water:0:1', [], plots, 6, NOW)).toBeNull();
  });
});

describe('물방울', () => {
  it('물을 준 횟수가 늘었을 때만. 처음 보이거나 거두거나 새로 심은 칸은 아니다', () => {
    expect(justWatered(0, 1)).toBe(true);
    expect(justWatered(1, 2)).toBe(true);
    expect(justWatered(null, 1)).toBe(false);
    expect(justWatered(null, 0)).toBe(false);
    expect(justWatered(2, null)).toBe(false);
    expect(justWatered(1, 1)).toBe(false);
    expect(justWatered(null, null)).toBe(false);
  });
});
