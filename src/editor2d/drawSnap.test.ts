import { describe, expect, it } from 'vitest';
import { cornerAngle, isRightAngle, snapPoint, type InkSnap } from './drawSnap';
import { deleteCorner, insertCorner, setWallLength } from './wallEdit';
import type { Room } from '../types';
import { wallOutline } from './view';

const square = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }];
/** A neighbour with zero-thickness walls (outer face = outline) and one with 10 cm walls (outer face 10 cm out). */
const sq = { id: 'sq', inner: square, outer: square };
const thick = { id: 'thick', inner: square, outer: wallOutline(square, 10) };

describe('snapPoint', () => {
  // pxPerCm 1: the 10 px radius is 10 cm.
  const base = { align: [] as { x: number; y: number }[], rooms: [] as (typeof sq)[], pxPerCm: 1 };
  it("snaps to another room's corner exactly, before anything else", () => {
    const h = snapPoint({ ...base, raw: { x: 403, y: -4 }, prev: { x: 600, y: 50 }, rooms: [sq] });
    expect(h).toMatchObject({ p: { x: 400, y: 0 }, kind: 'wall' }); // a wall-end point: shown as Attached
  });
  it('right angle to the previous point, then aligns the free coordinate with earlier points (with a guide)', () => {
    const h = snapPoint({ ...base, raw: { x: 7, y: 205 }, prev: { x: 200, y: 200 }, align: [{ x: 0, y: 0 }] });
    expect(h.p).toEqual({ x: 0, y: 200 });
    expect(h.kind).toBe('align');
    expect(h.guides).toEqual([{ a: { x: 0, y: 0 }, b: { x: 0, y: 200 } }]);
  });
  it('uses the image ink along the axis being drawn when nothing aligns', () => {
    const ink: InkSnap = (p, axis) => (axis === 'x' ? 250 : null);
    const h = snapPoint({ ...base, raw: { x: 246, y: 103 }, prev: { x: 0, y: 100 }, ink });
    expect(h).toMatchObject({ p: { x: 250, y: 100 }, kind: 'ink' });
    expect(snapPoint({ ...base, raw: { x: 246, y: 103 }, prev: { x: 0, y: 100 } })).toMatchObject({ p: { x: 246, y: 100 }, kind: 'angle' });
  });
  it("wall linking: anywhere across a neighbour's wall band lands on its outer face, also while drawing", () => {
    const prev = { x: 100, y: -200 }; // no right-angle lock
    for (const y of [-1, -5, -9, -15, 4]) { // near the inner line, mid-band, near the outer face, outside it, just inside the room
      expect(snapPoint({ ...base, raw: { x: 150, y }, prev, rooms: [thick] }), `y ${y}`).toMatchObject({ p: { x: 150, y: -10 }, kind: 'wall' });
    }
    // Along an axis-aligned face the point lines up with the neighbour's inside corner: rooms side by side stay flush.
    expect(snapPoint({ ...base, raw: { x: 404, y: 6 }, rooms: [thick] }).p).toEqual({ x: 410, y: 0 });
  });
  it('wall linking with the right-angle lock: where the locked line crosses the outer face, exactly level', () => {
    const h = snapPoint({ ...base, raw: { x: -3, y: 52 }, prev: { x: -100, y: 50 }, rooms: [thick] });
    expect(h).toMatchObject({ p: { x: -10, y: 50 }, kind: 'wall' });
    expect(h.p.y).toBe(50);
  });
  it('wall band beats plan ink even when the ink is nearer', () => {
    const ink: InkSnap = (p, axis) => (axis === 'x' ? -2 : null);
    expect(snapPoint({ ...base, raw: { x: -3, y: 52 }, prev: { x: -100, y: 50 }, rooms: [thick], ink })).toMatchObject({ p: { x: -10, y: 50 }, kind: 'wall' });  });
  it("a neighbour's corner snaps on its outer face level with the INSIDE corner (walls line up), never to the outer corner", () => {
    // thick: inside corner (400, 0), outer corner (410, -10). Targets: (410, 0) on the right face, (400, -10) on the top face.
    expect(snapPoint({ ...base, raw: { x: 413, y: 3 }, rooms: [thick] })).toMatchObject({ p: { x: 410, y: 0 }, kind: 'wall', link: { wall: 1 } });
    expect(snapPoint({ ...base, raw: { x: 403, y: -13 }, prev: { x: 700, y: 300 }, rooms: [thick] })).toMatchObject({ p: { x: 400, y: -10 }, kind: 'wall', link: { wall: 0 } });
    expect(snapPoint({ ...base, raw: { x: 411, y: -11 }, rooms: [thick] }).p).not.toEqual({ x: 410, y: -10 });
  });
  it('free point: walls of other rooms, else per-axis ink', () => {
    expect(snapPoint({ ...base, raw: { x: 150, y: 306 }, rooms: [sq] })).toMatchObject({ p: { x: 150, y: 300 }, kind: 'wall' });
    const ink: InkSnap = (p, axis) => (axis === 'x' ? 1000 : 2000);
    expect(snapPoint({ ...base, raw: { x: 1003, y: 1996 }, rooms: [sq], ink })).toMatchObject({ p: { x: 1000, y: 2000 }, kind: 'ink' });
  });

  it('the radius is in screen px: the same 9 cm snaps zoomed out but not zoomed in', () => {
    const raw = { x: 409, y: 0 }; // 9 cm from the corner (400, 0)
    expect(snapPoint({ ...base, raw, rooms: [sq], pxPerCm: 1 }).kind).toBe('wall'); // 9 px
    expect(snapPoint({ ...base, raw, rooms: [sq], pxPerCm: 0.25 }).kind).toBe('wall'); // 2.25 px
    expect(snapPoint({ ...base, raw: { x: 409, y: -9 }, rooms: [sq], pxPerCm: 2 })).toEqual({ p: { x: 409, y: -9 }, kind: null, guides: [] }); // 18 px+
    // Zoomed out, a corner 32 cm away is 8 px: snaps; at 1 px/cm it is 32 px: does not.
    expect(snapPoint({ ...base, raw: { x: 425, y: -20 }, rooms: [sq], pxPerCm: 0.25 }).kind).toBe('wall');
    expect(snapPoint({ ...base, raw: { x: 425, y: -20 }, rooms: [sq], pxPerCm: 1 }).kind).toBe(null);
  });
  it('nothing beyond the radius moves the point, ink included', () => {
    const ink: InkSnap = () => 0; // a (buggy) ink callback reporting a boundary far away
    const raw = { x: 500, y: 600 };
    expect(snapPoint({ ...base, raw, rooms: [sq], ink, align: [{ x: 489, y: 611 }] })).toEqual({ p: raw, kind: null, guides: [] });
  });
  it('right angles lock only within the angle tolerance and the radius; otherwise the point follows the mouse', () => {
    const prev = { x: 0, y: 0 };
    expect(snapPoint({ ...base, raw: { x: 200, y: 6 }, prev }).p).toEqual({ x: 200, y: 0 }); // 1.7°, 6 px
    expect(snapPoint({ ...base, raw: { x: 200, y: 40 }, prev })).toMatchObject({ p: { x: 200, y: 40 }, kind: null }); // 11°: free
    expect(snapPoint({ ...base, raw: { x: 2000, y: 30 }, prev })).toMatchObject({ p: { x: 2000, y: 30 }, kind: null }); // 0.9° but 30 px off
    expect(snapPoint({ ...base, raw: { x: 2000, y: 30 }, prev, pxPerCm: 0.25 }).p).toEqual({ x: 2000, y: 0 }); // zoomed out: 7.5 px
    expect(snapPoint({ ...base, raw: { x: 5, y: 300 }, prev }).p).toEqual({ x: 0, y: 300 }); // vertical
  });
  it('walls attract from WALL_SNAP_PX (25 px), beating alignment and ink; corners still only from SNAP_PX', () => {
    // 20 px off the outer face (y = -10): links to the wall, though an aligned point and the ink are nearer.
    const ink: InkSnap = (p, axis) => (axis === 'y' ? -28 : null);
    expect(snapPoint({ ...base, raw: { x: 150, y: -30 }, rooms: [thick], align: [{ x: 900, y: -29 }], ink })).toMatchObject({ p: { x: 150, y: -10 }, kind: 'wall' });
    expect(snapPoint({ ...base, raw: { x: 150, y: -36 }, rooms: [thick] }).kind).toBe(null); // 26 px: too far
    expect(snapPoint({ ...base, raw: { x: 150, y: -30 }, rooms: [thick], pxPerCm: 2 }).kind).toBe(null); // zoomed in: 40 px
    // 15 px from the corner target (410, 0): not a corner snap, the wall (outer face x = 410) takes it.
    expect(snapPoint({ ...base, raw: { x: 425, y: 30 }, rooms: [thick] })).toMatchObject({ p: { x: 410, y: 30 }, kind: 'wall' });
    expect(snapPoint({ ...base, raw: { x: 416, y: 4 }, rooms: [thick] })).toMatchObject({ p: { x: 410, y: 0 }, kind: 'wall' });
    expect(snapPoint({ ...base, raw: { x: 150, y: -30 }, rooms: [thick], free: true })).toEqual({ p: { x: 150, y: -30 }, kind: null, guides: [] });
  });
  it('a wall hit says which neighbour wall it linked to', () => {
    expect(snapPoint({ ...base, raw: { x: 150, y: -20 }, rooms: [sq, thick] }).link).toEqual({ roomId: 'thick', wall: 0 });
    expect(snapPoint({ ...base, raw: { x: 420, y: 152 }, prev: { x: 700, y: 150 }, rooms: [thick] })).toMatchObject({ // locked
      p: { x: 410, y: 150 }, kind: 'wall', link: { roomId: 'thick', wall: 1 },
    });
    expect(snapPoint({ ...base, raw: { x: 413, y: 3 }, rooms: [thick] }).link).toEqual({ roomId: 'thick', wall: 1 }); // a wall-end point links too
    expect(snapPoint({ ...base, raw: { x: 413, y: 150 }, prev: { x: 410, y: 50 }, rooms: [thick] })).toMatchObject({ // locked along the face
      p: { x: 410, y: 150 }, kind: 'wall', link: { roomId: 'thick', wall: 1 },
    });
  });
  it('free (Alt held / snapping off) returns the cursor exactly', () => {
    const raw = { x: 401, y: 1 };
    expect(snapPoint({ ...base, raw, rooms: [sq], prev: { x: 0, y: 0 }, free: true })).toEqual({ p: raw, kind: null, guides: [] });
  });
});

describe('setWallLength', () => {
  it('moves the end corner and keeps a rectangle rectangular', () => {
    const p = setWallLength(square, 0, 500);
    expect(p).toEqual([{ x: 0, y: 0 }, { x: 500, y: 0 }, { x: 500, y: 300 }, { x: 0, y: 300 }]);
    const q = setWallLength(square, 3, 100); // last wall (0,300)->(0,0): its end is points[0]
    expect(q[0]).toEqual({ x: 0, y: 200 });
    expect(q[1]).toEqual({ x: 400, y: 200 });
    expect(setWallLength(square, 1, -3)).toBe(square);
  });
  it('only moves the end corner when the next wall is not perpendicular', () => {
    const tri = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }];
    expect(setWallLength(tri, 0, 50)).toEqual([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 0, y: 100 }]);
  });
});

describe('insertCorner', () => {
  it('splits a wall in one batch and re-indexes openings', () => {
    const calls: string[] = [];
    const room = { id: 'r', points: square, openings: [{ id: 'a', wall: 0, offset: 300 }, { id: 'b', wall: 2, offset: 10 }] } as unknown as Room;
    const st = {
      beginBatch: () => calls.push('begin'), endBatch: () => calls.push('end'),
      updateOpening: (id: string, p: object) => calls.push(`${id}:${JSON.stringify(p)}`),
      updateRoom: (_: string, p: { points?: unknown[] }) => calls.push(`room:${p.points?.length}`),
      select: () => calls.push('select'),
    };
    insertCorner(st, room, 0, 0.5);
    expect(calls).toEqual(['begin', 'a:{"wall":1,"offset":100}', 'b:{"wall":3}', 'room:5', 'end', 'select']);
  });
});

describe('deleteCorner', () => {
  // Pentagon-ish: square with an extra corner (200,0) splitting the top wall.
  const pts = [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 300 }, { x: 0, y: 300 }];
  const run = (k: number, openings: object[]) => {
    const calls: string[] = [];
    const room = { id: 'r', points: pts, openings } as unknown as Room;
    const st = {
      beginBatch: () => calls.push('begin'), endBatch: () => calls.push('end'),
      updateOpening: (id: string, p: object) => calls.push(`${id}:${JSON.stringify(p)}`),
      deleteOpening: (id: string) => calls.push(`del:${id}`),
      updateRoom: (_: string, p: { points?: unknown[] }) => calls.push(`room:${p.points?.length}`),
      select: () => calls.push('select'),
    };
    return { ok: deleteCorner(st, room, k), calls };
  };
  it('merges the two walls onto one and shifts later walls down, in one batch', () => {
    const { ok, calls } = run(1, [
      { id: 'a', wall: 0, offset: 50, width: 80 }, { id: 'b', wall: 1, offset: 100, width: 80 },
      { id: 'c', wall: 3, offset: 10, width: 10 }, { id: 'big', wall: 1, offset: 100, width: 500 },
    ]);
    expect(ok).toBe(true);
    expect(calls).toEqual(['begin', 'a:{"wall":0,"offset":50}', 'b:{"wall":0,"offset":300}', 'c:{"wall":2}', 'del:big', 'room:4', 'end', 'select']);
  });
  it('wraps around when deleting corner 0: the merged wall is the last one', () => {
    // Deleting (0,0) merges wall 4 ((0,300)→(0,0)) and wall 0 ((0,0)→(200,0)) into (0,300)→(200,0), length 360.
    const { calls } = run(0, [{ id: 'a', wall: 4, offset: 300, width: 20 }, { id: 'b', wall: 0, offset: 100, width: 20 }, { id: 'c', wall: 2, offset: 5, width: 1 }]);
    expect(calls[1]).toMatch(/^a:\{"wall":3,"offset":/);
    expect(JSON.parse(calls[1].slice(2)).offset).toBeCloseTo(249.6, 1); // centre (0,0) projected onto the merged wall
    expect(calls[2]).toMatch(/^b:\{"wall":3,"offset":/);
    expect(JSON.parse(calls[2].slice(2)).offset).toBeCloseTo(305.1, 1); // centre (100,0)
    expect(calls.slice(3)).toEqual(['c:{"wall":1}', 'room:4', 'end', 'select']);
  });
  it('refuses to go below 3 corners', () => {
    expect(run(0, []).ok).toBe(true);
    const tri = { id: 'r', points: pts.slice(0, 3), openings: [] } as unknown as Room;
    expect(deleteCorner({} as never, tri, 0)).toBe(false);
  });
});

describe('cornerAngle / isRightAngle', () => {
  const o = { x: 0, y: 0 };
  it('square, acute, obtuse and degenerate corners', () => {
    expect(cornerAngle({ x: 100, y: 0 }, o, { x: 0, y: 100 })).toBeCloseTo(90);
    expect(isRightAngle(cornerAngle({ x: 100, y: 0 }, o, { x: 0, y: 100 }))).toBe(true);
    expect(cornerAngle({ x: 100, y: 0 }, o, { x: 100, y: 100 })).toBeCloseTo(45);
    expect(isRightAngle(cornerAngle({ x: 100, y: 0 }, o, { x: 3, y: 100 }))).toBe(false); // ~88.3°
    expect(cornerAngle({ x: 100, y: 0 }, o, { x: -100, y: 1 })).toBeGreaterThan(179);
    expect(cornerAngle(o, o, { x: 0, y: 100 })).toBeNull();
  });
});

describe('snapPoint while drawing along an attached neighbour wall (follow)', () => {
  const base = { align: [] as { x: number; y: number }[], pxPerCm: 1 }; // the wall reach (25 px) is 25 cm
  // thick's right wall (wall 1): outer face x = 410. Room c below it: top outer face y = 320, crossing that line at (410, 320).
  const cIn = [{ x: 380, y: 330 }, { x: 800, y: 330 }, { x: 800, y: 600 }, { x: 380, y: 600 }];
  const c = { id: 'c', inner: cIn, outer: wallOutline(cIn, 10) };
  const follow = { roomId: 'thick', wall: 1 };
  it('stays exactly on the wall line, also past the wall end', () => {
    expect(snapPoint({ ...base, raw: { x: 418, y: 150 }, prev: { x: 410, y: 20 }, rooms: [thick, c], follow })).toMatchObject({ p: { x: 410, y: 150 }, link: follow });
  });
  it('lands on the crossing with another room outer face (a corner flush with both)', () => {
    const h = snapPoint({ ...base, raw: { x: 395, y: 333 }, prev: { x: 410, y: 20 }, rooms: [thick, c], follow });
    expect(h.p.x).toBeCloseTo(410);
    expect(h.p.y).toBeCloseTo(320);
    expect(h.link).toEqual({ roomId: 'c', wall: 0 });
  });
  it('lets go once the cursor is away from the line', () => {
    expect(snapPoint({ ...base, raw: { x: 450, y: 150 }, prev: { x: 410, y: 20 }, rooms: [thick, c], follow }).link).not.toEqual(follow);
  });
  it('snaps to an angled (45°) chamfer corner on the same room and switches link to the diagonal wall', () => {
    const cutIn = [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 400, y: 100 }, { x: 400, y: 300 }, { x: 0, y: 300 }];
    const cut = { id: 'cut', inner: cutIn, outer: wallOutline(cutIn, 12) };
    // Following cut's vertical right wall (wall 2, outer x = 412) up toward the 45° chamfer corner outer[2] ≈ (412, 95.03):
    const h = snapPoint({ ...base, raw: { x: 410, y: 97 }, prev: { x: 412, y: 250 }, rooms: [cut], follow: { roomId: 'cut', wall: 2 } });
    expect(h.p.x).toBeCloseTo(cut.outer[2].x, 5);
    expect(h.p.y).toBeCloseTo(cut.outer[2].y, 5);
    expect(h.link).toEqual({ roomId: 'cut', wall: 1 });
    // Without follow (e.g. corner drag), clicking near the 45° chamfer mitre corner also lands on outer[2]:
    const h2 = snapPoint({ ...base, raw: { x: 411, y: 96 }, rooms: [cut] });
    expect(h2.p.x).toBeCloseTo(cut.outer[2].x, 5);
    expect(h2.p.y).toBeCloseTo(cut.outer[2].y, 5);
  });
});

describe('snapPoint innerFace (interior stub-wall snapping)', () => {
  const base = { align: [] as { x: number; y: number }[], pxPerCm: 1, innerFace: true };
  it('snaps endpoints onto the room inner face within SNAP_PX, not the outer face', () => {
    // thick has inner x = 0..400, outer x = -10..410. Cursor at (5, 150) is 5 px inside the left inner wall.
    const h = snapPoint({ ...base, raw: { x: 5, y: 150 }, rooms: [thick] });
    expect(h).toMatchObject({ p: { x: 0, y: 150 }, kind: 'wall', link: { roomId: 'thick', wall: 3 } });
    // Beyond SNAP_PX (10 px): does not snap to the wall.
    expect(snapPoint({ ...base, raw: { x: 15, y: 150 }, rooms: [thick] }).kind).toBeNull();
  });
  it('meets the inner face flush while right-angle locked from prev', () => {
    const h = snapPoint({ ...base, raw: { x: 394, y: 153 }, prev: { x: 200, y: 150 }, rooms: [thick] });
    expect(h).toMatchObject({ p: { x: 400, y: 150 }, kind: 'wall', link: { roomId: 'thick', wall: 1 } });
  });
});
