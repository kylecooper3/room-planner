import { Eye, Footprints, Grid3x3, ImageUp, Magnet, MousePointer2, PenTool, Ruler, Scissors, ShieldCheck, Spline } from 'lucide-react';
import type { ReactNode } from 'react';
import { useStore } from '../store/store';
import type { UIState, ViewMode } from '../types';
import { Menu, MenuItem } from './Menu';
import './dock.css';

type Toggle = 'showGrid' | 'snap' | 'showClearances' | 'cutaway' | 'walkMode';
const s = () => useStore.getState();

function DockButton(props: {
  active?: boolean; label: string; ariaLabel?: string; title: string; icon: ReactNode; kbd?: string;
  testId: string; disabled?: boolean; onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`app-dock-btn${props.active ? ' active' : ''}`}
      aria-pressed={props.active}
      title={props.title}
      aria-label={props.ariaLabel ?? props.label}
      data-testid={props.testId}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.icon}
      <span className="app-dock-label">{props.label}</span>
      {props.kbd && <kbd className="app-dock-kbd">{props.kbd}</kbd>}
    </button>
  );
}

/** Floating bottom-center pill dock for editing tools and display options. Doors, windows and fixtures live in the library. */
export function ToolRail() {
  const ui = useStore((st) => st.ui);
  const hasRoom = useStore((st) => st.project.rooms.length > 0);
  const planOrSplit: ViewMode = ui.view === 'split' ? 'split' : 'plan';
  const set = (patch: Partial<UIState>) => s().setUI(patch);
  const toggle = (key: Toggle, label: string, icon: ReactNode, testId: string, kbd?: string) => (
    <MenuItem icon={icon} label={label} kbd={kbd} checked={ui[key]} testId={testId} onClick={() => set({ [key]: !s().ui[key] })} />
  );

  return (
    <div className="app-dock" role="toolbar" aria-label="Tools" aria-orientation="horizontal">
      <DockButton
        active={ui.tool === 'select'} label="Select" kbd="V" title="Select and move (V)"
        icon={<MousePointer2 size={16} />} testId="tool-select" onClick={() => set({ tool: 'select' })}
      />
      {!ui.roomOpen && <>
        <DockButton
          active={ui.tool === 'draw-room'} label="Room" ariaLabel="Draw room" title="Draw a new room: click its corners"
          icon={<PenTool size={16} />} testId="tool-draw-room" onClick={() => set({ tool: 'draw-room', view: planOrSplit })}
        />
        <DockButton
          active={ui.tool === 'draw-wall'} label="Wall" ariaLabel="Draw wall" title="Draw an interior / stub wall: click start and end"
          icon={<Spline size={16} />} testId="tool-draw-wall" disabled={!hasRoom} onClick={() => set({ tool: 'draw-wall', view: planOrSplit })}
        />
        <div className="app-dock-sep" aria-hidden="true" />
        <DockButton
          active={ui.dialog === 'floorplan'} label="Trace" ariaLabel="Trace plan" title="Trace rooms over a floor-plan image"
          icon={<ImageUp size={16} />} testId="open-floorplan"
          onClick={() => set({ dialog: ui.dialog === 'floorplan' ? 'none' : 'floorplan', view: planOrSplit })}
        />
      </>}
      {ui.roomOpen && (
        <DockButton
          active={ui.tool === 'draw-wall'} label="Wall" ariaLabel="Draw wall" title="Draw an interior / stub wall: click start and end"
          icon={<Spline size={16} />} testId="tool-draw-wall" onClick={() => set({ tool: 'draw-wall', view: planOrSplit })}
        />
      )}
      <DockButton
        active={ui.tool === 'measure'} label="Measure" kbd="M" title="Measure distance between two points (M)"
        icon={<Ruler size={16} />} testId="tool-measure" onClick={() => set({ tool: 'measure', view: planOrSplit })}
      />
      <div className="app-dock-sep" aria-hidden="true" />
      <Menu
        label={<Eye size={16} />} title="Display options: grid, snapping, clearances…"
        ariaLabel="Display options" testId="display-menu" className="app-dock-btn app-dock-icon-btn" place="up"
      >
        <div className="app-menu-title">Plan</div>
        {toggle('showGrid', 'Grid', <Grid3x3 size={16} />, 'toggle-grid', 'G')}
        {toggle('snap', 'Snapping', <Magnet size={16} />, 'toggle-snap', 'S')}
        {toggle('showClearances', 'Clearance zones', <ShieldCheck size={16} />, 'toggle-clearances', 'C')}
        <div className="app-menu-title">3D</div>
        {toggle('cutaway', 'Cut away walls', <Scissors size={16} />, 'toggle-cutaway')}
        {ui.view === '3d' && toggle('walkMode', 'Walk mode', <Footprints size={16} />, 'toggle-walk')}
      </Menu>
    </div>
  );
}
