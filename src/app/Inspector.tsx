import { AppWindow, ChevronRight, CircleCheck, Copy, Crosshair, DoorOpen, Move, RotateCcw, RotateCw, Scissors, SquareSplitHorizontal, Sofa, Spline, Trash, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatArea, formatLength } from '../core/units';
import { polygonArea, polygonCentroid, sharedStretches } from '../core/geometry';
import { useActiveRoom, useGetDef, useIssues, useLayout } from '../store/selectors';
import { useStore } from '../store/store';
import type { Category, DoorStyle, DoorSwing, FloorMaterial, FreeWall, ItemDef, Opening, OpeningKind, PartRole, PlacedItem, Room, UnitSystem } from '../types';
import { visibleRoles } from '../models/generate';
import { ColorPicker } from './ColorPicker';
import { THEME } from '../theme';
import { useMemo } from 'react';
import { LengthInput, NumberInput, TextInput } from './inputs';
import { getRoomIcon, type RoomIconTone } from './roomIcons';
import { deleteCorner, normDeg } from './shortcuts';
import { boundsOf, openingDefaults, wallOutline } from '../editor2d/view';
import { insertCorner, MIN_OPENING, OPENING_WIDTH, openGaps, openingsClash, setWallLength, toggleOpenWall, WALL_MARGIN, wallJoin } from '../editor2d/wallEdit';

const s = useStore.getState;
/** Item positions beyond 100 m from the origin are typos, not furniture. */
const MAX_COORD = 10_000;
const KIND_NAME: Record<OpeningKind, string> = { door: 'Door', window: 'Window', radiator: 'Radiator', outlet: 'Outlet', open: 'Opening' };
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const wallLength = (room: Room, wall: number) => {
  const a = room.points[wall], b = room.points[(wall + 1) % room.points.length];
  return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : Infinity;
};

function Head({ kind, icon, title, sub, tone }: { kind: string; icon: ReactNode; title: string; sub?: string | false; tone?: RoomIconTone }) {
  if (tone) {
    return (
      <div className="app-insp-head app-insp-head-room">
        <span className="app-room-tile" data-tone={tone} aria-hidden>{icon}</span>
        <div className="app-insp-head-text">
          <div className="app-insp-kind">{kind}</div>
          <h2>{title}</h2>
          {sub && <p className="app-muted">{sub}</p>}
        </div>
      </div>
    );
  }
  return (
    <div className="app-insp-head">
      <div className="app-insp-kind">{icon}{kind}</div>
      <h2>{title}</h2>
      {sub && <p className="app-muted">{sub}</p>}
    </div>
  );
}
const Section = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="app-insp-section">{title && <h3>{title}</h3>}{children}</section>
);

/** What each colourable part is called, per category (generators decide which parts get which role). */
const PART_NAMES: Partial<Record<Category, Partial<Record<PartRole, string>>>> = {
  sofa: { body: 'Upholstery', cushion: 'Cushions', frame: 'Legs' },
  armchair: { body: 'Upholstery', cushion: 'Cushions', frame: 'Legs' },
  chair: { body: 'Back', cushion: 'Seat', frame: 'Frame', accent: 'Casters' },
  bed: { frame: 'Frame', cushion: 'Sheets', body: 'Headboard & blanket', accent: 'Pillows' },
  table: { body: 'Top', frame: 'Legs' },
  desk: { body: 'Top', frame: 'Legs', accent: 'Handles' },
  dresser: { body: 'Body', frame: 'Drawers', accent: 'Handles' },
  nightstand: { body: 'Body', frame: 'Drawers', accent: 'Handles' },
  shelf: { body: 'Shelves', frame: 'Uprights', accent: 'Books' },
  lamp: { body: 'Base', frame: 'Stand', accent: 'Shade' },
  rug: { body: 'Rug', frame: 'Border' },
  plant: { body: 'Pot', frame: 'Soil & stem', cushion: 'Leaves', accent: 'Highlights' },
  tv: { body: 'TV', frame: 'Stand', accent: 'Handles' },
  kitchen: { body: 'Counter / body', cushion: 'Surface / doors', frame: 'Cabinet / trim', accent: 'Hardware' },
  bathroom: { body: 'Porcelain', cushion: 'Basin', frame: 'Cabinet', accent: 'Hardware' },
  laundry: { body: 'Cabinet', cushion: 'Door', frame: 'Trim', accent: 'Controls' },
  box: { body: 'Colour' },
};
const DEFAULT_PART_NAMES: Record<PartRole, string> = { body: 'Body', cushion: 'Cushions', frame: 'Frame', accent: 'Accents' };

function ColorSection({ item, def }: { item: PlacedItem; def: ItemDef }) {
  const roles = useMemo(() => visibleRoles(def), [def]);
  if (def.model.kind !== 'parametric' || !roles.length) return null;
  const { category, colors } = def.model;
  const set = (patch: PlacedItem['colors']) => s().updateItem(item.id, { colors: patch && Object.keys(patch).length ? patch : undefined });
  return (
    <Section title="Colour">
      {roles.map((role) => {
        const own = item.colors?.[role];
        const { [role]: _drop, ...others } = item.colors ?? {};
        return (
          <ColorPicker key={role} label={PART_NAMES[category]?.[role] ?? DEFAULT_PART_NAMES[role]} value={own ?? colors[role]} isDefault={!own} testId={`item-color-${role}`}
            onChange={(hex) => set({ ...item.colors, [role]: hex })} onReset={own ? () => set(others) : undefined} />
        );
      })}
    </Section>
  );
}

function ItemPanel({ item, room, units }: { item: PlacedItem; room: Room; units: UnitSystem }) {
  const def = useGetDef()(item.defId);
  const issues = useIssues().filter((i) => i.itemIds.includes(item.id));
  const update = (patch: Partial<PlacedItem>) => s().updateItem(item.id, patch);
  return (
    <>
      <Head kind="Furniture" icon={<Sofa size={13} />} title={def?.name ?? 'Item'}
        sub={def && `${formatLength(def.size.w, units)} × ${formatLength(def.size.d, units)} × ${formatLength(def.size.h, units)}`} />
      {issues.length > 0 && (
        <Section title="Problems">
          {issues.map((i) => <p key={i.id} className="app-issue" role="note"><TriangleAlert size={14} />{i.message}</p>)}
        </Section>
      )}
      {def && <ColorSection item={item} def={def} />}
      <Section title="Position">
      <div className="app-row">
        <LengthInput label="X" value={item.x} units={units} allowZero allowNegative maxAbs={MAX_COORD} testId="item-x" onCommit={(x) => update({ x })} />
        <LengthInput label="Y" value={item.y} units={units} allowZero allowNegative maxAbs={MAX_COORD} testId="item-y" onCommit={(y) => update({ y })} />
      </div>
      <NumberInput label="Rotation (°)" value={item.rotation} testId="item-rotation" onCommit={(r) => update({ rotation: normDeg(r) })} />
      </Section>
      <Section title="Actions">
        <div className="app-actions">
          <button className="btn" data-testid="item-rotate-ccw" title="Rotate 90° counter-clockwise (Shift+R rotates 15°)" onClick={() => update({ rotation: normDeg(item.rotation - 90) })}><RotateCcw size={15} /> 90°</button>
          <button className="btn" data-testid="item-rotate" title="Rotate 90° clockwise (R rotates 15°)" onClick={() => update({ rotation: normDeg(item.rotation + 90) })}><RotateCw size={15} /> 90°</button>
          <button className="btn" data-testid="item-center" title="Move to center of room" onClick={() => update(polygonCentroid(room.points))}><Crosshair size={15} /> Center</button>
          <button className="btn" data-testid="item-duplicate" title="Duplicate (Ctrl+D)" onClick={() => s().duplicateItem(item.id)}><Copy size={15} /> Duplicate</button>
          <button className="btn danger" data-testid="item-delete" title="Delete (Del)" onClick={() => { s().deleteItem(item.id); s().select(null); }}><Trash size={15} /> Delete</button>
        </div>
        <p className="app-muted">Drag to move · arrow keys nudge · R rotates 15°</p>
      </Section>
    </>
  );
}

function OpeningPanel({ opening: o, room, units }: { opening: Opening; room: Room; units: UnitSystem }) {
  const update = (patch: Partial<Opening>) => s().updateOpening(o.id, patch);
  const len = wallLength(room, o.wall);
  // Width within [5 cm, wall length]; the centre offset then keeps the whole opening on its wall.
  const place = (width: number, offset: number) => {
    const w = clamp(width, MIN_OPENING, Math.max(MIN_OPENING, len));
    const next = { width: w, offset: clamp(offset, w / 2, Math.max(w / 2, len - w / 2)) };
    if (!openingsClash(room.openings, { ...o, ...next })) update(next); // an open gap never overlaps another opening
  };
  const [wMin, wMax] = OPENING_WIDTH[o.kind];
  const open = o.kind === 'open';
  // An open gap may span the whole wall; built-in things keep a little wall at each end.
  const cap = (v: number) => Math.max(MIN_OPENING, Math.min(v, len - (open ? 0 : WALL_MARGIN)));
  const widthRange: [number, number] = [cap(wMin), cap(wMax)];
  const swing: DoorSwing = o.swing ?? { hinge: 'start', side: 'in' };
  const doorStyle: DoorStyle = o.doorStyle ?? 'single';
  return (
    <>
      <Head kind="Opening" icon={open ? <SquareSplitHorizontal size={13} /> : <DoorOpen size={13} />} title={KIND_NAME[o.kind]}
        sub={open ? `No wall here: open floor to ceiling · wall ${o.wall + 1}` : `On wall ${o.wall + 1}`} />
      <Section title="Size and position">
      {open ? (
        <div className="app-row">
          <LengthInput label="Width" value={o.width} units={units} range={widthRange} testId="opening-width" onCommit={(width) => place(width, o.offset)} />
          <LengthInput label="Offset along wall" value={o.offset} units={units} allowZero testId="opening-offset" onCommit={(offset) => place(o.width, offset)} />
        </div>
      ) : (
        <>
          <div className="app-row">
            <LengthInput label="Width" value={o.width} units={units} range={widthRange} testId="opening-width" onCommit={(width) => place(width, o.offset)} />
            <LengthInput label="Height" value={o.height} units={units} testId="opening-height" onCommit={(height) => update({ height })} />
          </div>
          <div className="app-row">
            <LengthInput label="Sill height" value={o.sill} units={units} allowZero testId="opening-sill" onCommit={(sill) => update({ sill })} />
            <LengthInput label="Offset along wall" value={o.offset} units={units} allowZero testId="opening-offset" onCommit={(offset) => place(o.width, offset)} />
          </div>
        </>
      )}
      </Section>
      {o.kind === 'door' && (
        <Section title="Door">
        <label className="field">Style
          <select
            data-testid="door-style"
            value={doorStyle}
            onChange={(e) => update({ doorStyle: e.target.value as DoorStyle })}
          >
            <option value="single">Single</option>
            <option value="bifold">Bi-fold</option>
            <option value="sliding">Sliding</option>
          </select>
        </label>
        {doorStyle !== 'sliding' && (
          <div className="app-actions">
            {doorStyle === 'single' && (
              <button className="btn" data-testid="door-hinge" title="Flip hinge side" onClick={() => update({ swing: { ...swing, hinge: swing.hinge === 'start' ? 'end' : 'start' } })}>
                Hinge: {swing.hinge}
              </button>
            )}
            <button className="btn" data-testid="door-swing" title="Flip swing direction" onClick={() => update({ swing: { ...swing, side: swing.side === 'in' ? 'out' : 'in' } })}>
              {doorStyle === 'bifold' ? `Folds ${swing.side}` : `Swings ${swing.side}`}
            </button>
          </div>
        )}
        </Section>
      )}
      <Section>
        <button className="btn danger" data-testid="opening-delete" onClick={() => { s().deleteOpening(o.id); s().select(null); }}><Trash size={15} /> Delete {KIND_NAME[o.kind].toLowerCase()}</button>
      </Section>
    </>
  );
}

function WallPanel({ room, index, units }: { room: Room; index: number; units: UnitSystem }) {
  const len = wallLength(room, index);
  const end = (index + 1) % room.points.length;
  const gaps = openGaps(room, index);
  const blocked = !gaps.length && room.openings.some((o) => o.wall === index);
  const rooms = useStore((st) => st.project.rooms);
  const planLevel = useStore((st) => !st.ui.roomOpen);
  const join = planLevel ? wallJoin(rooms, room.id, index) : null;
  const ri = rooms.findIndex((r) => r.id === room.id);
  const sharedWith = [...new Set(sharedStretches(rooms.map((r) => ({ inner: r.points, outer: wallOutline(r.points, r.wallThickness) })))
    .flatMap((st) => (st.owner.room === ri && st.owner.wall === index ? [st.other.room] : st.other.room === ri && st.other.wall === index ? [st.owner.room] : []))
    .map((i) => rooms[i].name))];
  const quickAddKinds: [OpeningKind, ReactNode, string][] = [
    ['door', <DoorOpen size={14} />, 'Door'],
    ['window', <AppWindow size={14} />, 'Window'],
    ['open', <SquareSplitHorizontal size={14} />, 'Opening'],
  ];
  const quickCandidate = (kind: OpeningKind) => {
    const d = openingDefaults(kind);
    const maxW = Math.max(MIN_OPENING, len - (kind === 'open' ? 0 : WALL_MARGIN));
    return { kind, wall: index, offset: len / 2, ...d, width: Math.min(d.width, maxW) };
  };
  return (
    <>
      <Head kind="Wall" icon={<Spline size={13} />} title={`Wall ${index + 1}`} sub={room.name} />
      {sharedWith.length > 0 && <p className="app-muted" data-testid="wall-shared">Shared with {sharedWith.join(', ')}</p>}
      <Section title="Length">
      <LengthInput label="Length" value={len} units={units} range={[10, MAX_COORD]} testId="wall-length"
        onCommit={(l) => s().updateRoom(room.id, { points: setWallLength(room.points, index, l) })} />
      <p className="app-muted">Typing a length moves the corner at the wall’s end (highlighted, corner {end + 1}) along the wall; a square room stays square.</p>
      </Section>
      <Section title="Quick add">
        <div className="app-actions">
          {quickAddKinds.map(([kind, icon, label]) => {
            const cand = quickCandidate(kind);
            const disabled = !(len >= MIN_OPENING) || openingsClash(room.openings, cand);
            return (
              <button key={kind} className="btn" data-testid={`wall-add-${kind}`} disabled={disabled}
                title={disabled ? 'Remove conflicting opening on this wall first' : `Add a centered ${label.toLowerCase()} on this wall`}
                onClick={() => { const id = s().addOpening(cand); s().select({ type: 'opening', id }); }}>
                {icon} {label}
              </button>
            );
          })}
        </div>
      </Section>
      {join && (
        <Section title="Neighbour">
          <button className="btn primary" data-testid="wall-join" onClick={() => s().updateRoom(room.id, { points: join.points })}>Join walls</button>
          <p className="app-muted">This wall stops {formatLength(join.miss.distance, units)} {join.miss.kind === 'gap' ? 'short of' : 'inside'} the room next to it. Join slides it flush.</p>
        </Section>
      )}
      <Section title="Shape">
        <button className="btn" data-testid="wall-split" title="Insert a corner in the middle of this wall" onClick={() => insertCorner(s(), room, index, 0.5)}><Scissors size={15} /> Split wall</button>
        <p className="app-muted">Tip: double-click a wall to add a corner exactly where you click.</p>
      </Section>
      <Section title="Open or closed">
        <button className="btn" data-testid="wall-open-toggle" disabled={blocked} onClick={() => toggleOpenWall(s(), room, index)}
          title={gaps.length ? 'Put the wall back (removes its open gaps)' : 'Remove this wall: the room opens straight into the space next to it'}>
          <SquareSplitHorizontal size={15} /> {gaps.length ? 'Close this wall' : 'Open this wall'}
        </button>
        <p className="app-muted">{blocked ? 'Remove the door, window or fixture on this wall first.'
          : gaps.length ? 'This wall has an open gap with no wall. Close it to put the wall back.'
            : 'Opening a wall leaves no wall at all along it, e.g. where a room opens into the next one.'}</p>
      </Section>
    </>
  );
}

function FreeWallPanel({ wall: w, room, units }: { wall: FreeWall; room: Room; units: UnitSystem }) {
  const dx = w.b.x - w.a.x, dy = w.b.y - w.a.y, len = Math.hypot(dx, dy);
  const t = w.thickness ?? room.wallThickness;
  const setLen = (next: number) => {
    if (!(len > 1e-9)) return;
    s().updateFreeWall(w.id, { b: { x: w.a.x + (dx / len) * next, y: w.a.y + (dy / len) * next } });
  };
  return (
    <>
      <Head kind="Interior wall" icon={<Spline size={13} />} title="Interior wall" sub={room.name} />
      <Section title="Size">
        <div className="app-row">
          <LengthInput label="Length" value={len} units={units} range={[5, MAX_COORD]} testId="free-wall-length" onCommit={setLen} />
          <LengthInput label="Thickness" value={t} units={units} range={[4, 60]} testId="free-wall-thickness" onCommit={(thickness) => s().updateFreeWall(w.id, { thickness })} />
        </div>
        <p className="app-muted">Drag the wall to move it, or drag either end handle to resize.</p>
      </Section>
      <Section>
        <button className="btn danger" data-testid="free-wall-delete" onClick={() => { s().deleteFreeWall(w.id); s().select(null); }}>
          <Trash size={15} /> Delete wall
        </button>
      </Section>
    </>
  );
}

function RoomPanel({ room, units }: { room: Room; units: UnitSystem }) {
  const issues = useIssues();
  const update = (patch: Parameters<ReturnType<typeof s>['updateRoom']>[1]) => s().updateRoom(room.id, patch);
  const naming = useStore((st) => st.ui.namingRoomId === room.id); // named in the popover on the plan meanwhile
  const planLevel = useStore((st) => !st.ui.roomOpen);
  const perimeter = room.points.reduce((sum, _, i) => sum + wallLength(room, i), 0);
  const bounds = boundsOf(room.points);
  const sizeText = bounds ? `${formatLength(bounds.maxX - bounds.minX, units)} × ${formatLength(bounds.maxY - bounds.minY, units)}` : '—';
  const { Icon: RoomIcon, tone } = getRoomIcon(room.name);
  return (
    <>
      <Head kind="Room" icon={<RoomIcon size={16} />} tone={tone} title={room.name} sub={`${formatArea(polygonArea(room.points), units)} · ${room.points.length} walls`} />
      {planLevel && (
        <button type="button" className="btn primary app-open-room" data-testid="inspector-open-room" onClick={() => s().enterRoom(room.id)}>
          Open room<ChevronRight size={15} aria-hidden />
        </button>
      )}
      <Section title="Details">
      {!naming && <TextInput label="Name" value={room.name} testId="room-name" onCommit={(name) => update({ name })} />}
      <div className="app-row">
        <LengthInput label="Ceiling height" value={room.ceilingHeight} units={units} testId="room-ceiling" onCommit={(ceilingHeight) => update({ ceilingHeight })} />
        <LengthInput label="Wall thickness" value={room.wallThickness} units={units} range={[5, 60]} testId="room-wall-thickness" onCommit={(wallThickness) => update({ wallThickness })} />
      </div>
      <div className="app-row">
        <ColorPicker label="Wall colour" value={room.wallColor} testId="wall-color" onChange={(wallColor) => update({ wallColor })}
          isDefault={room.wallColor.toLowerCase() === THEME.wall3d} onReset={room.wallColor.toLowerCase() === THEME.wall3d ? undefined : () => update({ wallColor: THEME.wall3d })} />
        <label className="field">Floor
          <select data-testid="floor-material" value={room.floor} onChange={(e) => update({ floor: e.target.value as FloorMaterial })}>
            <option value="wood">Wood</option><option value="carpet">Carpet</option><option value="tile">Tile</option>
          </select>
        </label>
      </div>
      <div className="app-stat-grid">
        <div className="app-stat-card">
          <span className="app-stat-label">Perimeter</span>
          <strong className="app-stat-value" data-testid="room-perimeter">{formatLength(perimeter, units)}</strong>
        </div>
        <div className="app-stat-card">
          <span className="app-stat-label">Size</span>
          <strong className="app-stat-value" data-testid="room-size">{sizeText}</strong>
        </div>
      </div>
      </Section>
      <Section title="Fit check">
      {issues.length ? (
        <>
          <p className="app-status bad" data-testid="fit-status"><TriangleAlert size={16} />{issues.length === 1 ? '1 problem' : `${issues.length} problems`} in this layout</p>
          <ul className="app-issues" data-testid="issues-list">
            {issues.map((i) => (
              <li key={i.id}>
                <button className="app-issue" title="Select the item" onClick={() => i.itemIds[0] && s().select({ type: 'item', id: i.itemIds[0] })}><TriangleAlert size={14} />{i.message}</button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="app-status ok app-all-good" data-testid="all-fits"><CircleCheck size={16} />Everything fits</p>
      )}
      </Section>
    </>
  );
}

export function Inspector() {
  const room = useActiveRoom();
  const layout = useLayout();
  const sel = useStore((st) => st.ui.selection);
  const units = useStore((st) => st.project.units);

  let body;
  if (!room) body = <p className="app-empty">No room yet. Add one from the Rooms list and its details show up here.</p>;
  else {
    const item = sel?.type === 'item' ? layout?.items.find((i) => i.id === sel.id) : undefined;
    const opening = sel?.type === 'opening' ? room.openings.find((o) => o.id === sel.id) : undefined;
    const freeWall = sel?.type === 'free-wall' ? room.walls?.find((w) => w.id === sel.id) : undefined;
    if (item) body = <ItemPanel key={item.id} item={item} room={room} units={units} />;
    else if (opening) body = <OpeningPanel key={opening.id} opening={opening} room={room} units={units} />;
    else if (freeWall) body = <FreeWallPanel key={freeWall.id} wall={freeWall} room={room} units={units} />;
    else if (sel?.type === 'corner' && room.points[sel.index]) {
      body = (
        <>
          <Head kind="Corner" icon={<Move size={13} />} title={`Corner ${sel.index + 1}`} sub={room.name} />
          <Section>
            <p className="app-muted">Drag the corner to reshape the room.</p>
            <button className="btn danger" data-testid="corner-delete" disabled={room.points.length <= 3}
              onClick={() => deleteCorner(s(), sel.index)}><Trash size={15} /> Delete corner</button>
            {room.points.length <= 3 && <p className="app-muted">A room needs at least 3 corners.</p>}
          </Section>
        </>
      );
    } else if (sel?.type === 'wall' && room.points[sel.index]) {
      body = <WallPanel key={`${room.id}-${sel.index}`} room={room} index={sel.index} units={units} />;
    } else body = <RoomPanel room={room} units={units} />;
  }
  return <aside className="app-inspector" aria-label="Inspector">{body}</aside>;
}
