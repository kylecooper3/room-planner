import { findIssues } from '../core/collision';
import { polygonArea } from '../core/geometry';
import { openingDefaults } from '../editor2d/view';
import { PRESETS } from '../models/presets';
import { useFloorPlans } from '../store/floorPlans';
import { selectActiveRoom, selectDef, selectLayout } from '../store/selectors';
import { useStore } from '../store/store';
import type { DoorSwing, FloorMaterial, OpeningKind, PartColors, PartRole, Vec2, ViewMode } from '../types';
import { PART_ROLES } from '../types';

type Args = Record<string, unknown>;
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;
const FLOOR_MATERIALS: readonly FloorMaterial[] = ['wood', 'carpet', 'tile'];
const OPENING_KINDS: readonly OpeningKind[] = ['door', 'window', 'outlet', 'radiator', 'open'];
const VIEW_MODES: readonly ViewMode[] = ['plan', '3d', 'split', 'compare'];

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const posNum = (v: unknown, field: string): number | undefined => {
  if (v === undefined) return undefined;
  const n = num(v);
  if (n === undefined || n <= 0) throw new Error(`${field} must be a positive finite number.`);
  return n;
};
const nonNegNum = (v: unknown, field: string): number | undefined => {
  if (v === undefined) return undefined;
  const n = num(v);
  if (n === undefined || n < 0) throw new Error(`${field} must be a non-negative finite number.`);
  return n;
};
const parseName = (v: unknown, field = 'name'): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${field} must be a non-empty string.`);
  return v.trim();
};
const parseHexColor = (v: unknown, field: string): string | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !HEX_COLOR_RE.test(v)) throw new Error(`${field} must be a #rrggbb hex color.`);
  return v;
};
const parseFloor = (v: unknown): FloorMaterial | undefined => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !FLOOR_MATERIALS.includes(v as FloorMaterial)) {
    throw new Error(`Invalid floor material: ${String(v)}. Expected one of: ${FLOOR_MATERIALS.join(', ')}.`);
  }
  return v as FloorMaterial;
};
const parsePoints = (v: unknown): Vec2[] => {
  if (!Array.isArray(v) || v.length < 3) throw new Error('points must be an array of at least 3 {x, y} coordinates.');
  const pts: Vec2[] = v.map((p, i) => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error(`points[${i}] must be an {x, y} object.`);
    const x = num((p as Record<string, unknown>).x);
    const y = num((p as Record<string, unknown>).y);
    if (x === undefined || y === undefined) throw new Error(`points[${i}] must have finite numeric x and y.`);
    return { x, y };
  });
  if (polygonArea(pts) <= 0) throw new Error('Room polygon must have non-zero area.');
  return pts;
};
const parseOpeningKind = (v: unknown): OpeningKind => {
  if (typeof v !== 'string' || !OPENING_KINDS.includes(v as OpeningKind)) {
    throw new Error(`Invalid opening kind: ${String(v)}. Expected one of: ${OPENING_KINDS.join(', ')}.`);
  }
  return v as OpeningKind;
};
const parseViewMode = (v: unknown): ViewMode => {
  if (typeof v !== 'string' || !VIEW_MODES.includes(v as ViewMode)) {
    throw new Error(`Invalid view: ${String(v)}. Expected one of: ${VIEW_MODES.join(', ')}.`);
  }
  return v as ViewMode;
};
const parseSwing = (v: unknown): DoorSwing | undefined => {
  if (v === undefined) return undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('swing must be { hinge: "start"|"end", side: "in"|"out" }.');
  const { hinge, side } = v as Record<string, unknown>;
  if ((hinge !== 'start' && hinge !== 'end') || (side !== 'in' && side !== 'out')) {
    throw new Error('swing must be { hinge: "start"|"end", side: "in"|"out" }.');
  }
  return { hinge, side };
};
const wallLength = (points: Vec2[], wall: number): number => {
  const a = points[wall], b = points[(wall + 1) % points.length];
  return Math.hypot(b.x - a.x, b.y - a.y);
};
const parseWallIndex = (v: unknown, wallCount: number): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= wallCount) {
    throw new Error(`Invalid wall index: ${String(v)}. Expected integer 0..${wallCount - 1}.`);
  }
  return v;
};
const parseOffset = (v: unknown, maxLen: number): number => {
  const n = num(v);
  if (n === undefined || n < 0 || n > maxLen) {
    throw new Error(`offset must be a finite number between 0 and wall length (${Math.round(maxLen * 100) / 100} cm).`);
  }
  return n;
};
const parseColors = (v: unknown): Partial<PartColors> | undefined => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Partial<PartColors> = {};
  for (const [k, c] of Object.entries(v as Record<string, unknown>)) {
    if (PART_ROLES.includes(k as PartRole) && typeof c === 'string' && HEX_COLOR_RE.test(c)) out[k as PartRole] = c;
  }
  return Object.keys(out).length ? out : undefined;
};

const currentIssues = () => {
  const st = useStore.getState();
  const room = selectActiveRoom(st);
  const layout = selectLayout(st);
  if (!room || !layout) return [];
  return findIssues(room, layout, (id) => selectDef(st, id)).map(({ id, kind, itemIds, openingId, message }) => ({ id, kind, itemIds, openingId, message }));
};

/** Executes a single Room Planner MCP tool call against the live Zustand store. */
export function runMcpTool(tool: string, args: Args = {}): unknown {
  const st = useStore.getState();
  const activePlanId = useFloorPlans.getState().activeId;
  if (tool === 'list_furniture') {
    const all = [...PRESETS, ...st.project.library];
    return {
      items: all.map((d) => ({
        id: d.id, name: d.name, source: d.source,
        category: d.model.kind === 'parametric' ? d.model.category : 'mesh',
        size: d.size,
      })),
    };
  }
  if (!activePlanId && st.project.rooms.length === 0) {
    throw new Error('No floor plan is open in Room Planner yet. Open a floor plan first.');
  }
  switch (tool) {
    case 'get_plan': {
      const room = selectActiveRoom(st);
      const layout = selectLayout(st);
      return {
        planName: st.project.name,
        units: st.project.units,
        activeRoomId: st.project.activeRoomId,
        roomOpen: st.ui.roomOpen,
        rooms: st.project.rooms.map((r) => ({
          id: r.id, name: r.name, areaCm2: Math.round(polygonArea(r.points)),
          wallThickness: r.wallThickness, ceilingHeight: r.ceilingHeight,
          wallColor: r.wallColor, floor: r.floor,
          points: r.points, openings: r.openings, walls: r.walls ?? [],
          activeLayoutId: r.activeLayoutId,
          layouts: r.layouts.map((l) => ({ id: l.id, name: l.name, itemCount: l.items.length })),
        })),
        activeLayout: layout ? {
          id: layout.id, name: layout.name,
          items: layout.items.map((it) => {
            const def = selectDef(st, it.defId);
            return { ...it, name: def?.name ?? it.defId, size: def?.size };
          }),
        } : null,
        issues: room && layout ? currentIssues() : [],
      };
    }
    case 'add_room': {
      const points = parsePoints(args.points);
      const name = parseName(args.name);
      const ceilingHeight = posNum(args.ceilingHeight, 'ceilingHeight');
      const wallThickness = posNum(args.wallThickness, 'wallThickness');
      const floor = parseFloor(args.floor);
      const wallColor = parseHexColor(args.wallColor, 'wallColor');
      st.beginBatch();
      try {
        const roomId = st.addRoom({
          points,
          ...(name !== undefined ? { name } : {}),
          ...(ceilingHeight !== undefined ? { ceilingHeight } : {}),
          ...(wallThickness !== undefined ? { wallThickness } : {}),
        });
        if (floor !== undefined || wallColor !== undefined) {
          st.updateRoom(roomId, {
            ...(floor !== undefined ? { floor } : {}),
            ...(wallColor !== undefined ? { wallColor } : {}),
          });
        }
        return { ok: true, roomId };
      } finally {
        st.endBatch();
      }
    }
    case 'update_room': {
      const roomId = str(args.roomId);
      if (!roomId) throw new Error('Missing roomId.');
      if (!st.project.rooms.some((r) => r.id === roomId)) throw new Error(`Room not found: ${roomId}`);
      const name = parseName(args.name);
      const points = args.points !== undefined ? parsePoints(args.points) : undefined;
      const ceilingHeight = posNum(args.ceilingHeight, 'ceilingHeight');
      const wallThickness = posNum(args.wallThickness, 'wallThickness');
      const wallColor = parseHexColor(args.wallColor, 'wallColor');
      const floor = parseFloor(args.floor);
      st.updateRoom(roomId, {
        ...(name !== undefined ? { name } : {}),
        ...(points !== undefined ? { points } : {}),
        ...(ceilingHeight !== undefined ? { ceilingHeight } : {}),
        ...(wallThickness !== undefined ? { wallThickness } : {}),
        ...(wallColor !== undefined ? { wallColor } : {}),
        ...(floor !== undefined ? { floor } : {}),
      });
      return { ok: true, roomId };
    }
    case 'delete_room': {
      const roomId = str(args.roomId);
      if (!roomId) throw new Error('Missing roomId.');
      if (!st.project.rooms.some((r) => r.id === roomId)) throw new Error(`Room not found: ${roomId}`);
      st.deleteRoom(roomId);
      return { ok: true, roomId };
    }
    case 'select_room': {
      const id = str(args.roomId);
      const name = str(args.name)?.toLowerCase();
      const target = id ? st.project.rooms.find((r) => r.id === id) : name ? st.project.rooms.find((r) => r.name.toLowerCase() === name) : undefined;
      if (!target) throw new Error(`Room not found: ${id ?? args.name ?? '(missing roomId or name)'}`);
      st.enterRoom(target.id);
      return { ok: true, roomId: target.id, name: target.name };
    }
    case 'create_layout': {
      const room = selectActiveRoom(st);
      if (!room) throw new Error('No active room.');
      const dup = args.duplicateCurrent === true;
      const id = dup ? st.duplicateLayout(room.activeLayoutId) : st.addLayout(str(args.name));
      if (dup && str(args.name)) st.renameLayout(id, str(args.name)!);
      return { ok: true, layoutId: id };
    }
    case 'place_item': {
      const defId = str(args.defId);
      if (!defId || !selectDef(st, defId)) throw new Error(`Unknown furniture defId: ${String(args.defId)}. Call list_furniture first.`);
      const x = num(args.x), y = num(args.y), rotation = num(args.rotation);
      const colors = parseColors(args.colors);
      st.beginBatch();
      const id = st.placeItem(defId, x !== undefined && y !== undefined ? { x, y } : undefined);
      if (!id) { st.endBatch(); throw new Error('No active room to place item in.'); }
      if (rotation !== undefined || colors) st.updateItem(id, { ...(rotation !== undefined ? { rotation } : {}), ...(colors ? { colors } : {}) });
      st.endBatch();
      return { ok: true, id, issues: currentIssues() };
    }
    case 'move_item': {
      const id = str(args.id);
      if (!id) throw new Error('Missing item id.');
      const x = num(args.x), y = num(args.y), rotation = num(args.rotation), colors = parseColors(args.colors);
      st.updateItem(id, {
        ...(x !== undefined ? { x } : {}),
        ...(y !== undefined ? { y } : {}),
        ...(rotation !== undefined ? { rotation } : {}),
        ...(colors ? { colors } : {}),
      });
      return { ok: true, issues: currentIssues() };
    }
    case 'delete_item': {
      const id = str(args.id);
      if (!id) throw new Error('Missing item id.');
      st.deleteItem(id);
      return { ok: true, issues: currentIssues() };
    }
    case 'add_opening': {
      const room = selectActiveRoom(st);
      if (!room) throw new Error('No active room.');
      const kind = parseOpeningKind(args.kind);
      const wall = parseWallIndex(args.wall, room.points.length);
      const offset = parseOffset(args.offset, wallLength(room.points, wall));
      const defs = openingDefaults(kind);
      const width = posNum(args.width, 'width') ?? defs.width;
      const height = (kind === 'open' ? nonNegNum(args.height, 'height') : posNum(args.height, 'height')) ?? defs.height;
      const sill = nonNegNum(args.sill, 'sill') ?? defs.sill;
      const swing = parseSwing(args.swing) ?? defs.swing;
      const id = st.addOpening({
        kind, wall, offset, width, height, sill,
        ...(kind === 'door' && swing ? { swing } : {}),
      });
      return { ok: true, id, issues: currentIssues() };
    }
    case 'update_opening': {
      const room = selectActiveRoom(st);
      if (!room) throw new Error('No active room.');
      const id = str(args.id);
      if (!id) throw new Error('Missing opening id.');
      const existing = room.openings.find((o) => o.id === id);
      if (!existing) throw new Error(`Opening not found: ${id}`);
      const wall = args.wall !== undefined ? parseWallIndex(args.wall, room.points.length) : undefined;
      const targetWall = wall ?? existing.wall;
      const maxLen = wallLength(room.points, targetWall);
      const offset = args.offset !== undefined
        ? parseOffset(args.offset, maxLen)
        : (wall !== undefined && existing.offset > maxLen ? maxLen : undefined);
      const width = posNum(args.width, 'width');
      const height = existing.kind === 'open' ? nonNegNum(args.height, 'height') : posNum(args.height, 'height');
      const sill = nonNegNum(args.sill, 'sill');
      const swing = parseSwing(args.swing);
      st.updateOpening(id, {
        ...(wall !== undefined ? { wall } : {}),
        ...(offset !== undefined ? { offset } : {}),
        ...(width !== undefined ? { width } : {}),
        ...(height !== undefined ? { height } : {}),
        ...(sill !== undefined ? { sill } : {}),
        ...(existing.kind === 'door' && swing !== undefined ? { swing } : {}),
      });
      return { ok: true, id, issues: currentIssues() };
    }
    case 'delete_opening': {
      const room = selectActiveRoom(st);
      if (!room) throw new Error('No active room.');
      const id = str(args.id);
      if (!id) throw new Error('Missing opening id.');
      if (!room.openings.some((o) => o.id === id)) throw new Error(`Opening not found: ${id}`);
      st.deleteOpening(id);
      return { ok: true, id, issues: currentIssues() };
    }
    case 'add_interior_wall': {
      const ax = num(args.ax), ay = num(args.ay), bx = num(args.bx), by = num(args.by), thickness = num(args.thickness);
      if (ax === undefined || ay === undefined || bx === undefined || by === undefined) throw new Error('ax, ay, bx, by (cm) are required.');
      const id = st.addFreeWall({ a: { x: ax, y: ay }, b: { x: bx, y: by }, ...(thickness && thickness > 0 ? { thickness } : {}) });
      if (!id) throw new Error('No active room.');
      return { ok: true, id };
    }
    case 'delete_interior_wall': {
      const room = selectActiveRoom(st);
      if (!room) throw new Error('No active room.');
      const id = str(args.id);
      if (!id) throw new Error('Missing interior wall id.');
      if (!(room.walls ?? []).some((w) => w.id === id)) throw new Error(`Interior wall not found: ${id}`);
      st.deleteFreeWall(id);
      return { ok: true, id };
    }
    case 'set_view': {
      const view = parseViewMode(args.view);
      if (args.roomOpen !== undefined && typeof args.roomOpen !== 'boolean') {
        throw new Error('roomOpen must be a boolean.');
      }
      if (args.roomOpen === true) {
        const targetId = st.project.activeRoomId ?? st.project.rooms[0]?.id;
        if (!targetId) throw new Error('Cannot open room view: no rooms in plan.');
        st.enterRoom(targetId);
      } else if (args.roomOpen === false) {
        st.leaveRoom();
      }
      st.setUI({ view });
      return { ok: true, view, roomOpen: useStore.getState().ui.roomOpen };
    }
    case 'check_fit': return { issues: currentIssues() };
    case 'undo': st.undo(); return { ok: true, issues: currentIssues() };
    case 'redo': st.redo(); return { ok: true, issues: currentIssues() };
    default: throw new Error(`Unknown tool: ${tool}`);
  }
}

declare global {
  interface Window {
    __mcpHandle?: (id: number, raw: string) => void;
    __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: Record<string, unknown>) => Promise<unknown> };
  }
}

/** Connects the Tauri localhost MCP bridge to the live store. No-op in normal browser builds. */
export function initMcpBridge(): void {
  if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) return;
  window.__mcpHandle = (id, raw) => {
    let payload: string;
    try {
      const { tool, args } = JSON.parse(raw) as { tool: string; args?: Args };
      payload = JSON.stringify({ result: runMcpTool(tool, args) });
    } catch (e) {
      payload = JSON.stringify({ error: e instanceof Error ? e.message : String(e) });
    }
    void window.__TAURI_INTERNALS__?.invoke('mcp_reply', { id, payload });
  };
}
