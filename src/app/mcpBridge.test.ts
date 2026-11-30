import { beforeEach, describe, expect, test } from 'vitest';
import { rectRoomPoints } from '../core/geometry';
import { useFloorPlans } from '../store/floorPlans';
import { useStore } from '../store/store';
import { runMcpTool } from './mcpBridge';

beforeEach(() => {
  useStore.getState().newProject();
  useFloorPlans.setState({ activeId: 'plan-1', ready: true, plans: [] });
});

describe('mcpBridge', () => {
  test('lists presets, selects rooms, places/moves/deletes furniture, and checks fit', () => {
    const { items } = runMcpTool('list_furniture') as { items: { id: string }[] };
    expect(items.some((i) => i.id === 'preset-sofa-3seat')).toBe(true);

    const s = useStore.getState();
    s.addRoom({ name: 'Living', points: rectRoomPoints(500, 400) });
    s.addRoom({ name: 'Bedroom', points: rectRoomPoints(400, 350) });

    expect(runMcpTool('select_room', { name: 'living' })).toMatchObject({ ok: true, name: 'Living' });
    const placed = runMcpTool('place_item', { defId: 'preset-sofa-3seat', x: 250, y: 200, rotation: 90 }) as { ok: boolean; id: string; issues: unknown[] };
    expect(placed.ok).toBe(true);
    expect(placed.issues).toEqual([]);

    const moved = runMcpTool('move_item', { id: placed.id, x: 5, y: 200 }) as { issues: { kind: string }[] };
    expect(moved.issues.some((i) => i.kind === 'outside-room')).toBe(true);

    const plan = runMcpTool('get_plan') as { rooms: unknown[]; activeLayout: { items: { id: string }[] } };
    expect(plan.rooms).toHaveLength(2);
    expect(plan.activeLayout.items).toHaveLength(1);

    runMcpTool('delete_item', { id: placed.id });
    expect((runMcpTool('get_plan') as { activeLayout: { items: unknown[] } }).activeLayout.items).toHaveLength(0);
    runMcpTool('undo');
    expect((runMcpTool('get_plan') as { activeLayout: { items: unknown[] } }).activeLayout.items).toHaveLength(1);
  });

  test('creates alternate layouts and adds/deletes interior walls', () => {
    useStore.getState().addRoom({ name: 'Main', points: rectRoomPoints(600, 400) });
    const l = runMcpTool('create_layout', { name: 'Option B' }) as { ok: boolean; layoutId: string };
    expect(l.ok).toBe(true);
    const w = runMcpTool('add_interior_wall', { ax: 300, ay: 0, bx: 300, by: 150 }) as { ok: boolean; id: string };
    expect(w.ok).toBe(true);
    expect(useStore.getState().project.rooms[0].walls).toHaveLength(1);

    expect(runMcpTool('delete_interior_wall', { id: w.id })).toEqual({ ok: true, id: w.id });
    expect(useStore.getState().project.rooms[0].walls).toHaveLength(0);
    expect(() => runMcpTool('delete_interior_wall', { id: 'missing' })).toThrow(/not found/i);
  });

  test('adds, updates, and deletes rooms with strict validation', () => {
    const added = runMcpTool('add_room', {
      name: 'Kitchen',
      points: rectRoomPoints(400, 300),
      ceilingHeight: 260,
      wallThickness: 15,
      floor: 'tile',
      wallColor: '#eae6df',
    }) as { ok: boolean; roomId: string };
    expect(added.ok).toBe(true);
    const room = useStore.getState().project.rooms.find((r) => r.id === added.roomId)!;
    expect(room).toMatchObject({ name: 'Kitchen', ceilingHeight: 260, wallThickness: 15, floor: 'tile', wallColor: '#eae6df' });

    // Single undo step for add_room even when floor/wallColor are set
    runMcpTool('undo');
    expect(useStore.getState().project.rooms).toHaveLength(0);
    runMcpTool('redo');
    expect(useStore.getState().project.rooms).toHaveLength(1);

    expect(runMcpTool('update_room', {
      roomId: added.roomId,
      name: 'Chef Kitchen',
      points: rectRoomPoints(450, 320),
      ceilingHeight: 270,
      wallThickness: 14,
      wallColor: '#ffffff',
      floor: 'wood',
    })).toEqual({ ok: true, roomId: added.roomId });
    const updated = useStore.getState().project.rooms[0];
    expect(updated).toMatchObject({ name: 'Chef Kitchen', ceilingHeight: 270, wallThickness: 14, wallColor: '#ffffff', floor: 'wood' });
    expect(updated.points[1]).toEqual({ x: 450, y: 0 });

    expect(runMcpTool('delete_room', { roomId: added.roomId })).toEqual({ ok: true, roomId: added.roomId });
    expect(useStore.getState().project.rooms).toHaveLength(0);

    // Validation errors
    expect(() => runMcpTool('add_room', { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] })).toThrow(/at least 3/i);
    expect(() => runMcpTool('add_room', { points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 200, y: 0 }] })).toThrow(/non-zero area/i);
    expect(() => runMcpTool('add_room', { points: [{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }, { x: 0, y: 100 }] })).toThrow(/finite/i);
    expect(() => runMcpTool('add_room', { points: rectRoomPoints(300, 300), floor: 'marble' })).toThrow(/floor/i);
    expect(() => runMcpTool('add_room', { points: rectRoomPoints(300, 300), wallColor: 'red' })).toThrow(/hex/i);
    expect(() => runMcpTool('add_room', { points: rectRoomPoints(300, 300), ceilingHeight: -10 })).toThrow(/positive/i);
    expect(() => runMcpTool('update_room', { roomId: 'missing', name: 'X' })).toThrow(/not found/i);
    expect(() => runMcpTool('delete_room', { roomId: 'missing' })).toThrow(/not found/i);
  });

  test('adds, updates, and deletes openings with defaults and validation', () => {
    runMcpTool('add_room', { name: 'Bedroom', points: rectRoomPoints(500, 300) });

    // Door with defaults
    const door = runMcpTool('add_opening', { kind: 'door', wall: 0, offset: 120 }) as { ok: boolean; id: string; issues: unknown[] };
    expect(door.ok).toBe(true);
    let openings = useStore.getState().project.rooms[0].openings;
    expect(openings[0]).toMatchObject({ kind: 'door', wall: 0, offset: 120, width: 81, height: 203, sill: 0, swing: { hinge: 'start', side: 'in' } });

    // Window with custom dimensions
    const win = runMcpTool('add_opening', { kind: 'window', wall: 1, offset: 150, width: 140, height: 130, sill: 85 }) as { ok: boolean; id: string };
    expect(win.ok).toBe(true);
    // Open gap
    const gap = runMcpTool('add_opening', { kind: 'open', wall: 2, offset: 250 }) as { ok: boolean; id: string };
    expect(gap.ok).toBe(true);
    expect(useStore.getState().project.rooms[0].openings).toHaveLength(3);

    // Update door: move from 500cm wall 0 (offset 450) to 300cm wall 1 without offset -> clamps offset to 300
    runMcpTool('update_opening', { id: door.id, offset: 450, width: 90, swing: { hinge: 'end', side: 'out' } });
    runMcpTool('update_opening', { id: door.id, wall: 1 });
    openings = useStore.getState().project.rooms[0].openings;
    expect(openings[0]).toMatchObject({ wall: 1, offset: 300, width: 90, swing: { hinge: 'end', side: 'out' } });

    // Delete opening
    expect(runMcpTool('delete_opening', { id: win.id })).toMatchObject({ ok: true, id: win.id });
    expect(useStore.getState().project.rooms[0].openings).toHaveLength(2);

    // Validation errors
    expect(() => runMcpTool('add_opening', { kind: 'skylight', wall: 0, offset: 100 })).toThrow(/opening kind/i);
    expect(() => runMcpTool('add_opening', { kind: 'door', wall: 4, offset: 100 })).toThrow(/wall index/i);
    expect(() => runMcpTool('add_opening', { kind: 'door', wall: 0.5, offset: 100 })).toThrow(/wall index/i);
    expect(() => runMcpTool('add_opening', { kind: 'door', wall: 0, offset: 600 })).toThrow(/offset/i);
    expect(() => runMcpTool('add_opening', { kind: 'door', wall: 0, offset: 100, swing: { hinge: 'mid', side: 'in' } })).toThrow(/swing/i);
    expect(() => runMcpTool('update_opening', { id: 'missing', width: 80 })).toThrow(/not found/i);
    expect(() => runMcpTool('delete_opening', { id: 'missing' })).toThrow(/not found/i);
  });

  test('switches view mode and roomOpen state', () => {
    expect(() => runMcpTool('set_view', { view: '3d', roomOpen: true })).toThrow(/no rooms/i);

    runMcpTool('add_room', { name: 'Studio', points: rectRoomPoints(400, 400) });
    expect(runMcpTool('set_view', { view: 'split', roomOpen: true })).toEqual({ ok: true, view: 'split', roomOpen: true });
    expect(useStore.getState().ui).toMatchObject({ view: 'split', roomOpen: true });

    expect(runMcpTool('set_view', { view: '3d', roomOpen: false })).toEqual({ ok: true, view: '3d', roomOpen: false });
    expect(useStore.getState().ui).toMatchObject({ view: '3d', roomOpen: false });

    expect(runMcpTool('set_view', { view: 'compare' })).toEqual({ ok: true, view: 'compare', roomOpen: false });
    expect(() => runMcpTool('set_view', { view: 'vr' })).toThrow(/Invalid view/i);
    expect(() => runMcpTool('set_view', { view: 'plan', roomOpen: 'yes' })).toThrow(/boolean/i);
  });
});
