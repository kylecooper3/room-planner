import {
  AppWindow, Archive, Armchair, Bath, Bed, Box, Camera, ChevronDown, ChevronRight, CookingPot, DoorOpen, Heater, LampDesk, LampFloor, Pencil, Plug, Plus,
  RectangleHorizontal, Rows3, Search, ShelvingUnit, SlidersHorizontal, Sofa, SquareDashed, SquareSplitHorizontal, Sprout, Trash, Tv, Utensils, WashingMachine,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { polygonArea } from '../core/geometry';
import { formatArea, formatLength } from '../core/units';
import { PRESETS } from '../models/presets';
import { useBlobUrl } from '../store/blobs';
import { deleteDefEverywhere } from '../store/floorPlans';
import { useStore } from '../store/store';
import type { Category, ItemDef, OpeningKind, UnitSystem } from '../types';
import { attempt } from './feedback';
import { ConfirmDialog } from './ConfirmDialog';
import { RenameInput } from './inputs';
import { Menu, MenuItem } from './Menu';
import { startOptions } from './WelcomeCard';

const CATEGORY_ICON: Record<Category, typeof Bed> = {
  bed: Bed, sofa: Sofa, armchair: Armchair, chair: Armchair, table: Utensils, desk: LampDesk, dresser: Rows3, nightstand: Archive,
  shelf: ShelvingUnit, lamp: LampFloor, rug: RectangleHorizontal, plant: Sprout, tv: Tv, kitchen: CookingPot, bathroom: Bath, laundry: WashingMachine, box: Box,
};
/** The neutral icon tile every sidebar row starts with. */
const Tile = ({ children }: { children: ReactNode }) => <span className="app-tile" aria-hidden>{children}</span>;
const DefTile = ({ def }: { def: ItemDef }) => {
  const photo = useBlobUrl(def.photoId);
  const Icon = def.model.kind === 'parametric' ? CATEGORY_ICON[def.model.category] : Box;
  return <Tile>{photo ? <img src={photo} alt="" /> : <Icon size={15} />}</Tile>;
};
const category = (def: ItemDef) => (def.model.kind === 'parametric' ? def.model.category : 'other');
const footprint = (def: ItemDef, u: UnitSystem) => `${formatLength(def.size.w, u)} × ${formatLength(def.size.d, u)}`;
const sizeText = (def: ItemDef, u: UnitSystem) => `${footprint(def, u)} × ${formatLength(def.size.h, u)}`;
const CATEGORY_LABEL: Record<string, string> = {
  bed: 'Beds', sofa: 'Sofas', armchair: 'Armchairs', desk: 'Desks', chair: 'Chairs', dresser: 'Storage', shelf: 'Shelves',
  table: 'Tables', nightstand: 'Nightstands', lamp: 'Lighting', rug: 'Rugs', plant: 'Plants', tv: 'TV & media',
  kitchen: 'Kitchen', bathroom: 'Bathroom', laundry: 'Laundry', box: 'Other',
};

function groupPresets(query: string) {
  const q = query.trim().toLowerCase();
  const groups = new Map<string, ItemDef[]>();
  for (const def of PRESETS) {
    const cat = category(def);
    if (q && !def.name.toLowerCase().includes(q) && !cat.includes(q) && !(CATEGORY_LABEL[cat] ?? '').toLowerCase().includes(q)) continue;
    groups.set(cat, [...(groups.get(cat) ?? []), def]);
  }
  return [...groups];
}
const s = useStore.getState;

/** Plan level: the floor plan's rooms. Click one to highlight, double-click or Open to enter; rename, delete, add. */
function RoomsSection() {
  const rooms = useStore((st) => st.project.rooms);
  const activeId = useStore((st) => st.project.activeRoomId);
  const units = useStore((st) => st.project.units);
  const view = useStore((st) => st.ui.view);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deletingRoom, setDeletingRoom] = useState<{ id: string; name: string } | null>(null);
  const naming = useStore((st) => st.ui.namingRoomId !== null); // one naming at a time: the popover on the plan
  const totalAreaCm2 = rooms.reduce((sum, r) => sum + polygonArea(r.points), 0);
  return (
    <section className="app-rooms" aria-label="Rooms">
      <div className="app-section-head">
        <h2 className="app-heading">Rooms</h2>
        {rooms.length > 0 && (
          <span className="app-section-meta" data-testid="rooms-total-area" title="Total floor area of all rooms">
            {formatArea(totalAreaCm2, units)}
          </span>
        )}
        <Menu label={<Plus size={16} />} title="Add a room" ariaLabel="Add room" testId="new-room" className="btn ghost icon app-small" place="right">
          {startOptions(view).map((o) => (
            <MenuItem key={o.id} icon={o.icon} label={o.label} hint={o.hint} testId={`new-room-${o.id}`} onClick={o.run} />
          ))}
        </Menu>
      </div>
      {rooms.length === 0 && <p className="app-muted app-rooms-empty">No rooms yet — add one to start.</p>}
      <ul className="app-rooms-list" data-testid="rooms-list">
        {rooms.map((r) => (
          <li key={r.id} className={`app-room-row${r.id === activeId ? ' active' : ''}`} data-testid="room-row" data-room-id={r.id}>
            {renaming === r.id ? (
              <RenameInput label="Room name" value={r.name} onDone={(name) => { setRenaming(null); if (name) s().updateRoom(r.id, { name }); }} />
            ) : (
              <>
                <button className="app-room-main" aria-current={r.id === activeId ? 'true' : undefined} title={`Select ${r.name} (double-click to open)`}
                  onClick={() => s().focusRoom(r.id)} onDoubleClick={() => s().enterRoom(r.id)}>
                  <Tile><SquareDashed size={15} /></Tile>
                  <span className="app-row-name">{r.name}</span>
                  <span className="app-row-meta">{formatArea(polygonArea(r.points), units)}</span>
                </button>
                <span className="app-row-actions">
                  <button className="btn ghost app-small icon" title="Rename room" aria-label={`Rename ${r.name}`} data-testid="room-rename" disabled={naming} onClick={() => setRenaming(r.id)}><Pencil size={13} /></button>
                  <button className="btn ghost app-small icon danger" title="Delete room" aria-label={`Delete ${r.name}`} data-testid="room-delete"
                    onClick={() => setDeletingRoom({ id: r.id, name: r.name })}><Trash size={13} /></button>
                  <button className="btn ghost app-small icon" title="Open room" aria-label={`Open ${r.name}`} data-testid="room-open" onClick={() => s().enterRoom(r.id)}><ChevronRight size={15} /></button>
                </span>
              </>
            )}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={!!deletingRoom}
        title={deletingRoom ? `Delete "${deletingRoom.name}"?` : 'Delete room?'}
        message="This room and all its layouts will be removed from the floor plan."
        confirmLabel="Delete"
        danger
        onCancel={() => setDeletingRoom(null)}
        onConfirm={() => {
          const id = deletingRoom?.id;
          setDeletingRoom(null);
          if (id) s().deleteRoom(id);
        }}
      />
    </section>
  );
}

export function LibraryPanel() {
  const [tab, setTab] = useState<'furniture' | 'mine'>('furniture');
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deletingDef, setDeletingDef] = useState<{ id: string; name: string } | null>(null);
  const units = useStore((st) => st.project.units);
  const library = useStore((st) => st.project.library);
  const hasRoom = useStore((st) => st.project.rooms.length > 0);
  const roomOpen = useStore((st) => st.ui.roomOpen);
  const noRoomHint = hasRoom ? undefined : 'Add a room first';
  const groups = groupPresets(query);
  const fixtures = FIXTURES.filter(([, , label]) => matches(query, label));

  if (!roomOpen) return <aside className="app-library" aria-label="Rooms"><RoomsSection /></aside>;
  return (
    <aside className="app-library" aria-label="Library">
      <div className="app-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'furniture'} className={tab === 'furniture' ? 'active' : ''} data-testid="tab-furniture" onClick={() => setTab('furniture')}>Furniture</button>
        <button role="tab" aria-selected={tab === 'mine'} className={tab === 'mine' ? 'active' : ''} data-testid="tab-my-stuff" onClick={() => setTab('mine')}>
          My stuff{library.length > 0 && <span className="app-tab-count">{library.length}</span>}
        </button>
      </div>
      {!hasRoom && <p className="app-muted app-lib-hint">Add a room to start placing furniture.</p>}

      {tab === 'furniture' ? (
        <>
          <label className="app-search">
            <Search size={15} />
            <input type="search" placeholder="Search furniture and fixtures" aria-label="Search furniture and fixtures" data-testid="lib-search" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="app-lib-list">
            {fixtures.length > 0 && <FixturesSection items={fixtures} hasRoom={hasRoom} />}
            {groups.length === 0 && fixtures.length === 0 && <p className="app-empty">Nothing matches “{query}”.</p>}
            {groups.map(([cat, defs]) => (
              <section key={cat}>
                <h3 className="app-heading app-lib-cat">{CATEGORY_LABEL[cat] ?? cat}</h3>
                {defs.map((def) => (
                  <button
                    key={def.id} className="app-lib-row" data-testid="lib-item" data-def-id={def.id} disabled={!hasRoom}
                    title={noRoomHint ?? `Add ${def.name} (${sizeText(def, units)}) to the room`} onClick={() => s().placeItem(def.id)}
                  >
                    <DefTile def={def} />
                    <span className="app-row-name">{def.name}</span>
                    <span className="app-row-meta">{footprint(def, units)}</span>
                    <span className="app-row-add" aria-hidden><Plus size={16} /></span>
                  </button>
                ))}
              </section>
            ))}
          </div>
        </>
      ) : (
        <div className="app-lib-list">
          <button className="btn primary app-new-photo" data-testid="new-from-photo" onClick={() => s().setUI({ dialog: 'item-creator', editingDefId: null })}>
            <Camera size={16} /> New item from a photo
          </button>
          {library.length === 0 && (
            <p className="app-empty">Your own furniture lives here. Snap a photo of your sofa, desk or plant and it becomes a 3D item at its real size.</p>
          )}
          {library.map((def) => (
            <div key={def.id} className="app-lib-row app-my-row" data-testid="my-item" data-def-id={def.id} title={sizeText(def, units)}>
              <DefTile def={def} />
              {renaming === def.id
                ? <RenameInput label="Item name" value={def.name} onDone={(name) => { setRenaming(null); if (name) s().saveDef({ ...def, name }); }} />
                : <span className="app-row-name" onDoubleClick={() => setRenaming(def.id)}>{def.name}</span>}
              <span className="app-row-meta">{footprint(def, units)}</span>
              <span className="app-row-actions">
                <button className="btn ghost app-small icon" title={noRoomHint ?? 'Add to the room'} aria-label={`Place ${def.name}`} disabled={!hasRoom} data-testid="my-item-place" onClick={() => s().placeItem(def.id)}><Plus size={15} /></button>
                <button className="btn ghost app-small icon" title="Edit" aria-label={`Edit ${def.name}`} data-testid="my-item-edit" onClick={() => s().setUI({ dialog: 'item-creator', editingDefId: def.id })}><SlidersHorizontal size={13} /></button>
                <button className="btn ghost app-small icon" title="Rename" aria-label={`Rename ${def.name}`} data-testid="my-item-rename" onClick={() => setRenaming(def.id)}><Pencil size={13} /></button>
                <button className="btn ghost app-small icon danger" title="Delete" aria-label={`Delete ${def.name}`} data-testid="my-item-delete"
                  onClick={() => setDeletingDef({ id: def.id, name: def.name })}><Trash size={13} /></button>
              </span>
            </div>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={!!deletingDef}
        title={deletingDef ? `Delete "${deletingDef.name}"?` : 'Delete item?'}
        message="It will also be removed from every room in all your floor plans."
        confirmLabel="Delete"
        danger
        onCancel={() => setDeletingDef(null)}
        onConfirm={() => {
          const id = deletingDef?.id;
          setDeletingDef(null);
          if (id) void attempt('Delete', () => deleteDefEverywhere(id));
        }}
      />
    </aside>
  );
}

/** Things built into the walls rather than furniture: picked here, then placed by clicking a wall. */
const FIXTURES: [OpeningKind, ReactNode, string][] = [
  ['door', <DoorOpen size={15} />, 'Door'],
  ['window', <AppWindow size={15} />, 'Window'],
  ['outlet', <Plug size={15} />, 'Outlet'],
  ['radiator', <Heater size={15} />, 'Radiator'],
  ['open', <SquareSplitHorizontal size={15} />, 'Opening'],
];
const matches = (query: string, text: string) => text.toLowerCase().includes(query.trim().toLowerCase());

function FixturesSection({ items, hasRoom }: { items: typeof FIXTURES; hasRoom: boolean }) {
  const [open, setOpen] = useState(true);
  const ui = useStore((st) => st.ui);
  return (
    <section className="app-fixtures" data-testid="fixtures-section">
      <button className="app-heading app-lib-cat app-lib-toggle" aria-expanded={open} data-testid="fixtures-toggle" onClick={() => setOpen(!open)}>
        Doors, windows &amp; fixtures<ChevronDown size={14} className="app-chevron" aria-hidden />
      </button>
      {open && items.map(([kind, icon, label]) => {
        const active = ui.tool === 'place-opening' && ui.openingKind === kind;
        return (
          <button
            key={kind} className={`app-lib-row${active ? ' active' : ''}`} aria-pressed={active} data-testid={`tool-${kind}`} disabled={!hasRoom}
            title={hasRoom ? `Add ${kind === 'open' ? 'an open gap (no wall, no door)' : `a ${label.toLowerCase()}`}: then click a wall` : 'Add a room first'}
            onClick={() => s().setUI(active ? { tool: 'select' } : { tool: 'place-opening', openingKind: kind, view: ui.view === 'split' ? 'split' : 'plan' })}
          >
            <Tile>{icon}</Tile>
            <span className="app-row-name">{label}</span>
            {active ? <span className="app-row-meta app-lib-now">Click a wall</span> : <span className="app-row-add" aria-hidden><Plus size={16} /></span>}
          </button>
        );
      })}
    </section>
  );
}
