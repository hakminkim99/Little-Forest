import { describe, expect, it } from 'vitest';
import { PLAYER_RADIUS, WORLD } from '../constants';
import { densifyPolyline, distance, distanceToPolyline } from '../math';
import { BUILDINGS, PATHS, PLACES, PLAZA, findPlaceAt } from './layout';
import { generateWorldProps, WORLD_PROPS } from './props';
import { WORLD_COLLIDERS, isCircleBlocked } from './colliders';
import { SPAWN_POINTS } from './spawn';

describe('world props generation', () => {
  it('is deterministic for the same seed', () => {
    expect(generateWorldProps(123)).toEqual(generateWorldProps(123));
  });

  it('places a reasonable amount of nature', () => {
    const trees = WORLD_PROPS.props.filter((p) => p.kind === 'roundTree' || p.kind === 'pineTree');
    expect(trees.length).toBeGreaterThanOrEqual(60);
    expect(WORLD_PROPS.props.filter((p) => p.kind === 'rock').length).toBeGreaterThanOrEqual(8);
    expect(WORLD_PROPS.flowers.filter((f) => f.inField).length).toBeGreaterThanOrEqual(80);
  });

  it('keeps every prop on the island and off paths and buildings', () => {
    for (const p of WORLD_PROPS.props) {
      expect(Math.hypot(p.x, p.z)).toBeLessThan(WORLD.GRASS_RADIUS);
      for (const path of PATHS) {
        expect(distanceToPolyline(p, path.points, path.closed)).toBeGreaterThan(path.width / 2);
      }
      for (const b of BUILDINGS) {
        expect(distance(p, b)).toBeGreaterThan(Math.max(b.width, b.depth) / 2);
      }
    }
  });
});

describe('world colliders', () => {
  it('leaves every spawn point free', () => {
    for (const s of SPAWN_POINTS) expect(isCircleBlocked(s.x, s.z)).toBe(false);
  });

  it('keeps every path walkable (except the fountain in the plaza centre)', () => {
    for (const path of PATHS) {
      for (const p of densifyPolyline(path.points, 0.4, path.closed)) {
        if (distance(p, PLAZA) < PLAZA.radius) continue;
        expect(isCircleBlocked(p.x, p.z, PLAYER_RADIUS), `${path.id} blocked at ${p.x.toFixed(1)},${p.z.toFixed(1)}`).toBe(false);
      }
    }
  });

  it('blocks buildings, water and the map edge', () => {
    for (const b of BUILDINGS) expect(isCircleBlocked(b.x, b.z)).toBe(true);
    expect(isCircleBlocked(-13, 11)).toBe(true); // 연못 한가운데
    expect(isCircleBlocked(10, 16.4)).toBe(true); // 강
    expect(isCircleBlocked(29.5, 0)).toBe(true); // 섬 밖
    expect(WORLD_COLLIDERS.length).toBeGreaterThan(100);
  });
});

describe('places', () => {
  it('finds the place at its own centre', () => {
    for (const place of PLACES) expect(findPlaceAt(place.x, place.z)?.id).toBe(place.id);
  });
});
