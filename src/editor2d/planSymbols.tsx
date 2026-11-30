import type { ReactNode } from 'react';
import type { ItemDef, ModelPart, Opening, Room, Vec2 } from '../types';
import { THEME } from '../theme';
import { generateModel } from '../models/generate';
import { getOpeningGeometry } from '../core/geometry';
import { pts } from './planShapes';

const WALL = THEME.planWall;
const ACCENT = THEME.accent;

const hex = (c: string) => { const n = parseInt(c.slice(1, 7), 16); return Number.isFinite(n) ? [n >> 16, (n >> 8) & 255, n & 255] : [180, 180, 180]; };
/** a + (b - a) * t for '#rrggbb' colours. */
export const mix = (a: string, b: string, t: number) => {
  const x = hex(a), y = hex(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
};

/** Top-down plan symbol of an item: its generated 3D parts, drawn low to high. Cached per (immutable) def. */
const symbolCache = new WeakMap<ItemDef, ModelPart[]>();
export const symbolParts = (def: ItemDef): ModelPart[] => {
  let parts = symbolCache.get(def);
  if (!parts) {
    const { w, d } = def.size, min = Math.min(w, d) * 0.04;
    parts = def.model.kind !== 'parametric' ? [] : generateModel(def.model, def.size)
      .filter((p) => p.size[0] > min && p.size[2] > min && !(Math.abs(p.size[0] - w) < 0.5 && Math.abs(p.size[2] - d) < 0.5 && p.shape === 'box'))
      .sort((a, b) => a.position[1] + a.size[1] / 2 - (b.position[1] + b.size[1] / 2));
    symbolCache.set(def, parts);
  }
  return parts;
};

const add = (a: Vec2, b: Vec2, s = 1): Vec2 => ({ x: a.x + b.x * s, y: a.y + b.y * s });

export function OpeningSymbol({ o, room, k, selected, floor }: { o: Opening; room: Room; k: number; selected: boolean; floor: string }) {
  const g = getOpeningGeometry(room.points, o);
  const t = room.wallThickness;
  const out = { x: -g.normalIn.x, y: -g.normalIn.y };
  const stroke = selected ? ACCENT : WALL;
  const sw = (selected ? 2 : 1) / k;
  const gap = [g.a, g.b, add(g.b, out, t), add(g.a, out, t)];
  let body: ReactNode;
  if (o.kind === 'open') {
    // No wall at all: the floor runs through, with thin end ticks and a dashed line where the wall face would be.
    const ta = add(g.a, out, t), tb = add(g.b, out, t);
    const lw = (selected ? 2 : 1.25) / k;
    body = (
      <g data-open-gap="">
        <polygon points={pts(gap)} fill={floor} stroke="none" />
        <line x1={g.a.x} y1={g.a.y} x2={ta.x} y2={ta.y} stroke={stroke} strokeWidth={lw} />
        <line x1={g.b.x} y1={g.b.y} x2={tb.x} y2={tb.y} stroke={stroke} strokeWidth={lw} />
        <line x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} stroke={stroke} strokeOpacity={selected ? 1 : 0.45} strokeWidth={lw} strokeDasharray={`${4 / k} ${4 / k}`} />
      </g>
    );
  } else if (o.kind === 'door') {
    const style = o.doorStyle ?? 'single';
    const swing = o.swing ?? { hinge: 'start', side: 'in' };
    if (style === 'sliding') {
      const u = { x: (g.b.x - g.a.x) / o.width, y: (g.b.y - g.a.y) / o.width };
      const ta = add(g.a, out, t), tb = add(g.b, out, t);
      const p1a = add(g.a, out, t * 0.35), p1b = add(add(g.a, u, o.width * 0.55), out, t * 0.35);
      const p2a = add(add(g.a, u, o.width * 0.45), out, t * 0.65), p2b = add(g.b, out, t * 0.65);
      body = (
        <>
          <polygon points={pts(gap)} fill={floor} stroke="none" />
          <line x1={g.a.x} y1={g.a.y} x2={ta.x} y2={ta.y} stroke={stroke} strokeWidth={sw} />
          <line x1={g.b.x} y1={g.b.y} x2={tb.x} y2={tb.y} stroke={stroke} strokeWidth={sw} />
          <line x1={p1a.x} y1={p1a.y} x2={p1b.x} y2={p1b.y} stroke={stroke} strokeWidth={sw * 2} strokeLinecap="butt" />
          <line x1={p2a.x} y1={p2a.y} x2={p2b.x} y2={p2b.y} stroke={stroke} strokeWidth={sw * 2} strokeLinecap="butt" />
        </>
      );
    } else if (style === 'bifold') {
      const u = { x: (g.b.x - g.a.x) / o.width, y: (g.b.y - g.a.y) / o.width };
      const dir = swing.side === 'in' ? g.normalIn : out;
      const foldDepth = o.width * 0.35;
      const vL = add(add(g.a, u, o.width * 0.25), dir, foldDepth);
      const vR = add(add(g.a, u, o.width * 0.75), dir, foldDepth);
      body = (
        <>
          <polygon points={pts(gap)} fill={floor} stroke="none" />
          <line x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} stroke={stroke} strokeOpacity={0.35} strokeWidth={sw * 0.75} strokeDasharray={`${3 / k} ${3 / k}`} />
          <polyline points={pts([g.a, vL, g.center, vR, g.b])} fill="none" stroke={stroke} strokeWidth={sw * 1.8} strokeLinejoin="round" />
        </>
      );
    } else {
      const hinge = swing.hinge === 'start' ? g.a : g.b;
      const other = swing.hinge === 'start' ? g.b : g.a;
      const leafEnd = add(hinge, swing.side === 'in' ? g.normalIn : out, o.width);
      const cross = (leafEnd.x - hinge.x) * (other.y - hinge.y) - (leafEnd.y - hinge.y) * (other.x - hinge.x);
      body = (
        <>
          <polygon points={pts(gap)} fill={floor} stroke="none" />
          <line x1={hinge.x} y1={hinge.y} x2={leafEnd.x} y2={leafEnd.y} stroke={stroke} strokeWidth={sw * 2.2} strokeLinecap="butt" />
          <path d={`M ${leafEnd.x} ${leafEnd.y} A ${o.width} ${o.width} 0 0 ${cross > 0 ? 1 : 0} ${other.x} ${other.y}`}
            fill="none" stroke={stroke} strokeWidth={sw * 0.75} />
        </>
      );
    }
  } else if (o.kind === 'window') {
    const l1a = add(g.a, out, t / 3), l1b = add(g.b, out, t / 3), l2a = add(g.a, out, (2 * t) / 3), l2b = add(g.b, out, (2 * t) / 3);
    body = (
      <>
        <polygon points={pts(gap)} fill="#ffffff" stroke={stroke} strokeWidth={sw} />
        <line x1={l1a.x} y1={l1a.y} x2={l1b.x} y2={l1b.y} stroke={stroke} strokeWidth={sw * 0.75} />
        <line x1={l2a.x} y1={l2a.y} x2={l2b.x} y2={l2b.y} stroke={stroke} strokeWidth={sw * 0.75} />
      </>
    );
  } else if (o.kind === 'outlet') {
    const c = add(g.center, g.normalIn, 4);
    body = (
      <g transform={`rotate(${g.angle} ${c.x} ${c.y})`}>
        <rect x={c.x - o.width / 2} y={c.y - 4} width={o.width} height={8} rx={2} fill="#ffffff" stroke={stroke} strokeWidth={sw} />
        <line x1={c.x - 1.5} y1={c.y - 2} x2={c.x - 1.5} y2={c.y + 2} stroke={stroke} strokeWidth={sw} />
        <line x1={c.x + 1.5} y1={c.y - 2} x2={c.x + 1.5} y2={c.y + 2} stroke={stroke} strokeWidth={sw} />
      </g>
    );
  } else {
    const depth = 10;
    const fins = [];
    for (let s = 10; s < o.width - 5; s += 10) {
      const p = add(g.a, { x: (g.b.x - g.a.x) / o.width, y: (g.b.y - g.a.y) / o.width }, s);
      const q = add(p, g.normalIn, depth);
      fins.push(<line key={s} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={stroke} strokeWidth={sw / 2} />);
    }
    body = (
      <>
        <polygon points={pts([g.a, g.b, add(g.b, g.normalIn, depth), add(g.a, g.normalIn, depth)])} fill="#f1f1ef" stroke={stroke} strokeWidth={sw} />
        {fins}
      </>
    );
  }
  return (
    <>
      {body}
      {/* invisible fat hit target along the opening */}
      <line x1={g.a.x} y1={g.a.y} x2={g.b.x} y2={g.b.y} stroke="transparent" strokeWidth={Math.max(t, 14 / k)} />
    </>
  );
}
