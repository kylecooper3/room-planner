import type { ReactNode } from 'react';
import { useStore } from '../store/store';
import { useBlobUrl } from '../store/blobs';
import type { Vec2 } from '../types';
import { Check, Undo2, X } from 'lucide-react';
import { THEME } from '../theme';

/** Floating bar shown while the draw-room tool is active: the hint, then Done (no outline yet) or Undo point / Finish room. `next`: rooms already exist; `overPlan`: tracing a visible plan image. */
export function DrawHud({ count, next, overPlan, free, canFinish, measure, onUndo, onFinish, onDone }: {
  count: number; next: boolean; overPlan: boolean; free: boolean; canFinish: boolean; measure: string | null; onUndo(): void; onFinish(): void; onDone(): void;
}) {
  const hint = overPlan && count < 3 ? "Click on the plan's wall lines at each corner"
    : count === 0 ? `Click the first corner of the ${next ? 'next ' : ''}room`
    : count < 3 ? 'Click the next corner — snaps when close (hold Alt for no snapping)'
      : 'Click the green circle or press Enter to finish';
  return (
    <div className="pe-drawbar">
      <div className="pe-drawbar-in app-float">
        <div className="pe-drawbar-hint" role="status" data-testid="draw-hint">
          <strong>{hint}</strong>
          {measure ? <span className="pe-measure" data-testid="draw-measure">{measure}</span> : <small>Wheel to zoom · drag or Space + drag to pan · hold Alt: no snapping</small>}
          {free && <small data-testid="draw-snap-off">Snapping off</small>}
        </div>
        <div className="pe-drawbar-actions" data-testid="draw-hud">
          {/* One clear exit at a time: Done between rooms; Undo point / Finish room while an outline is in progress. */}
          {count === 0 ? (
            <button type="button" className="btn primary" data-testid="draw-done" title="Stop drawing rooms (Esc)" onClick={onDone}><Check size={16} aria-hidden /><span className="pe-drawbar-label">Done</span></button>
          ) : (
            <>
              <button type="button" className="btn ghost" data-testid="draw-undo" title="Undo the last point (Backspace)" onClick={onUndo}><Undo2 size={16} aria-hidden /><span className="pe-drawbar-label">Undo point</span></button>
              <button type="button" className="btn primary" data-testid="draw-finish" disabled={!canFinish} title="Finish the room (Enter, or click the first corner)" onClick={onFinish}><Check size={16} aria-hidden /><span className="pe-drawbar-label">Finish room</span></button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** Compact floating HUD for draw-wall, measure, and place-opening tools. */
export function ToolHud({ hint, sub, value, onClear, onDone, doneLabel = 'Done' }: {
  hint: string; sub?: string; value?: string | null; onClear?: () => void; onDone: () => void; doneLabel?: string;
}) {
  return (
    <div className="pe-drawbar" data-testid="tool-hud">
      <div className="pe-drawbar-in app-float">
        <div className="pe-drawbar-hint" role="status" data-testid="tool-hud-hint">
          <strong>{hint}</strong>
          {value ? <span className="pe-measure" data-testid="tool-hud-value">{value}</span> : sub && <small>{sub}</small>}
        </div>
        <div className="pe-drawbar-actions">
          {onClear && (
            <button type="button" className="btn ghost" data-testid="tool-hud-clear" title="Clear measurement (Esc)" onClick={onClear}>
              <X size={16} aria-hidden /><span className="pe-drawbar-label">Clear</span>
            </button>
          )}
          <button type="button" className="btn primary" data-testid="tool-hud-done" title={`${doneLabel} (Esc)`} onClick={onDone}>
            {doneLabel === 'Cancel' ? <X size={16} aria-hidden /> : <Check size={16} aria-hidden />}
            <span className="pe-drawbar-label">{doneLabel}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

const LOUPE = 128;
const ZOOM = 3;

/** Magnifier: LOUPE px circle showing ZOOM× the underlay (full opacity) plus `children` (plan-space overlay), centred on `center`. */
export function Loupe({ center, k, view, pane, children }: {
  center: Vec2; k: number; view: { x: number; y: number }; pane: { w: number; h: number }; children: ReactNode;
}) {
  const u = useStore((s) => s.project.underlay);
  const url = useBlobUrl(u?.imageId);
  if (!u || !u.visible) return null;
  const sx = center.x * k + view.x, sy = center.y * k + view.y;
  // Up and to the right of the cursor, flipped when that would leave the pane.
  let left = sx + 28, top = sy - LOUPE - 28;
  if (left + LOUPE > pane.w - 8) left = sx - LOUPE - 28;
  if (top < 8) top = sy + 28;
  const r = LOUPE / 2 / (ZOOM * k);
  const line = { stroke: THEME.accent, strokeWidth: 1, vectorEffect: 'non-scaling-stroke' as const };
  return (
    <div className="pe-loupe" data-testid="loupe" style={{ left, top, width: LOUPE, height: LOUPE }}>
      <svg width={LOUPE} height={LOUPE} viewBox={`${center.x - r} ${center.y - r} ${2 * r} ${2 * r}`}>
        <rect x={center.x - r} y={center.y - r} width={2 * r} height={2 * r} fill={THEME.planBg} />
        {url && <image href={url} x={u.x} y={u.y} width={u.widthPx * u.cmPerPx} height={u.heightPx * u.cmPerPx} preserveAspectRatio="none" />}
        {children}
        <line x1={center.x - r} y1={center.y} x2={center.x - r * 0.15} y2={center.y} {...line} />
        <line x1={center.x + r * 0.15} y1={center.y} x2={center.x + r} y2={center.y} {...line} />
        <line x1={center.x} y1={center.y - r} x2={center.x} y2={center.y - r * 0.15} {...line} />
        <line x1={center.x} y1={center.y + r * 0.15} x2={center.x} y2={center.y + r} {...line} />
      </svg>
    </div>
  );
}
