import { isFlat } from '../types';
import type { ClearanceZone, Issue, ItemDef, Layout, Opening, PlacedItem, Polygon, Room } from '../types';
import { clearancePolygon, doorSwingPolygon, itemPolygon, polygonInsideRoom, polygonsIntersect, TOUCH_TOL } from './geometry';

interface Box { x0: number; x1: number; y0: number; y1: number }
const box = (p: Polygon): Box => {
  const b = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
  for (const { x, y } of p) { b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); }
  return b;
};
const boxesHit = (a: Box, b: Box) =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) >= TOUCH_TOL && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) >= TOUCH_TOL;

interface Solid { item: PlacedItem; def: ItemDef; poly: Polygon; box: Box }
interface WallRect { poly: Polygon; box: Box }
const hits = (poly: Polygon, b: Box, s: { poly: Polygon; box: Box }) => boxesHit(b, s.box) && polygonsIntersect(poly, s.poly);

export const findIssues = (
  room: Room,
  layout: Layout,
  getDef: (defId: string) => ItemDef | undefined,
  allRooms?: readonly Room[],
): Issue[] => {
  const issues: Issue[] = [];
  const all: Solid[] = [];
  for (const item of layout.items) {
    const def = getDef(item.defId);
    if (!def) continue;
    const poly = itemPolygon(item, def.size);
    all.push({ item, def, poly, box: box(poly) });
  }
  const solids = all.filter((s) => !isFlat(s.def));

  const freeWalls: WallRect[] = [];
  for (const w of room.walls ?? []) {
    const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, l = Math.hypot(dx, dy);
    const ht = (w.thickness ?? room.wallThickness) / 2;
    if (l < 1 || ht <= 0) continue;
    const nx = (-dy / l) * ht, ny = (dx / l) * ht;
    const poly: Polygon = [
      { x: w.a.x + nx, y: w.a.y + ny },
      { x: w.b.x + nx, y: w.b.y + ny },
      { x: w.b.x - nx, y: w.b.y - ny },
      { x: w.a.x - nx, y: w.a.y - ny },
    ];
    freeWalls.push({ poly, box: box(poly) });
  }

  for (const s of all) {
    if (!polygonInsideRoom(s.poly, room.points)) {
      issues.push({ id: `outside-room:${s.item.id}`, kind: 'outside-room', itemIds: [s.item.id], message: `${s.def.name} crosses a wall` });
    } else if (freeWalls.some((fw) => hits(s.poly, s.box, fw))) {
      issues.push({ id: `outside-room:${s.item.id}`, kind: 'outside-room', itemIds: [s.item.id], message: `${s.def.name} crosses an interior wall` });
    }
  }

  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const a = solids[i], b = solids[j];
      if (!hits(a.poly, a.box, b)) continue;
      issues.push({
        id: `overlap:${a.item.id}:${b.item.id}`, kind: 'overlap', itemIds: [a.item.id, b.item.id],
        message: `${a.def.name} overlaps ${b.def.name}`,
      });
    }
  }

  for (const owner of solids) {
    const zones = owner.def.clearances.map((z: ClearanceZone) => {
      const poly = clearancePolygon(owner.item, owner.def.size, z);
      return { z, poly, box: box(poly) };
    });
    // one issue per (owner, blocker) pair and one per owner for walls: the first blocked zone is reported
    const blockedBy = new Set<string>();
    let wallReported = false;
    for (const { z, poly, box: zb } of zones) {
      for (const other of solids) {
        if (other === owner || blockedBy.has(other.item.id) || !hits(poly, zb, other)) continue;
        blockedBy.add(other.item.id);
        issues.push({
          id: `clearance-blocked:${owner.item.id}:${other.item.id}`, kind: 'clearance-blocked',
          itemIds: [other.item.id, owner.item.id], message: `${other.def.name} blocks ${owner.def.name}'s ${z.label}`, zone: poly,
        });
      }
      if (!wallReported && z.kind !== 'walkway') {
        if (!polygonInsideRoom(poly, room.points)) {
          wallReported = true;
          issues.push({
            id: `clearance-blocked:${owner.item.id}:wall`, kind: 'clearance-blocked', itemIds: [owner.item.id],
            message: `${owner.def.name}'s ${z.label} hits a wall`, zone: poly,
          });
        } else if (freeWalls.some((fw) => hits(poly, zb, fw))) {
          wallReported = true;
          issues.push({
            id: `clearance-blocked:${owner.item.id}:wall`, kind: 'clearance-blocked', itemIds: [owner.item.id],
            message: `${owner.def.name}'s ${z.label} hits an interior wall`, zone: poly,
          });
        }
      }
    }
  }

  const checkDoorSwing = (pts: Polygon, o: Opening, idPrefix = '') => {
    if (o.wall < 0 || o.wall >= pts.length) return;
    const swing = doorSwingPolygon(pts, o);
    if (!swing) return;
    const sb = box(swing);
    for (const s of solids) {
      if (!hits(swing, sb, s)) continue;
      issues.push({
        id: `door-swing-blocked:${idPrefix}${o.id}:${s.item.id}`, kind: 'door-swing-blocked', itemIds: [s.item.id], openingId: o.id,
        message: `${s.def.name} blocks the door swing`, zone: swing,
      });
    }
  };

  for (const o of room.openings) {
    if (o.kind !== 'door' || (o.swing?.side ?? 'in') !== 'in') continue;
    checkDoorSwing(room.points, o);
  }
  if (allRooms) {
    for (const other of allRooms) {
      if (other.id === room.id || other.points.length < 3) continue;
      for (const o of other.openings) {
        if (o.kind !== 'door' || o.swing?.side !== 'out') continue;
        checkDoorSwing(other.points, o, `${other.id}:`);
      }
    }
  }
  return issues;
};
