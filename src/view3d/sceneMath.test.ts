import { describe, expect, it, vi } from 'vitest';
import type { Opening, Vec2 } from '../types';

vi.mock('../core/geometry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../core/geometry')>()),
  pointInPolygon: (p: Vec2, poly: Vec2[]) => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
  },
}));

const { splitWall, buildWalls, wallFacesAway, planToWorld, itemRotationY, isPatioRoom, isClosetRoom, isExteriorOpen, ceilingLightPositions } = await import('./sceneMath');
const { sharedWallCuts } = await import('./walk');
const { wallOutline } = await import('../editor2d/view');
const { generateFoliageLayout } = await import('./Environment');

const area = (ps: { u0: number; u1: number; y0: number; y1: number }[]) =>
  ps.reduce((s, p) => s + (p.u1 - p.u0) * (p.y1 - p.y0), 0);

describe('splitWall', () => {
  it('no openings → one full piece', () => {
    expect(splitWall(400, 250, [])).toEqual([{ u0: 0, u1: 400, y0: 0, y1: 250 }]);
  });
  it('door + window: pieces fill the wall minus the holes', () => {
    const ps = splitWall(400, 250, [
      { start: 250, end: 350, bottom: 90, top: 210 }, // window
      { start: 50, end: 140, bottom: 0, top: 210 }, // door
    ]);
    expect(area(ps)).toBeCloseTo(400 * 250 - 90 * 210 - 100 * 120);
    ps.forEach((p) => { expect(p.u1).toBeGreaterThan(p.u0); expect(p.y1).toBeGreaterThan(p.y0); });
    // full-height pieces add up to the wall length minus opening widths
    const full = ps.filter((p) => p.y0 === 0 && p.y1 === 250).reduce((s, p) => s + p.u1 - p.u0, 0);
    expect(full).toBe(400 - 90 - 100);
  });
  it('clamps out-of-range and overlapping openings, never negative sizes', () => {
    const ps = splitWall(300, 250, [
      { start: -50, end: 60, bottom: 0, top: 300 },
      { start: 40, end: 120, bottom: 0, top: 200 },
      { start: 280, end: 400, bottom: 100, top: 150 },
      { start: 200, end: 190, bottom: 0, top: 100 },
    ]);
    ps.forEach((p) => {
      expect(p.u0).toBeGreaterThanOrEqual(0); expect(p.u1).toBeLessThanOrEqual(300);
      expect(p.u1).toBeGreaterThan(p.u0); expect(p.y1).toBeGreaterThan(p.y0); expect(p.y1).toBeLessThanOrEqual(250);
    });
    expect(area(ps)).toBeCloseTo(300 * 250 - 60 * 250 - 60 * 200 - 20 * 50);
  });
});

describe('plan → world', () => {
  it('maps cm to metres with y → z', () => {
    expect(planToWorld(250, 100)).toEqual([2.5, 0, 1]);
  });
  it('clockwise plan rotation is negative three.js yaw', () => {
    const ry = itemRotationY(90);
    expect(ry).toBeCloseTo(-Math.PI / 2);
    // local +z (front) after rotation.y: (sin ry, cos ry) in world x,z; at 90° cw the front (plan +y) points to plan -x
    expect(Math.sin(ry)).toBeCloseTo(-1);
    expect(Math.cos(ry)).toBeCloseTo(0);
  });
});

describe('cutaway', () => {
  const cw: Vec2[] = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }];
  const ccw = [...cw].reverse();
  const room = (points: Vec2[]) => ({ points, openings: [] as Opening[], wallThickness: 10, ceilingHeight: 250 });
  const cams: [string, number, number][] = [['north', 200, -500], ['south', 200, 800], ['west', -500, 150], ['east', 900, 150]];
  const sideOf = (m: Vec2) => (m.y === 0 ? 'north' : m.y === 300 ? 'south' : m.x === 0 ? 'west' : 'east');
  for (const [name, pts] of [['cw', cw], ['ccw', ccw]] as const) {
    it(`hides exactly the wall nearest the camera (${name})`, () => {
      const walls = buildWalls(room(pts));
      for (const [cam, x, y] of cams) {
        const hidden = walls.filter((w) => wallFacesAway(w, x, y)).map((w) => sideOf(w.mid));
        expect(hidden).toEqual([cam]);
      }
      // camera inside the room hides nothing
      expect(walls.some((w) => wallFacesAway(w, 200, 150))).toBe(false);
    });
  }
  it('inward normals point into the room for both windings', () => {
    for (const pts of [cw, ccw]) {
      for (const w of buildWalls(room(pts))) {
        const p = { x: w.mid.x + w.normalIn.x * 10, y: w.mid.y + w.normalIn.y * 10 };
        expect(p.x > 0 && p.x < 400 && p.y > 0 && p.y < 300).toBe(true);
      }
    }
  });
});

describe('patio & realism helpers', () => {
  it('identifies patio/porch/balcony/deck/terrace room names', () => {
    expect(isPatioRoom('Porch')).toBe(true);
    expect(isPatioRoom('Back Patio')).toBe(true);
    expect(isPatioRoom('South Balcony')).toBe(true);
    expect(isPatioRoom('Roof Deck')).toBe(true);
    expect(isPatioRoom('Terrace')).toBe(true);
    expect(isPatioRoom('Living Room')).toBe(false);
    expect(isPatioRoom('Bedroom')).toBe(false);
    expect(isPatioRoom('Kitchen')).toBe(false);
  });

  it('identifies closet and pantry room names', () => {
    expect(isClosetRoom('Walk-in Closet')).toBe(true);
    expect(isClosetRoom('Coat Closet')).toBe(true);
    expect(isClosetRoom('Pantry')).toBe(true);
    expect(isClosetRoom('Hall closet')).toBe(true);
    expect(isClosetRoom('Bedroom')).toBe(false);
    expect(isClosetRoom('Living Room')).toBe(false);
    expect(isClosetRoom('Porch Storage')).toBe(false);
  });

  it('distinguishes exterior open walls from interior open walls facing another room', () => {
    const porchPts: Vec2[] = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 180 }, { x: 0, y: 180 }];
    const livingPts: Vec2[] = [{ x: 0, y: 192 }, { x: 300, y: 192 }, { x: 300, y: 500 }, { x: 0, y: 500 }];
    const porch = { id: 'porch', points: porchPts, openings: [] as Opening[], wallThickness: 12, ceilingHeight: 250 };
    const living = { id: 'living', points: livingPts, wallThickness: 12 };
    const walls = buildWalls(porch);
    // Wall 0 (north, y=0) faces outdoors; wall 2 (south, y=180) faces living room across 12 cm wall
    const northOpen: Opening = { id: 'o1', kind: 'open', wall: 0, offset: 150, width: 280, height: 250, sill: 0 };
    const southOpen: Opening = { id: 'o2', kind: 'open', wall: 2, offset: 150, width: 280, height: 250, sill: 0 };
    const northDoor: Opening = { id: 'o3', kind: 'door', wall: 0, offset: 150, width: 90, height: 210, sill: 0 };
    expect(isExteriorOpen(porch, walls[0], northOpen, [living])).toBe(true);
    expect(isExteriorOpen(porch, walls[2], southOpen, [living])).toBe(false);
    expect(isExteriorOpen(porch, walls[0], northDoor, [living])).toBe(false);
  });

  it('places 1 ceiling light in medium rooms and 2 balanced lights in large rooms', () => {
    const small: Vec2[] = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 260 }, { x: 0, y: 260 }];
    const large: Vec2[] = [{ x: 0, y: 0 }, { x: 600, y: 0 }, { x: 600, y: 400 }, { x: 0, y: 400 }];
    const pSmall = ceilingLightPositions(small);
    const pLarge = ceilingLightPositions(large);
    expect(pSmall).toHaveLength(1);
    expect(pSmall[0].x).toBeCloseTo(150);
    expect(pSmall[0].y).toBeCloseTo(130);
    expect(pLarge).toHaveLength(2);
    expect(pLarge[0].x).toBeLessThan(300);
    expect(pLarge[1].x).toBeGreaterThan(300);
  });

  it('places all outdoor trees and shrubs strictly outside the house bounding box with >= 2.5 m margin', () => {
    const box = { minX: -4, maxX: 6, minZ: -3, maxZ: 5 };
    const { trees, shrubs } = generateFoliageLayout(box);
    expect(trees.length).toBeGreaterThan(15);
    expect(shrubs.length).toBeGreaterThan(10);
    for (const item of [...trees, ...shrubs]) {
      const outside =
        item.x <= box.minX - 2.5 ||
        item.x >= box.maxX + 2.5 ||
        item.z <= box.minZ - 2.5 ||
        item.z >= box.maxZ + 2.5;
      expect(outside).toBe(true);
    }
  });
});

describe('sharedWallCuts on 45° chamfered shared wall', () => {
  it('marks full and produces 0 residual wall pieces or corner wedges on the neighbour room', () => {
    // Owner room with a 45° chamfer on wall 1: (300,0) → (400,100), wallThickness = 10 cm.
    // Its mitered outer face extends ~4.14 cm past each end of the inner chamfer.
    const owner = {
      points: [
        { x: 0, y: 0 }, { x: 300, y: 0 }, { x: 400, y: 100 }, { x: 400, y: 300 }, { x: 0, y: 300 },
      ] as Vec2[],
      openings: [] as Opening[],
      wallThickness: 10,
      ceilingHeight: 250,
    };
    const outer = wallOutline(owner.points, owner.wallThickness);
    const a = outer[1], b = outer[2];
    // Neighbour room lies flush along owner's full mitered 45° outer face (wall 3: b → a).
    const other = {
      points: [a, { x: 520, y: a.y }, { x: 520, y: b.y }, b] as Vec2[],
      openings: [] as Opening[],
      wallThickness: 10,
      ceilingHeight: 250,
    };

    const cuts = sharedWallCuts([owner, other]);
    expect(cuts[0].shared.has(1)).toBe(true);
    expect(cuts[1].full.has(3)).toBe(true);

    const otherWalls = buildWalls(other, cuts[1].cuts, cuts[1].full);
    const sharedWall = otherWalls[3];
    expect(sharedWall.pieces).toEqual([]);
    expect(sharedWall.ext0).toBe(0);
    expect(sharedWall.ext1).toBe(0);
  });
});
